/**
 * Local NDI health watcher.
 * Polls BirdDog and Kiloview encoders on the LAN, plus the UniFi
 * integration API when a key is configured. Runs from server.js.
 * The Vercel deployment cannot see this network.
 */
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONFIG_PATH = join(ROOT, 'ndi-health.config.json');

const LEVEL_RANK = { down: 0, warn: 1, idle: 2, ok: 3 };

const state = {
  running: false,
  timer: null,
  scanTimer: null,
  polling: false,
  config: null,
  snapshot: emptySnapshot('Starting'),
  clientsByIp: new Map(),
};

function emptySnapshot(summary) {
  return {
    ok: true,
    localOnly: false,
    updatedAt: null,
    overall: 'idle',
    summary,
    devices: [],
    peers: [],
    peersChecked: false,
    unifi: {
      configured: false,
      ok: false,
      message: 'Add an integration API key to read switch ports.',
    },
    receiver: null,
  };
}

export function assessFacts(facts) {
  if (!facts.reachable) {
    return { level: 'down', message: facts.error || 'No reply from the device.' };
  }
  if (facts.enabled === false) {
    return { level: 'idle', message: `${facts.inputLabel} output is switched off.` };
  }
  if (facts.signal === 'none') {
    return {
      level: 'down',
      message: `No ${facts.inputLabel} signal. NDI is on, and the input is not locked.`,
    };
  }
  if (facts.signal === 'unknown') {
    return { level: 'warn', message: 'The device answered, but did not report signal lock.' };
  }
  if (facts.multicast) {
    return {
      level: 'warn',
      message: 'Multicast is on. Use TCP or RUDP unless a switch querier is already set.',
    };
  }
  if (facts.linkMbps === 100) {
    return { level: 'warn', message: 'The network port linked at 100 Mbps.' };
  }
  return { level: 'ok', message: `${facts.inputLabel} is streaming.` };
}

function worst(levels) {
  return levels.reduce((best, level) => (LEVEL_RANK[level] < LEVEL_RANK[best] ? level : best), 'ok');
}

function isPrivateHost(host) {
  const h = String(host || '').trim().toLowerCase();
  if (!h || /[\s/@\\]/.test(h)) return false;
  if (h === 'localhost' || h.endsWith('.local') || !h.includes('.')) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if ([a, b, Number(m[3]), Number(m[4])].some((n) => n > 255)) return false;
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function requestText({ protocol, host, port, path, headers, timeoutMs }) {
  const lib = protocol === 'https' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        host,
        port,
        path,
        method: 'GET',
        headers,
        timeout: timeoutMs,
        rejectUnauthorized: false,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            type: String(res.headers['content-type'] || ''),
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Timed out'));
    });
    req.end();
  });
}

async function requestJson(options) {
  const res = await requestText(options);
  let json = null;
  try {
    json = JSON.parse(res.body);
  } catch {
    json = null;
  }
  return { ...res, json };
}

function basicHeader(username, password) {
  const token = Buffer.from(`${username || 'admin'}:${password || ''}`).toString('base64');
  return { Authorization: `Basic ${token}`, Accept: 'application/json' };
}

function transportLabel(value) {
  const raw = String(value || '');
  if (/multicast/i.test(raw)) return 'multicast';
  if (/disable_rudp/i.test(raw)) return 'TCP';
  if (/rudp/i.test(raw)) return 'RUDP';
  if (/tcp/i.test(raw)) return 'TCP';
  return raw;
}

function multicast(value) {
  return transportLabel(value) === 'multicast';
}

function defaultConfig() {
  return {
    pollMs: 2000,
    unifi: { baseUrl: 'https://192.168.0.1', siteId: 'default', apiKey: '' },
    receiver: { name: 'Broadcast PC', host: '', nicMbps: 1000 },
    devices: [],
  };
}

