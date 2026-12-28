// Media from Spotify, Apple Music and YouTube in Google Chrome.
const { out, osa, helper, asStr } = require('./util');

async function isRunning(name) { return (await out('pgrep', ['-x', name])).trim() !== ''; }

async function appPlayer(app) {
  if (!(await isRunning(app))) return null;
  const art = app === 'Spotify' ? ' & "|||" & (artwork url of current track)' : '';
  const r = await osa(`tell application "${app}"
    if player state is stopped then return "stopped"
    return (player state as string) & "|||" & (name of current track) & "|||" & (artist of current track) & "|||" & (album of current track) & "|||" & (duration of current track) & "|||" & (player position)${art}
  end tell`);
  const s = r.out.trim();
  if (!s || s === 'stopped') return { source: app.toLowerCase(), app, state: 'stopped' };
  const [state, title, artist, album, dur, pos, artwork] = s.split('|||');
  let duration = Number(String(dur).replace(',', '.'));
  if (app === 'Spotify') duration /= 1000;
  return { source: app.toLowerCase(), app, state, title, artist, album, duration, position: Number(String(pos).replace(',', '.')), artwork: artwork || null };
}

// JS run inside the YouTube tab. Single quotes only (it goes inside an AppleScript string).
const YT_STATUS = `(function(){var v=document.querySelector('video');if(!v)return 'null';
var h=document.querySelector('h1.ytd-watch-metadata yt-formatted-string')||document.querySelector('h1.ytd-watch-metadata');
var t=(h&&h.innerText)||document.title.replace(/ - YouTube$/,'');
var c=document.querySelector('#owner #channel-name a')||document.querySelector('ytd-channel-name a');
var id=new URLSearchParams(location.search).get('v')||location.pathname.split('/').pop();
return JSON.stringify({title:t,channel:c?c.innerText:'',paused:v.paused,time:v.currentTime,duration:v.duration||0,id:id,ad:!!document.querySelector('.ad-showing'),volume:Math.round(v.volume*100)});})()`;

let chromeJsBlocked = false;

// Talks to the user's real Chrome through the helper (a hidden automation copy of Chrome can't hijack it).
async function youtubeTabs(js, activate = false) {
  if (!(await isRunning('Google Chrome'))) return null;
  const r = await helper(['chrome', js || '', ...(activate ? ['activate'] : [])], 6000);
  if (!r || r.error || !r.url) return null;
  if (js) chromeJsBlocked = r.result === '' || r.result == null;
  return { window: r.window, tab: r.tab, url: r.url, title: r.title || '', result: r.result };
}

const videoId = (url) => { try { const u = new URL(url); return u.searchParams.get('v') || u.pathname.split('/').filter(Boolean).pop(); } catch { return null; } };

// ---------- YouTube via the PhonePanel Chrome extension (preferred: no Chrome setting needed) ----------
const extTabs = new Map(); // tabId -> { data, at, queue }
const EXT_FRESH = 4000;
function extReport(d) {
  const id = String(d.tabId || '');
  if (!id) return [];
  const e = extTabs.get(id) || { queue: [] };
  if (d.gone) { extTabs.delete(id); return []; }
  e.data = d; e.at = Date.now(); extTabs.set(id, e);
  const q = e.queue; e.queue = [];
  return q;
}
function extPick() {
  const now = Date.now();
  for (const [id, e] of extTabs) if (now - e.at > EXT_FRESH) extTabs.delete(id);
  const all = [...extTabs.entries()];
  if (!all.length) return null;
  return all.find(([, e]) => !e.data.paused) || all.sort((a, b) => (b[1].data.lastPlay || 0) - (a[1].data.lastPlay || 0))[0];
}
let extEverSeen = false;
function extStatus() {
  const pick = extPick();
  if (!pick) return null;
  extEverSeen = true;
  const [tabId, { data: d }] = pick;
  const music = d.site === 'music';
  return {
    source: 'youtube', app: music ? 'YouTube Music' : 'YouTube', via: 'extension', tabId,
    videoId: d.id, artwork: d.artwork || (d.id ? `https://i.ytimg.com/vi/${d.id}/mqdefault.jpg` : null),
    state: d.paused ? 'paused' : 'playing', title: d.title, artist: d.channel, duration: d.duration || 0, position: d.time || 0, ad: !!d.ad,
  };
}
function extSend(tabId, cmd) { const e = extTabs.get(tabId); if (e) e.queue.push(cmd); }

