// Reads the YouTube player on this tab and carries out commands from PhonePanel.
(() => {
  const music = location.hostname === 'music.youtube.com';
  let lastPlay = 0, timer = null, alive = true;

  const $ = (s) => document.querySelector(s);
  const video = () => $('video.html5-main-video') || $('video');
  const text = (el) => (el && el.textContent.trim()) || '';

  function read() {
    const v = video();
    if (!v || !v.src || !(v.duration > 0)) return null;
    if (!v.paused) lastPlay = Date.now();
    if (music) {
      const img = $('ytmusic-player-bar img.image') || $('.image.ytmusic-player-bar');
      const link = $('ytmusic-player-bar a.ytp-title-link') || null;
      const id = new URLSearchParams(location.search).get('v') || (link && new URL(link.href).searchParams.get('v')) || null;
      return {
        site: 'music', id, title: text($('ytmusic-player-bar .title')),
        channel: text($('ytmusic-player-bar .byline')).split('•')[0].trim(),
        artwork: img && img.src ? img.src : null,
        paused: v.paused, time: v.currentTime, duration: v.duration, ad: false, lastPlay,
      };
    }
    const id = new URLSearchParams(location.search).get('v') || (location.pathname.startsWith('/shorts/') ? location.pathname.split('/')[2] : null);
    if (!id) return null; // only the watch page and Shorts
    const title = text($('h1.ytd-watch-metadata yt-formatted-string')) || text($('h1.ytd-watch-metadata')) || document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '');
    return {
      site: 'youtube', id, title, channel: text($('#owner #channel-name a')) || text($('ytd-channel-name a')),
      paused: v.paused, time: v.currentTime, duration: v.duration, ad: !!$('.ad-showing'), lastPlay,
    };
  }

  function click(...sels) { for (const s of sels) { const b = $(s); if (b) { b.click(); return true; } } return false; }

  function run(c) {
    const v = video();
    switch (c.act) {
      case 'playpause': if (v) v.paused ? v.play() : v.pause(); break;
      case 'pause': if (v) v.pause(); break;
      case 'resume': if (v) { v.currentTime = c.value || 0; v.play(); } break;
      case 'forward': if (v) v.currentTime += 10; break;
      case 'back': if (v) v.currentTime -= 10; break;
      case 'seek': if (v) v.currentTime = c.value || 0; break;
      case 'next': click('.ytp-next-button', 'ytmusic-player-bar .next-button'); break;
      case 'previous':
        if (v && v.currentTime > 4) v.currentTime = 0;
        else if (!click('ytmusic-player-bar .previous-button')) history.back();
        break;
      case 'skipad': click('.ytp-skip-ad-button', '.ytp-ad-skip-button', '.ytp-ad-skip-button-modern'); break;
    }
  }

  let wasEmpty = false;
  function send(extra) {
    if (!alive) return;
    const state = extra || read();
    const empty = !state || state.gone;
    if (empty && wasEmpty) return; // nothing playing here: say so once, then stay quiet
    wasEmpty = empty;
    try {
      chrome.runtime.sendMessage({ type: 'state', state }, (r) => {
        if (chrome.runtime.lastError) return;
        for (const c of (r && r.commands) || []) run(c);
        if (r && r.commands && r.commands.length) setTimeout(() => send(), 150);
      });
    } catch { alive = false; clearInterval(timer); } // extension was reloaded: this copy is stale
  }

  timer = setInterval(() => send(), 1000);
  document.addEventListener('play', () => send(), true);
  document.addEventListener('pause', () => send(), true);
  window.addEventListener('pagehide', () => send({ gone: true }));
  send();
})();