function loadConfig() {
  if (!existsSync(CONFIG_PATH)) return defaultConfig();
  const parsed = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  const config = defaultConfig();
  config.pollMs = Math.max(1000, Number(parsed.pollMs) || 2000);
  config.unifi.baseUrl = String(parsed.unifi?.baseUrl || config.unifi.baseUrl).replace(/\/$/, '');
  config.unifi.siteId = String(parsed.unifi?.siteId || 'default');
  config.unifi.apiKey = String(parsed.unifi?.apiKey || process.env.UNIFI_API_KEY || '');
  config.receiver.name = String(parsed.receiver?.name || 'Broadcast PC');
  config.receiver.host = String(parsed.receiver?.host || '');
  config.receiver.nicMbps = Number(parsed.receiver?.nicMbps) || 1000;
  config.devices = (Array.isArray(parsed.devices) ? parsed.devices : [])
    .filter((device) => device && isPrivateHost(device.host))
    .map((device) => ({
      id: String(device.id || device.host),
      name: String(device.name || device.host),
      type: String(device.type || ''),
      host: String(device.host).trim(),
      username: String(device.username || 'admin'),
      password: String(device.password || ''),
    }));
  return config;
}

function saveConfig(config) {
  writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

function publicConfig(config) {
  return {
    pollMs: config.pollMs,
    unifi: {
      baseUrl: config.unifi.baseUrl,
      siteId: config.unifi.siteId,
      configured: Boolean(config.unifi.apiKey),
    },
    receiver: config.receiver,
    devices: config.devices.map((device) => ({
      id: device.id,
      name: device.name,
      type: device.type,
      host: device.host,
      hasPassword: Boolean(device.password),
    })),
  };
}

export function getNdiHealthSnapshot() {
  return {
    ...state.snapshot,
    config: state.config ? publicConfig(state.config) : publicConfig(defaultConfig()),
  };
}

function summarize(devices) {
  if (!devices.length) return 'No encoders configured.';
  const ok = devices.filter((device) => device.level === 'ok').length;
  const down = devices.filter((device) => device.level === 'down').length;
  const warn = devices.filter((device) => device.level === 'warn').length;
  const parts = [];
  if (ok) parts.push(`${ok} streaming`);
  if (down) parts.push(`${down} down`);
  if (warn) parts.push(`${warn} need a look`);
  return parts.join(' · ');
}

async function pollBirdDog(device) {
  const headers = { Accept: 'application/json' };
  const call = (path) => requestJson({
    protocol: 'http', host: device.host, port: 8080, path, headers, timeoutMs: 1800,
  });
  const [about, encode, transport] = await Promise.all([
    call('/about'),
    call('/encodesetup?ChNum=1'),
    call('/encodeTransport'),
  ]);
  const aboutJson = about.json && !about.json.err ? about.json : null;
  const txpm = String(transport.json?.Txpm || '');
  if (!aboutJson && !txpm) {
    return {
      reachable: false,
      error: about.status ? `BirdDog API returned HTTP ${about.status}.` : 'No reply from the BirdDog API.',
    };
  }
  const encodeJson = encode.json && !encode.json.err ? encode.json : null;
  const status = String(aboutJson?.Status || '');
  const networkOn = String(encodeJson?.StreamToNetwork || 'On') !== 'Off';
  const senderUp = /streaming/i.test(status) || /^(active|activating)$/i.test(status) || (!status && Boolean(txpm));
  const protocol = String(encodeJson?.StreamProtocol || (txpm ? 'NDI' : ''));
  let format = String(encodeJson?.VideoFormat || '');
  if (!format && !aboutJson) {
    const info = await call('/device');
    format = String(info.json?.OutputFormat || '');
  }
  const streamName = String(encodeJson?.StreamName || aboutJson?.HostName || device.name);
  return {
    reachable: true,
    name: aboutJson?.HostName || device.name,
    model: aboutJson?.HardwareVersion || 'BirdDog',
    enabled: networkOn,
    signal: !networkOn ? 'unknown' : senderUp ? 'locked' : 'none',
    inputLabel: 'NDI',
    multicast: multicast(txpm),
    lines: [
      [format, protocol, streamName, transportLabel(txpm)].filter(Boolean).join(' · '),
      status,
    ].filter(Boolean),
  };
}

async function pollRe3(device) {
  const headers = { Accept: 'application/json' };
  const paths = {
    host: '/api/systemctrl/system/getHostname',
    speed: '/api/systemctrl/system/getNetworkSpeed',
    hdmiVin: '/api/codec/hdmi/vin/detail',
    sdiVin: '/api/codec/sdi/vin/detail',
    hdmiStream: '/api/streamer/hdmi/stream/list',
    sdiStream: '/api/streamer/sdi/stream/list',
  };
  const entries = await Promise.all(
    Object.entries(paths).map(async ([key, path]) => {
      const res = await requestJson({
        protocol: 'http',
        host: device.host,
        port: 80,
        path,
        headers,
        timeoutMs: 1800,
      });
      return [key, res];
    }),
  );
  const data = Object.fromEntries(entries);
  if (data.host.status !== 200 || !data.host.json) {
    return { reachable: false, error: 'No reply from the Kiloview RE-3 API.' };
  }
  const hostname = data.host.json.data?.hostname || device.name;
  const eth = data.speed.json?.data?.eth0 || {};
  const inputs = [
    ['HDMI', data.hdmiVin.json, data.hdmiStream.json],
    ['SDI', data.sdiVin.json, data.sdiStream.json],
  ].map(([label, vin, streams]) => {
    const stream = Array.isArray(streams) ? streams[0] : null;
    const enabled = stream ? Boolean(stream.enable) && stream.status !== 'stop' : false;
    const signal = String(vin?.signal || 'unknown');
    return {
      label,
      enabled,
      signal: !enabled ? 'unknown' : signal === 'none' ? 'none' : signal === 'unknown' ? 'unknown' : 'locked',
      multicast: multicast(stream?.connection),
      line: [
        label,
        enabled ? (signal === 'none' ? 'no signal' : signal) : 'output off',
        stream?.type ? String(stream.type).replaceAll('_', '|').toUpperCase() : '',
        stream?.name || '',
        stream?.connection ? transportLabel(stream.connection) : '',
      ]
        .filter(Boolean)
        .join(' · '),
    };
  });
  const active = inputs.filter((input) => input.enabled);
  const judged = active.length ? active : inputs;
  const facts = judged.map((input) =>
    assessFacts({
      reachable: true,
      enabled: input.enabled,
      signal: input.enabled ? input.signal : 'unknown',
      inputLabel: input.label,
      multicast: input.multicast,
      linkMbps: Number(eth.speed) || null,
    }),
  );
  // A disabled input is idle, not a failure of the whole converter.
  const enabledFacts = active.map((input) =>
    assessFacts({
      reachable: true,
      enabled: true,
      signal: input.signal,
      inputLabel: input.label,
      multicast: input.multicast,
      linkMbps: Number(eth.speed) || null,
    }),
  );
  const use = enabledFacts.length ? enabledFacts : facts;
  const level = worst(use.map((fact) => fact.level));
  const message = use.find((fact) => fact.level === level)?.message || 'Kiloview RE-3 answered.';
  const nic = [];
  if (eth.speed) nic.push(`Link ${eth.speed} Mbps`);
  if (Number.isFinite(Number(eth.transmit))) nic.push(`NIC TX ${Number(eth.transmit).toFixed(1)} Mbps`);
  if (Number.isFinite(Number(eth.receive))) nic.push(`NIC RX ${Number(eth.receive).toFixed(1)} Mbps`);
  return {
    reachable: true,
    presetLevel: level,
    presetMessage: message,
    name: hostname,
    model: 'Kiloview RE-3',
    lines: [...inputs.map((input) => input.line), nic.join(' · ')].filter(Boolean),
  };
}

async function pollRen(device) {
  const headers = basicHeader(device.username, device.password);
  const paths = ['/api/v1/deviceInfo.lua', '/api/v1/getDeviceNames.lua', '/api/v1/getVideoSource.lua'];
  const [info, names, video] = await Promise.all(
    paths.map((path) =>
      requestJson({ protocol: 'http', host: device.host, port: 80, path, headers, timeoutMs: 1800 }),
    ),
  );
  if (info.status === 401 || names.status === 401 || video.status === 401) {
    return {
      reachable: true,
      presetLevel: 'warn',
      presetMessage: 'Web login was rejected. Update the password in ndi-health.config.json.',
      name: device.name,
      model: 'Kiloview',
      lines: [],
    };
  }
  if (info.status !== 200 || !info.json?.Data) {
    return { reachable: false, error: 'No reply from the Kiloview card.' };
  }
  const data = info.json.Data;
  const ndi = names.json?.Data || {};
  const src = video.json?.Data || {};
  const enabled = Number(ndi.NDI_ENABLE) !== 0;
  const locked = Number(src.SignalLock) === 1;
  const input = String(src.CurrentSource || 'input');
  const format = locked ? String(src.FormatName || src.Format || '') : '';
  return {
    reachable: true,
    name: data.HOST_NAME || device.name,
    model: data.DEVICE_TYPE || 'Kiloview',
    enabled,
    signal: !enabled ? 'unknown' : locked ? 'locked' : 'none',
    inputLabel: input,
    multicast: multicast(ndi.NDI_CONNECTION),
    lines: [
      [
        input,
        enabled ? (locked ? format || 'signal locked' : 'no signal') : 'NDI off',
        ndi.NDI_CONNECTION ? transportLabel(ndi.NDI_CONNECTION) : '',
        ndi.FRIENDLY_NAME || '',
      ]
        .filter(Boolean)
        .join(' · '),
    ],
  };
}

async function pollDevice(device) {
  const base = {
    id: device.id,
    name: device.name,
    host: device.host,
    type: device.type,
    checkedAt: new Date().toISOString(),
  };
  try {
    let reading;
    if (device.type === 'birddog') reading = await pollBirdDog(device);
    else if (device.type === 'kiloview-re3') reading = await pollRe3(device);
    else if (device.type === 'kiloview-ren') reading = await pollRen(device);
    else reading = { reachable: false, error: `Unknown device type ${device.type}.` };

    if (reading.presetLevel) {
      return {
        ...base,
        name: reading.name || device.name,
        model: reading.model || '',
        level: reading.presetLevel,
        message: reading.presetMessage,
        lines: reading.lines || [],
      };
    }
    const judged = assessFacts({
      reachable: reading.reachable,
      error: reading.error,
      enabled: reading.enabled,
      signal: reading.signal,
      inputLabel: reading.inputLabel || 'NDI',
      multicast: reading.multicast,
      linkMbps: reading.linkMbps ?? null,
    });
    return {
      ...base,
      name: reading.name || device.name,
      model: reading.model || '',
      level: judged.level,
      message: judged.message,
      lines: reading.lines || [],
    };
  } catch (err) {
    const judged = assessFacts({ reachable: false, error: err.message || 'No reply from the device.', inputLabel: 'NDI' });
    return { ...base, level: judged.level, message: judged.message, lines: [], model: '' };
  }
}

function rememberClientRates(clients) {
  const now = Date.now();
  const next = new Map();
  for (const client of clients) {
    const prev = state.clientsByIp.get(client.ip);
    let txMbps = null;
    let rxMbps = null;
    if (prev && client.txBytes != null && prev.txBytes != null && now > prev.at) {
      const seconds = (now - prev.at) / 1000;
      txMbps = Math.max(0, (client.txBytes - prev.txBytes) * 8 / seconds / 1e6);
      rxMbps = Math.max(0, (client.rxBytes - prev.rxBytes) * 8 / seconds / 1e6);
    }
    next.set(client.ip, { ...client, txMbps, rxMbps, at: now });
  }
  state.clientsByIp = next;
}

function pickNumber(...values) {
  for (const value of values) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function normalizeClient(raw, switches) {
  const ip = raw.last_ip || raw.ipAddress || raw.ip || raw.lastIp || raw.ipv4 || '';
  if (!ip) return null;
  const type = String(raw.type || raw.connectionType || raw.access?.type || '');
  const switchMac = String(raw.sw_mac || '').toLowerCase();
  return {
    ip: String(ip),
    name: String(raw.hostname || raw.name || raw.display_name || raw.displayName || ''),
    mac: String(raw.mac || raw.macAddress || ''),
    wireless: raw.is_wired === false || /wireless|wifi/i.test(type),
    txBytes: pickNumber(raw['wired-tx_bytes'], raw.tx_bytes, raw.txBytes),
    rxBytes: pickNumber(raw['wired-rx_bytes'], raw.rx_bytes, raw.rxBytes),
    linkMbps: pickNumber(raw.wired_rate_mbps, raw.linkSpeedMbps, raw.wiredRateMbps),
    port: raw.sw_port ?? raw.portIdx ?? raw.swPort ?? null,
    switchName: switches.get(switchMac) || '',
  };
}

async function pollUnifi(config) {
  const key = config.unifi.apiKey;
  if (!key) {
    return { configured: false, ok: false, message: 'Add an integration API key to read switch ports.' };
  }
  let url;
  try {
    url = new URL(config.unifi.baseUrl);
  } catch {
    return { configured: true, ok: false, message: 'UniFi address in the config is not a URL.' };
  }
  if (!isPrivateHost(url.hostname)) {
    return { configured: true, ok: false, message: 'UniFi address must be a private LAN host.' };
  }
  const site = encodeURIComponent(config.unifi.siteId || 'default');
  const request = (path) => requestJson({
    protocol: url.protocol === 'https:' ? 'https' : 'http',
    host: url.hostname,
    port: url.port || (url.protocol === 'https:' ? 443 : 80),
    path,
    headers: { Accept: 'application/json', 'X-API-KEY': key },
    timeoutMs: 4000,
  });
  try {
    const [staRes, devRes] = await Promise.all([
      request(`/proxy/network/api/s/${site}/stat/sta`),
      request(`/proxy/network/api/s/${site}/stat/device`),
    ]);
    if (staRes.status === 401 || staRes.status === 403) {
      return { configured: true, ok: false, message: 'UniFi rejected the API key.' };
    }
    const stations = staRes.json?.data;
    if (!Array.isArray(stations)) {
      return { configured: true, ok: false, message: `UniFi returned HTTP ${staRes.status}.` };
    }
    const switches = new Map();
    for (const device of devRes.json?.data || []) {
      const mac = String(device.mac || device.macAddress || '').toLowerCase();
      if (mac) switches.set(mac, device.name || device.model || mac);
    }
    const clients = stations.map((raw) => normalizeClient(raw, switches)).filter(Boolean);
    rememberClientRates(clients);
    return {
      configured: true,
      ok: true,
      message: `${clients.length} clients on the gateway.`,
      clientCount: clients.length,
    };
  } catch (err) {
    return { configured: true, ok: false, message: `UniFi gateway did not answer (${err.message}).` };
  }
}

function applyUnifi(device) {
  const client = state.clientsByIp.get(device.host);
  if (!client) return device;
  const lines = [...device.lines];
  const where = [
    client.wireless ? 'Wi-Fi' : 'wired',
    [client.switchName, client.port != null ? `port ${client.port}` : ''].filter(Boolean).join(' '),
    client.linkMbps ? `${client.linkMbps} Mbps` : '',
  ].filter(Boolean).join(' · ');
  if (where) lines.push(`UniFi · ${where}`);
  let level = device.level;
  let message = device.message;
  if (client.wireless) {
    level = 'down';
    message = 'This encoder is on Wi-Fi. NDI needs a wired port.';
  } else if (client.linkMbps != null && client.linkMbps <= 100) {
    const note = `The switch port is linked at ${client.linkMbps} Mbps.`;
    if (level === 'ok' || level === 'idle') level = 'warn';
    if (!message.includes('Mbps')) message = `${message} ${note}`;
  }
  return { ...device, level, message, lines };
}

function applyReceiver(config) {
  const host = config.receiver.host;
  if (!host) return null;
  const client = state.clientsByIp.get(host);
  const nic = config.receiver.nicMbps || 1000;
  const row = {
    name: config.receiver.name,
    host,
    txMbps: client?.txMbps ?? null,
    rxMbps: client?.rxMbps ?? null,
    nicMbps: nic,
    level: 'idle',
    message: client ? 'Waiting for a second sample to measure throughput.' : 'Waiting for UniFi to report this PC.',
  };
  if (client?.txMbps != null && client?.rxMbps != null) {
    const used = Math.max(client.txMbps, client.rxMbps);
    const pct = Math.round((used / nic) * 100);
    row.message = `Using about ${used.toFixed(0)} Mbps of ${nic} Mbps (${pct}%).`;
    row.level = pct >= 70 ? 'warn' : 'ok';
  }
  return row;
}

function probePort(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: timeoutMs }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function scanPeers(config) {
  const locals = new Set();
  const hosts = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      locals.add(entry.address);
      if (entry.netmask === '255.255.255.0') {
        const prefix = entry.address.split('.').slice(0, 3).join('.');
        for (let i = 1; i < 255; i += 1) hosts.push(`${prefix}.${i}`);
      }
    }
  }
  const known = new Set(config.devices.map((device) => device.host));
  const unique = [...new Set(hosts)].filter((host) => !known.has(host));
  const open = [];
  const queue = unique.slice();
  async function worker() {
    while (queue.length) {
      const host = queue.pop();
      if (await probePort(host, 5960, 250)) open.push(host);
    }
  }
  await Promise.all(Array.from({ length: 40 }, worker));
  open.sort((a, b) => Number(a.split('.')[3]) - Number(b.split('.')[3]));
  return open.map((host) => ({
    host,
    name: locals.has(host) ? 'This computer' : 'NDI port open',
    message: locals.has(host)
      ? 'NDI port 5960 is open on the broadcast PC.'
      : 'Something else on the LAN is speaking NDI. It is not one of the configured encoders.',
  }));
}

