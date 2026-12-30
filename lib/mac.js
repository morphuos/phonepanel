// System stats, clipboard, file shelf, screen mirror, screen recording, apps, calendar, built-in shortcuts.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, exec } = require('child_process');
const { run, out, osa, helper, HELPER } = require('./util');

// ---------- stats ----------
let lastCpu = os.cpus();
function cpuPercent() {
  const now = os.cpus();
  let idle = 0, total = 0;
  now.forEach((c, i) => {
    const p = lastCpu[i] || c;
    for (const k of Object.keys(c.times)) total += c.times[k] - p.times[k];
    idle += c.times.idle - p.times.idle;
  });
  lastCpu = now;
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0;
}
async function memory() {
  const o = await out('vm_stat', []);
  const page = Number((o.match(/page size of (\d+)/) || [])[1] || 16384);
  const get = (k) => Number((o.match(new RegExp(k + ':\\s+(\\d+)')) || [])[1] || 0);
  const used = (get('Pages active') + get('Pages wired down') + get('Pages occupied by compressor')) * page;
  return { used, total: os.totalmem(), percent: Math.round((used / os.totalmem()) * 100) };
}
async function battery() {
  const o = await out('pmset', ['-g', 'batt']);
  const m = o.match(/(\d+)%;\s*([^;]+);\s*([^\s]+)?/);
  if (!m) return null;
  return { percent: Number(m[1]), state: m[2].trim(), remaining: m[3] && !m[3].startsWith('(') ? m[3] : null, ac: o.includes("'AC Power'") };
}
function disk() {
  try {
    const s = fs.statfsSync('/System/Volumes/Data');
    const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
    return { used: total - free, total, percent: Math.round(((total - free) / total) * 100) };
  } catch { return null; }
}
let lastNet = null;
async function network() {
  const o = await out('netstat', ['-ib', '-I', 'en0']);
  const line = o.split('\n').find((l) => l.includes('<Link#'));
  if (!line) return null;
  const c = line.trim().split(/\s+/);
  const ib = Number(c[6]), ob = Number(c[9]), t = Date.now();
  let r = { down: 0, up: 0 };
  if (lastNet) { const dt = (t - lastNet.t) / 1000; r = { down: Math.max(0, (ib - lastNet.ib) / dt), up: Math.max(0, (ob - lastNet.ob) / dt) }; }
  lastNet = { ib, ob, t };
  return r;
}
async function topApps() {
  const o = await out('ps', ['-Aceo', 'pcpu,comm', '-r']);
  return o.split('\n').slice(1, 6).map((l) => { const m = l.trim().match(/^([\d.]+)\s+(.*)$/); return m ? { cpu: Number(m[1]), name: m[2] } : null; }).filter(Boolean);
}
async function stats() {
  const [mem, batt, net, top, claudeN] = await Promise.all([memory(), battery(), network(), topApps(), out('pgrep', ['-x', 'claude'])]);
  return { cpu: cpuPercent(), mem, batt, disk: disk(), net, top, claude: claudeN.split('\n').filter(Boolean).length, uptime: os.uptime(), host: os.hostname().replace(/\.local$/, '') };
}

// ---------- calendar ----------
let cal = { events: [], error: null, updated: 0 };
async function refreshCalendar() {
  const r = await helper(['events', '7'], 15000);
  if (!r) cal = { ...cal, error: 'helper-failed' };
  else if (r.error) cal = { events: [], error: r.error, updated: Date.now() };
  else cal = { events: r.events, error: null, calendars: r.calendars, updated: Date.now() };
  return cal;
}

// ---------- clipboard history (in memory only; password-manager copies are skipped) ----------
const clips = [];
let lastChange = -1;
async function pollClipboard() {
  const r = await helper(['clipboard'], 3000);
  if (!r || r.changeCount === lastChange) return false;
  lastChange = r.changeCount;
  if (r.concealed || !r.text || !r.text.trim()) return false;
  const i = clips.findIndex((c) => c.text === r.text);
  if (i >= 0) clips.splice(i, 1);
  clips.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: r.text, at: Date.now() });
  clips.length = Math.min(clips.length, 50);
  return true;
}
function setClipboard(text) {
  return new Promise((resolve) => {
    const p = spawn('pbcopy', [], { env: { ...process.env, LANG: 'en_US.UTF-8' } });
    p.on('close', resolve);
    p.stdin.end(text);
  });
}

// ---------- file shelf ----------
const SHELF = path.join(os.homedir(), 'Downloads', 'PhonePanel');
fs.mkdirSync(SHELF, { recursive: true });
function shelfList() {
  try {
    return fs.readdirSync(SHELF).filter((f) => !f.startsWith('.')).map((f) => {
      const st = fs.statSync(path.join(SHELF, f));
      return { name: f, size: st.size, at: st.mtimeMs };
    }).sort((a, b) => b.at - a.at).slice(0, 60);
  } catch { return []; }
}
function safeName(n) { return path.basename(String(n || 'file')).replace(/[/\\:]/g, '_').slice(0, 180) || 'file'; }
function uniquePath(name) {
  let p = path.join(SHELF, name);
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(SHELF, `${base} ${i}${ext}`);
  return p;
}
const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '.');

