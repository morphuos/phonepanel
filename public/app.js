const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtBytes = (b) => { if (b == null) return '–'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < 4) { b /= 1024; i++; } return (b < 10 && i ? b.toFixed(1) : Math.round(b)) + ' ' + u[i]; };
const fmtDur = (s) => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const hm = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ago = (t) => { const s = (Date.now() - t) / 1000; if (s < 60) return 'now'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h'; return Math.floor(s / 86400) + 'd'; };
const icon = (n) => `<svg><use href="#i-${n}"/></svg>`;
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then((r) => r.json()).catch(() => ({}));
const S = {}; // latest state from the Mac

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200); }
function buzz(ms = 25) { if (navigator.vibrate) navigator.vibrate(ms); }

// ---------- tabs ----------
const TABS = [
  ['home', 'Home', 'home'], ['media', 'Media', 'media'], ['calendar', 'Calendar', 'calendar'], ['mail', 'Mail', 'mail'],
  ['claude', 'Claude', 'spark'], ['chatgpt', 'ChatGPT', 'chat'], ['shortcuts', 'Actions', 'bolt'], ['apps', 'Apps', 'grid'],
  ['clipboard', 'Clipboard', 'clip'], ['files', 'Files', 'folder'], ['screen', 'Screen', 'screen'],
];
// one gradient per tab: [glow 1, glow 2, accent]
const THEME = {
  home: ['#5b3cf5', '#c23fd8', '#a78bfa'], media: ['#ff2e7e', '#ff8a3d', '#ff7aa8'], calendar: ['#00b4d8', '#3a5bff', '#5cd3ff'],
  mail: ['#2f6bff', '#00d1c1', '#6aa6ff'], claude: ['#ff8a2a', '#d9482b', '#ffb066'], chatgpt: ['#10a37f', '#0bd3a0', '#4be3b8'],
  shortcuts: ['#a43cff', '#ff3cac', '#d68bff'], apps: ['#ff416c', '#6a3cff', '#ff8fb1'], clipboard: ['#4b6cb7', '#8e9eab', '#9fb4ff'], files: ['#f7b733', '#fc4a1a', '#ffc86b'],
  screen: ['#1e3c72', '#2a5298', '#7fa8ff'],
};
const pages = $('pages');
const sections = [...document.querySelectorAll('#pages .tab')];
sections.forEach((s, i) => { s.dataset.index = i; });
$('bgs').innerHTML = TABS.map(([id]) => { const t = THEME[id]; return `<div class="bg" data-bg="${id}" style="--c1:${t[0]};--c2:${t[1]}"></div>`; }).join('');
const bgEls = [...document.querySelectorAll('#bgs .bg')];
$('dots').innerHTML = TABS.map(([id]) => `<i data-dot="${id}"></i>`).join('');
const tabIndex = (id) => TABS.findIndex((t) => t[0] === id);
let current = localStorage.getItem('tab') || 'home';
if (tabIndex(current) < 0) current = 'home';

function settle(tab) {
  current = tab; localStorage.setItem('tab', tab);
  const [, label] = TABS[tabIndex(tab)];
  $('pagerName').textContent = label;
  document.body.style.setProperty('--accent2', THEME[tab][2]);
  document.querySelectorAll('#dots i').forEach((d) => d.classList.toggle('on', d.dataset.dot === tab));
  const img = $('screenImg');
  if (tab === 'screen') {
    if (!img.getAttribute('src')) img.src = '/screen.mjpg?' + Date.now();
    // Safari shows a broken image without an error event when the stream ends: check after a moment
    setTimeout(async () => {
      if (img.naturalWidth) return;
      const r = await fetch('/api/screen/status').then((x) => x.json()).catch(() => ({}));
      $('screenNote').textContent = 'No picture from the Mac. On the Mac: System Settings → Privacy & Security → Screen & System Audio Recording → turn on Terminal, then run start.command again.' + (r.error ? ` (${r.error.trim().slice(0, 140)})` : '');
      img.removeAttribute('src');
    }, 4000);
  }
  else if (img.getAttribute('src')) img.removeAttribute('src');
}
function paintBg() {
  const pos = pages.scrollLeft / pages.clientWidth;
  bgEls.forEach((el, i) => { el.style.opacity = Math.max(0, 1 - Math.abs(pos - i)); });
  const i = Math.round(pos);
  if (TABS[i] && TABS[i][0] !== current && Math.abs(pos - i) < 0.15) { settle(TABS[i][0]); buzz(8); }
}
pages.addEventListener('scroll', () => requestAnimationFrame(paintBg), { passive: true });
function show(tab, smooth = true) {
  const i = tabIndex(tab); if (i < 0) return;
  pages.scrollTo({ left: i * pages.clientWidth, behavior: smooth ? 'smooth' : 'instant' });
  settle(tab); requestAnimationFrame(paintBg);
}
window.addEventListener('resize', () => show(current, false));
$('dots').addEventListener('click', (e) => { const d = e.target.closest('[data-dot]'); if (d) show(d.dataset.dot); });
document.addEventListener('keydown', (e) => {
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const i = tabIndex(current);
  if (e.key === 'ArrowRight' && i < TABS.length - 1) show(TABS[i + 1][0]);
  if (e.key === 'ArrowLeft' && i > 0) show(TABS[i - 1][0]);
});
requestAnimationFrame(() => show(current, false));
function badge(tab, n) { const d = document.querySelector(`#dots [data-dot="${tab}"]`); if (d) d.classList.toggle('badge', !!n); }

