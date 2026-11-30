const statusEl = document.getElementById('ndiStatus');
const summaryEl = document.getElementById('ndiSummary');
const updatedEl = document.getElementById('ndiUpdated');
const alertsEl = document.getElementById('ndiAlerts');
const cardsEl = document.getElementById('ndiCards');
const receiverEl = document.getElementById('ndiReceiver');
const unifiEl = document.getElementById('ndiUnifi');
const peersEl = document.getElementById('ndiPeers');
const keyForm = document.getElementById('ndiKeyForm');
const keyInput = document.getElementById('ndiKey');
const keyError = document.getElementById('ndiKeyError');

const LEVEL_LABEL = { ok: 'Streaming', warn: 'Check', down: 'Down', idle: 'Idle' };

function text(el, value) {
    el.textContent = value;
}

function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
}

function add(parent, tag, className, value) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value != null) el.textContent = value;
    parent.appendChild(el);
    return el;
}

function render(data) {
    const overall = data.overall || (data.localOnly ? 'idle' : 'idle');
    statusEl.className = `ndi__status ndi__status--${overall}`;
    text(summaryEl, data.summary || 'Waiting for the first check');
    text(
        updatedEl,
        data.updatedAt ? `Checked ${new Date(data.updatedAt).toLocaleTimeString()}` : '',
    );

    clear(alertsEl);
    for (const device of data.devices || []) {
        if (device.level !== 'down' && device.level !== 'warn') continue;
        add(alertsEl, 'p', 'ndi__alert', `${device.name} — ${device.message}`);
    }

    clear(cardsEl);
    const devices = data.devices || [];
    if (!devices.length) {
        add(cardsEl, 'p', 'ndi__meta', 'No encoders configured.');
    }
    for (const device of devices) {
        const card = add(cardsEl, 'article', `ndi__card ndi__card--${device.level || 'idle'}`);
        const top = add(card, 'div', 'ndi__card-top');
        add(top, 'h3', '', device.name || device.host);
        add(top, 'span', 'ndi__level', LEVEL_LABEL[device.level] || device.level || '');
        add(card, 'p', 'ndi__meta', [device.model, device.host].filter(Boolean).join(' · '));
        add(card, 'p', 'ndi__message', device.message || '');
        if (device.lines?.length) {
            const list = add(card, 'ul', 'ndi__lines');
            for (const line of device.lines) add(list, 'li', '', line);
        }
    }

    const receiver = data.receiver;
    text(
        receiverEl,
        receiver?.host
            ? `${receiver.name} · ${receiver.host}. ${receiver.message || ''}`
            : 'Set receiver.host in ndi-health.config.json.',
    );

    const unifi = data.unifi || {};
    text(unifiEl, unifi.message || '');

    clear(peersEl);
    if (!data.peersChecked) {
        add(peersEl, 'li', '', 'Looking for other hosts with NDI port 5960 open.');
    } else if (!data.peers?.length) {
        add(peersEl, 'li', '', 'No other NDI hosts on this subnet.');
    } else {
        for (const peer of data.peers) {
            add(peersEl, 'li', '', `${peer.host} — ${peer.name}. ${peer.message}`);
        }
    }
}

async function refresh() {
    try {
        const res = await fetch('/api/ndi-health', { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        render(await res.json());
    } catch {
        statusEl.className = 'ndi__status ndi__status--down';
        text(summaryEl, 'The hub API did not answer. Open this page from http://localhost:3000 after node server.js is running.');
    }
}

keyForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    keyError.hidden = true;
    try {
        const res = await fetch('/api/ndi-health', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'set-unifi-key', apiKey: keyInput.value.trim() }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
        keyInput.value = '';
        text(unifiEl, body.configured ? 'Key saved. The next check will query the gateway.' : 'Key cleared.');
    } catch (err) {
        keyError.hidden = false;
        text(keyError, err.message || 'Could not save the key.');
    }
});

refresh();
setInterval(refresh, 2000);
