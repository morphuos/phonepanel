// PhonePanel Island: a living notch for the Mac. It talks to the PhonePanel server on localhost.
// Build: island/build.sh
import AppKit
import SwiftUI
import IOKit.ps
import UniformTypeIdentifiers
import Combine

let SERVER = ProcessInfo.processInfo.environment["PHONEPANEL_URL"] ?? "http://127.0.0.1:8790"

// MARK: - data from the server

struct Track: Decodable { let source: String?; let app: String?; let state: String?; let title: String?; let artist: String?; let artwork: String?; let position: Double?; let duration: Double? }
struct MediaState: Decodable { let active: Track? }
struct Prompt: Decodable, Identifiable { let id: String; let tool: String; let detail: String; let project: String; let canAlways: Bool? }
struct Clip: Decodable, Identifiable { let id: String; let text: String; let at: Double }
struct ShelfFile: Decodable, Identifiable { var id: String { name }; let name: String; let size: Double; let at: Double }
struct Event: Decodable { let title: String; let start: String; let end: String; let allDay: Bool; let link: String? }
struct Calendar_: Decodable { let events: [Event]?; let error: String? }
struct Session: Decodable, Identifiable { let id: String; let project: String?; let status: String?; let name: String? }
struct Codex: Decodable { let threads: [Session]? }
struct Recording: Decodable { let on: Bool; let since: Double? }
struct BuiltinState: Decodable { let recording: Recording?; let caffeinate: Bool?; let lastQuit: String? }
struct Activity: Decodable { let kind: String; let text: String; let project: String?; let source: String?; let at: Double }
struct MailItem: Decodable { let uid: String?; let unread: Bool; let subject: String; let from: String; let link: String? }
struct MailGroup: Decodable { let name: String; let items: [MailItem] }
struct Mail_: Decodable { let configured: Bool?; let groups: [MailGroup]? }
struct Note: Equatable { let icon: String; let title: String; let body: String; let color: Color; var link: String? = nil }
struct Snapshot: Decodable {
  let activity: [Activity]?; let mail: Mail_?
  let media: MediaState?; let prompts: [Prompt]?; let clips: [Clip]?; let files: [ShelfFile]?
  let calendar: Calendar_?; let claude: [Session]?; let codex: Codex?; let builtinState: BuiltinState?; let quitApps: [String]?
}

final class Store: ObservableObject {
  @Published var snap: Snapshot?
  @Published var online = false
  @Published var flash: (String, Color)? = nil
  private var timer: Timer?
  private var lastPromptIds = Set<String>()
  var onNewPrompt: (() -> Void)?
  var onNote: ((Note) -> Void)?
  private var lastActivityAt: Double? = nil
  private var seenMail: Set<String>? = nil
  private var warnedEvents = Set<String>()

  init() {
    timer = Timer.scheduledTimer(withTimeInterval: 1.2, repeats: true) { [weak self] _ in self?.poll() }
    poll()
  }
  func poll() {
    guard let url = URL(string: SERVER + "/api/state") else { return }
    URLSession.shared.dataTask(with: url) { data, _, err in
      let s = data.flatMap { try? JSONDecoder().decode(Snapshot.self, from: $0) }
      DispatchQueue.main.async {
        self.online = s != nil
        if let s = s {
          let ids = Set((s.prompts ?? []).map { $0.id })
          if !ids.subtracting(self.lastPromptIds).isEmpty { self.onNewPrompt?() }
          self.lastPromptIds = ids
          self.notices(s)
          self.snap = s
        }
      }
    }.resume()
  }
  func notices(_ s: Snapshot) {
    // Claude / Codex finished or need you
    if let top = s.activity?.first {
      if let last = lastActivityAt, top.at > last, ["done", "notify"].contains(top.kind) {
        let who = top.source == "codex" ? "Codex" : "Claude"
        let title = top.kind == "done" ? "\(who) finished\(top.project.map { " · " + $0 } ?? "")" : "\(who) needs you"
        onNote?(Note(icon: top.source == "codex" ? "bubble.left.fill" : "sparkle", title: title, body: top.text, color: top.source == "codex" ? .green : .orange))
      }
      lastActivityAt = top.at
    } else if lastActivityAt == nil { lastActivityAt = 0 }
    // new important mail (first mail filter)
    if let items = s.mail?.groups?.first?.items {
      let unread = items.filter { $0.unread }
      let ids = Set(unread.compactMap { $0.uid })
      if let seen = seenMail, let fresh = unread.first(where: { $0.uid != nil && !seen.contains($0.uid!) }) {
        onNote?(Note(icon: "envelope.fill", title: fresh.from, body: fresh.subject, color: .blue, link: fresh.link))
      }
      seenMail = (seenMail ?? []).union(ids)
    }
    // meeting in 5 minutes
    let iso = ISO8601DateFormatter()
    for e in s.calendar?.events ?? [] where !e.allDay {
      guard let start = iso.date(from: e.start) else { continue }
      let mins = start.timeIntervalSinceNow / 60
      let key = e.title + e.start
      if mins > 0 && mins <= 5 && !warnedEvents.contains(key) {
        warnedEvents.insert(key)
        onNote?(Note(icon: "calendar", title: e.title, body: "Starts in \(Int(ceil(mins))) min", color: .orange, link: e.link))
      }
    }
  }