// ---------- clock, fullscreen ----------
function tickClock() {
  const d = new Date();
  $('clock').textContent = hm(d);
  $('date').textContent = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}
setInterval(tickClock, 1000); tickClock();
async function goFullscreen(el = document.documentElement) {
  try { await el.requestFullscreen({ navigationUI: 'hide' }); } catch {}
  try { await screen.orientation.lock('landscape'); } catch {}
}
$('fsBtn').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : goFullscreen());

// ---------- sound ----------
let audio = null;
document.addEventListener('pointerdown', () => { if (!audio) { try { audio = new AudioContext(); } catch {} $('tapToEnable').hidden = true; } });
function chime(alert = true) {
  if (navigator.vibrate) navigator.vibrate(alert ? [200, 100, 200] : 60);
  if (!audio) return;
  (alert ? [880, 1175] : [660]).forEach((f, i) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = f; o.connect(g); g.connect(audio.destination);
    const t = audio.currentTime + i * 0.18;
    g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    o.start(t); o.stop(t + 0.17);
  });
}

// ---------- island ----------
function renderIsland() {
  const isl = $('island'), txt = isl.querySelector('.isl-text');
  isl.className = 'island';
  const p = S.prompts || [];
  const m = S.media && S.media.active;
  const next = upcoming();
  const rec = S.builtinState && S.builtinState.recording && S.builtinState.recording.on;
  if (p.length) { isl.classList.add('alert'); txt.textContent = `Claude needs you · ${p[0].tool}`; isl.dataset.go = 'claude'; }
  else if (rec) { isl.classList.add('rec'); txt.textContent = 'Recording ' + fmtDur((Date.now() - S.builtinState.recording.since) / 1000); isl.dataset.go = 'shortcuts'; }
  else if (next && new Date(next.start) - Date.now() < 15 * 60000 && new Date(next.start) > Date.now()) { txt.textContent = `${next.title} in ${Math.ceil((new Date(next.start) - Date.now()) / 60000)} min`; isl.dataset.go = 'calendar'; }
  else if (m && m.state === 'playing') { isl.classList.add('music'); txt.textContent = `${m.title}${m.artist ? ' · ' + m.artist : ''}`; isl.dataset.go = 'media'; }
  else if (next) { txt.textContent = `Next: ${next.title} · ${dayLabel(next.start)} ${next.allDay ? '' : hm(next.start)}`; isl.dataset.go = 'calendar'; }
  else { txt.textContent = S.host || 'PhonePanel'; isl.dataset.go = 'home'; }
}
$('island').onclick = () => show($('island').dataset.go || 'home');
setInterval(renderIsland, 1000);

// ---------- prompts ----------
let known = new Set();
function renderPrompts() {
  const list = S.prompts || [];
  const ids = list.map((p) => p.id).join(',');
  if (ids === renderPrompts.last) return;
  renderPrompts.last = ids;
  if (list.some((p) => !known.has(p.id))) chime(true);
  known = new Set(list.map((p) => p.id));
  badge('claude', list.length);
  document.title = list.length ? `(${list.length}) Claude needs you` : 'PhonePanel';
  $('prompts').innerHTML = list.map((p) => `
    <div class="prompt">
      <div class="head"><span>Claude wants to use ${esc(p.tool)}</span><span>${esc(p.project)}</span></div>
      ${p.description ? `<div>${esc(p.description)}</div>` : ''}
      <pre>${esc(p.detail)}</pre>
      <div class="actions">
        <button class="allow" data-id="${p.id}" data-d="allow">Allow</button>
        ${p.canAlways ? `<button data-id="${p.id}" data-d="always">Always</button>` : ''}
        <button class="deny" data-id="${p.id}" data-d="deny" ${p.canAlways ? '' : 'style="grid-column:span 2"'}>Deny</button>
        <button class="quiet full" data-id="${p.id}" data-d="skip">Answer on the computer instead</button>
      </div>
    </div>`).join('');
  renderIsland();
}
$('prompts').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]'); if (!b) return;
  buzz(); b.closest('.prompt').style.opacity = .4;
  post('/api/decide', { id: b.dataset.id, decision: b.dataset.d });
});

