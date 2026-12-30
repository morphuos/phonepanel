// machelper: small native helper for PhonePanel.
// Build: swiftc -O helper/machelper.swift -o bin/machelper
//   machelper events [days]       -> JSON calendar events (EventKit)
//   machelper mediakey play|next|previous
//   machelper clipboard           -> JSON {changeCount, text, concealed}
//   machelper screensize          -> JSON {width, height} in points (main display)
//   machelper click x y           -> left click at points from the top-left of the main display
//   machelper scroll dy           -> scroll wheel
//   machelper type "text"         -> types text on the Mac
//   machelper key return|escape|delete|tab|space|left|right|up|down
//   machelper stream fps width    -> endless JPEG frames on stdout, each prefixed by a 4-byte length
import Foundation
import AppKit
import EventKit
import CoreGraphics
import ScreenCaptureKit
import ScriptingBridge

// The user's real Chrome (skip headless/automation copies, which have no windows).
func realChrome() -> SBApplication? {
  let apps = NSWorkspace.shared.runningApplications.filter { $0.bundleIdentifier == "com.google.Chrome" && $0.activationPolicy == .regular }
  guard let a = apps.first else { return nil }
  return SBApplication(processIdentifier: a.processIdentifier)
}

// machelper chrome <js> [activate]: runs js in the first YouTube tab; prints {window, tab, result} or {}
func chromeYouTube(_ js: String, activate: Bool) {
  guard let app = realChrome(), let windows = app.value(forKey: "windows") as? SBElementArray else { out(["error": "no-chrome"]); return }
  for (wi, w) in windows.enumerated() {
    guard let win = w as? SBObject, let tabs = win.value(forKey: "tabs") as? SBElementArray else { continue }
    for (ti, t) in tabs.enumerated() {
      guard let tab = t as? SBObject, let url = tab.value(forKey: "URL") as? String else { continue }
      if url.contains("youtube.com/watch") || url.contains("youtube.com/shorts") || url.contains("youtu.be/") {
        if activate {
          win.setValue(ti + 1, forKey: "activeTabIndex")
          win.setValue(1, forKey: "index")
          app.activate()
        }
        var result: Any = ""
        if !js.isEmpty {
          let sel = NSSelectorFromString("executeJavascript:")
          if tab.responds(to: sel), let r = tab.perform(sel, with: js)?.takeUnretainedValue() { result = r }
          if let err = app.lastError() { out(["error": "js", "detail": err.localizedDescription]); return }
        }
        out(["window": wi + 1, "tab": ti + 1, "url": url, "title": (tab.value(forKey: "title") as? String) ?? "", "result": result])
        return
      }
    }
  }
  out([:] as [String: Any])
}

// Regular (Dock) apps, with an icon PNG cached per bundle id.
func apps(iconDir: String) {
  var list: [[String: Any]] = []
  for a in NSWorkspace.shared.runningApplications where a.activationPolicy == .regular {
    var d: [String: Any] = ["pid": a.processIdentifier, "name": a.localizedName ?? "?", "active": a.isActive, "hidden": a.isHidden]
    if let b = a.bundleIdentifier {
      d["bundle"] = b
      let file = iconDir + "/" + b.replacingOccurrences(of: "/", with: "_") + ".png"
      if !FileManager.default.fileExists(atPath: file), let icon = a.icon {
        let size = NSSize(width: 96, height: 96)
        let img = NSImage(size: size)
        img.lockFocus(); icon.draw(in: NSRect(origin: .zero, size: size)); img.unlockFocus()
        if let t = img.tiffRepresentation, let r = NSBitmapImageRep(data: t), let png = r.representation(using: .png, properties: [:]) {
          try? png.write(to: URL(fileURLWithPath: file))
        }
      }
      if FileManager.default.fileExists(atPath: file) { d["icon"] = file }
    }
    list.append(d)
  }
  out(list)
}

func appAction(pid: Int32, action: String) {
  guard let a = NSRunningApplication(processIdentifier: pid), a.activationPolicy == .regular else { out(["ok": false, "error": "not running"]); return }
  var ok = false
  switch action {
  case "quit": ok = a.terminate()
  case "force": ok = a.forceTerminate()
  case "hide": ok = a.hide()
  case "focus": ok = a.activate()
  default: break
  }
  out(["ok": ok, "name": a.localizedName ?? ""])
}

func out(_ o: Any) {
  if let d = try? JSONSerialization.data(withJSONObject: o) { FileHandle.standardOutput.write(d) }
}

func hex(_ c: NSColor?) -> String {
  guard let c = c?.usingColorSpace(.sRGB) else { return "#888888" }
  return String(format: "#%02x%02x%02x", Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
}

func meetingLink(_ texts: [String?]) -> String? {
  let pattern = #"https://[^\s<>"]*(meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com)[^\s<>"]*"#
  guard let re = try? NSRegularExpression(pattern: pattern) else { return nil }
  for t in texts.compactMap({ $0 }) {
    if let m = re.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)), let r = Range(m.range, in: t) { return String(t[r]) }
  }
  return nil
}