  func post(_ path: String, _ body: [String: Any]) {
    guard let url = URL(string: SERVER + path) else { return }
    var r = URLRequest(url: url); r.httpMethod = "POST"
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    r.httpBody = try? JSONSerialization.data(withJSONObject: body)
    URLSession.shared.dataTask(with: r) { _, _, _ in DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.poll() } }.resume()
  }
  func show(_ text: String, _ color: Color, seconds: Double = 2.5) {
    withAnimation(.spring(response: 0.4, dampingFraction: 0.75)) { flash = (text, color) }
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { withAnimation(.easeOut(duration: 0.4)) { self.flash = nil } }
  }
  var nextEvent: Event? {
    let iso = ISO8601DateFormatter(); let now = Date()
    return (snap?.calendar?.events ?? []).first { e in !e.allDay && (iso.date(from: e.end) ?? now) > now }
  }
}

// MARK: - view

extension Color {
  init(hex: UInt32) { self.init(red: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255, blue: Double(hex & 255) / 255) }
}

enum Pane: String, CaseIterable {
  case now = "Now", clipboard = "Clipboard", shelf = "Shelf", agents = "Agents"
  var colors: [Color] {
    switch self {
    case .now: return [Color(hex: 0xFF3D7F), Color(hex: 0xFF9F43)]
    case .clipboard: return [Color(hex: 0x3B82F6), Color(hex: 0x22D3EE)]
    case .shelf: return [Color(hex: 0xF59E0B), Color(hex: 0xFDE047)]
    case .agents: return [Color(hex: 0x8B5CF6), Color(hex: 0x34D399)]
    }
  }
  var icon: String {
    switch self {
    case .now: return "music.note"
    case .clipboard: return "doc.on.clipboard.fill"
    case .shelf: return "tray.full.fill"
    case .agents: return "sparkles"
    }
  }
  var gradient: LinearGradient { LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing) }
}

let promptColors = [Color(hex: 0xFF8A2A), Color(hex: 0xFF3D5A)]

struct IslandView: View {
  @ObservedObject var store: Store
  @ObservedObject var model: WindowModel
  @State private var pane: Pane = .now
  @State private var dropTargeted = false
  @State private var hovered: String? = nil
  @State private var copiedId: String? = nil
  @State private var slideDir = 1 // 1: new pane comes in from the right

  var prompts: [Prompt] { store.snap?.prompts ?? [] }
  var track: Track? { store.snap?.media?.active }
  var playing: Bool { track?.state == "playing" }
  var recording: Bool { store.snap?.builtinState?.recording?.on == true }
  var activeColors: [Color] {
    if !prompts.isEmpty && model.expanded { return promptColors }
    if model.dragging { return Pane.shelf.colors }
    if let n = model.peek { return [n.color, n.color.opacity(0.6)] }
    return pane.colors
  }