// ---------- home ----------
function setBar(id, pct) { const el = $(id); el.style.width = (pct || 0) + '%'; el.classList.toggle('hot', pct >= 85); }
function renderStats() {
  const s = S.stats; if (!s) return;
  $('cpu').textContent = s.cpu + '%'; setBar('cpuBar', s.cpu);
  if (s.mem) { $('mem').textContent = s.mem.percent + '%'; $('memSub').textContent = `${fmtBytes(s.mem.used)} of ${fmtBytes(s.mem.total)}`; setBar('memBar', s.mem.percent); }
  if (s.batt) {
    $('batt').textContent = s.batt.percent + '%';
    $('battSub').textContent = s.batt.state + (s.batt.remaining && s.batt.remaining !== '0:00' ? ' · ' + s.batt.remaining : '');
    $('tbBatt').textContent = (s.batt.ac ? '⚡ ' : '') + s.batt.percent + '%';
  } else { $('batt').textContent = 'AC'; }
  if (s.disk) { $('disk').textContent = s.disk.percent + '%'; $('diskSub').textContent = fmtBytes(s.disk.total - s.disk.used) + ' free'; setBar('diskBar', s.disk.percent); }
  if (s.net) { $('netDown').textContent = '↓ ' + fmtBytes(s.net.down) + '/s'; $('netUp').textContent = '↑ ' + fmtBytes(s.net.up) + '/s'; }
  $('topApps').innerHTML = (s.top || []).slice(0, 4).map((a) => `<div><b>${esc(a.name)}</b><span>${Math.round(a.cpu)}%</span></div>`).join('');
}
function renderHome() {
  const m = S.media && S.media.active;
  $('homeMedia').innerHTML = m && m.state !== 'stopped'
    ? `<div class="mini-media"><div class="art" style="background-image:url('${esc(m.artwork || '')}')"></div><div class="grow"><div class="label">${esc(m.app)}</div><div class="t">${esc(m.title)}</div><div class="a">${esc(m.artist || '')}</div></div><button data-m="playpause">${icon(m.state === 'playing' ? 'pause' : 'play')}</button><button data-m="next">${icon('next')}</button></div>`
    : `<div class="label">Media</div><div class="note">Nothing playing</div>`;
  const next = upcoming();
  $('homeNext').innerHTML = `<div class="label">Next on the calendar</div>` + (next
    ? `<div style="font-weight:600;margin-top:4px">${esc(next.title)}</div><div class="sub">${dayLabel(next.start)} ${next.allDay ? 'all day' : hm(next.start) + '–' + hm(next.end)}${next.location ? ' · ' + esc(next.location) : ''}</div>${next.link ? `<button class="small" style="margin-top:8px" data-open="${esc(next.link)}">Join on the Mac</button>` : ''}`
    : `<div class="note">${S.calendar && S.calendar.error ? 'Calendar needs permission on the Mac' : 'Nothing coming up'}</div>`);
  const cl = (S.claude || []).filter((x) => x.status === 'working').length;
  const cx = ((S.codex && S.codex.threads) || []).filter((x) => x.status === 'working').length;
  const last = (S.activity || [])[0];
  $('homeAgents').innerHTML = `<div class="label">Agents</div><div style="margin-top:4px">Claude: <b>${cl}</b> working · ${(S.stats && S.stats.claude) || 0} open<br>Codex: <b>${cx}</b> working</div>${last ? `<div class="sub" style="margin-top:6px">${hm(last.at)} ${esc(last.project)}: ${esc(last.text.slice(0, 70))}</div>` : ''}`;
}
document.addEventListener('click', (e) => {
  const m = e.target.closest('[data-m]');
  if (m) { buzz(); post('/api/media', { source: mediaSource(), action: m.dataset.m }); }
  const o = e.target.closest('[data-open]');
  if (o) { buzz(); post('/api/open', { url: o.dataset.open }); toast('Opened on the Mac'); }
  const r = e.target.closest('[data-refresh]');
  if (r) { buzz(); post('/api/refresh', { what: r.dataset.refresh }); toast('Refreshing…'); }
  const sc = e.target.closest('[data-shortcut]');
  if (sc) runShortcut(sc.dataset.shortcut);
});

