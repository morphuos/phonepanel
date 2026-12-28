const st = document.getElementById('st'), msg = document.getElementById('msg'), portEl = document.getElementById('port');

chrome.storage.local.get('port').then(({ port }) => { portEl.value = port || 8790; check(); });
portEl.addEventListener('change', () => { chrome.storage.local.set({ port: Number(portEl.value) || 8790 }); check(); });

async function check() {
  try {
    const r = await fetch(`http://127.0.0.1:${Number(portEl.value) || 8790}/api/ext/youtube`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    st.className = r.ok ? 'ok' : 'bad';
    msg.textContent = r.ok ? 'Connected to PhonePanel' : `PhonePanel answered ${r.status}`;
  } catch {
    st.className = 'bad';
    msg.textContent = 'PhonePanel isn’t running (start.command)';
  }
}