  var body: some View {
    VStack(spacing: 0) {
      ZStack(alignment: .top) {
        NotchShape(radius: model.expanded ? 28 : 12)
          .fill(Color.black)
          .shadow(color: (model.expanded ? activeColors[0] : .black).opacity(model.expanded ? 0.35 : 0), radius: 24, y: 10)
        if model.expanded || model.dragging || model.peek != nil {
          glow.clipShape(NotchShape(radius: model.expanded ? 28 : 12)).transition(.opacity)
        }
        if model.expanded { expanded.transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .top))) }
        else if model.dragging { dropZone.transition(.opacity) }
        else if let n = model.peek { peekView(n).transition(.opacity) }
        else { collapsed.transition(.opacity) }
      }
      .frame(width: model.size.width, height: model.size.height)
      .overlay(
        NotchShape(radius: model.expanded ? 28 : 12)
          .stroke(LinearGradient(colors: activeColors.map { $0.opacity(dropTargeted ? 1 : 0.55) }, startPoint: .leading, endPoint: .trailing), lineWidth: dropTargeted ? 2 : 1)
          .opacity(model.expanded || model.dragging || model.peek != nil ? 1 : 0)
      )
      .animation(.easeInOut(duration: 0.35), value: pane)
      .onDrop(of: [.fileURL], isTargeted: $dropTargeted) { providers in
        var paths: [String] = []
        let group = DispatchGroup()
        for p in providers {
          group.enter()
          _ = p.loadObject(ofClass: URL.self) { url, _ in if let u = url { paths.append(u.path) }; group.leave() }
        }
        group.notify(queue: .main) {
          store.post("/api/files/add", ["paths": paths])
          store.show("Moved \(paths.count) file\(paths.count == 1 ? "" : "s") to the shelf", Pane.shelf.colors[0])
          go(.shelf)
        }
        return true
      }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .preferredColorScheme(.dark)
    .onReceive(model.swipe) { d in if prompts.isEmpty { step(d) } }
    .onChange(of: pane) { p in model.paneScrolls = (p == .clipboard || p == .shelf) }
  }

  // soft colored light inside the black island
  var glow: some View {
    ZStack {
      RadialGradient(colors: [activeColors[0].opacity(0.38), .clear], center: .topLeading, startRadius: 0, endRadius: 320)
      RadialGradient(colors: [activeColors[1].opacity(0.30), .clear], center: .bottomTrailing, startRadius: 0, endRadius: 300)
      if pane == .now, model.expanded, prompts.isEmpty, let a = track?.artwork, let u = URL(string: a) {
        AsyncImage(url: u) { $0.resizable().scaledToFill() } placeholder: { Color.clear }
          .blur(radius: 50).opacity(0.45)
      }
    }
    .allowsHitTesting(false)
  }

  // MARK: collapsed
  var collapsed: some View {
    HStack(spacing: 0) {
      Group {
        if let f = store.flash { Circle().fill(f.1).frame(width: 8, height: 8).shadow(color: f.1, radius: 4) }
        else if !prompts.isEmpty { Circle().fill(promptColors[0]).frame(width: 8, height: 8).shadow(color: promptColors[0], radius: 5) }
        else if recording { Circle().fill(Color.red).frame(width: 8, height: 8).shadow(color: .red, radius: 5) }
        else if playing, let a = track?.artwork, let u = URL(string: a) {
          AsyncImage(url: u) { $0.resizable().scaledToFill() } placeholder: { Pane.now.gradient }
            .frame(width: 20, height: 20).clipShape(RoundedRectangle(cornerRadius: 5))
        } else if playing { Image(systemName: "music.note").font(.system(size: 11)).foregroundStyle(Pane.now.gradient) }
        else {
          // idle: a small glowing dot so the island is visible next to the notch (orange = server not running)
          let c = store.online ? pane.colors : [Color.orange, Color.red]
          Circle().fill(LinearGradient(colors: c, startPoint: .topLeading, endPoint: .bottomTrailing))
            .frame(width: 7, height: 7).shadow(color: c[0], radius: 4)
        }
      }.frame(width: 34)
      Spacer()
      Group {
        if let f = store.flash { Text(f.0).font(.system(size: 11, weight: .medium)).foregroundColor(f.1).lineLimit(1) }
        else if !prompts.isEmpty { Text("Claude").font(.system(size: 11, weight: .bold)).foregroundStyle(LinearGradient(colors: promptColors, startPoint: .leading, endPoint: .trailing)) }
        else if playing { Bars().frame(width: 20, height: 13) }
        else { Image(systemName: pane.icon).font(.system(size: 10, weight: .semibold)).foregroundStyle(pane.gradient).opacity(0.85) }
      }.frame(minWidth: 34)
    }
    .padding(.horizontal, 10)
    .frame(height: model.notchHeight)
  }

  // MARK: expanded
  var expanded: some View {
    VStack(alignment: .leading, spacing: 12) {
      // two tabs left of the notch, two right of it
      HStack(spacing: 6) {
        if prompts.isEmpty {
          tab(.now); tab(.clipboard)
          Spacer(minLength: 0)
          Color.clear.frame(width: model.notchWidth + 16)
          Spacer(minLength: 0)
          tab(.shelf); tab(.agents)
        } else { Spacer() }
      }
      .frame(height: model.notchHeight)

      ZStack(alignment: .topLeading) {
        if !prompts.isEmpty { promptCard(prompts[0]) }
        else {
          Group {
            switch pane {
            case .now: nowPane
            case .clipboard: clipPane
            case .shelf: shelfPane
            case .agents: agentsPane
            }
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
          .id(pane)
          .transition(.asymmetric(
            insertion: .move(edge: slideDir > 0 ? .trailing : .leading).combined(with: .opacity),
            removal: .move(edge: slideDir > 0 ? .leading : .trailing).combined(with: .opacity)))
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .clipped()

      if prompts.isEmpty {
        HStack(spacing: 8) {
          header
          Spacer(minLength: 8)
          dots
        }
      }

      if !store.online {
        Label("PhonePanel server isn't running", systemImage: "exclamationmark.triangle.fill").font(.system(size: 11)).foregroundColor(.orange)
      }
    }
    .padding(.horizontal, 24).padding(.bottom, 16)
    .foregroundColor(.white)
  }

  // tabs switch on hover: no click needed
  func tab(_ p: Pane) -> some View {
    let on = pane == p
    return HStack(spacing: 5) {
      Image(systemName: p.icon).font(.system(size: 10, weight: .semibold))
      if on { Text(p.rawValue).font(.system(size: 11, weight: .semibold)) }
    }
    .foregroundColor(on ? .black : p.colors[0])
    .padding(.horizontal, on ? 11 : 8).padding(.vertical, 5)
    .background(Capsule().fill(on ? AnyShapeStyle(p.gradient) : AnyShapeStyle(p.colors[0].opacity(0.14))))
    .contentShape(Capsule())
    .onHover { if $0 { go(p) } }
    .onTapGesture { go(p) }
  }

  func go(_ p: Pane) {
    guard p != pane else { return }
    let all = Pane.allCases
    slideDir = all.firstIndex(of: p)! > all.firstIndex(of: pane)! ? 1 : -1
    withAnimation(.spring(response: 0.38, dampingFraction: 0.86)) { pane = p }
  }

  // trackpad swipe: +1 next pane, -1 previous (stops at the ends, like a slider)
  func step(_ d: Int) {
    let all = Pane.allCases
    let i = all.firstIndex(of: pane)! + d
    if i >= 0 && i < all.count { go(all[i]) }
  }

  var dots: some View {
    HStack(spacing: 5) {
      ForEach(Pane.allCases, id: \.self) { p in
        Capsule().fill(p == pane ? AnyShapeStyle(p.gradient) : AnyShapeStyle(Color.white.opacity(0.22)))
          .frame(width: p == pane ? 16 : 6, height: 6)
          .onTapGesture { go(p) }
      }
    }
    .animation(.spring(response: 0.3, dampingFraction: 0.8), value: pane)
  }

  @ViewBuilder var header: some View {
    if let e = store.nextEvent {
      let start = ISO8601DateFormatter().date(from: e.start) ?? Date()
      let mins = Int(start.timeIntervalSinceNow / 60)
      let when = mins <= 0 ? "now" : mins < 60 ? "in \(mins) min" : DateFormatter.localizedString(from: start, dateStyle: .none, timeStyle: .short)
      HStack(spacing: 6) {
        Image(systemName: "calendar").font(.system(size: 10, weight: .bold)).foregroundColor(Color(hex: 0xFF9F43))
        Text(e.title).font(.system(size: 11, weight: .medium)).lineLimit(1)
        Text(when).font(.system(size: 11)).foregroundColor(Color(hex: 0xFF9F43))
        if let l = e.link, !l.isEmpty, mins < 15, let u = URL(string: l) {
          Button("Join") { NSWorkspace.shared.open(u) }.buttonStyle(.plain)
            .font(.system(size: 10, weight: .bold)).foregroundColor(.black)
            .padding(.horizontal, 8).padding(.vertical, 3).background(Capsule().fill(Color(hex: 0xFF9F43)))
        }
      }
      .padding(.horizontal, 10).padding(.vertical, 5)
      .background(Capsule().fill(Color(hex: 0xFF9F43).opacity(0.12)))
    } else {
      Text(Date(), format: .dateTime.weekday(.wide).day().month()).font(.system(size: 11, weight: .medium)).foregroundColor(.white.opacity(0.6))
    }
  }

  // MARK: now playing
  var nowPane: some View {
    HStack(spacing: 16) {
      if let t = track, t.state != "stopped" {
        Group {
          if let a = t.artwork, let u = URL(string: a) { AsyncImage(url: u) { $0.resizable().scaledToFill() } placeholder: { Pane.now.gradient } }
          else { Pane.now.gradient.overlay(Image(systemName: "music.note").font(.system(size: 24))) }
        }
        .frame(width: t.source == "youtube" ? 116 : 78, height: 78)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .shadow(color: Pane.now.colors[0].opacity(0.5), radius: 14, y: 4)

        VStack(alignment: .leading, spacing: 4) {
          HStack(spacing: 5) {
            Text(t.app ?? "").font(.system(size: 9, weight: .bold)).foregroundColor(.black)
              .padding(.horizontal, 6).padding(.vertical, 2).background(Capsule().fill(Pane.now.gradient))
          }
          Text(t.title ?? "").font(.system(size: 14, weight: .bold)).lineLimit(1)
          Text(t.artist ?? "").font(.system(size: 11)).foregroundColor(.white.opacity(0.6)).lineLimit(1)
          if let d = t.duration, d > 0 {
            GeometryReader { g in
              ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.12))
                Capsule().fill(Pane.now.gradient).frame(width: g.size.width * CGFloat(min(1, (t.position ?? 0) / d)))
              }
            }.frame(height: 4).padding(.top, 2)
          }
          HStack(spacing: 14) {
            ctl("backward.fill", "previous", 13)
            Button { store.post("/api/media", ["action": "playpause"]) } label: {
              Image(systemName: playing ? "pause.fill" : "play.fill").font(.system(size: 14, weight: .bold)).foregroundColor(.black)
                .frame(width: 34, height: 34).background(Circle().fill(Pane.now.gradient))
                .shadow(color: Pane.now.colors[0].opacity(0.6), radius: 8)
            }.buttonStyle(.plain)
            ctl("forward.fill", "next", 13)
          }.padding(.top, 2)
        }
      } else {
        VStack(alignment: .leading, spacing: 6) {
          Image(systemName: "music.note.list").font(.system(size: 26)).foregroundStyle(Pane.now.gradient)
          Text("Nothing playing").font(.system(size: 13, weight: .semibold))
          Text("Spotify, Music and YouTube show up here").font(.system(size: 11)).foregroundColor(.white.opacity(0.5))
        }
      }
      Spacer(minLength: 6)
      VStack(spacing: 7) {
        if let q = store.snap?.quitApps?.first {
          chip("arrow.uturn.backward", "Reopen \(q)", Color(hex: 0x34D399)) { store.post("/api/shortcut", ["id": "reopen"]); store.show("Reopening \(q)", Color(hex: 0x34D399)) }
        }
        chip("camera.fill", "Screenshot", Color(hex: 0x22D3EE)) { store.post("/api/shortcut", ["id": "screenshot"]); store.show("Screenshot saved", Color(hex: 0x22D3EE)) }
        chip(recording ? "stop.circle.fill" : "record.circle", recording ? "Stop recording" : "Record screen", Color(hex: 0xFF3D5A)) { store.post("/api/shortcut", ["id": "record"]) }
      }
    }
  }

  func ctl(_ icon: String, _ action: String, _ size: CGFloat) -> some View {
    Button { store.post("/api/media", ["action": action]) } label: {
      Image(systemName: icon).font(.system(size: size)).frame(width: 26, height: 26).contentShape(Rectangle())
    }.buttonStyle(.plain)
  }

  func chip(_ icon: String, _ label: String, _ color: Color, _ action: @escaping () -> Void) -> some View {
    let key = "chip-" + label
    return Button(action: action) {
      HStack(spacing: 6) {
        Image(systemName: icon).font(.system(size: 11, weight: .semibold)).foregroundColor(color)
        Text(label).font(.system(size: 11, weight: .medium)).lineLimit(1)
        Spacer(minLength: 0)
      }
      .frame(width: 132).padding(.horizontal, 10).padding(.vertical, 7)
      .background(RoundedRectangle(cornerRadius: 10).fill(color.opacity(hovered == key ? 0.28 : 0.13)))
    }
    .buttonStyle(.plain)
    .onHover { hovered = $0 ? key : (hovered == key ? nil : hovered) }
  }

  // MARK: clipboard
  var clipPane: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 10) {
        let clips = store.snap?.clips ?? []
        if clips.isEmpty { empty("doc.on.clipboard", "Copy anything", "It'll wait here so you never lose it", .clipboard) }
        ForEach(Array(clips.prefix(14).enumerated()), id: \.element.id) { i, c in
          let on = hovered == c.id
          let col = Pane.clipboard.colors[i % 2]
          Button {
            store.post("/api/clipboard", ["id": c.id])
            withAnimation { copiedId = c.id }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.1) { withAnimation { if copiedId == c.id { copiedId = nil } } }
          } label: {
            ZStack(alignment: .topLeading) {
              Text(c.text.trimmingCharacters(in: .whitespacesAndNewlines)).font(.system(size: 11)).lineLimit(4).multilineTextAlignment(.leading)
                .frame(width: 148, height: 72, alignment: .topLeading).padding(.top, 12)
              Circle().fill(col).frame(width: 6, height: 6)
              if copiedId == c.id {
                Label("Copied", systemImage: "checkmark.circle.fill").font(.system(size: 12, weight: .bold)).foregroundColor(col)
                  .frame(width: 148, height: 84).background(.black.opacity(0.7)).transition(.opacity)
              }
            }
            .padding(10)
            .background(RoundedRectangle(cornerRadius: 14).fill(col.opacity(on ? 0.22 : 0.10)))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(col.opacity(on ? 0.8 : 0.15), lineWidth: 1))
            .scaleEffect(on ? 1.03 : 1)
          }
          .buttonStyle(.plain)
          .onHover { h in withAnimation(.easeOut(duration: 0.15)) { hovered = h ? c.id : (hovered == c.id ? nil : hovered) } }
        }
      }.padding(.vertical, 4).padding(.horizontal, 2)
    }
  }

  // MARK: shelf
  var shelfPane: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 10) {
        VStack(spacing: 6) {
          Image(systemName: "tray.and.arrow.down.fill").font(.system(size: 20)).foregroundStyle(Pane.shelf.gradient)
          Text("Drop files\non the island").font(.system(size: 10, weight: .medium)).multilineTextAlignment(.center).foregroundColor(.white.opacity(0.7))
        }
        .frame(width: 86, height: 92)
        .background(RoundedRectangle(cornerRadius: 14).strokeBorder(style: StrokeStyle(lineWidth: 1.3, dash: [5, 4])).foregroundColor(Pane.shelf.colors[0].opacity(0.6)))

        ForEach(Array((store.snap?.files ?? []).prefix(14))) { f in
          let url = URL(fileURLWithPath: NSHomeDirectory() + "/Downloads/PhonePanel/" + f.name)
          let on = hovered == "f-" + f.name
          VStack(spacing: 5) {
            Image(nsImage: NSWorkspace.shared.icon(forFile: url.path)).resizable().frame(width: 44, height: 44)
              .shadow(color: Pane.shelf.colors[0].opacity(on ? 0.6 : 0), radius: 8)
            Text(f.name).font(.system(size: 10, weight: .medium)).lineLimit(1).frame(width: 76)
          }
          .frame(width: 86, height: 92)
          .background(RoundedRectangle(cornerRadius: 14).fill(Pane.shelf.colors[0].opacity(on ? 0.22 : 0.09)))
          .offset(y: on ? -2 : 0)
          .onHover { h in withAnimation(.easeOut(duration: 0.15)) { hovered = h ? "f-" + f.name : (hovered == "f-" + f.name ? nil : hovered) } }
          .overlay(FileDragSource(url: url))
          .help("Drag it out, or double-click to open")
        }
      }.padding(.vertical, 4).padding(.horizontal, 2)
    }
  }

  // MARK: agents
  var agentsPane: some View {
    HStack(alignment: .top, spacing: 12) {
      agentCard("Claude Code", "sparkle", Color(hex: 0xFF8A2A), (store.snap?.claude ?? []).prefix(3).map { ($0.id, $0.project ?? "Claude", $0.status) })
      agentCard("Codex", "bubble.left.fill", Color(hex: 0x34D399), (store.snap?.codex?.threads ?? []).prefix(3).map { ($0.id, $0.name ?? "Codex", $0.status) })
    }
  }

  func agentCard(_ title: String, _ icon: String, _ color: Color, _ rows: [(String, String, String?)]) -> some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack(spacing: 7) {
        Image(systemName: icon).font(.system(size: 10, weight: .bold)).foregroundColor(.black).frame(width: 20, height: 20).background(Circle().fill(color))
        Text(title).font(.system(size: 12, weight: .bold))
      }
      if rows.isEmpty { Text("All quiet").font(.system(size: 11)).foregroundColor(.white.opacity(0.5)) }
      ForEach(rows, id: \.0) { r in
        HStack(spacing: 6) {
          Text(r.1).font(.system(size: 11)).lineLimit(1)
          Spacer(minLength: 4)
          statusPill(r.2)
        }
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .topLeading)
    .background(RoundedRectangle(cornerRadius: 14).fill(color.opacity(0.10)))
    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(color.opacity(0.25), lineWidth: 1))
  }

  func statusPill(_ s: String?) -> some View {
    let (label, c): (String, Color) = {
      switch s {
      case "working": return ("working", Color(hex: 0x60A5FA))
      case "waiting": return ("needs you", Color(hex: 0xFF9F43))
      case "done": return ("done", Color(hex: 0x34D399))
      default: return (s ?? "idle", .gray)
      }
    }()
    return Text(label).font(.system(size: 9, weight: .bold)).foregroundColor(c)
      .padding(.horizontal, 7).padding(.vertical, 2).background(Capsule().fill(c.opacity(0.15)))
  }

  func empty(_ icon: String, _ title: String, _ sub: String, _ p: Pane) -> some View {
    HStack(spacing: 12) {
      Image(systemName: icon).font(.system(size: 24)).foregroundStyle(p.gradient)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.system(size: 13, weight: .semibold))
        Text(sub).font(.system(size: 11)).foregroundColor(.white.opacity(0.5))
      }
    }.padding(.vertical, 18)
  }

  // MARK: drag drop zone
  var dropZone: some View {
    VStack(spacing: 6) {
      Spacer().frame(height: model.notchHeight - 6)
      HStack(spacing: 12) {
        Image(systemName: "tray.and.arrow.down.fill").font(.system(size: 22)).foregroundStyle(Pane.shelf.gradient)
          .scaleEffect(dropTargeted ? 1.15 : 1)
        VStack(alignment: .leading, spacing: 2) {
          Text(dropTargeted ? "Let go to keep it" : "Drop here to keep it").font(.system(size: 13, weight: .bold))
          Text("It waits on the shelf until you drag it out").font(.system(size: 11)).foregroundColor(.white.opacity(0.6))
        }
        Spacer()
      }
      .padding(12)
      .background(RoundedRectangle(cornerRadius: 14).fill(Pane.shelf.colors[0].opacity(dropTargeted ? 0.22 : 0.08)))
      .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])).foregroundColor(Pane.shelf.colors[dropTargeted ? 1 : 0]))
      .padding(.horizontal, 18).padding(.bottom, 12)
      .animation(.spring(response: 0.3, dampingFraction: 0.7), value: dropTargeted)
    }.foregroundColor(.white)
  }

  // MARK: notification peek
  func peekView(_ n: Note) -> some View {
    VStack(spacing: 0) {
      Spacer().frame(height: model.notchHeight - 2)
      HStack(spacing: 11) {
        Image(systemName: n.icon).font(.system(size: 14, weight: .bold)).foregroundColor(.black)
          .frame(width: 30, height: 30).background(Circle().fill(n.color)).shadow(color: n.color.opacity(0.6), radius: 8)
        VStack(alignment: .leading, spacing: 1) {
          Text(n.title).font(.system(size: 12, weight: .bold)).lineLimit(1)
          Text(n.body).font(.system(size: 11)).foregroundColor(.white.opacity(0.65)).lineLimit(1)
        }
        Spacer()
        if n.link != nil { Image(systemName: "arrow.up.right").font(.system(size: 11, weight: .bold)).foregroundColor(n.color) }
      }
      .padding(.horizontal, 20).padding(.bottom, 10)
    }
    .foregroundColor(.white)
    .contentShape(Rectangle())
    .onTapGesture { if let l = n.link, let u = URL(string: l) { NSWorkspace.shared.open(u) }; model.peek = nil }
  }

  // MARK: Claude prompt
  func promptCard(_ p: Prompt) -> some View {
    VStack(alignment: .leading, spacing: 9) {
      HStack(spacing: 8) {
        Image(systemName: "hand.raised.fill").font(.system(size: 11, weight: .bold)).foregroundColor(.black)
          .frame(width: 22, height: 22).background(Circle().fill(LinearGradient(colors: promptColors, startPoint: .topLeading, endPoint: .bottomTrailing)))
        Text("Claude wants to use \(p.tool)").font(.system(size: 13, weight: .bold))
        Spacer()
        Text(p.project).font(.system(size: 11)).foregroundColor(.white.opacity(0.55))
      }
      Text(p.detail).font(.system(size: 11, design: .monospaced)).lineLimit(3).frame(maxWidth: .infinity, alignment: .leading)
        .padding(10).background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.07)))
      HStack(spacing: 8) {
        decide(p, "allow", "Allow", Color(hex: 0x34D399), filled: true)
        if p.canAlways == true { decide(p, "always", "Always allow", Color(hex: 0x60A5FA), filled: false) }
        decide(p, "deny", "Deny", Color(hex: 0xFF3D5A), filled: false)
        Spacer()
        Button("Answer in the terminal") { store.post("/api/decide", ["id": p.id, "decision": "skip"]) }
          .buttonStyle(.plain).font(.system(size: 11)).foregroundColor(.white.opacity(0.5))
      }
    }
  }

  func decide(_ p: Prompt, _ d: String, _ label: String, _ color: Color, filled: Bool) -> some View {
    let key = "d-" + d
    return Button { store.post("/api/decide", ["id": p.id, "decision": d]) } label: {
      Text(label).font(.system(size: 12, weight: .bold)).padding(.horizontal, 16).padding(.vertical, 7)
        .foregroundColor(filled ? .black : color)
        .background(Capsule().fill(filled ? color : color.opacity(hovered == key ? 0.3 : 0.15)))
        .shadow(color: filled ? color.opacity(0.5) : .clear, radius: 8)
    }
    .buttonStyle(.plain)
    .onHover { hovered = $0 ? key : (hovered == key ? nil : hovered) }
  }
}

