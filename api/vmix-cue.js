/**
 * On-air graphic cue bus for the vMix browser input.
 * The overlay page long-polls this. A URL hit plays the graphic even when
 * that browser input is not the selected window in vMix.
 *
 *   GET /api/vmix-cue?g=l     lower third in
 *   GET /api/vmix-cue?g=o     out
 *   GET /api/vmix-cue?g=c     clear
 *   GET /api/vmix-cue?g=n     next race (overlay resolves it, then announces the race)
 *   GET /api/vmix-cue?g=p     previous race
 *   GET /api/vmix-cue?g=w&lane=4
 *   GET /api/vmix-cue?race=12 the shared graphics race (hub and vMix both follow this)
 *
 * State is in-memory for the local Node process (race-day server).
 * liveRace is the last announced race and stays put when a later graphic cue arrives.
 */

const WAIT_MS = 25000;

const CV_MODES = new Set(['leader', 'start', 'identify', 'timing']);

let cue = {
    id: 0,
    action: null,
    graphic: null,
    lane: null,
    race: null,
    step: null,
    t: 0,
    liveRace: null,
    cvMode: null,
    laneMap: [],
};

/** Last race announced by the hub or the overlay. Survives later graphic cues. */
let sharedRace = null;
/** CV job selected by the graphic key. Survives later non-CV cues. */
let sharedMode = null;
/** Slot → lane locks for the current race. Cleared when the race changes. */
let sharedLaneMap = [];

const waiters = new Set();

function cors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
    res.setHeader('Cache-Control', 'no-store');
}

function field(src, ...keys) {
    for (const key of keys) {
        if (src[key] == null) continue;
        const value = String(src[key]).trim();
        if (value) return value;
    }
    return '';
}

function slug(raw) {
    return String(raw || '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 24);
}

function parseLaneMap(raw) {
    let list = raw;
    if (typeof raw === 'string') {
        const text = raw.trim();
        if (!text) return [];
        if (text.startsWith('[')) {
            try {
                list = JSON.parse(text);
            } catch {
                return [];
            }
        } else {
            list = text.split(',').map((part) => {
                const [slot, lane] = part.split(':');
                return { slot, lane, locked: true };
            });
        }
    }
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (const row of list) {
        const slot = parseInt(row?.slot, 10);
        const lane = parseInt(row?.lane, 10);
        if (!Number.isFinite(slot) || !Number.isFinite(lane)) continue;
        if (slot < 1 || lane < 1 || slot > 16 || lane > 16) continue;
        if (seen.has(slot)) continue;
        seen.add(slot);
        out.push({ slot, lane, locked: row?.locked !== false });
    }
    out.sort((a, b) => a.slot - b.slot);
    return out;
}

function parseCue(src) {
    const rawG = slug(field(src, 'g', 'graphic'));
    const rawAction = slug(field(src, 'action', 'a'));
    let action = null;
    let graphic = null;
    let step = null;

    // g=next / g=prev are graphics (race bugs). g=n / g=p step the live race number.
    if (rawG === 'o' || rawG === 'out' || rawAction === 'out' || rawAction === 'o') {
        action = 'out';
    } else if (rawG === 'c' || rawG === 'clear' || rawAction === 'clear' || rawAction === 'c') {
        action = 'clear';
    } else if (rawG === 'n' || (rawAction === 'next' && rawG !== 'next')) {
        action = 'step';
        step = 1;
    } else if (
        rawG === 'p' ||
        rawAction === 'previous' ||
        (rawAction === 'prev' && rawG !== 'prev')
    ) {
        action = 'step';
        step = -1;
    } else if (rawG || rawAction === 'in') {
        action = 'in';
        graphic = rawG || null;
    }

    if (!rawG && !rawAction && src.n != null) {
        action = 'step';
        step = 1;
    } else if (!rawG && !rawAction && src.p != null) {
        action = 'step';
        step = -1;
    }

    if (src.step != null && String(src.step).trim() !== '') {
        const n = Number(src.step);
        if (n === 1 || n === -1) {
            step = n;
            if (!action) action = 'step';
        }
    }

    let lane = null;
    if (src.lane != null && String(src.lane).trim() !== '') {
        const n = parseInt(src.lane, 10);
        if (n >= 1 && n <= 10) lane = n;
    }

    let race = null;
    if (src.race != null && String(src.race).trim() !== '') {
        const value = String(src.race).trim().slice(0, 32);
        if (/^[A-Za-z0-9][A-Za-z0-9 ._()\-]{0,31}$/.test(value)) race = value;
    }

    const modeRaw = slug(field(src, 'mode', 'cvMode', 'cv_mode'));
    const cvMode = CV_MODES.has(modeRaw) ? modeRaw : null;

    let laneMap = null;
    if (src.laneMap != null || src.lane_map != null || src.map != null) {
        laneMap = parseLaneMap(src.laneMap ?? src.lane_map ?? src.map);
    }
    const clearMap =
        src.clearMap === '1' ||
        src.clearMap === 'true' ||
        src.clearMap === true ||
        src.clearmap === '1';

    if (!action && cvMode) action = 'mode';
    if (!action && laneMap) action = 'lanemap';
    if (!action && clearMap) action = 'clearmap';
    if (!action && lane != null) action = 'lane';
    if (!action && race) action = 'race';
    if (!action) return null;
    if (action === 'in' && !graphic) return null;

    return { action, graphic, lane, race, step, cvMode, laneMap, clearMap };
}

function publish(next) {
    const raceChanged = Boolean(next.race && next.race !== sharedRace);
    if (next.race) sharedRace = next.race;
    if (raceChanged || next.clearMap) sharedLaneMap = [];
    if (Array.isArray(next.laneMap)) sharedLaneMap = next.laneMap;
    if (next.cvMode) sharedMode = next.cvMode;
    cue = {
        id: cue.id + 1,
        action: next.action,
        graphic: next.graphic,
        lane: next.lane,
        race: next.race,
        step: next.step,
        t: Date.now(),
        liveRace: sharedRace,
        cvMode: sharedMode,
        laneMap: sharedLaneMap,
    };
    const pending = [...waiters];
    waiters.clear();
    for (const wake of pending) wake(cue);
    const label = [cue.action, cue.graphic, cue.lane != null ? `lane ${cue.lane}` : '', cue.race ? `race ${cue.race}` : '']
        .filter(Boolean)
        .join(' ');
    console.log(`[vmix-cue] ${label}`);
    return cue;
}

function waitForCue(seenId) {
    if (cue.id !== seenId) return Promise.resolve(cue);
    return new Promise((resolve) => {
        let settled = false;
        const finish = (next) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            waiters.delete(finish);
            resolve(next);
        };
        const timer = setTimeout(() => finish(cue), WAIT_MS);
        waiters.add(finish);
        if (cue.id !== seenId) finish(cue);
    });
}