// ---------- screen recording ----------
let recorder = null;
function recordingState() { return recorder ? { on: true, since: recorder.since, file: path.basename(recorder.file) } : { on: false }; }
function toggleRecording() {
  if (recorder) { recorder.proc.kill('SIGINT'); return; }
  const file = uniquePath(`Recording ${stamp()}.mov`);
  const proc = spawn('screencapture', ['-v', '-C', '-k', file], { stdio: 'ignore' });
  recorder = { proc, file, since: Date.now() };
  proc.on('close', () => { recorder = null; module.exports.onChange && module.exports.onChange('recording'); });
}

// ---------- screen mirror (one shared helper process, MJPEG to every viewer) ----------
const viewers = new Set();
let streamer = null;
let lastFrame = null;
function addViewer(res) {
  viewers.add(res);
  if (lastFrame) writeFrame(res, lastFrame);
  if (!streamer) startStream();
  res.on('close', () => { viewers.delete(res); if (!viewers.size && streamer) { streamer.kill(); streamer = null; } });
}
function writeFrame(res, jpg) {
  res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`);
  res.write(jpg);
  res.write('\r\n');
}
let streamError = null;
function startStream() {
  streamError = null;
  const p = spawn(HELPER, ['stream', '5', '1400']);
  streamer = p;
  let buf = Buffer.alloc(0);
  p.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 4) {
      const len = buf.readUInt32BE(0);
      if (buf.length < 4 + len) break;
      const jpg = buf.subarray(4, 4 + len);
      buf = buf.subarray(4 + len);
      lastFrame = Buffer.from(jpg);
      for (const v of viewers) writeFrame(v, lastFrame);
    }
  });
  p.stderr.on('data', (d) => { streamError = String(d); });
  p.on('close', () => { if (streamer === p) streamer = null; for (const v of viewers) v.end(); });
}
let screenSize = null;
async function remote(input) {
  if (!screenSize) screenSize = await helper(['screensize']);
  const s = screenSize || { width: 1512, height: 982 };
  if (input.type === 'click') return helper(['click', String(input.x * s.width), String(input.y * s.height)]);
  if (input.type === 'scroll') return helper(['scroll', String(Math.round(input.dy))]);
  if (input.type === 'text') return helper(['type', String(input.text || '').slice(0, 2000)]);
  if (input.type === 'key') return helper(['key', String(input.key)]);
}

// ---------- apps: remember what was just quit so it can come back ----------
let running = new Set();
const quitApps = [];
async function pollApps() {
  const r = await osa('tell application "System Events" to get name of every application process whose background only is false');
  if (!r.ok) return false;
  const now = new Set(r.out.trim().split(/,\s*/).filter(Boolean));
  let changed = false;
  if (running.size) {
    for (const a of running) if (!now.has(a) && !['PhonePanel Island', 'osascript'].includes(a)) {
      const i = quitApps.indexOf(a); if (i >= 0) quitApps.splice(i, 1);
      quitApps.unshift(a); changed = true;
    }
    for (const a of now) { const i = quitApps.indexOf(a); if (i >= 0) { quitApps.splice(i, 1); changed = true; } }
  }
  quitApps.length = Math.min(quitApps.length, 6);
  running = now;
  return changed;
}

// Move a file dropped on the island into the shelf under its own name.
// If the shelf already has a different file with that name, the old one goes to the Trash.
async function moveToShelf(src) {
  src = path.resolve(src);
  if (!fs.existsSync(src) || path.dirname(src) === SHELF) return false;
  const dest = path.join(SHELF, path.basename(src));
  if (fs.existsSync(dest)) await run('osascript', ['-e', `tell application "Finder" to delete (POSIX file ${JSON.stringify(dest)})`]);
  if (fs.existsSync(dest)) return false; // could not clear the name: leave the file where it is
  try { fs.renameSync(src, dest); }
  catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(src, dest, { recursive: true }); // another disk: copy, then remove the original
    fs.rmSync(src, { recursive: true, force: true });
  }
  return true;
}

// ---------- running apps (for quit / force quit from the phone) ----------
const ICONS = path.join(os.homedir(), 'Library', 'Caches', 'PhonePanel', 'icons');
fs.mkdirSync(ICONS, { recursive: true });
async function runningApps() {
  const list = await helper(['apps', ICONS], 5000);
  if (!Array.isArray(list)) return [];
  const rss = {};
  if (list.length) {
    const ps = await out('ps', ['-o', 'pid=,rss=', '-p', list.map((a) => a.pid).join(',')]);
    for (const line of ps.trim().split('\n')) { const [pid, kb] = line.trim().split(/\s+/); rss[pid] = Number(kb) * 1024; }
  }
  return list
    .filter((a) => a.name !== 'PhonePanel Island')
    .map((a) => ({ ...a, memory: rss[a.pid] || 0, icon: a.icon ? path.basename(a.icon) : null }))
    .sort((a, b) => b.memory - a.memory);
}
async function appAction(pid, action) {
  if (!pid || !['quit', 'force', 'hide', 'focus'].includes(action)) return { ok: false };
  return helper(['app', String(pid), action], 5000);
}

// ---------- built-in shortcuts ----------
let caffeinate = null;
async function darkMode() { return (await osa('tell application "System Events" to tell appearance preferences to get dark mode')).out.trim() === 'true'; }

const BUILTINS = [
  { id: 'screenshot', label: 'Screenshot', icon: 'camera' },
  { id: 'screenshot-area', label: 'Screenshot area', icon: 'crop' },
  { id: 'record', label: 'Record screen', icon: 'record' },
  { id: 'reopen', label: 'Reopen last app', icon: 'undo' },
  { id: 'lock', label: 'Lock screen', icon: 'lock' },
  { id: 'display-off', label: 'Display off', icon: 'moon' },
  { id: 'caffeinate', label: 'Keep awake', icon: 'coffee' },
  { id: 'darkmode', label: 'Dark mode', icon: 'contrast' },
  { id: 'mute', label: 'Mute', icon: 'mute' },
  { id: 'mission', label: 'Mission Control', icon: 'grid' },
  { id: 'desktop', label: 'Show desktop', icon: 'desktop' },
  { id: 'hide-others', label: 'Hide other apps', icon: 'eye' },
  { id: 'claude', label: 'Claude', icon: 'spark' },
  { id: 'chatgpt', label: 'ChatGPT', icon: 'chat' },
  { id: 'terminal', label: 'Terminal', icon: 'terminal' },
  { id: 'downloads', label: 'Downloads', icon: 'folder' },
];

async function builtinState() {
  return { caffeinate: !!caffeinate, recording: recordingState(), darkmode: await darkMode(), lastQuit: quitApps[0] || null };
}

async function runBuiltin(id) {
  switch (id) {
    case 'screenshot': { const f = uniquePath(`Screenshot ${stamp()}.png`); await run('screencapture', ['-x', f]); return { file: path.basename(f) }; }
    case 'screenshot-area': { const f = uniquePath(`Screenshot ${stamp()}.png`); await run('screencapture', ['-i', f], 120000); return { file: path.basename(f) }; }
    case 'record': toggleRecording(); return {};
    case 'reopen': if (quitApps[0]) await run('open', ['-a', quitApps.shift()]); return {};
    case 'lock': return osa('tell application "System Events" to keystroke "q" using {control down, command down}');
    case 'display-off': return run('pmset', ['displaysleepnow']);
    case 'caffeinate':
      if (caffeinate) { caffeinate.kill(); caffeinate = null; }
      else { caffeinate = spawn('caffeinate', ['-di'], { stdio: 'ignore' }); caffeinate.on('close', () => { caffeinate = null; }); }
      return {};
    case 'darkmode': return osa('tell application "System Events" to tell appearance preferences to set dark mode to not dark mode');
    case 'mute': return osa('set volume output muted (not (output muted of (get volume settings)))');
    case 'mission': return run('open', ['-a', 'Mission Control']);
    case 'desktop': return osa('tell application "System Events" to key code 103');
    case 'hide-others': return osa('tell application "System Events" to set visible of every process whose visible is true and frontmost is false to false');
    case 'claude': return run('open', ['-a', 'Claude']);
    case 'chatgpt': return run('open', ['-a', 'ChatGPT']);
    case 'terminal': return run('open', ['-a', 'Terminal']);
    case 'downloads': return run('open', [path.join(os.homedir(), 'Downloads')]);
  }
}

// macOS Shortcuts app: list them so they show up as buttons too
let userShortcuts = [];
async function refreshUserShortcuts() {
  const o = await out('shortcuts', ['list'], 10000);
  userShortcuts = o.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 40);
}
function runUserShortcut(name) {
  if (!userShortcuts.includes(name)) return;
  exec(`shortcuts run ${JSON.stringify(name)}`, { timeout: 120000 });
}

module.exports = {
  stats, refreshCalendar, getCalendar: () => cal,
  pollClipboard, clips, setClipboard,
  SHELF, shelfList, safeName, uniquePath, moveToShelf, runningApps, appAction, ICONS,
  addViewer, remote, streamErrorText: () => streamError,
  pollApps, quitApps, BUILTINS, builtinState, runBuiltin, recordingState,
  refreshUserShortcuts, getUserShortcuts: () => userShortcuts, runUserShortcut,
  onChange: null,
};