struct Bars: View {
  @State private var phase = false
  var body: some View {
    HStack(alignment: .bottom, spacing: 2) {
      ForEach(0..<4) { i in
        RoundedRectangle(cornerRadius: 1.2)
          .fill(LinearGradient(colors: [Color(hex: 0xFF9F43), Color(hex: 0xFF3D7F)], startPoint: .top, endPoint: .bottom))
          .frame(width: 3, height: phase ? [11, 5, 13, 7][i] : [4, 12, 6, 11][i])
          .animation(.easeInOut(duration: 0.45).repeatForever().delay(Double(i) * 0.1), value: phase)
      }
    }.onAppear { phase = true }
  }
}

struct NotchShape: Shape {
  var radius: CGFloat
  var animatableData: CGFloat { get { radius } set { radius = newValue } }
  func path(in r: CGRect) -> Path {
    var p = Path()
    let top: CGFloat = 6 // small outward flare at the top corners, like the real notch
    p.move(to: CGPoint(x: r.minX, y: r.minY))
    p.addQuadCurve(to: CGPoint(x: r.minX + top, y: r.minY + top), control: CGPoint(x: r.minX + top, y: r.minY))
    p.addLine(to: CGPoint(x: r.minX + top, y: r.maxY - radius))
    p.addQuadCurve(to: CGPoint(x: r.minX + top + radius, y: r.maxY), control: CGPoint(x: r.minX + top, y: r.maxY))
    p.addLine(to: CGPoint(x: r.maxX - top - radius, y: r.maxY))
    p.addQuadCurve(to: CGPoint(x: r.maxX - top, y: r.maxY - radius), control: CGPoint(x: r.maxX - top, y: r.maxY))
    p.addLine(to: CGPoint(x: r.maxX - top, y: r.minY + top))
    p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY), control: CGPoint(x: r.maxX - top, y: r.minY))
    p.closeSubpath()
    return p
  }
}

