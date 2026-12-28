// Claude Code sessions (from hooks) and ChatGPT/Codex threads (read-only, from ~/.codex logs).
const fs = require('fs');
const os = require('os');
const path = require('path');

// ---------- Claude Code ----------
const claude = new Map(); // session_id -> { id, project, cwd, status, updated, lastMessage }

function lastAssistantText(transcript) {
  try {
    const st = fs.statSync(transcript);
    const fd = fs.openSync(transcript, 'r');
    const len = Math.min(st.size, 400000);
    const b = Buffer.alloc(len);
    fs.readSync(fd, b, 0, len, st.size - len);
    fs.closeSync(fd);
    const lines = b.toString('utf8').split('\n').reverse();
    for (const l of lines) {
      try {
        const o = JSON.parse(l);
        if (o.type === 'assistant' && o.message && Array.isArray(o.message.content)) {
          const t = o.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
          if (t) return t.slice(0, 600);
        }
      } catch {}
    }
  } catch {}
  return '';
}

function claudeEvent(input) {
  const id = input.session_id || 'unknown';
  const s = claude.get(id) || { id, cwd: input.cwd, project: input.cwd ? path.basename(input.cwd) : 'Claude', status: 'idle' };
  s.cwd = input.cwd || s.cwd;
  s.project = s.cwd ? path.basename(s.cwd) : s.project;
  s.updated = Date.now();
  const ev = input.hook_event_name;
  if (ev === 'UserPromptSubmit') { s.status = 'working'; s.prompt = String(input.prompt || '').slice(0, 200); }
  else if (ev === 'PermissionRequest') s.status = 'waiting';
  else if (ev === 'Stop') { s.status = 'done'; s.lastMessage = input.last_assistant_message || (input.transcript_path ? lastAssistantText(input.transcript_path) : ''); }
  else if (ev === 'Notification') s.status = 'waiting';
  claude.set(id, s);
  return s;
}
function claudeResolved(id) { const s = claude.get(id); if (s && s.status === 'waiting') s.status = 'working'; }
function claudeList() {
  const cutoff = Date.now() - 12 * 3600 * 1000;
  return [...claude.values()].filter((s) => s.updated > cutoff).sort((a, b) => b.updated - a.updated);
}

// ---------- Codex (ChatGPT app) ----------
const CODEX = path.join(os.homedir(), '.codex');
const files = new Map();   // path -> { offset, threadId }
const threads = new Map(); // threadId -> { id, name, status, updated, lastMessage }
let rateLimits = null;
let onDone = () => {};

function threadNames() {
  const names = {};
  try {
    for (const l of fs.readFileSync(path.join(CODEX, 'session_index.jsonl'), 'utf8').split('\n')) {
      try { const o = JSON.parse(l); if (o.id) names[o.id] = o.thread_name; } catch {}
    }
  } catch {}
  return names;
}

function recentFiles() {
  const out = [];
  for (let d = 0; d < 4; d++) {
    const t = new Date(Date.now() - d * 86400000);
    const dir = path.join(CODEX, 'sessions', String(t.getFullYear()), String(t.getMonth() + 1).padStart(2, '0'), String(t.getDate()).padStart(2, '0'));
    try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.jsonl')) out.push(path.join(dir, f)); } catch {}
  }
  return out;
}

function scanCodex(initial = false) {
  const names = threadNames();
  for (const f of recentFiles()) {
    let st; try { st = fs.statSync(f); } catch { continue; }
    let rec = files.get(f);
    if (!rec) {
      const m = path.basename(f).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/);
      rec = { offset: 0, threadId: m ? m[1] : f, fresh: initial };
      files.set(f, rec);
    }
    if (st.size <= rec.offset) continue;
    const fd = fs.openSync(f, 'r');
    const b = Buffer.alloc(st.size - rec.offset);
    fs.readSync(fd, b, 0, b.length, rec.offset);
    fs.closeSync(fd);
    const text = b.toString('utf8');
    const lastNl = text.lastIndexOf('\n');
    if (lastNl < 0) continue;
    rec.offset += Buffer.byteLength(text.slice(0, lastNl + 1));
    const th = threads.get(rec.threadId) || { id: rec.threadId, status: 'idle', updated: st.mtimeMs };
    th.name = names[rec.threadId] || th.name || 'Codex thread';
    for (const line of text.slice(0, lastNl).split('\n')) {
      let o; try { o = JSON.parse(line); } catch { continue; }
      const p = o.payload || {};
      const ts = o.timestamp ? Date.parse(o.timestamp) : st.mtimeMs;
      if (o.type === 'event_msg' && p.type === 'task_started') { th.status = 'working'; th.updated = ts; }
      else if (o.type === 'event_msg' && p.type === 'task_complete') {
        th.status = 'done'; th.updated = ts; th.lastMessage = String(p.last_agent_message || '').slice(0, 600);
        if (!rec.fresh) onDone(th);
      } else if (o.type === 'event_msg' && p.type === 'token_count' && p.rate_limits) rateLimits = p.rate_limits;
      else if (o.type === 'event_msg' && /approval_request/.test(p.type || '')) { th.status = 'waiting'; th.updated = ts; }
    }
    rec.fresh = false;
    threads.set(rec.threadId, th);
  }
}

function codexList() {
  const cutoff = Date.now() - 4 * 86400 * 1000;
  return {
    threads: [...threads.values()].filter((t) => t.updated > cutoff).sort((a, b) => b.updated - a.updated).slice(0, 12),
    rateLimits,
  };
}

function startCodexWatch(cb) {
  onDone = cb;
  if (!fs.existsSync(CODEX)) return;
  scanCodex(true);
  setInterval(() => { try { scanCodex(false); } catch (e) { console.error('codex scan:', e.message); } }, 3000);
}

module.exports = { claudeEvent, claudeResolved, claudeList, startCodexWatch, codexList };