async function pollOnce() {
  const config = state.config || loadConfig();
  state.config = config;
  const [devices, unifi] = await Promise.all([
    Promise.all(config.devices.map(pollDevice)),
    pollUnifi(config),
  ]);
  const withNetwork = devices.map((device) => applyUnifi(device));
  const overall = withNetwork.length ? worst(withNetwork.map((device) => device.level)) : 'idle';
  state.snapshot = {
    ok: true,
    localOnly: false,
    updatedAt: new Date().toISOString(),
    overall,
    summary: summarize(withNetwork),
    devices: withNetwork,
    peers: state.snapshot.peers,
    peersChecked: state.snapshot.peersChecked,
    unifi,
    receiver: unifi.ok ? applyReceiver(config) : {
      name: config.receiver.name,
      host: config.receiver.host,
      level: 'idle',
      message: 'Throughput appears here after UniFi accepts an API key.',
    },
  };
}

function schedule(delay) {
  state.timer = setTimeout(async () => {
    if (!state.running) return;
    if (!state.polling) {
      state.polling = true;
      try {
        await pollOnce();
      } catch (err) {
        state.snapshot = { ...state.snapshot, summary: err.message || 'NDI check failed.' };
      } finally {
        state.polling = false;
      }
    }
    if (state.running) schedule(state.config?.pollMs || 2000);
  }, delay);
}