// ---------- media ----------
let pickedSource = null;
function mediaSource() { return pickedSource || (S.media && S.media.active && S.media.active.source); }
function renderMedia() {
  const md = S.media || {};
  const srcs = md.sources || [];
  if (pickedSource && !srcs.some((s) => s.source === pickedSource)) pickedSource = null;
  const act = md.active;
  $('mSources').innerHTML = srcs.map((s) => `<button data-src="${s.source}" class="${s.source === mediaSource() ? 'on' : ''}">${esc(s.app)}${s.state === 'playing' ? ' ●' : ''}</button>`).join('');
  const m = act && (!pickedSource || act.source === pickedSource) ? act : null;
  const art = $('mArt');
  if (!m || m.state === 'stopped') {
    $('mTitle').textContent = 'Nothing playing';
    $('mArtist').textContent = 'Play something in Spotify, Music or YouTube (Chrome) on the Mac';
    art.style.backgroundImage = ''; $('mGlow').style.backgroundImage = ''; $('mFill').style.width = 0; $('mPos').textContent = $('mDur').textContent = '0:00';
    $('mExtra').innerHTML = '';
  } else {
    $('mTitle').textContent = m.title || '';
    $('mArtist').textContent = [m.artist, m.album].filter(Boolean).join(' · ');
    art.style.backgroundImage = m.artwork ? `url("${m.artwork}")` : '';
    $('mGlow').style.backgroundImage = m.artwork ? `url("${m.artwork}")` : '';
    art.classList.toggle('wide', m.source === 'youtube');
    $('mPos').textContent = fmtDur(m.position); $('mDur').textContent = fmtDur(m.duration);
    $('mFill').style.width = m.duration ? Math.min(100, (m.position / m.duration) * 100) + '%' : 0;
    $('mExtra').innerHTML = m.source === 'youtube'
      ? `<button class="small" id="watchHere">${icon('phone')} Watch on phone</button><button class="small" data-m="fullscreen">${icon('expand')} Full screen on Mac</button>${m.ad ? '<button class="small" data-m="skipad">Skip ad</button>' : ''}`
      : '';
  }
  $('mPPIcon').setAttribute('href', m && m.state === 'playing' ? '#i-pause' : '#i-play');
  $('mNote').innerHTML = md.chromeJsBlocked ? 'For live YouTube: install the PhonePanel extension in Chrome (the <b>extension</b> folder, see the README).' : '';
  if (S.volume && document.activeElement !== $('mVol')) { $('mVol').value = S.volume.level ?? 0; $('mVolText').textContent = S.volume.muted ? 'muted' : (S.volume.level ?? '') + '%'; }
}
$('mSources').addEventListener('click', (e) => { const b = e.target.closest('[data-src]'); if (b) { pickedSource = b.dataset.src; renderMedia(); } });
$('mVol').addEventListener('change', (e) => post('/api/media', { action: 'setvolume', value: e.target.value }));
$('mBar').addEventListener('click', (e) => {
  const m = S.media && S.media.active; if (!m || !m.duration || m.source !== 'youtube') return;
  const r = e.currentTarget.getBoundingClientRect();
  post('/api/media', { source: 'youtube', action: 'seek', value: ((e.clientX - r.left) / r.width) * m.duration });
});

// watch YouTube on the phone
let ytReady = null, player = null;
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise((res) => { window.onYouTubeIframeAPIReady = res; const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s); });
  return ytReady;
}
document.addEventListener('click', async (e) => {
  if (!e.target.closest('#watchHere')) return;
  const w = $('watch'); w.hidden = false;
  goFullscreen(w);
  const [r] = await Promise.all([post('/api/media/handoff'), loadYT()]);
  if (!r.videoId) { w.hidden = true; return toast(r.error || 'No video'); }
  if (player) player.destroy();
  $('watch').querySelector('#ytPlayer')?.remove();
  const div = document.createElement('div'); div.id = 'ytPlayer'; w.prepend(div);
  player = new YT.Player('ytPlayer', { videoId: r.videoId, playerVars: { start: Math.floor(r.time || 0), autoplay: 1, playsinline: 1, rel: 0 }, events: { onReady: (ev) => ev.target.playVideo() } });
});
function closeWatch(resumeOnMac) {
  const t = player && player.getCurrentTime ? player.getCurrentTime() : null;
  if (player) { player.destroy(); player = null; }
  $('watch').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (resumeOnMac && t != null) { post('/api/media', { source: 'youtube', action: 'resume', value: t }); toast('Playing on the Mac'); }
}
$('watchBack').onclick = () => closeWatch(true);
$('watchClose').onclick = () => closeWatch(false);

