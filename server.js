// PhonePanel: turns an old phone into a control panel for this Mac. No dependencies: `node server.js`.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { exec, execFile } = require('child_process');

const mac = require('./lib/mac');
const media = require('./lib/media');
const mail = require('./lib/mail');
const agents = require('./lib/agents');
const { run } = require('./lib/util');

const DIR = __dirname;
const CONFIG_PATH = path.join(DIR, 'config.json');

// ---------- config ----------
const OLD_DEFAULT_IDS = 'lock,claude,terminal,finder,shot,mute,desktop,downloads';
function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch {}
  const before = JSON.stringify(cfg);
  cfg.port = cfg.port || 8790;
  if (process.env.PORT) Object.defineProperty(cfg, 'portOverride', { value: Number(process.env.PORT) });
  cfg.token = cfg.token || crypto.randomBytes(12).toString('hex');
  cfg.hookWaitSeconds = cfg.hookWaitSeconds || 120;
  // custom shell-command buttons (the built-in ones live in lib/mac.js)
  if (!Array.isArray(cfg.shortcuts) || cfg.shortcuts.map((s) => s.id).join(',') === OLD_DEFAULT_IDS) {
    cfg.shortcuts = [{ id: 'spotify', label: 'Spotify', cmd: 'open -a Spotify' }];
  }
  if (!cfg.mail) {
    cfg.mail = {
      _help: 'Gmail: turn on 2-Step Verification, make an app password at myaccount.google.com/apppasswords, put it below. Filters use Gmail search syntax.',
      user: '', appPassword: '',
      filters: [{ name: 'Important', query: 'is:unread is:important in:inbox' }, { name: 'Unread', query: 'is:unread in:inbox' }],
    };
  }
  if (JSON.stringify(cfg) !== before) fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  return cfg;
}
const config = loadConfig();

function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  return out;
}

// ---------- live state + push ----------
const clients = new Set();
const lastSent = {};
function broadcast(event, data, force = false) {
  const s = JSON.stringify(data);
  if (!force && lastSent[event] === s) return;
  lastSent[event] = s;
  const msg = `event: ${event}\ndata: ${s}\n\n`;
  for (const res of clients) res.write(msg);
}
let lastStateHit = 0; // the Mac island app polls /api/state
const watching = () => clients.size > 0 || Date.now() - lastStateHit < 6000;

const activity = [];
function pushActivity(kind, text, project, source = 'claude') {
  activity.unshift({ kind, text, project: project || '', source, at: Date.now() });
  activity.length = Math.min(activity.length, 40);
  broadcast('activity', activity);
}

// ---------- Claude permission prompts ----------
const pending = new Map();
function describe(input) {
  const ti = input.tool_input || {};
  const detail = ti.command || ti.file_path || ti.url || ti.pattern || ti.query || JSON.stringify(ti).slice(0, 500);
  return {
    tool: input.tool_name || 'Tool', detail: String(detail), description: ti.description || '',
    cwd: input.cwd || '', project: input.cwd ? path.basename(input.cwd) : '', session: input.session_id || '',
    canAlways: Array.isArray(input.permission_suggestions) && input.permission_suggestions.length > 0,
  };
}
const pendingList = () => [...pending.values()].map((p) => ({ id: p.id, created: p.created, ...p.info }));

// ---------- snapshot ----------
let cache = { stats: null, media: null, volume: null, builtins: null };
function snapshot() {
  return {
    host: os.hostname().replace(/\.local$/, ''),
    stats: cache.stats, media: cache.media, volume: cache.volume,
    prompts: pendingList(), activity, claude: agents.claudeList(), codex: agents.codexList(),
    calendar: mac.getCalendar(), mail: mail.get(), clips: mac.clips.slice(0, 30), files: mac.shelfList(),
    builtins: mac.BUILTINS, builtinState: cache.builtins, quitApps: mac.quitApps, running: cache.running || [],
    custom: config.shortcuts.map(({ id, label }) => ({ id, label })), userShortcuts: mac.getUserShortcuts(),
  };
}
function pushAll(force = false) {
  const s = snapshot();
  for (const k of Object.keys(s)) broadcast(k, s[k], force);
}