// MARK: - dragging a shelf file out

// Hands Finder the real file (not its contents), so it keeps its name, and lets Finder move it:
// dropped on the same disk the file leaves the shelf. Double-click opens it.
var draggingFromShelf = false // our own drag out: don't open the drop zone for it

final class FileDragNSView: NSView, NSDraggingSource {
  var url: URL!
  private var downAt: NSPoint?
  override func mouseDown(with e: NSEvent) {
    downAt = e.locationInWindow
    if e.clickCount == 2 { NSWorkspace.shared.open(url) }
  }
  override func mouseDragged(with e: NSEvent) {
    guard let start = downAt, hypot(e.locationInWindow.x - start.x, e.locationInWindow.y - start.y) > 4 else { return }
    downAt = nil
    let item = NSDraggingItem(pasteboardWriter: url as NSURL)
    let icon = NSWorkspace.shared.icon(forFile: url.path)
    icon.size = NSSize(width: 48, height: 48)
    let p = convert(e.locationInWindow, from: nil)
    item.setDraggingFrame(NSRect(x: p.x - 24, y: p.y - 24, width: 48, height: 48), contents: icon)
    draggingFromShelf = true
    beginDraggingSession(with: [item], event: e, source: self)
  }
  func draggingSession(_ s: NSDraggingSession, endedAt p: NSPoint, operation: NSDragOperation) { draggingFromShelf = false }
  func draggingSession(_ s: NSDraggingSession, sourceOperationMaskFor c: NSDraggingContext) -> NSDragOperation {
    c == .outsideApplication ? [.move, .copy, .generic] : []
  }
}