// ---------- calendar ----------
function dayLabel(d) {
  const x = new Date(d), t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(x).setHours(0, 0, 0, 0) - t) / 86400000);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : x.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
}
function upcoming() {
  const ev = (S.calendar && S.calendar.events) || [];
  const now = Date.now();
  return ev.find((e) => !e.allDay && new Date(e.end) > now) || ev.find((e) => new Date(e.end) > now) || null;
}
function renderCalendar() {
  const c = S.calendar || {};
  if (c.error) {
    $('calList').innerHTML = `<div class="card setup">The Mac hasn't given calendar access yet. Run PhonePanel from Terminal on the Mac and click <b>Allow</b> when macOS asks about Calendars (or turn it on in <b>System Settings → Privacy & Security → Calendars</b>).<br>Google Calendar shows up here once it's added in <b>System Settings → Internet Accounts</b>.</div>`;
    return;
  }
  const ev = c.events || [];
  if (!ev.length) { $('calList').innerHTML = '<div class="empty">Nothing in the next 7 days.</div>'; return; }
  const now = Date.now();
  const byDay = {};
  for (const e of ev) (byDay[dayLabel(e.start)] = byDay[dayLabel(e.start)] || []).push(e);
  $('calList').innerHTML = Object.entries(byDay).map(([d, list]) => `<div class="cal-day"><div class="d">${esc(d)}</div>${list.map((e) => {
    const s = new Date(e.start), en = new Date(e.end);
    const cls = en < now ? 'past' : s <= now ? 'now' : '';
    return `<div class="ev ${cls}"><span class="c" style="background:${esc(e.color)}"></span><span class="tm">${e.allDay ? 'All day' : hm(s) + ' – ' + hm(en)}</span><span class="ti"><b dir="auto">${esc(e.title)}</b><span class="sub">${esc(e.calendar)}${e.location ? ' · ' + esc(e.location) : ''}</span></span>${e.link ? `<button class="small" data-open="${esc(e.link)}">Join</button>` : ''}</div>`;
  }).join('')}</div>`).join('');
}

// ---------- mail ----------
let mailGroup = 0;
function renderMail() {
  const m = S.mail || {};
  if (!m.configured) {
    $('mailChips').innerHTML = '';
    $('mailList').innerHTML = `<div class="card setup">Mail isn't set up yet. On the Mac, open <code>phonepanel/config.json</code> and fill in <code>mail.user</code> (your Gmail address) and <code>mail.appPassword</code>.<br>Make the app password at <b>myaccount.google.com/apppasswords</b> (needs 2-Step Verification). It can only read: nothing is sent or changed.<br>Pick which emails show up with <code>mail.filters</code>, in Gmail search words, e.g. <code>from:boss@company.com is:unread</code>. Then restart PhonePanel.</div>`;
    badge('mail', 0); return;
  }
  const groups = m.groups || [];
  if (mailGroup >= groups.length) mailGroup = 0;
  $('mailChips').innerHTML = groups.map((g, i) => `<button data-mg="${i}" class="${i === mailGroup ? 'on' : ''}">${esc(g.name)} ${g.items.filter((x) => x.unread).length || ''}</button>`).join('');
  const g = groups[mailGroup];
  badge('mail', groups[0] ? groups[0].items.filter((x) => x.unread).length : 0);
  $('mailList').innerHTML = (m.error ? `<div class="card" style="color:var(--bad)">${esc(m.error)}</div>` : '') + (g && g.items.length
    ? g.items.map((x) => `<div class="mail-item ${x.unread ? 'unread' : ''}"><span class="u"></span><div class="body"><div class="from" dir="auto">${esc(x.from)}</div><div class="subj" dir="auto">${esc(x.subject)}</div></div><span class="when">${x.date ? ago(Date.parse(x.date)) : ''}</span>${x.link ? `<button class="small" data-open="${esc(x.link)}">Open on Mac</button>` : ''}</div>`).join('')
    : '<div class="empty">No emails match this filter.</div>');
}
$('mailChips').addEventListener('click', (e) => { const b = e.target.closest('[data-mg]'); if (b) { mailGroup = Number(b.dataset.mg); renderMail(); } });

