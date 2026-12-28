// Relays YouTube tab state to PhonePanel on this Mac and hands back its commands.
const DEFAULT_PORT = 8790;
let status = { ok: false, at: 0 };

async function port() {
  const { port } = await chrome.storage.local.get('port');
  return Number(port) || DEFAULT_PORT;
}

async function report(tabId, state) {
  const body = state ? { tabId, ...state } : { tabId, gone: true };
  try {
    const r = await fetch(`http://127.0.0.1:${await port()}/api/ext/youtube`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    status = { ok: r.ok, at: Date.now() };
    if (!r.ok) return [];
    return (await r.json()).commands || [];
  } catch {
    status = { ok: false, at: Date.now() };
    return [];
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'status') { reply(status); return; }
  if (msg.type !== 'state' || !sender.tab) return;
  const tabId = sender.tab.id;
  const state = msg.state && !msg.state.gone ? msg.state : null;
  report(tabId, state).then(async (commands) => {
    const focus = commands.find((c) => c.act === 'focus');
    if (focus) {
      await chrome.tabs.update(tabId, { active: true });
      await chrome.windows.update(sender.tab.windowId, { focused: true });
    }
    reply({ commands: commands.filter((c) => c.act !== 'focus') });
  });
  return true; // answer asynchronously
});

chrome.tabs.onRemoved.addListener((tabId) => report(tabId, null));