// ---------- pollers ----------
function every(ms, fn, onlyWhenWatching = true) {
  let busy = false;
  const go = async () => {
    if (busy || (onlyWhenWatching && !watching())) return;
    busy = true;
    try { await fn(); } catch (e) { console.error(e.message); }
    busy = false;
  };
  setInterval(go, ms);
  go();
  return go;
}
const tickStats = every(2000, async () => { cache.stats = await mac.stats(); broadcast('stats', cache.stats); });
const tickMedia = every(1500, async () => {
  const [m, v] = await Promise.all([media.status(), media.volume()]);
  cache.media = m; cache.volume = v;
  broadcast('media', m); broadcast('volume', v);
});
const tickRunning = every(3000, async () => { cache.running = await mac.runningApps(); broadcast('running', cache.running); });
const tickBuiltins = every(3000, async () => { cache.builtins = await mac.builtinState(); broadcast('builtinState', cache.builtins); });
every(1500, async () => { if (await mac.pollClipboard()) broadcast('clips', mac.clips.slice(0, 30)); }, false);
every(4000, async () => { if (await mac.pollApps()) broadcast('quitApps', mac.quitApps); }, false);
every(3 * 60000, async () => { broadcast('calendar', await mac.refreshCalendar()); }, false);
every(2 * 60000, async () => { broadcast('mail', await mail.refresh(config)); }, false);
every(10 * 60000, async () => { await mac.refreshUserShortcuts(); broadcast('userShortcuts', mac.getUserShortcuts()); }, false);
setInterval(() => broadcast('files', mac.shelfList()), 4000);
mac.onChange = () => tickBuiltins();
agents.startCodexWatch((th) => { pushActivity('done', th.lastMessage ? th.lastMessage.slice(0, 120) : 'Finished', th.name, 'codex'); broadcast('codex', agents.codexList()); });
setInterval(() => broadcast('codex', agents.codexList()), 3000);

// ---------- HTTP ----------
function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}
function authed(req, url) {
  if (url.searchParams.get('t') === config.token || req.headers['x-token'] === config.token) return true;
  return (req.headers.cookie || '').split(';').some((c) => c.trim() === `pp=${config.token}`);
}
function trustedLocal(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) return false;
  const o = req.headers.origin;
  if (!o) return req.headers['sec-fetch-site'] !== 'cross-site' && req.headers['sec-fetch-site'] !== 'same-site';
  if (o.startsWith('chrome-extension://')) return true;
  try { return ['127.0.0.1', 'localhost'].includes(new URL(o).hostname); } catch { return false; }
}
function readBody(req, limit = 1e6) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > limit) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj ?? {})); }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.mov': 'video/quicktime', '.mp4': 'video/mp4', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8' };
const openUrl = (u) => /^https?:\/\//.test(u) && run('open', [u]);