struct FileDragSource: NSViewRepresentable {
  let url: URL
  func makeNSView(context: Context) -> FileDragNSView { let v = FileDragNSView(); v.url = url; return v }
  func updateNSView(_ v: FileDragNSView, context: Context) { v.url = url }
}

// MARK: - window

final class WindowModel: ObservableObject {
  @Published var expanded = false
  @Published var peek: Note? = nil
  @Published var dragging = false
  let swipe = PassthroughSubject<Int, Never>()
  var paneScrolls = false // the pane has its own sideways card row
  let notchWidth: CGFloat
  let notchHeight: CGFloat
  init(notchWidth: CGFloat, notchHeight: CGFloat) { self.notchWidth = notchWidth; self.notchHeight = notchHeight }
  var size: CGSize {
    if expanded { return CGSize(width: 620, height: 214) }
    if dragging { return CGSize(width: 420, height: notchHeight + 86) }
    if peek != nil { return CGSize(width: 440, height: notchHeight + 58) }
    return CGSize(width: notchWidth + 110, height: notchHeight)
  }
}

final class IslandPanel: NSPanel {
  override var canBecomeKey: Bool { true }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
  var panel: IslandPanel!
  let store = Store()
  var model: WindowModel!
  var hoverTimer: Timer?
  var lastPower: Bool?
  var stickyUntil = Date.distantPast