func events(days: Double) {
  let store = EKEventStore()
  let sem = DispatchSemaphore(value: 0)
  var granted = false
  if #available(macOS 14.0, *) {
    store.requestFullAccessToEvents { g, _ in granted = g; sem.signal() }
  } else {
    store.requestAccess(to: .event) { g, _ in granted = g; sem.signal() }
  }
  sem.wait()
  if !granted { out(["error": "no-access"]); return }
  let start = Calendar.current.startOfDay(for: Date())
  let end = start.addingTimeInterval(days * 86400)
  let pred = store.predicateForEvents(withStart: start, end: end, calendars: nil)
  let iso = ISO8601DateFormatter()
  let list = store.events(matching: pred).sorted { $0.startDate < $1.startDate }.map { e -> [String: Any] in
    [
      "title": e.title ?? "",
      "start": iso.string(from: e.startDate),
      "end": iso.string(from: e.endDate),
      "allDay": e.isAllDay,
      "calendar": e.calendar.title,
      "color": hex(e.calendar.color),
      "location": e.location ?? "",
      "link": meetingLink([e.url?.absoluteString, e.location, e.notes]) ?? "",
    ]
  }
  out(["events": list, "calendars": store.calendars(for: .event).count])
}

func mediaKey(_ key: Int32) {
  for down in [true, false] {
    let flags = NSEvent.ModifierFlags(rawValue: down ? 0xa00 : 0xb00)
    let data1 = Int((key << 16) | ((down ? 0xa : 0xb) << 8))
    let ev = NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: flags, timestamp: 0,
                                windowNumber: 0, context: nil, subtype: 8, data1: data1, data2: -1)
    ev?.cgEvent?.post(tap: .cghidEventTap)
  }
}

func clipboard() {
  let pb = NSPasteboard.general
  let types = (pb.types ?? []).map { $0.rawValue }
  // Password managers mark secrets with these types: never read them.
  let concealed = types.contains("org.nspasteboard.ConcealedType") || types.contains("org.nspasteboard.TransientType")
    || types.contains("com.agilebits.onepassword")
  var o: [String: Any] = ["changeCount": pb.changeCount, "concealed": concealed]
  if !concealed, let s = pb.string(forType: .string) { o["text"] = String(s.prefix(20000)) }
  o["image"] = types.contains("public.png") || types.contains("public.tiff")
  out(o)
}

func mainSize() -> CGSize { CGDisplayBounds(CGMainDisplayID()).size }

func click(_ x: Double, _ y: Double) {
  let p = CGPoint(x: x, y: y)
  let src = CGEventSource(stateID: .hidSystemState)
  CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
  usleep(20000)
  CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
  usleep(20000)
  CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
}

func scroll(_ dy: Int32) {
  CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: dy, wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
}

func typeText(_ s: String) {
  let src = CGEventSource(stateID: .hidSystemState)
  for ch in s.utf16 {
    var c = ch
    for down in [true, false] {
      let e = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: down)
      e?.keyboardSetUnicodeString(stringLength: 1, unicodeString: &c)
      e?.post(tap: .cghidEventTap)
    }
    usleep(4000)
  }
}

func key(_ name: String) {
  let codes: [String: CGKeyCode] = ["return": 36, "tab": 48, "space": 49, "delete": 51, "escape": 53,
                                    "left": 123, "right": 124, "down": 125, "up": 126]
  guard let k = codes[name] else { return }
  let src = CGEventSource(stateID: .hidSystemState)
  CGEvent(keyboardEventSource: src, virtualKey: k, keyDown: true)?.post(tap: .cghidEventTap)
  CGEvent(keyboardEventSource: src, virtualKey: k, keyDown: false)?.post(tap: .cghidEventTap)
}

@available(macOS 14.0, *)
func stream(fps: Double, width: Int) async {
  do {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) ?? content.displays.first else { exit(1) }
    let filter = SCContentFilter(display: display, excludingWindows: [])
    let cfg = SCStreamConfiguration()
    let scale = Double(width) / Double(display.width)
    cfg.width = width
    cfg.height = Int(Double(display.height) * scale)
    cfg.showsCursor = true
    let stdout = FileHandle.standardOutput
    while true {
      let img = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg)
      let rep = NSBitmapImageRep(cgImage: img)
      guard let jpg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.55]) else { continue }
      var len = UInt32(jpg.count).bigEndian
      stdout.write(Data(bytes: &len, count: 4))
      stdout.write(jpg)
      try await Task.sleep(nanoseconds: UInt64(1_000_000_000 / fps))
    }
  } catch {
    FileHandle.standardError.write("stream error: \(error)\n".data(using: .utf8)!)
    exit(2)
  }
}

let a = CommandLine.arguments
guard a.count > 1 else { print("usage: machelper events|mediakey|clipboard|screensize|click|scroll|type|key|stream"); exit(1) }
switch a[1] {
case "events": events(days: Double(a.count > 2 ? a[2] : "7") ?? 7)
case "mediakey":
  let k: Int32 = ["play": 16, "next": 17, "previous": 18][a.count > 2 ? a[2] : "play"] ?? 16
  mediaKey(k)
case "chrome": chromeYouTube(a.count > 2 ? a[2] : "", activate: a.count > 3 && a[3] == "activate")
case "clipboard": clipboard()
case "apps": apps(iconDir: a.count > 2 ? a[2] : NSTemporaryDirectory())
case "app": appAction(pid: Int32(a.count > 2 ? a[2] : "") ?? 0, action: a.count > 3 ? a[3] : "")
case "screensize": let s = mainSize(); out(["width": s.width, "height": s.height])
case "click": click(Double(a[2]) ?? 0, Double(a[3]) ?? 0)
case "scroll": scroll(Int32(a[2]) ?? 0)
case "type": typeText(a.count > 2 ? a[2] : "")
case "key": key(a.count > 2 ? a[2] : "")
case "stream":
  if #available(macOS 14.0, *) {
    let fps = Double(a.count > 2 ? a[2] : "4") ?? 4
    let width = Int(a.count > 3 ? a[3] : "1280") ?? 1280
    Task { await stream(fps: fps, width: width) }
    dispatchMain()
  }
default: print("unknown command"); exit(1)
}