// ---------- Claude + Codex ----------
function renderClaude() {
  const list = S.claude || [];
  $('claudeSessions').innerHTML = list.length ? list.map((s) => `<div class="sess"><div class="top"><span class="name" dir="auto">${esc(s.project)}</span><span class="pill ${s.status}">${s.status === 'waiting' ? 'needs you' : s.status}</span><span class="sub">${ago(s.updated)}</span></div>${s.prompt && s.status === 'working' ? `<div class="msg" dir="auto">› ${esc(s.prompt)}</div>` : ''}${s.lastMessage && s.status !== 'working' ? `<div class="msg" dir="auto">${esc(s.lastMessage)}</div>` : ''}</div>`).join('')
    : '<div class="empty">No Claude Code activity yet. Sessions show up after their next message (restart open sessions once after installing the hooks).</div>';
  const feed = (S.activity || []);
  $('claudeFeed').innerHTML = feed.length ? feed.map((a) => `<li><time>${hm(a.at)}</time><span class="k-${a.kind}">${a.source === 'codex' ? '[Codex] ' : ''}${esc(a.project ? a.project + ': ' : '')}${esc(a.text)}</span></li>`).join('') : '<li class="empty">Nothing yet.</li>';
}
function renderCodex() {
  const c = S.codex || {};
  const th = c.threads || [];
  $('codexThreads').innerHTML = th.length ? th.map((t) => `<div class="sess"><div class="top"><span class="name" dir="auto">${esc(t.name)}</span><span class="pill ${t.status}">${t.status === 'waiting' ? 'needs you' : t.status}</span><span class="sub">${ago(t.updated)}</span></div>${t.lastMessage ? `<div class="msg" dir="auto">${esc(t.lastMessage)}</div>` : ''}</div>`).join('')
    : '<div class="empty">No Codex threads in the last few days.</div>';
  badge('chatgpt', th.filter((t) => t.status === 'waiting').length);
  const rl = c.rateLimits;
  const lim = (name, x) => x ? `<div class="limit"><div class="row"><span>${name}</span><span>${Math.round(x.used_percent)}% used${x.resets_at ? ' · resets ' + new Date(x.resets_at * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : ''}</span></div><div class="bar"><i style="width:${Math.min(100, x.used_percent)}%" class="${x.used_percent > 85 ? 'hot' : ''}"></i></div></div>` : '';
  $('codexLimits').innerHTML = rl ? lim('Short window', rl.primary) + lim('Weekly', rl.secondary) || '<div class="note">No limits reported</div>' : '<div class="note">Shows up after Codex runs once.</div>';
}
let lastDone = null;
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ask]'); if (!b) return;
  const ta = b.dataset.ask === 'claude' ? $('askClaude') : $('askChatgpt');
  if (!ta.value.trim()) return;
  post('/api/ask', { target: b.dataset.ask, text: ta.value }); ta.value = ''; toast('Opened on the Mac');
});

// ---------- shortcuts ----------
function renderShortcuts() {
  const st = S.builtinState || {};
  const built = (S.builtins || []).map((b) => {
    let label = b.label, cls = '';
    if (b.id === 'record' && st.recording && st.recording.on) { label = 'Stop recording'; cls = 'rec'; }
    if (b.id === 'caffeinate' && st.caffeinate) { label = 'Keeping awake'; cls = 'active'; }
    if (b.id === 'darkmode') label = st.darkmode ? 'Light mode' : 'Dark mode';
    if (b.id === 'reopen') label = st.lastQuit ? `Reopen ${st.lastQuit}` : 'Reopen last app';
    return `<button data-shortcut="${b.id}" class="${cls}">${icon(b.icon)}<span>${esc(label)}</span></button>`;
  });
  const custom = (S.custom || []).map((c) => `<button data-shortcut="${esc(c.id)}">${icon('bolt')}<span>${esc(c.label)}</span></button>`);
  $('scGrid').innerHTML = built.concat(custom).join('');
  const us = S.userShortcuts || [];
  $('userScHead').hidden = !us.length;
  $('userSc').innerHTML = us.map((n) => `<button data-user-sc="${esc(n)}">${icon('bolt')}<span>${esc(n)}</span></button>`).join('');
}
async function runShortcut(id) {
  buzz(40);
  const r = await post('/api/shortcut', { id });
  if (r.file) toast(`Saved ${r.file}: it's in Files`);
  else if (r.ok) toast('Done');
}
$('userSc').addEventListener('click', (e) => { const b = e.target.closest('[data-user-sc]'); if (b) { buzz(40); post('/api/shortcut', { shortcut: b.dataset.userSc }); toast('Running ' + b.dataset.userSc); } });