const routes = {
  'POST /api/decide': async (req, res) => {
    const { id, decision } = await readBody(req);
    const e = pending.get(id);
    if (!e || !['allow', 'deny', 'always', 'skip'].includes(decision)) return json(res, 404, { error: 'not found' });
    e.resolve(decision === 'skip' ? null : decision);
    json(res, 200, { ok: true });
  },
  'POST /api/media': async (req, res) => {
    const { source, action, value } = await readBody(req);
    await media.action(source || (cache.media && cache.media.active && cache.media.active.source), action, value);
    setTimeout(tickMedia, 250);
    json(res, 200, { ok: true });
  },
  // Watch on phone: pause YouTube on the Mac and give the phone the video + time
  'POST /api/media/handoff': async (req, res) => {
    const yt = await media.youtube();
    if (!yt) return json(res, 404, { error: 'No YouTube video open in Chrome' });
    await media.action('youtube', 'pause');
    json(res, 200, { videoId: yt.videoId, time: yt.position, title: yt.title });
  },
  'POST /api/shortcut': async (req, res) => {
    const { id, shortcut } = await readBody(req);
    if (shortcut) { mac.runUserShortcut(shortcut); return json(res, 200, { ok: true }); }
    if (mac.BUILTINS.some((b) => b.id === id)) {
      const r = await mac.runBuiltin(id);
      setTimeout(tickBuiltins, 300);
      broadcast('files', mac.shelfList());
      return json(res, 200, { ok: true, ...(r && r.file ? { file: r.file } : {}) });
    }
    const sc = config.shortcuts.find((s) => s.id === id);
    if (!sc) return json(res, 404, { error: 'unknown shortcut' });
    exec(sc.cmd, { timeout: 15000, shell: '/bin/zsh' }, (err) => err && console.error(`shortcut ${id}:`, err.message));
    json(res, 200, { ok: true });
  },
  'POST /api/clipboard': async (req, res) => {
    const { text, id } = await readBody(req);
    const t = id ? (mac.clips.find((c) => c.id === id) || {}).text : text;
    if (typeof t !== 'string') return json(res, 400, { error: 'nothing to copy' });
    await mac.setClipboard(t);
    json(res, 200, { ok: true });
  },
  'POST /api/open': async (req, res) => { const { url } = await readBody(req); openUrl(url); json(res, 200, { ok: true }); },
  'POST /api/ask': async (req, res) => {
    const { target, text } = await readBody(req);
    const q = encodeURIComponent(String(text || '').slice(0, 4000));
    openUrl(target === 'claude' ? `https://claude.ai/new?q=${q}` : `https://chatgpt.com/?q=${q}`);
    json(res, 200, { ok: true });
  },
  'POST /api/upload': async (req, res, url) => {
    const file = mac.uniquePath(mac.safeName(url.searchParams.get('name')));
    const ws = fs.createWriteStream(file);
    req.pipe(ws);
    ws.on('finish', () => { broadcast('files', mac.shelfList()); json(res, 200, { ok: true, name: path.basename(file) }); });
    ws.on('error', (e) => json(res, 500, { error: e.message }));
  },
  'POST /api/files/reveal': async (req, res) => { const { name } = await readBody(req); run('open', ['-R', path.join(mac.SHELF, mac.safeName(name))]); json(res, 200, { ok: true }); },
  'POST /api/files/open': async (req, res) => { const { name } = await readBody(req); run('open', [path.join(mac.SHELF, mac.safeName(name))]); json(res, 200, { ok: true }); },
  'POST /api/files/trash': async (req, res) => {
    const { name } = await readBody(req);
    const p = path.join(mac.SHELF, mac.safeName(name));
    await run('osascript', ['-e', `tell application "Finder" to delete (POSIX file ${JSON.stringify(p)})`]);
    broadcast('files', mac.shelfList());
    json(res, 200, { ok: true });
  },
  // Add files the Mac island had dropped on it (local only)
  'POST /api/files/add': async (req, res) => {
    if (!isLocal(req)) return json(res, 403, {});
    const { paths } = await readBody(req);
    let moved = 0;
    for (const p of paths || []) { try { if (await mac.moveToShelf(p)) moved++; } catch (e) { console.error(e.message); } }
    broadcast('files', mac.shelfList());
    json(res, 200, { ok: true, moved });
  },
  'POST /api/remote': async (req, res) => { await mac.remote(await readBody(req)); json(res, 200, { ok: true }); },
  'POST /api/refresh': async (req, res) => {
    const { what } = await readBody(req);
    if (what === 'mail') broadcast('mail', await mail.refresh(config));
    if (what === 'calendar') broadcast('calendar', await mac.refreshCalendar());
    json(res, 200, { ok: true });
  },
  // From the PhonePanel Chrome extension: YouTube tab state in, queued commands out
  'POST /api/ext/youtube': async (req, res) => {
    if (!isLocal(req)) return json(res, 403, {});
    json(res, 200, { commands: media.extReport(await readBody(req)) });
  },
  'POST /api/apps': async (req, res) => {
    const { pid, action } = await readBody(req);
    const r = await mac.appAction(Number(pid), action);
    setTimeout(tickRunning, 600); setTimeout(tickRunning, 2500);
    json(res, 200, r || { ok: false });
  },
  'GET /api/screen/status': async (req, res) => json(res, 200, { error: mac.streamErrorText() }),
  'GET /api/state': async (req, res) => { lastStateHit = Date.now(); json(res, 200, snapshot()); },
  'GET /api/info': async (req, res) => json(res, 200, { urls: lanIPs().map((ip) => `http://${ip}:${config.port}/?t=${config.token}`) }),
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  // Claude Code hook (this Mac only)
  if (p === '/api/hook' && req.method === 'POST') {
    if (!isLocal(req) || req.headers['x-token'] !== config.token) return json(res, 403, { error: 'forbidden' });
    const input = await readBody(req, 5e6);
    const ev = input.hook_event_name;
    agents.claudeEvent(input);
    broadcast('claude', agents.claudeList());
    if (ev === 'PermissionRequest') {
      const id = crypto.randomBytes(6).toString('hex');
      const info = describe(input);
      const wait = Number(url.searchParams.get('wait')) || config.hookWaitSeconds;
      const decision = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), wait * 1000);
        pending.set(id, { id, info, created: Date.now(), suggestions: input.permission_suggestions, resolve: (d) => { clearTimeout(timer); resolve(d); } });
        broadcast('prompts', pendingList());
        res.on('close', () => { if (pending.has(id)) { clearTimeout(timer); resolve(null); } });
      });
      const entry = pending.get(id);
      pending.delete(id);
      agents.claudeResolved(input.session_id);
      broadcast('prompts', pendingList());
      broadcast('claude', agents.claudeList());
      if (decision) pushActivity(decision === 'deny' ? 'denied' : 'allowed', `${info.tool}: ${info.detail.slice(0, 80)}`, info.project);
      if (!res.writableEnded) json(res, 200, { decision, suggestions: decision === 'always' && entry ? entry.suggestions : undefined });
      return;
    }
    if (ev === 'Notification') pushActivity('notify', input.message || 'Claude needs you', input.cwd && path.basename(input.cwd));
    else if (ev === 'Stop') { const s = agents.claudeList().find((x) => x.id === input.session_id); pushActivity('done', (s && s.lastMessage ? s.lastMessage.slice(0, 120) : 'Finished'), input.cwd && path.basename(input.cwd)); }
    return json(res, 200, { ok: true });
  }

  // Without the token, only this Mac's own tools get in: not a web page in a browser here (cross-site
  // requests or DNS rebinding). The island and hook send no Origin; the extension's is chrome-extension://.
  if (isLocal(req) && !authed(req, url) && !trustedLocal(req)) return json(res, 403, { error: 'forbidden' });
  if (!isLocal(req) && !authed(req, url)) {
    res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Open the link the Mac printed (it has ?t=...).');
  }

  if (p === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    clients.add(res);
    const s = snapshot();
    for (const k of Object.keys(s)) res.write(`event: ${k}\ndata: ${JSON.stringify(s[k])}\n\n`);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => { clients.delete(res); clearInterval(ping); });
    tickStats(); tickMedia(); tickBuiltins(); tickRunning();
    return;
  }
  if (p === '/screen.mjpg') {
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame', 'Cache-Control': 'no-cache' });
    return mac.addViewer(res);
  }
  if (p.startsWith('/appicon/')) {
    const f = path.join(mac.ICONS, path.basename(decodeURIComponent(p.slice(9))));
    if (!f.endsWith('.png') || !fs.existsSync(f)) return json(res, 404, {});
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
    return fs.createReadStream(f).pipe(res);
  }
  if (p.startsWith('/files/')) {
    const f = path.join(mac.SHELF, mac.safeName(decodeURIComponent(p.slice(7))));
    if (!fs.existsSync(f)) return json(res, 404, {});
    const dl = url.searchParams.has('download');
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream',
      'Content-Length': fs.statSync(f).size,
      ...(dl ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(f))}` } : {}),
    });
    return fs.createReadStream(f).pipe(res);
  }
  const route = routes[`${req.method} ${p}`];
  if (route) return route(req, res, url);

  // static
  const rel = path.normalize(p === '/' ? '/index.html' : p).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(DIR, 'public', rel);
  if (!full.startsWith(path.join(DIR, 'public'))) return json(res, 404, {});
  fs.readFile(full, (err, data) => {
    if (err) return json(res, 404, { error: 'not found' });
    const headers = { 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
    if (url.searchParams.get('t') === config.token) headers['Set-Cookie'] = `pp=${config.token}; Path=/; Max-Age=31536000; SameSite=Lax`;
    res.writeHead(200, headers);
    res.end(data);
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nPort ${config.port} is already in use: PhonePanel is probably already running.`);
    console.error(`Stop it with:  lsof -ti tcp:${config.port} | xargs kill\n`);
    process.exit(1);
  }
  throw err;
});

server.listen(config.portOverride || config.port, '0.0.0.0', () => {
  console.log('\nPhonePanel is running.\n\nOpen this on your phone (same Wi-Fi):');
  for (const ip of lanIPs()) console.log(`  http://${ip}:${config.port}/?t=${config.token}`);
  const first = lanIPs()[0];
  if (first) execFile('qrencode', ['-t', 'ANSIUTF8', '-m', '2', `http://${first}:${config.port}/?t=${config.token}`], (err, out) => {
    console.log(err ? '\n(For a scannable QR code here, run: brew install qrencode)\n' : '\nOr scan this with the phone camera:\n' + out);
  });
});