  func applicationDidFinishLaunching(_ n: Notification) {
    let screen = NSScreen.screens.first { $0.safeAreaInsets.top > 0 } ?? NSScreen.main!
    let notchH = screen.safeAreaInsets.top > 0 ? screen.safeAreaInsets.top : 26
    var notchW: CGFloat = 190
    if let l = screen.auxiliaryTopLeftArea, let r = screen.auxiliaryTopRightArea { notchW = screen.frame.width - l.width - r.width }
    model = WindowModel(notchWidth: notchW, notchHeight: notchH)

    let w: CGFloat = 640, h: CGFloat = 240
    let frame = NSRect(x: screen.frame.midX - w / 2, y: screen.frame.maxY - h, width: w, height: h)
    panel = IslandPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.level = .statusBar + 1
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = false
    panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
    panel.ignoresMouseEvents = true
    let host = NSHostingView(rootView: IslandView(store: store, model: model))
    host.frame = NSRect(origin: .zero, size: frame.size)
    panel.contentView = host
    panel.orderFrontRegardless()

    store.onNewPrompt = { [weak self] in self?.setExpanded(true, sticky: 20); NSSound(named: "Glass")?.play() }
    store.onNote = { [weak self] n in self?.showNote(n) }

    // two-finger swipe left/right on the island switches panes
    NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [weak self] e in self?.handleScroll(e); return e }