export function startNdiHealthWatcher() {
  if (state.running || process.env.VERCEL) return;
  state.running = true;
  state.config = loadConfig();
  schedule(0);
  const scan = async () => {
    if (!state.running) return;
    try {
      const peers = await scanPeers(state.config || loadConfig());
      state.snapshot = { ...state.snapshot, peers, peersChecked: true };
    } catch {
      // A missed scan leaves the previous peer list in place.
    }
    if (state.running) state.scanTimer = setTimeout(scan, 60000);
  };
  state.scanTimer = setTimeout(scan, 4000);
}

export async function handleNdiHealth(req, res) {
  if (process.env.VERCEL) {
    res.status(200).json({
      ok: false,
      localOnly: true,
      summary: 'NDI health runs on the broadcast PC, where the encoders and the UniFi gateway are reachable.',
      devices: [],
      peers: [],
      unifi: { configured: false, ok: false, message: '' },
    });
    return;
  }
  if (!state.running) startNdiHealthWatcher();

  if (req.method === 'POST') {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.action === 'set-unifi-key') {
      const apiKey = String(body.apiKey || '').trim();
      if (apiKey && (apiKey.length < 8 || apiKey.length > 300 || /[\r\n]/.test(apiKey))) {
        res.status(400).json({ error: 'That API key does not look usable.' });
        return;
      }
      const config = loadConfig();
      config.unifi.apiKey = apiKey;
      saveConfig(config);
      state.config = config;
      res.json({ ok: true, configured: Boolean(apiKey) });
      return;
    }
    res.status(400).json({ error: 'Unknown action.' });
    return;
  }

  res.json(getNdiHealthSnapshot());
}