async function youtube() {
  const viaExt = extStatus();
  if (viaExt) return viaExt;
  const r = await youtubeTabs(YT_STATUS);
  if (!r) return null;
  const id = videoId(r.url);
  const base = { source: 'youtube', app: 'YouTube', videoId: id, artwork: id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : null, window: r.window, tab: r.tab };
  let d = null;
  try { d = r.result && r.result !== 'null' ? JSON.parse(r.result) : null; } catch {}
  if (!d) {
    // JavaScript from Apple Events is off: still show what's open, from the tab title
    return { ...base, state: 'unknown', title: r.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, ''), artist: 'YouTube', duration: 0, position: 0, limited: true };
  }
  return { ...base, state: d.paused ? 'paused' : 'playing', title: d.title, artist: d.channel, duration: d.duration, position: d.time, ad: d.ad };
}

let lastActive = null;
async function status() {
  const [yt, sp, mu] = await Promise.all([youtube(), appPlayer('Spotify'), appPlayer('Music')]);
  const sources = [yt, sp, mu].filter(Boolean);
  const playing = sources.find((s) => s.state === 'playing');
  if (playing) lastActive = playing.source;
  const active = playing || sources.find((s) => s.source === lastActive && s.state !== 'stopped') || sources.find((s) => s.state !== 'stopped' && s.state !== 'unknown') || sources.find((s) => s.state === 'unknown') || null;
  return { active, sources: sources.map((s) => ({ source: s.source, app: s.app, state: s.state, title: s.title })), chromeJsBlocked: chromeJsBlocked && !extEverSeen, extension: extEverSeen };
}

async function volume() {
  const r = await osa('get volume settings');
  const v = r.out.match(/output volume:(\d+)/), m = r.out.match(/output muted:(\w+)/);
  return { level: v ? Number(v[1]) : null, muted: m ? m[1] === 'true' : false };
}

async function ytAction(js) { return youtubeTabs(js); }

async function action(source, act, value) {
  if (act === 'volup' || act === 'voldown') {
    return osa(`set volume output volume ((output volume of (get volume settings)) + ${act === 'volup' ? 6 : -6})`);
  }
  if (act === 'setvolume') return osa(`set volume output volume ${Math.max(0, Math.min(100, Number(value) || 0))}`);
  if (source === 'youtube') {
    const pick = extPick();
    if (pick) {
      const [tabId] = pick;
      if (act === 'fullscreen') {
        extSend(tabId, { act: 'focus' });
        await new Promise((r) => setTimeout(r, 1600));
        return osa('tell application "System Events" to keystroke "f"');
      }
      extSend(tabId, { act, value: Number(value) || 0 });
      return { ok: true };
    }
    const js = {
      playpause: `(function(){var v=document.querySelector('video');if(!v)return 'none';v.paused?v.play():v.pause();return 'ok';})()`,
      next: `(function(){var b=document.querySelector('.ytp-next-button');if(b)b.click();return 'ok';})()`,
      previous: `(function(){var v=document.querySelector('video');if(v&&v.currentTime>4){v.currentTime=0}else{history.back()}return 'ok';})()`,
      forward: `(function(){var v=document.querySelector('video');if(v)v.currentTime+=10;return 'ok';})()`,
      back: `(function(){var v=document.querySelector('video');if(v)v.currentTime-=10;return 'ok';})()`,
      seek: `(function(){var v=document.querySelector('video');if(v)v.currentTime=${Number(value) || 0};return 'ok';})()`,
      pause: `(function(){var v=document.querySelector('video');if(v)v.pause();return 'ok';})()`,
      resume: `(function(){var v=document.querySelector('video');if(v){v.currentTime=${Number(value) || 0};v.play();}return 'ok';})()`,
      skipad: `(function(){var b=document.querySelector('.ytp-skip-ad-button,.ytp-ad-skip-button,.ytp-ad-skip-button-modern');if(b)b.click();return 'ok';})()`,
    }[act];
    if (act === 'fullscreen') {
      if (!(await youtubeTabs('', true))) return;
      await new Promise((r) => setTimeout(r, 400));
      return osa('tell application "System Events" to keystroke "f"');
    }
    if (js) {
      const r = await youtubeTabs(js);
      if (r && r.result) return r;
      // JS blocked: Chrome still answers the system media keys
      const key = { playpause: 'play', pause: 'play', resume: 'play', next: 'next', previous: 'previous' }[act];
      if (key) return helper(['mediakey', key]);
      return;
    }
  }
  const app = source === 'spotify' ? 'Spotify' : source === 'music' ? 'Music' : null;
  const cmd = { playpause: 'playpause', next: 'next track', previous: 'previous track' }[act];
  if (app && cmd && (await isRunning(app))) return osa(`tell application "${app}" to ${cmd}`);
  if (app && (act === 'forward' || act === 'back')) return osa(`tell application "${app}" to set player position to (player position + ${act === 'forward' ? 10 : -10})`);
  // Anything else: send a system media key (works for most players, browsers included).
  const key = { playpause: 'play', next: 'next', previous: 'previous' }[act];
  if (key) return helper(['mediakey', key]);
}

module.exports = { status, volume, action, youtube, extReport };