    // hover: expand when the mouse reaches the island
    hoverTimer = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] _ in self?.checkHover() }

    // the extras nobody needs: charging + wake
    let loop = IOPSNotificationCreateRunLoopSource({ _ in
      DispatchQueue.main.async { (NSApp.delegate as? AppDelegate)?.powerChanged() }
    }, nil).takeRetainedValue()
    CFRunLoopAddSource(CFRunLoopGetMain(), loop, .defaultMode)
    powerChanged()
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) { [weak self] _ in
      self?.store.show("Welcome back", .white, seconds: 2)
    }
  }

  var swipeAcc: CGFloat = 0
  var swipeFired = false
  func handleScroll(_ e: NSEvent) {
    guard model.expanded, e.hasPreciseScrollingDeltas else { return }
    if e.phase == .began || e.phase == .mayBegin { swipeAcc = 0; swipeFired = false }
    if !e.momentumPhase.isEmpty || swipeFired { return }
    // over a sideways card row the swipe scrolls the cards; the top and bottom bars still switch panes
    if model.paneScrolls {
      let r = islandRect(), y = NSEvent.mouseLocation.y
      if y < r.maxY - model.notchHeight && y > r.minY + 36 { return }
    }
    // follow the fingers whatever the natural-scrolling setting is
    let dx = e.isDirectionInvertedFromDevice ? e.scrollingDeltaX : -e.scrollingDeltaX
    if abs(e.scrollingDeltaX) < abs(e.scrollingDeltaY) { return }
    swipeAcc += dx
    if abs(swipeAcc) > 45 {
      swipeFired = true
      model.swipe.send(swipeAcc < 0 ? 1 : -1) // fingers left: next pane
    }
  }

  var noteTimer: Timer?
  func showNote(_ n: Note) {
    NSSound(named: "Pop")?.play()
    withAnimation(.spring(response: 0.42, dampingFraction: 0.72)) { model.peek = n }
    noteTimer?.invalidate()
    noteTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: false) { [weak self] _ in
      withAnimation(.easeOut(duration: 0.35)) { self?.model.peek = nil }
    }
  }

  // A file drag is happening when the mouse is down and the drag pasteboard changed since it went down.
  var dragCountAtMouseDown = NSPasteboard(name: .drag).changeCount
  var mouseWasDown = false
  func isDraggingFile() -> Bool {
    let down = NSEvent.pressedMouseButtons & 1 == 1
    let pb = NSPasteboard(name: .drag)
    if down && !mouseWasDown { dragCountAtMouseDown = pb.changeCount }
    mouseWasDown = down
    guard down, pb.changeCount != dragCountAtMouseDown else { return false }
    return pb.types?.contains(.fileURL) == true
  }

  func powerChanged() {
    guard let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),
          let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef],
          let first = list.first,
          let d = IOPSGetPowerSourceDescription(info, first)?.takeUnretainedValue() as? [String: Any] else { return }
    let ac = (d[kIOPSPowerSourceStateKey] as? String) == kIOPSACPowerValue
    let pct = d[kIOPSCurrentCapacityKey] as? Int ?? 0
    if let last = lastPower, last != ac { store.show(ac ? "Charging · \(pct)%" : "On battery · \(pct)%", ac ? .green : .yellow, seconds: 3) }
    lastPower = ac
  }

  func islandRect() -> NSRect {
    let s = model.size
    let f = panel.frame
    return NSRect(x: f.midX - s.width / 2, y: f.maxY - s.height, width: s.width, height: s.height)
  }

  func checkHover() {
    let m = NSEvent.mouseLocation
    let inside = islandRect().insetBy(dx: -4, dy: -4).contains(m)
    let hasPrompt = !(store.snap?.prompts ?? []).isEmpty
    // while dragging a file near the top of the screen, open a drop zone
    let dragging = isDraggingFile() && !draggingFromShelf
    let nearTop = m.y > panel.frame.maxY - 160 && abs(m.x - panel.frame.midX) < 360
    let wantDrop = dragging && nearTop && !model.expanded
    if wantDrop != model.dragging { withAnimation(.spring(response: 0.35, dampingFraction: 0.75)) { model.dragging = wantDrop } }
    if model.dragging { panel.ignoresMouseEvents = false; return }
    if inside && !model.expanded { setExpanded(true) }
    else if !inside && model.expanded && Date() > stickyUntil && !hasPrompt { setExpanded(false) }
    panel.ignoresMouseEvents = !inside
  }

  func setExpanded(_ e: Bool, sticky: Double = 0) {
    if sticky > 0 { stickyUntil = Date().addingTimeInterval(sticky) }
    withAnimation(.spring(response: 0.38, dampingFraction: 0.78)) { model.expanded = e }
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