function wantsHtml(req) {
    const accept = String(req.headers?.accept || req.headers?.Accept || '');
    return accept.includes('text/html') && !accept.includes('application/json');
}

function esc(value) {
    return String(value).replace(/[&<>"]/g, (ch) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
    })[ch]);
}

function cueLabel(row) {
    if (!row?.action) return 'Waiting';
    if (row.action === 'in') return `Graphic in: ${row.graphic}`;
    if (row.action === 'out') return 'Out';
    if (row.action === 'clear') return 'Clear';
    if (row.action === 'step') return row.step === -1 ? 'Previous race' : 'Next race';
    if (row.action === 'lane') return `Lane ${row.lane}`;
    if (row.action === 'race') return `Race ${row.race}`;
    if (row.action === 'mode') return `CV ${row.cvMode}`;
    if (row.action === 'lanemap') return `Crew map ${row.laneMap?.length || 0}`;
    if (row.action === 'clearmap') return 'Crew map cleared';
    return row.action;
}

function sendHtml(res, row) {
    const title = esc(cueLabel(row));
    const body = `<!doctype html>
<meta charset="utf-8">
<title>${title}</title>
<body style="margin:0;background:#121418;color:#f2f4f8;font:18px/1.45 Segoe UI,sans-serif">
<main style="max-width:36rem;padding:2rem">
<p style="margin:0 0 .4rem;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#8d97a8">vMix cue</p>
<h1 style="margin:0 0 .8rem;font-size:1.6rem">${title}</h1>
<p style="margin:0;color:#c5ccd6">The overlay already open in vMix plays this without that browser input being selected.</p>
</main>`;
    res.status(200);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(body);
}

function inputOf(req) {
    const query = req.query && typeof req.query === 'object' ? req.query : {};
    const body = req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body : {};
    return { ...body, ...query };
}

export default async function handler(req, res) {
    cors(res);
    const method = String(req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') {
        res.status(204).end();
        return;
    }
    if (method !== 'GET' && method !== 'POST') {
        res.status(405).json({ error: 'Use GET or POST' });
        return;
    }

    const src = inputOf(req);
    const next = parseCue(src);
    if (next) {
        const row = publish(next);
        if (wantsHtml(req)) {
            sendHtml(res, row);
            return;
        }
        res.status(200).json({ ok: true, ...row });
        return;
    }

    if (src.boot === '1' || src.boot === 'true') {
        res.status(200).json(cue);
        return;
    }

    const afterRaw = src.after;
    const hasAfter = afterRaw != null && String(afterRaw).trim() !== '';
    let row = cue;
    if (hasAfter) {
        const seen = Number(afterRaw);
        if (Number.isFinite(seen)) row = await waitForCue(seen);
    }
    if (typeof res.headersSent === 'boolean' && res.headersSent) return;
    res.status(200).json(row);
}