// ---------- open apps: quit / force quit ----------
const fmtMem = (b) => b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB';
let armed = null; // pid waiting for a second tap on Force quit
function renderApps() {
  const list = S.running || [];
  const total = list.reduce((n, a) => n + (a.memory || 0), 0);
  $('appsSub').textContent = list.length ? `${list.length} open · ${fmtMem(total)}` : '';
  $('appList').innerHTML = list.length ? list.map((a) => `
    <div class="app-card${a.active ? ' front' : ''}">
      <div class="app-top" data-app-focus="${a.pid}">
        ${a.icon ? `<img src="/appicon/${encodeURIComponent(a.icon)}" alt="">` : `<div class="app-letter">${esc((a.name || '?')[0])}</div>`}
        <div class="grow"><div class="t">${esc(a.name)}</div><div class="sub">${fmtMem(a.memory || 0)}${a.hidden ? ' · hidden' : ''}${a.active ? ' · in front' : ''}</div></div>
      </div>
      <div class="row">
        <button class="small" data-app-quit="${a.pid}">Quit</button>
        <button class="small danger${armed === a.pid ? ' armed' : ''}" data-app-force="${a.pid}">${armed === a.pid ? 'Tap again' : 'Force quit'}</button>
      </div>
    </div>`).join('')
    : '<div class="empty">Loading the apps open on the Mac…</div>';
}
$('appList').addEventListener('click', async (e) => {
  const q = e.target.closest('[data-app-quit]'), f = e.target.closest('[data-app-force]'), o = e.target.closest('[data-app-focus]');
  const name = (pid) => ((S.running || []).find((a) => a.pid === pid) || {}).name || 'App';
  if (q) { const pid = Number(q.dataset.appQuit); buzz(30); await post('/api/apps', { pid, action: 'quit' }); toast(`Asked ${name(pid)} to quit`); }
  else if (f) {
    const pid = Number(f.dataset.appForce);
    if (armed !== pid) { armed = pid; buzz(20); renderApps(); setTimeout(() => { if (armed === pid) { armed = null; renderApps(); } }, 3000); return; }
    armed = null; buzz(60);
    const r = await post('/api/apps', { pid, action: 'force' });
    toast(r.ok ? `Force quit ${name(pid)}` : `Couldn't force quit ${name(pid)}`);
  } else if (o) { post('/api/apps', { pid: Number(o.dataset.appFocus), action: 'focus' }); toast(`${name(Number(o.dataset.appFocus))} brought to front`); }
});

// ---------- clipboard ----------
function copyOnPhone(text) {
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = 0;
  document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch {} ta.remove(); return ok;
}
function renderClips() {
  const list = S.clips || [];
  $('clipList').innerHTML = list.length ? list.map((c) => `<div class="clip"><div class="txt" dir="auto">${esc(c.text.slice(0, 400))}</div><div class="row"><span class="sub">${ago(c.at)}</span><button class="small" data-clip-phone="${c.id}">Copy here</button><button class="small" data-clip-mac="${c.id}">Copy on Mac</button></div></div>`).join('')
    : '<div class="empty">Copy something on the Mac and it shows up here. Passwords copied from a password manager are skipped, and nothing is saved to disk.</div>';
}
$('clipList').addEventListener('click', (e) => {
  const p = e.target.closest('[data-clip-phone]'), m = e.target.closest('[data-clip-mac]');
  if (p) { const c = S.clips.find((x) => x.id === p.dataset.clipPhone); toast(c && copyOnPhone(c.text) ? 'Copied on the phone' : 'Could not copy'); }
  if (m) { post('/api/clipboard', { id: m.dataset.clipMac }); toast('Back on the Mac clipboard'); }
});
$('sendClip').onclick = () => { const t = $('toMacClip').value; if (!t) return; post('/api/clipboard', { text: t }); $('toMacClip').value = ''; toast('On the Mac clipboard'); };

