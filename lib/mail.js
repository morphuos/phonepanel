// Read-only mail over IMAP (made for Gmail with an app password). Nothing is ever changed or sent.
const tls = require('tls');

function decodeWords(s) {
  return String(s || '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g, (_, cs, enc, text) => {
    let bytes;
    if (enc.toUpperCase() === 'B') bytes = Buffer.from(text, 'base64');
    else bytes = Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    try { return new TextDecoder(cs.toLowerCase()).decode(bytes); } catch { return bytes.toString('utf8'); }
  });
}

function imap(cfg, commands) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect(cfg.port || 993, cfg.host, { servername: cfg.host });
    sock.setTimeout(20000, () => { sock.destroy(); reject(new Error('mail server timed out')); });
    let buf = '';
    let n = 0;
    let waiting = { tag: null, resolve: null, reject: null, greeting: true };
    const results = [];
    sock.setEncoding('latin1');
    sock.on('data', (d) => {
      buf += d;
      if (waiting.greeting) {
        if (/^\* (OK|PREAUTH)/m.test(buf)) { waiting.greeting = false; buf = ''; next(); }
        return;
      }
      const m = buf.match(new RegExp(`(^|\\r\\n)${waiting.tag} (OK|NO|BAD)([^\\r\\n]*)\\r\\n`));
      if (m) {
        const body = buf; buf = '';
        if (m[2] !== 'OK') { sock.destroy(); return reject(new Error(`mail server said ${m[2]}${m[3]}`)); }
        results.push(body);
        next();
      }
    });
    sock.on('error', reject);
    const queue = commands.slice();
    function next() {
      const c = queue.shift();
      if (c === undefined) { sock.end(); return resolve(results); }
      const cmd = typeof c === 'function' ? c(results) : c;
      waiting.tag = 'A' + (++n);
      sock.write(Buffer.from(`${waiting.tag} ${cmd}\r\n`, 'utf8'));
    }
  });
}

const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

async function fetchQuery(cfg, query, max) {
  const gmail = /gmail|googlemail/.test(cfg.host);
  const search = gmail ? `UID SEARCH X-GM-RAW ${q(query)}` : `UID SEARCH ${query}`;
  const res = await imap(cfg, [
    `LOGIN ${q(cfg.user)} ${q(cfg.appPassword)}`,
    `EXAMINE ${q(cfg.mailbox || (gmail ? '[Gmail]/All Mail' : 'INBOX'))}`,
    search,
    (r) => {
      const uids = ((r[2].match(/\* SEARCH([^\r\n]*)/) || [])[1] || '').trim().split(/\s+/).filter(Boolean).slice(-max);
      if (!uids.length) return 'NOOP';
      return `UID FETCH ${uids.join(',')} (UID FLAGS ${gmail ? 'X-GM-MSGID ' : ''}BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])`;
    },
  ]);
  const raw = res[3] || '';
  const items = [];
  for (const part of raw.split(/\r\n(?=\* \d+ FETCH)|^(?=\* \d+ FETCH)/)) {
    if (!/FETCH/.test(part)) continue;
    const uid = (part.match(/UID (\d+)/) || [])[1];
    const flags = (part.match(/FLAGS \(([^)]*)\)/) || [])[1] || '';
    const msgid = (part.match(/X-GM-MSGID (\d+)/) || [])[1];
    const headers = Buffer.from(part, 'latin1').toString('utf8').replace(/\r\n[ \t]+/g, ' ');
    const h = (k) => decodeWords((headers.match(new RegExp(`^${k}:\\s*(.*)$`, 'mi')) || [])[1] || '').trim();
    const from = h('From');
    items.push({
      uid, unread: !/\\Seen/.test(flags), subject: h('Subject') || '(no subject)',
      from: from.replace(/<[^>]+>/, '').replace(/"/g, '').trim() || from,
      date: h('Date') ? new Date(h('Date')).toISOString() : null,
      link: msgid ? `https://mail.google.com/mail/u/0/#all/${BigInt(msgid).toString(16)}` : null,
    });
  }
  return items.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

let state = { configured: false, groups: [], error: null, updated: null };

async function refresh(config) {
  const cfg = config.mail || {};
  if (!cfg.user || !cfg.appPassword) { state = { configured: false, groups: [], error: null, updated: null }; return state; }
  try {
    const groups = [];
    for (const g of cfg.filters || [{ name: 'Unread', query: 'is:unread in:inbox' }]) {
      groups.push({ name: g.name, items: await fetchQuery({ host: 'imap.gmail.com', ...cfg }, g.query, cfg.max || 15) });
    }
    state = { configured: true, groups, error: null, updated: Date.now() };
  } catch (e) {
    state = { ...state, configured: true, error: e.message };
  }
  return state;
}

module.exports = { refresh, get: () => state };