// ---------- files ----------
const isImg = (n) => /\.(png|jpe?g|gif|webp|heic)$/i.test(n);
function renderFiles() {
  const list = S.files || [];
  $('fileList').innerHTML = list.length ? list.map((f) => {
    const u = '/files/' + encodeURIComponent(f.name);
    const ext = (f.name.split('.').pop() || '').toUpperCase().slice(0, 4);
    return `<div class="file"><a class="thumb" href="${u}" target="_blank" style="${isImg(f.name) ? `background-image:url('${u}')` : ''}">${isImg(f.name) ? '' : esc(ext)}</a><div class="nm">${esc(f.name)}</div><div class="sub" style="padding:0 10px">${fmtBytes(f.size)} · ${ago(f.at)}</div><div class="row"><a class="btn" href="${u}?download">Save</a><button data-fopen="${esc(f.name)}">Open on Mac</button><button data-ftrash="${esc(f.name)}">Trash</button></div></div>`;
  }).join('') : '<div class="empty">Empty. Screenshots and screen recordings land here, and so do files you send from the phone. Any computer on this Wi-Fi can open this panel link to grab them, a Windows PC too.</div>';
}
$('fileList').addEventListener('click', (e) => {
  const o = e.target.closest('[data-fopen]'), t = e.target.closest('[data-ftrash]');
  if (o) { post('/api/files/open', { name: o.dataset.fopen }); toast('Opened on the Mac'); }
  if (t) { post('/api/files/trash', { name: t.dataset.ftrash }); toast('Moved to the Mac Trash'); }
});
$('upload').onchange = async (e) => {
  for (const f of e.target.files) {
    toast('Sending ' + f.name + '…');
    await fetch('/api/upload?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
  }
  toast('Sent to the Mac'); e.target.value = '';
};

// ---------- screen ----------
$('screenImg').addEventListener('click', (e) => {
  if (!$('ctrlMode').checked) return;
  const r = e.target.getBoundingClientRect();
  buzz(15);
  post('/api/remote', { type: 'click', x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
});
$('screenImg').addEventListener('error', () => { $('screenNote').textContent = 'No picture. On the Mac, allow Screen Recording for the app that runs PhonePanel (System Settings → Privacy & Security → Screen & System Audio Recording), then restart it.'; });
$('remoteText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { const t = e.target.value; e.target.value = ''; post('/api/remote', { type: 'text', text: t }).then(() => post('/api/remote', { type: 'key', key: 'return' })); }
});
document.querySelectorAll('[data-key]').forEach((b) => b.addEventListener('click', () => { const t = $('remoteText').value; $('remoteText').value = ''; (t ? post('/api/remote', { type: 'text', text: t }) : Promise.resolve()).then(() => post('/api/remote', { type: 'key', key: b.dataset.key })); }));
$('screenFs').onclick = () => goFullscreen($('screenWrap'));
let lastY = null;
$('screenWrap').addEventListener('touchmove', (e) => { if (!$('ctrlMode').checked || e.touches.length !== 2) return; const y = e.touches[0].clientY; if (lastY != null) post('/api/remote', { type: 'scroll', dy: (y - lastY) * 2 }); lastY = y; e.preventDefault(); }, { passive: false });
$('screenWrap').addEventListener('touchend', () => { lastY = null; });

// ---------- live connection ----------
const RENDER = {
  running: renderApps,
  stats: () => { renderStats(); renderHome(); },
  media: () => { renderMedia(); renderHome(); renderIsland(); }, volume: renderMedia,
  prompts: renderPrompts,
  activity: () => {
    const top = (S.activity || [])[0];
    if (lastDone !== null && top && top.at !== lastDone && top.kind === 'done') chime(false);
    lastDone = top ? top.at : 0;
    renderClaude(); renderHome();
  },
  claude: () => { renderClaude(); renderHome(); }, codex: () => { renderCodex(); renderHome(); },
  calendar: () => { renderCalendar(); renderHome(); renderIsland(); }, mail: renderMail, clips: renderClips, files: renderFiles,
  builtins: renderShortcuts, builtinState: () => { renderShortcuts(); renderIsland(); }, custom: renderShortcuts, userShortcuts: renderShortcuts, quitApps: () => {},
  host: () => renderIsland(),
};
function connect() {
  const es = new EventSource('/events');
  es.onopen = () => $('conn').classList.add('on');
  es.onerror = () => $('conn').classList.remove('on');
  for (const k of Object.keys(RENDER)) es.addEventListener(k, (e) => { S[k] = JSON.parse(e.data); RENDER[k](); });
}
connect();
