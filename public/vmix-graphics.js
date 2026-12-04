/**
 * vMix broadcast graphics — title, lower third, draw, results, leader, tracker.
 * Keys: d/l/r/t = play in · w = leader · i = CV start (KRI and Karāpiro) · j = CV leaderboard (Milford) / CV positions (Karāpiro) · x = CV follow (Karāpiro) / CV leader (KRI) · h = hold (KRI) / CV crew tags (Milford) / CV boat tags (Karāpiro) · cvdraw = KRI CV lane tags (remote cue; keyboard C on the KRI page) · u = course underlay · s = schedule · v = speed chart · k = live tracking · m = weather · g = tracker (Milford) · 1–9 = leader lane · n/p = next/prev race · o = out.
 * KRI hold (h): URL fields reason|headline|detail|next (vMix-editable via Browser source URL).
 * URL on load: ?g=d  &race=1  &regatta=wktc2026r2  (&autoplay=1 to run in on load)
 * URL while on air (browser input does not need to be selected): /api/vmix-cue?g=l  (?g=o out, ?g=clear or ?g=c clear)
 */
const VG_GRAPHIC_ALIASES = {
    t: 'title',
    title: 'title',
    d: 'draw',
    draw: 'draw',
    l: 'lower',
    lower: 'lower',
    r: 'results',
    results: 'results',
    w: 'leader',
    leader: 'leader',
    x: 'cvleader',
    cvleader: 'cvleader',
    cvfollow: 'cvfollow',
    h: 'hold',
    hold: 'hold',
    holding: 'hold',
    onhold: 'hold',
    cvdraw: 'cvdraw',
    cvboattags: 'cvboattags',
    cvcrewtags: 'cvcrewtags',
    crewtags: 'cvcrewtags',
    u: 'coursescroll',
    coursescroll: 'coursescroll',
    course: 'coursescroll',
    cvcourse: 'cvcourse',
    cvsplits: 'cvsplits',
    splits: 'cvsplits',
    cvstart: 'cvstart',
    startlist: 'cvstart',
    cvpositions: 'cvpositions',
    positions: 'cvpositions',
    cvboard: 'cvboard',
    leaderboard: 'cvboard',
    cvleaderboard: 'cvboard',
    s: 'schedule',
    g: 'speed',
    map: 'speed',
    gps: 'speed',
    v: 'speedchart',
    speedchart: 'speedchart',
    chart: 'speedchart',
    m: 'weather',
    weather: 'weather',
    meteo: 'weather',
    k: 'livetracking',
    livetracking: 'livetracking',
    livetrack: 'livetracking',
    track: 'livetracking',
    tracking: 'livetracking',
    schedule: 'schedule',
    upcoming: 'schedule',
    drill: 'drill',
    drilldown: 'drill',
    crew: 'drill',
    suits: 'suits',
    rowsuits: 'suits',
    suitstrip: 'suitstrip',
    rowsuitstrip: 'suitstrip',
    lowersuits: 'lowersuits',
    l3suits: 'lowersuits',
    brand: 'brand',
    watermark: 'brand',
    nextrace: 'next',
    next: 'next',
    previous: 'prev',
    previousrace: 'prev',
    prev: 'prev',
    tracker: 'tracker',
};

/** Theme-aware shortcut → graphic (KRI / Karāpiro schedule on s). */
function vgGraphicFromShortcut(key) {
    const k = String(key || '').toLowerCase();
    if (k === 's' && vgIsCssOverlayTheme()) return 'schedule';
    if (vgIsKarapiroTheme()) {
        if (k === 'x') return 'cvfollow';
        if (k === 'h') return 'cvboattags';
    }
    if (k === 'x' && vgIsCssOverlayTheme()) return 'cvleader';
    if (k === 'h' && vgIsKriTheme()) return 'hold';
    if (k === 'c' && vgIsKriTheme()) return 'cvdraw';
    if (k === 'h' && vgIsMilfordTheme()) return 'cvcrewtags';
    if (k === 'h' && vgIsCssOverlayTheme() && !vgIsKriTheme()) return 'cvdraw';
    if (k === 'u' && vgIsCssOverlayTheme()) return vgIsKarapiroTheme() ? 'cvcourse' : 'coursescroll';
    if (k === 'm' && vgIsCssOverlayTheme()) return 'weather';
    if (vgIsKarapiroTheme()) {
        if (k === 'a') return 'suitstrip';
        if (k === 'f') return 'lowersuits';
        if (k === 'b') return 'brand';
        if (k === 'q') return 'speedchart';
        if (k === 'y') return 'cvsplits';
        if (k === 'i') return 'cvstart';
        if (k === 'j') return 'cvpositions';
        if (k === 'w') return 'livetracking';
        if (k === '0') return 'tracker';
    }
    if (k === 'j' && vgIsMilfordTheme()) return 'cvboard';
    if (k === 'i' && vgIsKriTheme()) return 'cvstart';
    return VG_GRAPHIC_ALIASES[k] || null;
}

function vgResolveGraphicAlias(raw) {
    const key = String(raw || '').toLowerCase();
    return vgGraphicFromShortcut(key) || VG_GRAPHIC_ALIASES[key] || raw;
}

const VG_HOLD_MS = 3000;
const VG_OUTRO_MS = 3000;
const VG_KRI_FADE_MS = 450;
const VG_KRI_LANE_STAGGER_MS = 60;
const VG_KRI_LANE_FADE_MS = 400;
/** Row slots on the KRI boards: a 5-boat and a 9-boat draw share one board size. */
const VG_KRI_BOARD_SLOTS = 9;
const VG_KRI_SCHEDULE_SLOTS = 7;
/** Rows cascade in, then leave in reverse order (last row first) before the head. */
const VG_KRI_ROW_SELECTOR = '.kri-rows > .kri-row';
const VG_MILFORD_FADE_MS = 500;
const VG_KARAPIRO_FADE_MS = 700;

const vgPlayback = {
    state: 'idle',
    graphic: null,
    introTimer: null,
    outroTimer: null,
    profileTimers: [],
    onVideoEnded: null,
    videoHoldTime: null,
};

/** True while CSV refresh rebuilds a graphic already on hold (skip intro motion). */
let vgHoldRefreshing = false;

const VG_THEMES = {
    kri: {
        label: 'KRI',
        backgrounds: {},
    },
    karapiro: {
        label: 'Karāpiro (Ged)',
        backgrounds: {},
    },
    'rnz-milford': {
        label: 'RNZ Milford',
        videoGraphics: true,
        backgrounds: {
            speed: 'assets/vmix/milford/tracker.webm',
            lower: 'assets/vmix/milford/lower.webm',
            draw: 'assets/vmix/milford/draw.webm',
            results: 'assets/vmix/milford/results.webm',
            leader: 'assets/vmix/milford/leader.webm',
        },
    },
    'beachsprints-milford': {
        label: 'Beach Sprints Milford',
        videoGraphics: true,
        backgrounds: {
            draw: 'assets/vmix/beachsprints/draw.webm',
            lower: 'assets/vmix/beachsprints/lower.webm',
        },
    },
};

const VG_MONTHS = {
    january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2,
    april: 3, apr: 3, may: 4, june: 5, jun: 5, july: 6, jul: 6,
    august: 7, aug: 7, september: 8, sep: 8, sept: 8, october: 9, oct: 9,
    november: 10, nov: 10, december: 11, dec: 11,
};

const vgState = {
    lookup: null,
    races: [],
    competitors: new Map(),
    results: new Map(),
    regattaCode: 'nzmm2026',
    regattaTitle: '',
    csvFingerprint: '',
};

function vgParseCsvLine(line) {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inQ) {
            if (c === '"' && line[i + 1] === '"') {
                cur += '"';
                i++;
            } else if (c === '"') inQ = false;
            else cur += c;
        } else if (c === '"') inQ = true;
        else if (c === ',') {
            out.push(cur);
            cur = '';
        } else cur += c;
    }
    out.push(cur);
    return out;
}

function vgParseDayHeader(line) {
    const m = line.match(
        /DAY\s+\d+:\s+\w+\s+(\d{1,2})(?:st|nd|rd|th)\s+(\w+)\s+(\d{4})/i,
    );
    if (!m) return { date: null, label: line.trim() };
    const month = VG_MONTHS[m[2].toLowerCase()];
    if (month === undefined) return { date: null, label: line.trim() };
    return {
        date: new Date(parseInt(m[3], 10), month, parseInt(m[1], 10)),
        label: line.trim(),
    };
}

function vgParseRaceLabel(raw) {
    const s = String(raw || '').trim();
    const withParen = s.match(/^(\d+)\s*\(([^)]*)\)\s*$/);
    if (withParen) {
        const inner = withParen[2].trim();
        const letter = inner.match(/^[A-Za-z]$/);
        return {
            raceNum: parseInt(withParen[1], 10),
            label: letter
                ? `${withParen[1]} (${letter[0].toUpperCase()})`
                : withParen[1],
        };
    }
    const plain = s.match(/^(\d+)$/);
    if (plain) return { raceNum: parseInt(plain[1], 10), label: plain[1] };
    return { raceNum: null, label: s };
}

function vgIsCrewCell(raw) {
    const t = String(raw || '').trim();
    if (!t || t === '-' || /^-+\s*$/.test(t)) return false;
    if (/cancelled/i.test(t)) return false;
    return true;
}

function vgParseTimeOnDay(timeStr, dayDate) {
    const m = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m || !dayDate) return null;
    return new Date(
        dayDate.getFullYear(),
        dayDate.getMonth(),
        dayDate.getDate(),
        parseInt(m[1], 10),
        parseInt(m[2], 10),
        0,
        0,
    );
}

function vgDaysheetColIndex(headerCols, name) {
    if (!headerCols?.length) return -1;
    const key = name.trim().toLowerCase();
    return headerCols.findIndex((h) => (h || '').trim().toLowerCase() === key);
}

function vgParseLanes(cols, headerCols) {
    if (headerCols?.length) {
        const lanes = [];
        for (let i = 0; i < headerCols.length; i++) {
            const h = (headerCols[i] || '').trim().toLowerCase();
            const m = h.match(/^lane[_\s-]?(\d+)$/);
            if (!m) continue;
            const code = (cols[i] || '').trim();
            if (!vgIsCrewCell(code)) continue;
            lanes.push({ lane: parseInt(m[1], 10), code });
        }
        lanes.sort((a, b) => a.lane - b.lane);
        if (lanes.length) return lanes;
        const hasLaneCols = headerCols.some((h) =>
            /^lane[_\s-]?\d+$/i.test((h || '').trim()),
        );
        if (!hasLaneCols) return [];
    }
    const lanes = [];
    for (let lane = 1; lane <= 9; lane++) {
        const idx = 5 + lane;
        if (idx >= cols.length - 1) break;
        const code = (cols[idx] || '').trim();
        lanes.push({ lane, code: vgIsCrewCell(code) ? code : null });
    }
    let lastUsed = 0;
    for (const l of lanes) if (l.code) lastUsed = l.lane;
    return lastUsed ? lanes.filter((l) => l.lane <= lastUsed) : lanes;
}

function vgParseDaysheet(text) {
    const races = [];
    let dayDate = null;
    let dayLabel = '';
    let headerCols = null;
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (/^DAY\s+\d+:/i.test(trimmed)) {
            const day = vgParseDayHeader(trimmed);
            dayDate = day.date;
            dayLabel = day.label;
            headerCols = null;
            continue;
        }
        if (!dayDate) continue;
        if (/^Race,/i.test(trimmed)) {
            headerCols = vgParseCsvLine(trimmed);
            continue;
        }
        const cols = vgParseCsvLine(trimmed);
        const info = vgParseRaceLabel(cols[0]);
        if (!info.raceNum) continue;
        const startAt = vgParseTimeOnDay(cols[1], dayDate);
        if (!startAt) continue;
        races.push({
            raceNum: info.raceNum,
            race: info.label,
            startAt,
            eventNum: cols[2].trim(),
            eventType: cols[3].trim(),
            round: cols[4].trim(),
            division: cols[5] ? cols[5].trim() : '',
            lanes: vgParseLanes(cols, headerCols),
            progression: (() => {
                if (headerCols) {
                    const idx = vgDaysheetColIndex(headerCols, 'progression');
                    return idx >= 0 ? (cols[idx] || '').trim() : '';
                }
                return cols[cols.length - 1] ? cols[cols.length - 1].trim() : '';
            })(),
            dayLabel,
        });
    }
    races.sort((a, b) => a.startAt - b.startAt);
    return races;
}

function vgParseCompetitors(text) {
    const map = new Map();
    let dayDate = null;
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (/^DAY\s+\d+:/i.test(trimmed)) {
            dayDate = vgParseDayHeader(trimmed).date;
            continue;
        }
        if (!dayDate || /^Race,/i.test(trimmed)) continue;
        const cols = vgParseCsvLine(trimmed);
        const info = vgParseRaceLabel(cols[0]);
        if (!info.raceNum) continue;
        const division = cols[5] ? cols[5].trim() : '';
        const eventNum = cols[2] ? cols[2].trim() : '';
        const key = `${info.label}|${division}|${eventNum}`;
        map.set(key, {
            race: info.label,
            raceNum: info.raceNum,
            division,
            eventNum,
            names: cols[6] ? cols[6].trim() : '',
        });
    }
    return map;
}

function vgParseResults(text) {
    const map = new Map();
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || !/^\d/.test(trimmed)) continue;
        const cols = vgParseCsvLine(trimmed);
        const raceNum = parseInt(cols[0], 10);
        if (!Number.isFinite(raceNum)) continue;
        const placings = [];
        for (let i = 6; i + 2 < cols.length; i += 3) {
            const place = parseInt(cols[i], 10);
            if (!Number.isFinite(place)) continue;
            placings.push({
                place,
                competitor: cols[i + 1].trim(),
                time: cols[i + 2].trim(),
            });
        }
        placings.sort((a, b) => a.place - b.place);
        map.set(raceNum, { status: cols[5].trim(), placings });
    }
    return map;
}

/** Livestream spelling: the macron sits on the second a. */
function vgPlaceName(text) {
    return String(text || '').replace(/Karapiro/g, 'Karāpiro');
}

function vgRegattaTitle() {
    const named = String(vgState.regattaTitle || '').trim();
    if (named) return vgPlaceName(named);
    const code = String(vgState.regattaCode || vgGetRegattaCode() || '').trim();
    return code ? code.toUpperCase() : '';
}

async function vgLoadRegattaTitle(code) {
    const archive = window.RegattaCsvArchive;
    if (archive?.getRegattaDisplayName) {
        const name = await archive.getRegattaDisplayName(code);
        if (name) return name;
    }
    return String(code || '').toUpperCase();
}

function vgGetRegattaCode() {
    const p = new URLSearchParams(location.search);
    if (p.get('regatta')) return p.get('regatta').trim().toLowerCase();
    if (window.AltitudeHdHub?.getRegattaCode) {
        return window.AltitudeHdHub.getRegattaCode();
    }
    try {
        return localStorage.getItem('altitudeHdRegattaCode_v1') || 'nzmm2026';
    } catch {
        return 'nzmm2026';
    }
}

function vgGetCsvUrl(fileId) {
    if (window.AltitudeHdHub?.buildCsvUrl) {
        return window.AltitudeHdHub.buildCsvUrl(vgGetRegattaCode(), fileId);
    }
    const code = vgGetRegattaCode();
    return `https://l.rowit.nz/altitude/${code}/${fileId}.csv`;
}

function vgIsCsvLike(text) {
    const t = String(text || '')
        .replace(/^\uFEFF/, '')
        .trim();
    if (window.AltitudeHdHub?.isCsvLike) return window.AltitudeHdHub.isCsvLike(t);
    if (t.length < 20 || !t.includes(',')) return false;
    if (/^<!doctype html/i.test(t) || /<html[\s>]/i.test(t)) return false;
    if (/nothing published/i.test(t)) return false;
    if (/event|race|day |competitor|lane_/i.test(t)) return true;
    // results.csv has no header. A race row looks like: 1,1P,e,1,"",Official,1,CAMC 1,4:34.40
    return /(?:^|\n)\s*\d+\s*,[^\n]*\b(?:official|provisional|unofficial)\b/i.test(t);
}

function vgHasLaneColumns(text) {
    return /(?:^|,)lane[_\s-]?\d+/im.test(String(text || ''));
}

async function vgFetchCsvRaw(url) {
    try {
        const res = await fetch(
            `/api/fetch-csv?url=${encodeURIComponent(url)}`,
        );
        if (res.ok) {
            const text = await res.text();
            if (vgIsCsvLike(text)) return text;
        }
    } catch {
        /* direct */
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!vgIsCsvLike(text)) throw new Error('Not a CSV');
    return text;
}

function vgAcceptRegattaFile(fileId, text) {
    if (!vgIsCsvLike(text)) return false;
    if (fileId === 'daysheet' && !vgHasLaneColumns(text)) return false;
    return true;
}

async function vgFetchRegattaFile(fileId) {
    const code = vgGetRegattaCode();
    let namesOnly = '';
    if (window.RegattaCsvArchive?.fetchRegattaCsv) {
        try {
            const text = await window.RegattaCsvArchive.fetchRegattaCsv(
                code,
                fileId,
            );
            if (vgAcceptRegattaFile(fileId, text)) return text;
            if (fileId === 'daysheet' && vgIsCsvLike(text)) namesOnly = text;
        } catch {
            /* local paths */
        }
    }
    const urls = window.AltitudeHdHub?.buildCsvUrlCandidates
        ? window.AltitudeHdHub.buildCsvUrlCandidates(code, fileId)
        : [vgGetCsvUrl(fileId)];
    for (const url of urls) {
        try {
            const text = await vgFetchCsvRaw(url);
            if (vgAcceptRegattaFile(fileId, text)) return text;
            if (fileId === 'daysheet' && vgIsCsvLike(text) && !namesOnly) namesOnly = text;
        } catch {
            /* next */
        }
    }
    const locals = [
        `data/rowit-live/${code}/${fileId}.csv`,
        window.AltitudeHdHub?.localCsvPath?.(code, fileId),
        `data/archives/${code}/latest/${fileId}.csv`,
        `data/${code}-${fileId}.csv`,
    ].filter(Boolean);
    if (fileId === 'daysheet') {
        locals.push(
            `data/rowit-live/${code}/competitors.csv`,
            window.AltitudeHdHub?.localCsvPath?.(code, 'competitors'),
            `data/archives/${code}/latest/competitors.csv`,
            `data/${code}-competitors.csv`,
        );
    }
    for (const path of [...new Set(locals)]) {
        try {
            const res = await fetch(path);
            if (!res.ok) continue;
            const text = await res.text();
            if (vgAcceptRegattaFile(fileId, text)) return text;
            if (fileId === 'daysheet' && vgIsCsvLike(text) && !namesOnly) namesOnly = text;
        } catch {
            /* next */
        }
    }
    return namesOnly;
}

async function vgFetchCsv(url) {
    if (window.RegattaCsvArchive?.fetchCsvUrl) {
        try {
            const text = await window.RegattaCsvArchive.fetchCsvUrl(url);
            if (vgIsCsvLike(text)) return text;
        } catch {
            /* fallback */
        }
    }
    return vgFetchCsvRaw(url);
}

async function vgLoadLookup() {
    const res = await fetch('data/ahd-lookup.json');
    if (!res.ok) throw new Error('Lookup file missing');
    return res.json();
}

function vgLookupToken(map, token) {
    if (!map || !token) return token;
    if (map[token]) return map[token];
    const lower = token.toLowerCase();
    for (const [k, v] of Object.entries(map)) {
        if (k.toLowerCase() === lower) return v;
    }
    return token;
}

/** Normalize RowIT boat tokens to broadcast codes (2x, 4x-, 4x+, 8+). */
function vgFormatBoatCode(token) {
    const raw = String(token || '')
        .replace(/\s*\([^)]*\)\s*$/, '')
        .trim();
    if (!raw) return '';
    // Longer forms first so 4X- / 4X+ win over bare 4X / 4-
    const m = raw.match(/^(8X?\+|8X-|8X|8\+|4X\+|4X-|4X|4\+|4-|2X-|2X|2-|1X)$/i);
    if (!m) return raw;
    return m[1].replace(/X/gi, 'x');
}

function vgIsBoatToken(token) {
    return /^(8X?\+|8X-|8X|8\+|4X\+|4X-|4X|4\+|4-|2X-|2X|2-|1X)(\s*\([^)]*\))?$/i.test(
        String(token || '').trim(),
    );
}

function vgIsMastersToken(token) {
    return /^(mst|masters?)$/i.test(String(token || '').trim());
}

function vgIsAgeBandToken(token) {
    // Masters letter bands include ranges like A-C / D-F / G-M
    return /^[A-M](?:-[A-M])?$/i.test(String(token || '').trim());
}

/**
 * Expand RowIT event codes for on-air titles.
 * e.g. "W Mst C 2X" → "Womens Masters C 2x"
 */
function vgExpandEventName(eventType, lookup) {
    if (!eventType) return eventType;
    const parts = String(eventType)
        .replace(/\s*\([^)]*\)/g, '')
        .trim()
        .replace(/\s+/g, ' ')
        .split(' ')
        .filter(Boolean);
    if (!parts.length) return eventType;

    const genderOf = (tok) => (lookup ? vgLookupToken(lookup.gender, tok) : tok);
    const classOf = (tok) => (lookup ? vgLookupToken(lookup.class, tok) : tok);

    const mstIdx = parts.findIndex(vgIsMastersToken);
    if (mstIdx >= 0) {
        const g = genderOf(parts[0]);
        let age = '';
        let boat = '';
        for (const part of parts.slice(mstIdx + 1)) {
            if (vgIsBoatToken(part)) {
                boat = vgFormatBoatCode(part);
            } else if (!age) {
                age = part;
            }
        }
        if (!boat) {
            const last = parts[parts.length - 1];
            if (vgIsBoatToken(last)) boat = vgFormatBoatCode(last);
        }
        return [g, 'Masters', age, boat].filter(Boolean).join(' ');
    }

    // Masters novice codes: W MNv 4X+, Mx MNw 2X
    if (parts.length >= 2 && /^(MNv|MNw)$/i.test(parts[1])) {
        const g = genderOf(parts[0]);
        const boatTok = parts.slice(2).find(vgIsBoatToken) || parts[parts.length - 1];
        const boat = vgIsBoatToken(boatTok) ? vgFormatBoatCode(boatTok) : boatTok;
        return [g, 'Masters Novice', boat].filter(Boolean).join(' ');
    }

    // Age-band masters without Mst: M A-C 2-, Mx G-M 2X
    if (
        parts.length >= 3 &&
        vgIsAgeBandToken(parts[1]) &&
        vgIsBoatToken(parts[parts.length - 1])
    ) {
        const g = genderOf(parts[0]);
        return [g, 'Masters', parts[1], vgFormatBoatCode(parts[parts.length - 1])].join(' ');
    }

    if (parts.length >= 3) {
        const g = genderOf(parts[0]);
        const mid = parts
            .slice(1, -1)
            .map((part) => classOf(part))
            .join(' ');
        const last = parts[parts.length - 1];
        const boat = vgIsBoatToken(last)
            ? vgFormatBoatCode(last)
            : lookup
              ? vgLookupToken(lookup.boat, last)
              : last;
        return `${g} ${mid} ${boat}`.replace(/\s+/g, ' ').trim();
    }

    if (parts.length >= 2) {
        const head = classOf(parts[0]);
        const rest = parts
            .slice(1)
            .map((part) => (vgIsBoatToken(part) ? vgFormatBoatCode(part) : part))
            .join(' ');
        return `${head} ${rest}`.trim();
    }

    return eventType;
}

function vgParseClubCode(raw) {
    const s = String(raw || '').trim();
    if (!s) return { id: '', crewNum: '', age: '', composite: false };
    const ageM = s.match(/^(.*?)\s*\(([A-Za-z])\*?\)\s*$/);
    const core = (ageM ? ageM[1] : s).trim();
    const age = ageM ? ageM[2].toUpperCase() : '';
    const m = core.match(/^([A-Za-z]{2,6})(\*?)(?:\s+(\d+))?$/);
    if (!m) return { id: '', crewNum: '', age, composite: /\*/.test(s) };
    return {
        id: m[1].toLowerCase(),
        crewNum: m[3] || '',
        age,
        composite: m[2] === '*',
    };
}

function vgClubInfo(clubId, lookup) {
    const raw = String(clubId || '')
        .toLowerCase()
        .replace(/\*+$/, '');
    if (!raw) return { name: '', logoUrl: null };
    const clubs = lookup?.clubs;
    if (!clubs) return { name: raw.toUpperCase(), logoUrl: null };
    let c = clubs[raw];
    if (!c && raw.length <= 3) {
        const hits = Object.keys(clubs).filter((k) => k !== 'comp' && k.startsWith(raw));
        if (hits.length) c = clubs[hits[0]];
    }
    if (!c) return { name: raw.toUpperCase(), logoUrl: null };
    const logoUrl = c.logo
        ? `assets/school-logos/${encodeURIComponent(c.logo)}`
        : null;
    return { name: c.name, logoUrl };
}

/** Live-race labels for KRI speed chart / live tracking (demo traces unchanged). */
function vgBuildSpeedChartRaceContext() {
    const race = vgFindRace(vgGetRaceParam());
    if (!race) return null;
    const lanes = (race.lanes || [])
        .filter((entry) => entry.code)
        .sort((a, b) => a.lane - b.lane)
        .map((entry) => {
            const club = vgParseClubCode(entry.code);
            const info = vgClubInfo(club.id, vgState.lookup);
            return {
                lane: entry.lane,
                label: info.name,
                shortLabel: club.id ? club.id.toUpperCase() : String(entry.code || '').trim(),
                logoUrl: info.logoUrl,
            };
        });
    return {
        event: vgExpandEventName(race.eventType, vgState.lookup),
        round: race.round || '',
        race: race.race,
        lanes,
    };
}

const VG_LS_LIVE_RACE = 'altitudeHdLiveRace_v1';
const VG_LS_LEADER_LANE = 'altitudeHdLeaderLane_v1';
const VG_LS_TRIGGER = 'altitudeHdVmixTrigger_v1';
const VG_LS_SPEED = 'altitudeHdSpeedVmix_v1';
const VG_DEFAULT_LEADER_LANE = 4;

/** In-page live race. The cue-bus liveRace wins over a preset ?race= URL. */
let vgLiveRaceOverride = null;
/** Race last announced on /api/vmix-cue. This is the broadcast race. */
let vgCentralRace = null;
/** Milford / KRI leader overlay: selected lane 1–9 from current draw. */
let vgLeaderLane = null;

function vgInitLiveRaceOverride() {
    // Do not seed from ?race=. A preset URL used to pin the graphic on a
    // different race from the cue bus. The URL is only a fallback until
    // /api/vmix-cue reports liveRace (see vgGetRaceParam).
}

function vgAdoptCentralRace(raceLabel) {
    const race = String(raceLabel || '').trim();
    if (!race) return false;
    const previous = vgCentralRace || vgLiveRaceOverride || '';
    if (previous && previous !== race) {
        window.AltitudeHdCvBroadcast?.clearLocalMap?.();
    }
    const changed = vgCentralRace !== race;
    vgCentralRace = race;
    vgLiveRaceOverride = race;
    try {
        localStorage.setItem(VG_LS_LIVE_RACE, race);
    } catch {
        /* ignore */
    }
    if (!changed) return false;
    try {
        document.dispatchEvent(
            new CustomEvent('altitudehd:liverace', { detail: { race, source: 'cue' } }),
        );
    } catch {
        /* ignore */
    }
    return true;
}

function vgGetRaceParam() {
    if (vgCentralRace) return vgCentralRace;
    if (vgLiveRaceOverride != null && String(vgLiveRaceOverride).trim() !== '') {
        return String(vgLiveRaceOverride).trim();
    }
    const urlRace = new URLSearchParams(location.search).get('race');
    if (urlRace != null && String(urlRace).trim() !== '') {
        return String(urlRace).trim();
    }
    if (window.AltitudeHdLiveRace?.getLiveRace) {
        return window.AltitudeHdLiveRace.getLiveRace();
    }
    try {
        const stored = localStorage.getItem(VG_LS_LIVE_RACE);
        if (stored != null && String(stored).trim()) return String(stored).trim();
    } catch {
        /* ignore */
    }
    return null;
}

function vgFindRace(raceParam) {
    if (!vgState.races.length) return null;
    const p = String(raceParam || '').trim();
    if (!p) return vgState.races[0];
    const exact = vgState.races.find((r) => r.race === p);
    if (exact) return exact;
    const num = parseInt(p, 10);
    const letter = p.match(/\(([A-Za-z])\)/i)?.[1]?.toUpperCase();
    const found = vgState.races.find((r) => {
        if (r.raceNum !== num) return false;
        if (letter && !r.race.includes(`(${letter})`)) return false;
        return true;
    });
    return found || vgState.races.find((r) => r.raceNum === num) || vgState.races[0];
}

/** Upcoming races from live/dashboard race (includes current), daysheet order. */
function vgGetUpcomingRaces(raceParam, count = 10) {
    const races = vgState.races;
    if (!races.length) return { current: null, upcoming: [] };
    const current = vgFindRace(raceParam);
    if (!current) return { current: null, upcoming: races.slice(0, count) };
    let startIdx = races.findIndex((r) => r.race === current.race);
    if (startIdx < 0) {
        startIdx = races.findIndex((r) => r.raceNum === current.raceNum);
    }
    if (startIdx < 0) startIdx = 0;
    return {
        current,
        upcoming: races.slice(startIdx, startIdx + count),
    };
}

function vgCurrentRaceNumber(raceParam) {
    const current = vgFindRace(raceParam);
    if (current && Number.isFinite(current.raceNum)) return current.raceNum;
    const num = parseInt(String(raceParam || ''), 10);
    return Number.isFinite(num) ? num : null;
}

/** Next/previous race by daysheet race number (+1 / −1), not array index. */
function vgFindRaceByNumberStep(delta) {
    const races = vgState.races;
    if (!races.length) return null;
    const param = vgGetRaceParam();
    const num = vgCurrentRaceNumber(param);
    if (!Number.isFinite(num)) return races[0];

    const targetNum = num + delta;
    const exact = races.find((r) => r.raceNum === targetNum);
    if (exact) return exact;

    if (delta > 0) {
        return races.find((r) => r.raceNum > num) || races[races.length - 1];
    }
    for (let i = races.length - 1; i >= 0; i--) {
        if (races[i].raceNum < num) return races[i];
    }
    return races[0];
}

function vgSetLiveRace(raceLabel) {
    const race = String(raceLabel || '').trim();
    if (!race) return;
    // Local step (n/p). The cue publish makes this the shared race.
    // Do not call the hub setter: that posts lane-map slot objects and
    // used to follow a cue with a live_race write that cleared cv_mode.
    vgAdoptCentralRace(race);
}

/** Tell the hub the race this overlay just landed on. A race-only cue does not step again. */
function vgPublishLiveRace() {
    if (!vgCueListenEnabled()) return;
    const race = vgGetRaceParam();
    if (!race) return;
    const params = new URLSearchParams();
    params.set('race', race);
    fetch(`/api/vmix-cue?${params}`, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
    }).catch(() => {});
}

/** Graphic keys select the CV job. Draw, lower third, and results leave the job alone. */
function vgPublishCvMode(graphic) {
    const broadcast = window.AltitudeHdCvBroadcast;
    if (!broadcast?.modeForGraphic || !vgCueListenEnabled()) return;
    const mode = broadcast.modeForGraphic(graphic);
    if (!mode) return;
    const race = vgGetRaceParam();
    if (race) broadcast.ingestCue?.({ liveRace: race });
    // A second press of the same key must put the job back. publishMode
    // skips the laptop when this page already remembers the mode.
    if (mode === broadcast.getMode?.()) {
        broadcast.pushToLaptop?.({ source: 'cv-mode' }).catch(() => {});
        return;
    }
    broadcast.publishMode(mode).catch(() => {});
}

function vgStepLiveRace(delta) {
    const races = vgState.races;
    if (!races.length) {
        const num = vgCurrentRaceNumber(vgGetRaceParam());
        const base = Number.isFinite(num) ? num : 1;
        vgSetLiveRace(String(Math.max(1, base + delta)));
    } else {
        const next = vgFindRaceByNumberStep(delta);
        if (next) vgSetLiveRace(next.race);
    }
    vgRefreshLiveRaceContent();
    vgPublishLiveRace();
}

function vgFindDrawLane(race, laneNum) {
    if (!race?.lanes?.length) return null;
    return race.lanes.find((l) => l.lane === laneNum && l.code) || null;
}

function vgClampLeaderLane(value) {
    const n = parseInt(String(value), 10);
    if (!Number.isFinite(n)) return VG_DEFAULT_LEADER_LANE;
    return Math.min(9, Math.max(1, n));
}

function vgGetLeaderLane() {
    if (window.AltitudeHdLeaderLane?.getLeaderLane) {
        return vgClampLeaderLane(window.AltitudeHdLeaderLane.getLeaderLane());
    }
    try {
        const v = localStorage.getItem(VG_LS_LEADER_LANE);
        if (v != null && String(v).trim() !== '') {
            return vgClampLeaderLane(v);
        }
    } catch {
        /* ignore */
    }
    return VG_DEFAULT_LEADER_LANE;
}

function vgSetLeaderLane(laneNum) {
    const lane = vgClampLeaderLane(laneNum);
    vgLeaderLane = lane;
    try {
        localStorage.setItem(VG_LS_LEADER_LANE, String(lane));
    } catch {
        /* ignore */
    }
    document.dispatchEvent(
        new CustomEvent('altitudehd:leaderlane', { detail: { lane } }),
    );
    if (window.AltitudeHdLeaderLane?.syncLeaderLaneUi) {
        window.AltitudeHdLeaderLane.syncLeaderLaneUi();
    }
}

function vgApplyLeaderLane(laneNum, opts = {}) {
    if (!vgIsMilfordBroadcastTheme() && !vgIsKriTheme()) return;
    const race = vgFindRace(vgGetRaceParam());
    if (!race) return;
    if (!vgFindDrawLane(race, laneNum)) return;

    vgSetLeaderLane(laneNum);
    const layer = vgGetLayerEl();
    if (!layer) return;
    vgRenderLeader(layer, race, laneNum, opts);
    layer.classList.add('vg-layer--visible');
    if (vgPlayback.state !== 'idle') {
        layer.classList.remove('vg-layer--fade-out');
    }
    vgSyncLayerVisibility(layer);
}

function vgSelectLeaderLane(laneNum) {
    if (vgPlayback.graphic !== 'leader') return;
    if (!vgIsMilfordBroadcastTheme() && !vgIsKriTheme()) return;
    if (vgPlayback.state === 'idle') return;
    vgApplyLeaderLane(laneNum);
}

function vgShowLeaderForConfiguredLane(fadeIn = false) {
    if (!vgIsMilfordBroadcastTheme() && !vgIsKriTheme()) return;
    vgApplyLeaderLane(vgGetLeaderLane(), { fadeIn });
}

function vgRefreshLiveRaceContent() {
    const graphic = vgPlayback.graphic;
    if (!graphic || vgPlayback.state === 'idle') return;
    /* Dev layout tuning uses inline styles; CSV refresh would wipe unsaved drags. */
    if (vgIsLayoutDevMode()) return;

    if (vgIsCourseScrollGraphic(graphic)) {
        window.KriVmixCourseScroll?.updateRaceContext?.(vgBuildSpeedChartRaceContext());
        return;
    }

    const profile = vgGetVideoProfile(graphic);
    const layer = vgGetLayerEl();

    const prevRefresh = vgHoldRefreshing;
    vgHoldRefreshing = true;
    try {
        vgPrepareContent(graphic, vgGetRaceParam());
    } finally {
        vgHoldRefreshing = prevRefresh;
    }
    if (graphic === 'leader' && vgLeaderLane != null) {
        vgShowLeaderForConfiguredLane();
    }

    if (!profile.noText && layer) {
        layer.classList.add('vg-layer--visible');
        layer.classList.remove('vg-layer--fade-out');
        /* Keep hold stable on CSV refresh — fade-in is only for intro (see vgEnterHold). */
    }
}

function vgCompetitorNames(race, lane) {
    if (!vgState.competitors?.size) return '';
    const club = vgParseClubCode(lane?.code);
    const wantedDivs = [];
    if (club.crewNum) wantedDivs.push(String(club.crewNum));
    if (lane?.lane) wantedDivs.push(String(lane.lane));
    if (race?.division) wantedDivs.push(String(race.division));

    let byEvent = '';
    let byLaneDiv = '';
    let byRace = '';
    for (const v of vgState.competitors.values()) {
        if (!v?.names) continue;
        const sameRace =
            v.raceNum === race.raceNum ||
            (v.race && race.race && v.race === race.race);
        if (!sameRace) continue;
        if (race.eventNum && v.eventNum && String(v.eventNum) === String(race.eventNum)) {
            byEvent = v.names;
        }
        if (lane && wantedDivs.includes(String(v.division))) {
            byLaneDiv = v.names;
        }
        if (v.race === race.race || !byRace) byRace = v.names;
    }
    return byEvent || byLaneDiv || byRace || '';
}

function vgFormatTime(d) {
    return d.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
    });
}

function vgFormatScheduleTime(d) {
    return d
        .toLocaleTimeString(undefined, {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
        })
        .toLowerCase();
}

/** e.g. 12:15pm (no space before am/pm) */
function vgFormatCompactScheduleTime(d) {
    return vgFormatScheduleTime(d).replace(/\s+(am|pm)$/, '$1');
}

/** Broadcast lower-third clock: 8:00 (no am/pm). */
function vgFormatMilfordBarTime(d) {
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '';
    const h = d.getHours() % 12 || 12;
    return `${h}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** e.g. "134 (A)" when division/progression is a heat letter. */
function vgMilfordRaceChip(race) {
    const n = race?.race != null ? String(race.race) : '';
    const letter = [race?.division, race?.progression]
        .map((s) => String(s || '').trim())
        .find((s) => /^[A-Ha-h]$/.test(s));
    if (letter && n.endsWith(` (${letter.toUpperCase()})`)) return n;
    return letter ? `${n} (${letter.toUpperCase()})` : n;
}

function vgScheduleMetaText() {
    const now = vgFormatScheduleTime(new Date());
    return vgIsKriTheme() ? `Time now · ${now}` : `Current time - ${now}`;
}

let vgScheduleClockTimer = null;

function vgStopScheduleClock() {
    if (vgScheduleClockTimer) {
        clearInterval(vgScheduleClockTimer);
        vgScheduleClockTimer = null;
    }
}

function vgUpdateScheduleMetaClock() {
    const el = document.querySelector('[data-vg-layout="schedule-meta"]');
    if (el) el.textContent = vgScheduleMetaText();
}

function vgStartScheduleClock() {
    vgStopScheduleClock();
    vgUpdateScheduleMetaClock();
    vgScheduleClockTimer = setInterval(vgUpdateScheduleMetaClock, 30000);
}

function vgFormatDayLabel(dayLabel) {
    return dayLabel.replace(/^DAY\s+\d+:\s*/i, '').trim();
}

function vgResolveTheme() {
    return document.body.dataset.vmixTheme || 'kri';
}

/** Layout dev editor (?dev=1) — skip live CSV refresh that rebuilds the DOM. */
function vgIsLayoutDevMode() {
    const p = new URLSearchParams(location.search);
    return (
        p.get('dev') === '1' ||
        p.get('layout') === 'edit' ||
        document.body.classList.contains('vg-layout-dev')
    );
}

/** Dark, fit-to-window preview when not in a 1920×1080 vMix Browser. */
function vgIsBrowserPreview() {
    const p = new URLSearchParams(location.search);
    if (p.get('preview') === '0') return false;
    if (p.get('preview') === '1') return true;
    return window.innerWidth < 1920 || window.innerHeight < 1080;
}

function vgFitPreviewStage() {
    if (!document.documentElement.classList.contains('vg-preview')) return;
    const stage = document.querySelector('.vg-stage');
    if (!stage) return;
    const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    const x = (window.innerWidth - 1920 * scale) / 2;
    const y = (window.innerHeight - 1080 * scale) / 2;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
}

function vgEnableBrowserPreview() {
    if (!vgIsBrowserPreview()) return;
    document.documentElement.classList.add('vg-preview');
    document.body.classList.add('vg-preview');
    if (!document.querySelector('.vg-preview-hint')) {
        const hint = document.createElement('p');
        hint.className = 'vg-preview-hint';
        hint.textContent =
            'Click or Space to play · O out · C CV tags (KRI) / clear · T title · L lower · D draw · R results · I CV start · X CV leader · J CV board · H hold (KRI) / crew tags · G tracker · W leader · Y split · P animate swap 2nd/3rd · add ?video=1 for race underlay';
        document.body.appendChild(hint);
    }
    vgFitPreviewStage();
    window.addEventListener('resize', vgFitPreviewStage);
    document.addEventListener('click', (e) => {
        if (e.target.closest('.vg-layout-panel, .kp-ops, input, textarea, select, a, button, [data-kp-festive]')) {
            return;
        }
        vgPlayGraphicFromUrl();
    });
}

/** Play (or restart) the graphic from ?g= / ?graphic=. */
function vgPlayGraphicFromUrl() {
    const raw = new URLSearchParams(location.search).get('g') ||
        new URLSearchParams(location.search).get('graphic') ||
        'l';
    const graphic = vgResolveGraphicAlias(raw);
    if (!graphic) return;
    if (vgPlayback.state !== 'idle') vgTriggerClear();
    vgTriggerIn(graphic);
    const video = vgGetBgVideo();
    if (video) {
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {});
        }
    }
}

function vgThemeConfig() {
    return VG_THEMES[vgResolveTheme()] || VG_THEMES.kri;
}

function vgIsSpeedGraphic(graphic) {
    return graphic === 'speed';
}

function vgIsSpeedChartGraphic(graphic) {
    return graphic === 'speedchart';
}

function vgIsCvLeaderGraphic(graphic) {
    return graphic === 'cvleader';
}

function vgIsCvDrawGraphic(graphic) {
    return graphic === 'cvdraw';
}

function vgIsCvStartGraphic(graphic) {
    return graphic === 'cvstart';
}

function vgIsLiveTrackingGraphic(graphic) {
    return graphic === 'livetracking';
}

function vgIsCourseScrollGraphic(graphic) {
    return graphic === 'coursescroll';
}

function vgIsScheduleGraphic(graphic) {
    return graphic === 'schedule';
}

function vgIsWeatherGraphic(graphic) {
    return graphic === 'weather';
}

function vgIsHoldGraphic(graphic) {
    return graphic === 'hold';
}

/** Regatta holding-screen presets (officials decide the copy; URL overrides each field). */
const VG_HOLD_PRESETS = {
    weather: {
        id: 'weather',
        tab: 'Weather Hold',
        headline: 'Racing on hold',
        detail: 'Officials have paused racing due to weather conditions on the course.',
        nextLabel: 'Next weather check',
    },
    break: {
        id: 'break',
        tab: 'Regatta Break',
        headline: 'Regatta break',
        detail: 'Racing is paused for a scheduled break. Programme times may adjust when racing resumes.',
        nextLabel: 'Break ends',
    },
    technical: {
        id: 'technical',
        tab: 'Technical Hold',
        headline: 'Stream interrupted',
        detail: 'We are working to restore the live stream. Racing may continue on the water.',
        nextLabel: 'Expected return',
    },
};

function vgResolveHoldReason(raw) {
    const key = String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/[\s_-]+/g, '');
    if (!key || key === 'weather' || key === 'wx' || key === 'meteo' || key === 'wind' || key === 'rain') {
        return 'weather';
    }
    if (key === 'break' || key === 'interval' || key === 'lunch' || key === 'pause' || key === 'recess') {
        return 'break';
    }
    if (
        key === 'technical' ||
        key === 'tech' ||
        key === 'stream' ||
        key === 'broadcast' ||
        key === 'signal' ||
        key === 'feed'
    ) {
        return 'technical';
    }
    return 'weather';
}

/**
 * Holding-screen copy from the Browser source URL (vMix-editable fields).
 * Params: reason, headline|title, detail|body|message, next|until|check, nextLabel|untilLabel.
 */
function vgHoldFieldsFromSearch(search = location.search) {
    const p = search instanceof URLSearchParams ? search : new URLSearchParams(search);
    const reason = vgResolveHoldReason(p.get('reason') || p.get('hold') || p.get('type'));
    const preset = VG_HOLD_PRESETS[reason] || VG_HOLD_PRESETS.weather;
    const headline = (p.get('headline') || p.get('title') || p.get('heading') || preset.headline).trim();
    const detail = (p.get('detail') || p.get('body') || p.get('message') || p.get('info') || preset.detail).trim();
    const next = (p.get('next') || p.get('until') || p.get('check') || p.get('resume') || p.get('when') || '').trim();
    const nextLabel = (
        p.get('nextLabel') ||
        p.get('untilLabel') ||
        p.get('checkLabel') ||
        p.get('resumeLabel') ||
        preset.nextLabel
    ).trim();
    const tab = (p.get('tab') || p.get('reasonLabel') || preset.tab).trim();
    return { reason, tab, headline, detail, next, nextLabel };
}

/** KRI / Karāpiro graphics use CSS panels (no PNG/WebM backgrounds). */
function vgKriUsesCssBackground(graphic) {
    if (!vgIsCssOverlayTheme()) return false;
    const g = graphic ?? vgPlayback.graphic;
    if (vgKarapiroOwns(g)) return true;
    return (
        !!g &&
        !vgIsSpeedChartGraphic(g) &&
        !vgIsLiveTrackingGraphic(g) &&
        !vgIsWeatherGraphic(g) &&
        !vgIsCvLeaderGraphic(g) &&
        !vgIsCvDrawGraphic(g) &&
        !vgIsCvStartGraphic(g) &&
        !vgIsCourseScrollGraphic(g)
    );
}

function vgMilfordCssGraphic(graphic) {
    const g = graphic ?? vgPlayback.graphic;
    return (
        vgIsMilfordTheme() &&
        (g === 'lower' ||
            g === 'draw' ||
            g === 'results' ||
            g === 'leader' ||
            g === 'title' ||
            g === 'speed' ||
            g === 'cvboard' ||
            g === 'cvcrewtags')
    );
}

function vgMilfordCssLower(graphic) {
    return vgMilfordCssGraphic(graphic) && (graphic ?? vgPlayback.graphic) === 'lower';
}

function vgMilfordChromeAssetId(graphic) {
    return graphic === 'speed' ? 'tracker' : graphic;
}

function vgUsesCssBackground(graphic) {
    return vgKriUsesCssBackground(graphic) || vgMilfordCssGraphic(graphic);
}

/** @deprecated alias */
function vgKriScheduleCssLayout(graphic) {
    return vgKriUsesCssBackground(graphic);
}

function vgSpeedChartEnabled() {
    return vgIsCssOverlayTheme() && !!window.KriVmixSpeedChart;
}

function vgCvLeaderEnabled() {
    return vgIsCssOverlayTheme() && !!window.KriVmixCvLeader && !!window.AltitudeHdCvOverlay;
}

function vgCvDrawEnabled() {
    return (
        vgIsCssOverlayTheme() &&
        !!window.KriVmixCvDraw &&
        !!window.AltitudeHdCvBoatMap &&
        !!window.AltitudeHdCvOverlay
    );
}

function vgCvStartEnabled() {
    return vgIsKriTheme() && !!window.KriVmixCvStart;
}

function vgLiveTrackingEnabled() {
    return vgIsCssOverlayTheme() && !!window.KriVmixLiveTracking && !!window.KriVmixSpeedChart;
}

function vgCourseScrollEnabled() {
    return vgIsCssOverlayTheme() && !!window.KriVmixCourseScroll;
}

function vgWeatherEnabled() {
    return vgIsCssOverlayTheme() && !!window.KriVmixWeather;
}

function vgMaybeLoopSpeedChart() {
    const params = new URLSearchParams(location.search);
    if (params.get('loop') !== '1') return;
    const g = params.get('g') || 'v';
    const graphic = VG_GRAPHIC_ALIASES[g.toLowerCase()];
    if (graphic !== 'speedchart') return;
    setTimeout(() => {
        if (vgPlayback.state === 'idle') vgTriggerIn('speedchart');
    }, 1200);
}

function vgMaybeLoopLiveTracking() {
    const params = new URLSearchParams(location.search);
    if (params.get('loop') !== '1') return;
    const g = params.get('g') || 'k';
    const graphic = VG_GRAPHIC_ALIASES[g.toLowerCase()];
    if (graphic !== 'livetracking') return;
    setTimeout(() => {
        if (vgPlayback.state === 'idle') vgTriggerIn('livetracking');
    }, 1200);
}

async function vgStartSpeedChartIntro() {
    vgShowBackground(false);
    vgShowTextLayer(false);
    vgHideMap();
    const layer = vgGetLayerEl();
    if (layer) {
        layer.replaceChildren();
        layer.className = 'vg-layer';
    }
    try {
        if (!window.KriVmixSpeedChart) {
            throw new Error('Speed chart module not loaded');
        }
        const holdTimer = setTimeout(() => {
            if (vgPlayback.state === 'intro' && vgIsSpeedChartGraphic(vgPlayback.graphic)) {
                vgSetStageState('hold');
            }
        }, window.KriVmixSpeedChart.INTRO_MS);
        vgPlayback.profileTimers.push(holdTimer);

        await window.KriVmixSpeedChart.show({
            raceContext: vgBuildSpeedChartRaceContext(),
        });
        if (!vgIsSpeedChartGraphic(vgPlayback.graphic)) return;
        vgSetStageState('hold');
        vgStartSpeedChartOutro();
    } catch (e) {
        const err = document.getElementById('vgError');
        if (err) {
            err.hidden = false;
            err.textContent = e instanceof Error ? e.message : 'Speed chart failed';
        }
        vgResetToIdle();
    }
}

async function vgStartSpeedChartOutro() {
    if (!vgIsSpeedChartGraphic(vgPlayback.graphic)) return;
    if (vgPlayback.state !== 'hold' && vgPlayback.state !== 'intro' && vgPlayback.state !== 'outro') return;
    vgClearPlaybackTimers();
    vgSetStageState('outro');
    try {
        if (window.KriVmixSpeedChart) await window.KriVmixSpeedChart.hide();
    } finally {
        vgResetToIdle();
        vgMaybeLoopSpeedChart();
    }
}

async function vgStartCvLeaderIntro() {
    vgShowBackground(false);
    vgShowTextLayer(false);
    vgHideMap();
    const layer = vgGetLayerEl();
    if (layer) {
        layer.replaceChildren();
        layer.className = 'vg-layer';
    }
    try {
        if (!window.KriVmixCvLeader) {
            throw new Error('CV leader module not loaded');
        }
        const holdTimer = setTimeout(() => {
            if (vgPlayback.state === 'intro' && vgIsCvLeaderGraphic(vgPlayback.graphic)) {
                vgSetStageState('hold');
            }
        }, window.KriVmixCvLeader.INTRO_MS);
        vgPlayback.profileTimers.push(holdTimer);

        const race = vgFindRace(vgGetRaceParam());
        await window.KriVmixCvLeader.show({
            race,
            lane: vgGetLeaderLane(),
        });
        if (!vgIsCvLeaderGraphic(vgPlayback.graphic)) return;
        vgSetStageState('hold');
    } catch (e) {
        const err = document.getElementById('vgError');
        if (err) {
            err.hidden = false;
            err.textContent = e instanceof Error ? e.message : 'CV leader failed';
        }
        vgResetToIdle();
    }
}

async function vgStartCvLeaderOutro() {
    if (!vgIsCvLeaderGraphic(vgPlayback.graphic)) return;
    if (vgPlayback.state !== 'hold' && vgPlayback.state !== 'intro' && vgPlayback.state !== 'outro') return;
    vgClearPlaybackTimers();
    vgSetStageState('outro');
    try {
        if (window.KriVmixCvLeader) await window.KriVmixCvLeader.hide();
    } finally {
        vgResetToIdle();
    }
}

async function vgStartCvDrawIntro() {
    vgShowBackground(false);
    vgShowTextLayer(false);
    vgHideMap();
    const layer = vgGetLayerEl();
    if (layer) {
        layer.replaceChildren();
        layer.className = 'vg-layer';
    }
    try {
        if (!window.KriVmixCvDraw) {
            throw new Error('CV draw module not loaded');
        }
        const holdTimer = setTimeout(() => {
            if (vgPlayback.state === 'intro' && vgIsCvDrawGraphic(vgPlayback.graphic)) {
                vgSetStageState('hold');
            }
        }, window.KriVmixCvDraw.INTRO_MS);
        vgPlayback.profileTimers.push(holdTimer);

        const race = vgFindRace(vgGetRaceParam());
        await window.KriVmixCvDraw.show({ race });
        if (!vgIsCvDrawGraphic(vgPlayback.graphic)) return;
        vgSetStageState('hold');
    } catch (e) {
        const err = document.getElementById('vgError');
        if (err) {
            err.hidden = false;
            err.textContent = e instanceof Error ? e.message : 'CV draw failed';
        }
        vgResetToIdle();
    }
}

async function vgStartCvStartIntro() {
    vgShowBackground(false);
    vgShowTextLayer(false);
    vgHideMap();
    const layer = vgGetLayerEl();
    if (layer) {
        layer.replaceChildren();
        layer.className = 'vg-layer';
    }
    try {
        if (!window.KriVmixCvStart) {
            throw new Error('CV start module not loaded');
        }
        const holdTimer = setTimeout(() => {
            if (vgPlayback.state === 'intro' && vgIsCvStartGraphic(vgPlayback.graphic)) {
                vgSetStageState('hold');
            }
        }, window.KriVmixCvStart.INTRO_MS);
        vgPlayback.profileTimers.push(holdTimer);

        const race = vgFindRace(vgGetRaceParam());
        await window.KriVmixCvStart.show({ race });
        if (!vgIsCvStartGraphic(vgPlayback.graphic)) return;
        vgSetStageState('hold');
    } catch (e) {
        const shown = document.querySelector('.kri-cv-start');
        if (shown) {
            if (vgIsCvStartGraphic(vgPlayback.graphic)) vgSetStageState('hold');
            return;
        }
        const err = document.getElementById('vgError');
        if (err) {
            err.hidden = false;
            err.textContent = e instanceof Error ? e.message : 'CV start failed';
        }
        vgResetToIdle();
    }
}

async function vgStartCvStartOutro() {
    if (!vgIsCvStartGraphic(vgPlayback.graphic)) return;
    if (vgPlayback.state !== 'hold' && vgPlayback.state !== 'intro' && vgPlayback.state !== 'outro') return;
    vgClearPlaybackTimers();
    vgSetStageState('outro');
    try {
        if (window.KriVmixCvStart) await window.KriVmixCvStart.hide();
    } finally {
        vgResetToIdle();
    }
}

async function vgStartCvDrawOutro() {
    if (!vgIsCvDrawGraphic(vgPlayback.graphic)) return;
    if (vgPlayback.state !== 'hold' && vgPlayback.state !== 'intro' && vgPlayback.state !== 'outro') return;
    vgClearPlaybackTimers();
    vgSetStageState('outro');
    try {
        if (window.KriVmixCvDraw) await window.KriVmixCvDraw.hide();
    } finally {
        vgResetToIdle();
    }
}

async function vgStartCourseScrollIntro() {
    vgShowBackground(false);
    vgShowTextLayer(false);
    vgHideMap();
    const layer = vgGetLayerEl();
    if (layer) {
        layer.replaceChildren();
        layer.className = 'vg-layer';
    }
    try {
        if (!window.KriVmixCourseScroll) {
            throw new Error('Course underlay module not loaded');
        }
        const holdTimer = setTimeout(() => {
            if (vgPlayback.state === 'intro' && vgIsCourseScrollGraphic(vgPlayback.graphic)) {
                vgSetStageState('hold');
            }
        }, window.KriVmixCourseScroll.INTRO_MS);
        vgPlayback.profileTimers.push(holdTimer);

        await window.KriVmixCourseScroll.show({
            raceContext: vgBuildSpeedChartRaceContext(),
            leaderLane: vgGetLeaderLane(),
        });
        if (!vgIsCourseScrollGraphic(vgPlayback.graphic)) return;
        vgSetStageState('hold');
    } catch (e) {
        const err = document.getElementById('vgError');
        if (err) {
            err.hidden = false;
            err.textContent = e instanceof Error ? e.message : 'Course underlay failed';
        }
        vgResetToIdle();
    }
}

async function vgStartCourseScrollOutro() {
    if (!vgIsCourseScrollGraphic(vgPlayback.graphic)) return;
    if (vgPlayback.state !== 'hold' && vgPlayback.state !== 'intro' && vgPlayback.state !== 'outro') return;
    vgClearPlaybackTimers();
    vgSetStageState('outro');
    try {
        if (window.KriVmixCourseScroll) await window.KriVmixCourseScroll.hide();
    } finally {
        vgResetToIdle();
    }
}

async function vgStartLiveTrackingIntro() {
    vgShowBackground(false);
    vgShowTextLayer(false);
    vgHideMap();
    const layer = vgGetLayerEl();
    if (layer) {
        layer.replaceChildren();
        layer.className = 'vg-layer';
    }
    try {
        if (!window.KriVmixLiveTracking) {
            throw new Error('Live tracking module not loaded');
        }
        const holdTimer = setTimeout(() => {
            if (vgPlayback.state === 'intro' && vgIsLiveTrackingGraphic(vgPlayback.graphic)) {
                vgSetStageState('hold');
            }
        }, window.KriVmixLiveTracking.INTRO_MS);
        vgPlayback.profileTimers.push(holdTimer);

        await window.KriVmixLiveTracking.show({
            raceContext: vgBuildSpeedChartRaceContext(),
        });
        if (!vgIsLiveTrackingGraphic(vgPlayback.graphic)) return;
        vgSetStageState('hold');
        vgStartLiveTrackingOutro();
    } catch (e) {
        const err = document.getElementById('vgError');
        if (err) {
            err.hidden = false;
            err.textContent = e instanceof Error ? e.message : 'Live tracking failed';
        }
        vgResetToIdle();
    }
}

async function vgStartLiveTrackingOutro() {
    if (!vgIsLiveTrackingGraphic(vgPlayback.graphic)) return;
    if (vgPlayback.state !== 'hold' && vgPlayback.state !== 'intro' && vgPlayback.state !== 'outro') return;
    vgClearPlaybackTimers();
    vgSetStageState('outro');
    try {
        if (window.KriVmixLiveTracking) await window.KriVmixLiveTracking.hide();
    } finally {
        vgResetToIdle();
        vgMaybeLoopLiveTracking();
    }
}

async function vgStartWeatherIntro() {
    vgShowBackground(false);
    vgShowTextLayer(false);
    vgHideMap();
    const layer = vgGetLayerEl();
    if (layer) {
        layer.replaceChildren();
        layer.className = 'vg-layer';
    }
    try {
        if (!window.KriVmixWeather) {
            throw new Error('Weather module not loaded');
        }
        const holdTimer = setTimeout(() => {
            if (vgPlayback.state === 'intro' && vgIsWeatherGraphic(vgPlayback.graphic)) {
                vgSetStageState('hold');
            }
        }, window.KriVmixWeather.INTRO_MS);
        vgPlayback.profileTimers.push(holdTimer);

        await window.KriVmixWeather.show();
        if (!vgIsWeatherGraphic(vgPlayback.graphic)) return;
        vgSetStageState('hold');
        window.VmixKarapiro?.paintOps?.();
    } catch (e) {
        const err = document.getElementById('vgError');
        if (err) {
            err.hidden = false;
            err.textContent = e instanceof Error ? e.message : 'Weather overlay failed';
        }
        vgResetToIdle();
    }
}

async function vgStartWeatherOutro() {
    if (!vgIsWeatherGraphic(vgPlayback.graphic)) return;
    if (vgPlayback.state !== 'hold' && vgPlayback.state !== 'intro') return;
    vgClearPlaybackTimers();
    vgSetStageState('outro');
    try {
        if (window.KriVmixWeather) await window.KriVmixWeather.hide();
    } finally {
        vgResetToIdle();
        window.VmixKarapiro?.paintOps?.();
    }
}

function vgSpeedEnabled() {
    const theme = vgThemeConfig();
    if (theme.videoGraphics && vgGetBackgroundSrc('speed')) return true;
    return !!theme.speedEmbed;
}

function vgIsVideoTheme() {
    const theme = document.body?.dataset?.vmixTheme;
    return theme === 'rnz-milford' || theme === 'beachsprints-milford';
}

function vgIsBeachSprintsTheme() {
    return document.body?.dataset?.vmixTheme === 'beachsprints-milford';
}

function vgBuildSpeedEmbedUrl() {
    const u = new URL('speed.html', location.href);
    u.searchParams.set('vmix', '1');
    u.searchParams.set('transparent', '1');
    if (vgIsVideoTheme()) {
        u.searchParams.set('overlayOnly', '1');
    }
    try {
        const s = JSON.parse(localStorage.getItem(VG_LS_SPEED) || '{}');
        if (s.deviceId) u.searchParams.set('deviceId', String(s.deviceId));
        if (s.rsLat != null) u.searchParams.set('rsLat', String(s.rsLat));
        if (s.rsLng != null) u.searchParams.set('rsLng', String(s.rsLng));
        if (s.reLat != null) u.searchParams.set('reLat', String(s.reLat));
        if (s.reLng != null) u.searchParams.set('reLng', String(s.reLng));
    } catch {
        /* ignore */
    }
    return `speed.html?${u.searchParams.toString()}`;
}

function vgSendSpeedOverlayPhase(phase) {
    const frame = vgGetSpeedFrame();
    if (!frame) return;
    const send = () => vgPostToSpeedFrame(phase);
    if (frame.dataset.loaded === '1') {
        send();
        return;
    }
    frame.addEventListener(
        'load',
        () => {
            frame.dataset.loaded = '1';
            send();
        },
        { once: true },
    );
}

function vgGetSpeedFrame() {
    return document.getElementById('vgMapFrame');
}

function vgPostToSpeedFrame(phase) {
    const frame = vgGetSpeedFrame();
    frame?.contentWindow?.postMessage({ type: 'altitudehd:vg', phase }, '*');
}

function vgIsVideoAsset(src) {
    return /\.(mp4|webm|mov)(\?|$)/i.test(src || '');
}

function vgGetBackgroundSrc(graphic) {
    const theme = VG_THEMES[vgResolveTheme()] || VG_THEMES.kri;
    return theme.backgrounds[graphic] || null;
}

function vgGetBgEl() {
    return document.getElementById('vgBg');
}

function vgGetLayerEl() {
    return document.getElementById('vgLayer');
}

function vgGetBgVideo() {
    const bg = vgGetBgEl();
    if (!bg) return null;
    return bg.querySelector('video.vg-bg-video');
}

function vgEnsureBgVideo() {
    const bg = vgGetBgEl();
    if (!bg) return null;
    let video = bg.querySelector('video.vg-bg-video');
    if (!video) {
        video = document.createElement('video');
        video.className = 'vg-bg-video';
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        video.setAttribute('aria-hidden', 'true');
        bg.appendChild(video);
    }
    video.loop = false;
    return video;
}

/** Real race plate for judging semi-opaque KRI/Karāpiro CSS panels (`?video=1`). */
const VG_EXAMPLE_RACE_VIDEO = 'assets/cv-demo/nzuu26.mp4';

function vgWantsExampleVideo() {
    const p = new URLSearchParams(location.search);
    if (p.get('video') === '0' || p.get('underlay') === '0') return false;
    return p.get('video') === '1' || p.get('underlay') === '1';
}

/** Loop example footage under CSS panels when ?video=1 (design review only). */
function vgApplyExampleVideoUnderlay(graphic) {
    if (!vgWantsExampleVideo() || !vgUsesCssBackground(graphic)) return false;
    const bg = vgGetBgEl();
    if (!bg) return false;
    const video = vgEnsureBgVideo();
    if (!video) return false;
    const src = VG_EXAMPLE_RACE_VIDEO;
    bg.style.backgroundImage = '';
    bg.classList.remove('vg-bg--plain');
    bg.classList.add('vg-bg--example-video');
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    if (video.dataset.src !== src) {
        video.dataset.src = src;
        video.src = src;
        video.load();
    }
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {});
    }
    vgShowBackground(true);
    return true;
}

function vgClearExampleVideoUnderlay() {
    const bg = vgGetBgEl();
    if (bg) bg.classList.remove('vg-bg--example-video');
    const video = vgGetBgVideo();
    if (video && video.dataset.src === VG_EXAMPLE_RACE_VIDEO) {
        video.loop = false;
        video.pause();
    }
}

function vgClearPlaybackTimers() {
    if (vgPlayback.introTimer) {
        clearTimeout(vgPlayback.introTimer);
        vgPlayback.introTimer = null;
    }
    if (vgPlayback.outroTimer) {
        clearTimeout(vgPlayback.outroTimer);
        vgPlayback.outroTimer = null;
    }
    for (const id of vgPlayback.profileTimers) {
        clearTimeout(id);
    }
    vgPlayback.profileTimers = [];
    const video = vgGetBgVideo();
    if (video && vgPlayback.onVideoEnded) {
        video.removeEventListener('ended', vgPlayback.onVideoEnded);
        vgPlayback.onVideoEnded = null;
    }
}

function vgScheduleProfile(ms, fn) {
    const id = setTimeout(fn, ms);
    vgPlayback.profileTimers.push(id);
    return id;
}

function vgGetLayoutPlayback(graphic) {
    const theme = vgThemeId();
    if (!theme || !window.VmixLayout?.getPlayback) return null;
    return window.VmixLayout.getPlayback(theme, graphic);
}

function vgMergePlaybackProfile(graphic, base) {
    const custom = vgGetLayoutPlayback(graphic);
    if (!custom) return base;
    const out = { ...base };
    for (const key of ['textInMs', 'pauseAtMs', 'textOutMs']) {
        if (custom[key] != null && Number.isFinite(custom[key])) {
            out[key] = custom[key];
        }
    }
    return out;
}

function vgKriCascades(graphic) {
    return graphic === 'draw' || graphic === 'results' || graphic === 'schedule';
}

/** KRI boards: reverse row cascade duration (last row leaves first). */
function vgGetKriLaneCascadeOutroMs(graphic) {
    const layer = vgGetLayerEl();
    const lanes = layer ? layer.querySelectorAll(VG_KRI_ROW_SELECTOR) : [];
    const n = Math.max(1, lanes.length);
    const chromeDelay = (n - 1) * VG_KRI_LANE_STAGGER_MS;
    return chromeDelay + Math.max(VG_KRI_LANE_FADE_MS, VG_KRI_FADE_MS);
}

function vgGetOutroFadeMs(graphic) {
    const custom = vgGetLayoutPlayback(graphic);
    const n = custom?.outroMs;
    if (Number.isFinite(n) && n > 0) return n;
    if (vgIsKarapiroTheme()) return VG_KARAPIRO_FADE_MS;
    if (vgIsKriTheme()) {
        const g = graphic || vgPlayback.graphic;
        if (vgKriCascades(g)) return vgGetKriLaneCascadeOutroMs(g);
        return VG_KRI_FADE_MS;
    }
    return VG_MILFORD_FADE_MS;
}

function vgGetVideoProfile(graphic) {
    if (vgIsKriTheme() && vgKriUsesCssBackground(graphic)) {
        const merged = vgMergePlaybackProfile(graphic, { textInMs: 0 });
        merged.textInMs = 0;
        return merged;
    }
    if (vgKarapiroOwns(graphic) || (vgIsKarapiroTheme() && vgKriUsesCssBackground(graphic))) {
        return vgMergePlaybackProfile(graphic, { textInMs: 0 });
    }
    if (vgMilfordCssGraphic(graphic)) {
        const merged = vgMergePlaybackProfile(graphic, { textInMs: 0 });
        merged.textInMs = 0;
        delete merged.textOutMs;
        delete merged.pauseAtMs;
        return merged;
    }
    let base;
    if (graphic === 'leader') {
        base = vgIsKriTheme()
            ? { textInMs: 0 }
            : { pauseAtMs: 6000 };
    } else if (graphic === 'speed') {
        base = { textInMs: 1000, pauseAtMs: 3000 };
    } else if (graphic === 'lower') {
        base = { textInMs: 1500, pauseAtMs: 1500 };
    } else if (graphic === 'draw') {
        base = { textInMs: 4500, textOutMs: 27000, playThrough: true };
    } else if (graphic === 'results') {
        base = { textInMs: 6000, textOutMs: 16000, playThrough: true };
    } else {
        base = { textInMs: 3000, pauseAtMs: 3000 };
    }
    return vgMergePlaybackProfile(graphic, base);
}

function vgSetStageState(state) {
    vgPlayback.state = state;
    const stage = document.querySelector('.vg-stage');
    if (stage) {
        stage.dataset.vgState = state;
    }
}

function vgShowBackground(visible) {
    const bg = vgGetBgEl();
    if (!bg) return;
    const clipLoop = bg.classList.contains('vg-bg--clip-loop');
    const still = document.body.classList.contains('cv-clip-still');
    if (clipLoop && !still) {
        bg.classList.add('vg-bg--visible');
        bg.classList.toggle('vg-bg--outro', vgPlayback.state === 'outro');
        return;
    }
    bg.classList.toggle('vg-bg--visible', visible);
    bg.classList.toggle('vg-bg--outro', vgPlayback.state === 'outro');
}

function vgVideoGraphicTextDuringIntro() {
    const graphic = vgPlayback.graphic;
    if (!graphic || vgPlayback.state !== 'intro') return false;
    const profile = vgGetVideoProfile(graphic);
    return vgIsVideoTheme() && !profile.noText && profile.textInMs != null;
}

function vgShowTextLayer(visible, opts = {}) {
    const layer = vgGetLayerEl();
    if (!layer) return;
    if (!visible) {
        layer.classList.remove(
            'vg-layer--visible',
            'vg-layer--fade-in',
            'vg-layer--fade-out',
        );
        return;
    }
    if (opts.fadeIn) {
        /* Add fade-in with visible in one step — removing fade-in first caused a
           full-opacity flash before the Milford draw lane cascade. */
        const restartFadeIn = layer.classList.contains('vg-layer--fade-in');
        layer.classList.add('vg-layer--visible');
        if (restartFadeIn) {
            layer.classList.remove('vg-layer--fade-in');
            void layer.offsetWidth;
        }
        layer.classList.add('vg-layer--fade-in');
        vgRestartMilfordIntros(layer);
        return;
    }
    layer.classList.add('vg-layer--visible');
    layer.classList.remove('vg-layer--fade-in', 'vg-layer--fade-out');
    layer.style.removeProperty('--vg-kri-outro-chrome-delay');
}

function vgStartKriOutroFade() {
    const bg = vgGetBgEl();
    const layer = vgGetLayerEl();
    if (bg) {
        bg.classList.remove('vg-bg--fade-in');
        bg.classList.add('vg-bg--fade-out');
    }
    if (layer) {
        const lanes = layer.querySelectorAll(VG_KRI_ROW_SELECTOR);
        const n = lanes.length;
        const chromeDelaySec =
            n > 0 ? ((n - 1) * VG_KRI_LANE_STAGGER_MS) / 1000 : 0;
        if (
            layer.classList.contains('vg-layer--draw') ||
            layer.classList.contains('vg-layer--results') ||
            layer.classList.contains('vg-layer--schedule')
        ) {
            layer.style.setProperty(
                '--vg-kri-outro-chrome-delay',
                `${chromeDelaySec}s`,
            );
        } else {
            layer.style.removeProperty('--vg-kri-outro-chrome-delay');
        }
        layer.classList.remove('vg-layer--fade-in');
        layer.classList.add('vg-layer--fade-out');
    }
}

function vgStartMilfordOutroFade() {
    const layer = vgGetLayerEl();
    if (layer) {
        layer.classList.remove('vg-layer--fade-in');
        layer.classList.add('vg-layer--fade-out');
    }
}

function vgIsMilfordTheme() {
    return document.body?.dataset?.vmixTheme === 'rnz-milford';
}

function vgIsMilfordBroadcastTheme() {
    const t = vgThemeId();
    return t === 'rnz-milford' || t === 'beachsprints-milford';
}

function vgArmVideoEndedReset(video) {
    if (!video) return;
    if (vgPlayback.onVideoEnded) {
        video.removeEventListener('ended', vgPlayback.onVideoEnded);
    }
    vgPlayback.onVideoEnded = () => {
        if (vgPlayback.state === 'idle') return;
        vgResetToIdle();
    };
    video.addEventListener('ended', vgPlayback.onVideoEnded);
}

function vgSyncLayerVisibility(layer) {
    if (!layer) return;
    if (layer.classList.contains('vg-layer--leader')) {
        const hasLeaderContent = !!layer.querySelector('.vg-leader-crew');
        if (
            vgLeaderLane != null &&
            hasLeaderContent &&
            vgPlayback.state !== 'idle'
        ) {
            layer.classList.add('vg-layer--visible');
        } else {
            layer.classList.remove(
                'vg-layer--visible',
                'vg-layer--fade-in',
                'vg-layer--fade-out',
            );
        }
        return;
    }
    if (vgPlayback.state === 'hold' || vgPlayback.state === 'outro') {
        layer.classList.add('vg-layer--visible');
    } else if (
        vgPlayback.state === 'intro' &&
        layer.classList.contains('vg-layer--visible') &&
        vgVideoGraphicTextDuringIntro()
    ) {
        /* Milford draw/results: text is shown mid-intro — don't hide on refresh. */
        return;
    } else {
        layer.classList.remove('vg-layer--visible', 'vg-layer--fade-in');
    }
}

function vgUpdateBgGraphicClass() {
    const bg = vgGetBgEl();
    if (!bg) return;
    bg.classList.toggle(
        'vg-bg--leader-shot',
        vgPlayback.graphic === 'leader' && vgIsMilfordBroadcastTheme(),
    );
}

function vgSetLayerGraphicClass(layer, modifier) {
    const keepVisible = layer.classList.contains('vg-layer--visible');
    const keepFadeOut = layer.classList.contains('vg-layer--fade-out');
    const keepRefresh = layer.classList.contains('kp-refresh');
    layer.className = `vg-layer ${modifier}`;
    if (keepVisible) layer.classList.add('vg-layer--visible');
    if (keepFadeOut) layer.classList.add('vg-layer--fade-out');
    if (keepRefresh) layer.classList.add('kp-refresh');
    /* Drop fade-in on re-render so live CSV refresh doesn't replay the cascade. */
    vgSyncLayerVisibility(layer);
}

function vgLoadBackgroundAsset(graphic) {
    const bg = vgGetBgEl();
    if (!bg) return { isVideo: false };
    const src = vgGetBackgroundSrc(graphic);

    if (src && vgIsVideoAsset(src)) {
        const video = vgEnsureBgVideo();
        bg.style.backgroundImage = '';
        bg.classList.remove('vg-bg--plain');
        if (video.dataset.src !== src) {
            video.dataset.src = src;
            video.src = src;
            video.load();
        }
        return { isVideo: true, video };
    }

    const video = vgGetBgVideo();
    if (video) {
        video.pause();
        video.removeAttribute('src');
        video.remove();
    }

    if (src) {
        bg.style.backgroundImage = `url('${src}')`;
        bg.classList.remove('vg-bg--plain');
    } else {
        bg.style.backgroundImage = '';
        bg.classList.add('vg-bg--plain');
    }
    return { isVideo: false };
}

function vgResetBackground() {
    const bg = vgGetBgEl();
    const video = vgGetBgVideo();
    vgClearExampleVideoUnderlay();
    if (video) {
        video.pause();
        video.playbackRate = 1;
        video.currentTime = 0;
    }
    if (bg) {
        bg.style.backgroundImage = '';
        bg.classList.remove(
            'vg-bg--visible',
            'vg-bg--outro',
            'vg-bg--plain',
            'vg-bg--fade-in',
            'vg-bg--fade-out',
            'vg-bg--example-video',
        );
    }
    vgHideMap();
}

function vgGetMapWrap() {
    return document.getElementById('vgMapWrap');
}

function vgEnsureMapFrame() {
    let wrap = vgGetMapWrap();
    if (!wrap) {
        const stage = document.querySelector('.vg-stage');
        if (!stage) return null;
        wrap = document.createElement('div');
        wrap.id = 'vgMapWrap';
        wrap.className = 'vg-map-wrap';
        wrap.innerHTML =
            '<iframe class="vg-map-frame" id="vgMapFrame" title="Altitude HD speed overlay"></iframe>';
        stage.insertBefore(wrap, vgGetBgEl()?.nextSibling || null);
    }
    return wrap;
}

function vgLoadSpeedFrame() {
    const wrap = vgEnsureMapFrame();
    const frame = vgGetSpeedFrame();
    const embedUrl = vgBuildSpeedEmbedUrl();
    if (!wrap || !frame) return;
    if (frame.dataset.srcUrl !== embedUrl) {
        frame.dataset.srcUrl = embedUrl;
        frame.dataset.loaded = '0';
        frame.src = embedUrl;
    }
}

function vgStartSpeedIntro() {
    vgShowTextLayer(false);
    vgShowBackground(false);
    vgLoadSpeedFrame();
    vgShowMap(true, false);

    const frame = vgGetSpeedFrame();
    const sendIntro = () => vgPostToSpeedFrame('intro');
    if (frame) {
        if (frame.dataset.loaded === '1') {
            sendIntro();
        } else {
            frame.addEventListener('load', () => {
                frame.dataset.loaded = '1';
                sendIntro();
            }, { once: true });
        }
    }
    vgPlayback.introTimer = setTimeout(() => vgEnterHold(), 4500);
}

function vgShowMap(visible, outro) {
    const wrap = vgEnsureMapFrame();
    if (!wrap) return;
    wrap.classList.toggle('vg-map-wrap--visible', visible);
    wrap.classList.toggle('vg-map-wrap--outro', !!outro && visible);
}

function vgHideMap() {
    const wrap = vgGetMapWrap();
    if (wrap) {
        wrap.classList.remove('vg-map-wrap--visible', 'vg-map-wrap--outro');
    }
}

function vgPauseVideoAtHoldPoint(video) {
    if (!video) return;
    video.pause();
    video.playbackRate = 1;
    vgPlayback.videoHoldTime = video.currentTime;
}

/** Pause or seek to the configured hold frame (avoids early pause when WebM is still buffering). */
function vgHoldVideoAtProfilePoint(video, graphic) {
    if (!video) return;
    const profile = vgGetVideoProfile(graphic);
    const pauseAt = Number(profile.pauseAtMs);
    if (!Number.isFinite(pauseAt) || pauseAt <= 0) {
        vgPauseVideoAtHoldPoint(video);
        return;
    }
    const targetSec = pauseAt / 1000;
    /* Some VP9 WebMs cannot seek and would snap back to a blank frame 0. */
    if (video.currentTime >= targetSec - 0.08) {
        vgPauseVideoAtHoldPoint(video);
        return;
    }
    vgSeekVideoAndPause(video, pauseAt);
}

/** Dev / layout editor: ms into the WebM to show as the hold frame. */
function vgDevHoldVideoTimeMs(graphic) {
    const profile = vgGetVideoProfile(graphic);
    if (Number.isFinite(profile.pauseAtMs) && profile.pauseAtMs > 0) {
        return profile.pauseAtMs;
    }
    if (Number.isFinite(profile.textInMs) && profile.textInMs > 0) {
        return profile.textInMs;
    }
    return 0;
}

function vgSeekVideoAndPause(video, pauseMs) {
    if (!video) return;
    const ms = Math.max(0, Number(pauseMs) || 0);
    const applySeek = () => {
        const durationMs = Number.isFinite(video.duration)
            ? video.duration * 1000
            : null;
        const clamped =
            durationMs != null ? Math.min(ms, Math.max(0, durationMs - 50)) : ms;
        video.currentTime = clamped / 1000;
        video.pause();
        video.playbackRate = 1;
        vgPlayback.videoHoldTime = video.currentTime;
    };
    if (video.readyState >= 1) {
        applySeek();
    } else {
        video.addEventListener('loadedmetadata', applySeek, { once: true });
    }
}

/** Layout dev (?dev=1): seek background WebM to the saved pause point. */
function vgDevSeekVideoHold(pauseMsOverride) {
    if (!vgIsLayoutDevMode()) return null;
    const graphic = vgPlayback.graphic;
    if (!graphic || !vgIsVideoTheme()) return null;
    const video = vgGetBgVideo();
    if (!video) return null;
    const ms = Number.isFinite(pauseMsOverride)
        ? pauseMsOverride
        : vgDevHoldVideoTimeMs(graphic);
    vgSeekVideoAndPause(video, ms);
    return {
        pauseMs: ms,
        currentTime: video.currentTime,
        duration: video.duration,
    };
}

function vgIsKriTheme() {
    return document.body?.dataset?.vmixTheme === 'kri';
}

function vgIsKarapiroTheme() {
    return document.body?.dataset?.vmixTheme === 'karapiro';
}

function vgKarapiroOwns(graphic) {
    return vgIsKarapiroTheme() && !!window.VmixKarapiro?.owns(graphic);
}

function vgIsCssOverlayTheme() {
    return vgIsKriTheme() || vgIsKarapiroTheme();
}

/** KRI PNG graphics: background and text fade in together on hold. */
function vgKriDefersBackgroundFade() {
    return vgIsKriTheme();
}

function vgMilfordFadeTextOut() {
    const layer = vgGetLayerEl();
    if (!layer) return;
    layer.classList.remove('vg-layer--fade-in');
    layer.classList.add('vg-layer--fade-out');
    vgScheduleProfile(VG_MILFORD_FADE_MS, () => {
        vgShowTextLayer(false);
        layer.classList.remove('vg-layer--fade-out');
    });
}

function vgVideoGraphicEnterHold(video, graphic) {
    if (vgPlayback.state !== 'intro') return;
    vgClearPlaybackTimers();
    vgHoldVideoAtProfilePoint(video, graphic);
    vgSetStageState('hold');
    if (graphic === 'leader' && vgIsMilfordBroadcastTheme()) {
        vgShowLeaderForConfiguredLane();
    } else {
        vgShowTextLayer(true);
        vgApplySavedLayout(graphic);
    }
}

/** Milford tracker: paused WebM + fleet-map speed/route overlay (speed.html iframe). */
function vgEnterSpeedTrackerHold(video) {
    if (vgPlayback.state !== 'intro') return;
    vgClearPlaybackTimers();
    vgHoldVideoAtProfilePoint(video, 'speed');
    vgSetStageState('hold');
    vgShowTextLayer(false);
    vgLoadSpeedFrame();
    vgShowMap(true, false);
    vgSendSpeedOverlayPhase('hold');
}

function vgStartVideoGraphicIntro(graphic, video) {
    const profile = vgGetVideoProfile(graphic);
    vgShowBackground(true);
    const isLeaderOverlay =
        graphic === 'leader' && vgIsMilfordBroadcastTheme();
    if (isLeaderOverlay) {
        vgShowLeaderForConfiguredLane(true);
    } else {
        vgShowTextLayer(false);
    }

    video.loop = false;
    video.muted = true;
    video.playbackRate = 1;
    video.currentTime = 0;
    vgPlayback.videoHoldTime = null;

    vgArmVideoEndedReset(video);

    const beginPlayback = () => {
        if (vgPlayback.state !== 'intro' || vgPlayback.graphic !== graphic) return;

        if (!profile.noText && profile.textInMs != null) {
            vgScheduleProfile(profile.textInMs, () => {
                if (vgPlayback.state !== 'intro') return;
                if (vgIsSpeedGraphic(graphic) && vgIsVideoTheme()) {
                    vgLoadSpeedFrame();
                    vgShowMap(true, false);
                    vgSendSpeedOverlayPhase('intro');
                    return;
                }
                vgShowTextLayer(true, { fadeIn: true });
                vgApplySavedLayout(graphic);
            });
        }

        if (profile.textOutMs != null) {
            vgScheduleProfile(profile.textOutMs, () => {
                if (vgPlayback.state === 'idle') return;
                vgMilfordFadeTextOut();
            });
        }

        if (profile.pauseAtMs != null) {
            vgScheduleProfile(profile.pauseAtMs, () => {
                if (vgIsSpeedGraphic(graphic) && vgIsVideoTheme()) {
                    vgEnterSpeedTrackerHold(video);
                } else {
                    vgVideoGraphicEnterHold(video, graphic);
                }
            });
        }

        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {
                /* Autoplay blocked (normal browser) — still show the hold frame. */
                if (vgPlayback.state !== 'intro' || vgPlayback.graphic !== graphic) {
                    return;
                }
                vgHoldVideoAtProfilePoint(video, graphic);
            });
        }

        const safetyMs =
            (Number.isFinite(video.duration) ? video.duration * 1000 : 45000) + 8000;
        vgPlayback.introTimer = setTimeout(() => {
            if (vgPlayback.state !== 'idle') vgResetToIdle();
        }, safetyMs);
    };

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        beginPlayback();
    } else {
        video.addEventListener('canplay', beginPlayback, { once: true });
    }
}

function vgStartIntroPlayback(isVideo, video) {
    if (isVideo && video && vgIsVideoTheme()) {
        vgStartVideoGraphicIntro(vgPlayback.graphic, video);
        return;
    }

    const graphic = vgPlayback.graphic;
    if (vgUsesCssBackground(graphic) && vgApplyExampleVideoUnderlay(graphic)) {
        /* keep example race plate visible under CSS panels */
    } else {
        vgShowBackground(!vgKriDefersBackgroundFade() && !vgUsesCssBackground(graphic));
    }
    vgShowTextLayer(false);

    /* CSS-built graphics: optional intro delay, then fade in on hold. */
    if (vgUsesCssBackground(graphic)) {
        const introMs = vgGetVideoProfile(graphic).textInMs || 0;
        if (introMs > 0) {
            vgPlayback.introTimer = setTimeout(() => vgEnterHold(), introMs);
        } else {
            vgEnterHold();
        }
        return;
    }

    vgPlayback.introTimer = setTimeout(() => vgEnterHold(), VG_HOLD_MS);
}

function vgEnterHold() {
    if (vgPlayback.state !== 'intro') return;
    vgClearPlaybackTimers();
    vgPauseVideoAtHoldPoint(vgGetBgVideo());
    vgSetStageState('hold');
    if (vgUsesCssBackground(vgPlayback.graphic)) {
        if (!vgApplyExampleVideoUnderlay(vgPlayback.graphic)) {
            vgShowBackground(false);
        }
    } else if (vgKriDefersBackgroundFade()) {
        vgShowBackground(true);
        const bg = vgGetBgEl();
        if (bg) bg.classList.add('vg-bg--fade-in');
    }
    /* Layout before fade-in so staggered CSS intros don't restart mid-cascade. */
    vgApplySavedLayout(vgPlayback.graphic);
    vgShowTextLayer(true, { fadeIn: true });
    if (vgMilfordRuntimeTracker()) {
        /* Native pace + orange-dot chrome — no speed.html iframe */
    } else if (vgIsSpeedGraphic(vgPlayback.graphic) && vgMilfordCssGraphic('speed')) {
        vgLoadSpeedFrame();
        vgScheduleProfile(1000, () => {
            if (!vgIsSpeedGraphic(vgPlayback.graphic)) return;
            vgShowMap(true, false);
            vgSendSpeedOverlayPhase('intro');
        });
        vgScheduleProfile(3000, () => {
            if (!vgIsSpeedGraphic(vgPlayback.graphic)) return;
            vgSendSpeedOverlayPhase('hold');
        });
    }
}

function vgResumeVideoToEnd(video, onDone) {
    vgShowBackground(true);
    const bg = vgGetBgEl();
    if (bg) bg.classList.add('vg-bg--outro');

    const finish = () => {
        vgClearPlaybackTimers();
        vgShowTextLayer(false);
        onDone();
    };

    const startPlay = () => {
        video.playbackRate = 1;
        const onEnd = () => {
            video.removeEventListener('ended', onEnd);
            finish();
        };
        video.addEventListener('ended', onEnd, { once: true });
        const remain = Number.isFinite(video.duration)
            ? Math.max(500, (video.duration - video.currentTime) * 1000)
            : 15000;
        vgPlayback.outroTimer = setTimeout(finish, remain + 400);
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(finish);
        }
    };

    vgMilfordFadeTextOut();
    vgScheduleProfile(VG_MILFORD_FADE_MS, startPlay);
}

function vgStartOutroPlayback(isVideo, video) {
    const graphic = vgPlayback.graphic;
    const done = () => vgResetToIdle();

    if (vgIsSpeedGraphic(graphic) && !vgIsVideoTheme()) {
        vgShowBackground(false);
        vgShowMap(true, false);
        vgPostToSpeedFrame('outro');
        vgPlayback.outroTimer = setTimeout(done, 6000);
        return;
    }

    if (isVideo && video && vgIsVideoTheme()) {
        if (vgIsSpeedGraphic(graphic)) {
            vgPostToSpeedFrame('clear');
            vgHideMap();
        }
        vgSetStageState('outro');
        vgResumeVideoToEnd(video, done);
        return;
    }

    if (vgMilfordCssGraphic(graphic)) {
        vgSetStageState('outro');
        if (vgIsSpeedGraphic(graphic)) {
            vgPostToSpeedFrame('clear');
            vgHideMap();
        }
        vgStartMilfordOutroFade();
        vgPlayback.outroTimer = setTimeout(done, vgGetOutroFadeMs(graphic) + 100);
        return;
    }

    vgShowBackground(true);
    const bg = vgGetBgEl();
    if (bg) bg.classList.add('vg-bg--outro');

    if (vgIsKriTheme() || vgIsKarapiroTheme()) {
        vgStartKriOutroFade();
        const outroMs = vgGetOutroFadeMs(graphic);
        vgPlayback.outroTimer = setTimeout(done, outroMs + 100);
        return;
    }

    vgPlayback.outroTimer = setTimeout(done, VG_OUTRO_MS);
}

function vgResetToIdle() {
    vgPostToSpeedFrame('clear');
    vgClearPlaybackTimers();
    vgStopScheduleClock();
    vgPlayback.videoHoldTime = null;
    vgPlayback.graphic = null;
    vgLeaderLane = null;
    if (window.KriVmixSpeedChart) window.KriVmixSpeedChart.remove();
    if (window.KriVmixCvLeader) window.KriVmixCvLeader.remove();
    if (window.KriVmixCvDraw) window.KriVmixCvDraw.remove();
    if (window.KriVmixCvStart) window.KriVmixCvStart.remove();
    if (window.KriVmixLiveTracking) window.KriVmixLiveTracking.remove();
    if (window.KriVmixWeather) window.KriVmixWeather.remove();
    if (window.KriVmixCourseScroll) window.KriVmixCourseScroll.remove();
    if (window.VmixMilfordCvBoard) window.VmixMilfordCvBoard.stop();
    if (window.VmixMilfordCvCrewTags) window.VmixMilfordCvCrewTags.stop();
    if (window.VmixMilfordTracker) window.VmixMilfordTracker.stop();
    vgSetStageState('idle');
    vgShowTextLayer(false);
    vgShowBackground(false);
    vgResetBackground();
    vgUpdateBgGraphicClass();
    const layer = vgGetLayerEl();
    if (layer) {
        layer.style.removeProperty('--vg-kri-outro-chrome-delay');
        layer.replaceChildren();
    }
}

/** Review pages pass ?record=0 so replaying a draw or results cannot log into a race-day recording. */
function vgRaceRecordEnabled() {
    return new URLSearchParams(location.search).get('record') !== '0';
}

function vgPostRaceCue(graphic) {
    if (graphic !== 'draw' && graphic !== 'results') return;
    if (!vgRaceRecordEnabled()) return;
    fetch('/api/race-cues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action: graphic,
            race: vgGetRaceParam(),
            regatta: vgGetRegattaCode(),
        }),
        keepalive: true,
    }).catch(() => {});
}

function vgTriggerIn(graphic) {
    vgPostRaceCue(graphic);
    if (vgPlayback.state !== 'idle') return;
    const kpOwns = vgKarapiroOwns(graphic);
    if (!kpOwns) {
        if (vgIsSpeedGraphic(graphic) && !vgSpeedEnabled()) return;
        if (vgIsSpeedChartGraphic(graphic) && !vgSpeedChartEnabled()) return;
        if (vgIsLiveTrackingGraphic(graphic) && !vgLiveTrackingEnabled()) return;
        if (vgIsCvLeaderGraphic(graphic) && !vgCvLeaderEnabled()) return;
        if (vgIsCvDrawGraphic(graphic) && !vgCvDrawEnabled()) return;
        if (vgIsCvStartGraphic(graphic) && !vgCvStartEnabled()) return;
        if (vgIsCourseScrollGraphic(graphic) && !vgCourseScrollEnabled()) return;
        if (vgIsWeatherGraphic(graphic) && !vgWeatherEnabled()) return;
    }
    if (vgIsScheduleGraphic(graphic) && !vgIsCssOverlayTheme()) return;

    vgPlayback.graphic = graphic;
    vgSetStageState('intro');
    vgHideMap();
    vgUpdateBgGraphicClass();

    if (!kpOwns && vgIsSpeedChartGraphic(graphic)) {
        vgStartSpeedChartIntro();
        return;
    }

    if (!kpOwns && vgIsLiveTrackingGraphic(graphic)) {
        vgStartLiveTrackingIntro();
        return;
    }

    if (!kpOwns && vgIsCvLeaderGraphic(graphic)) {
        vgStartCvLeaderIntro();
        return;
    }

    if (!kpOwns && vgIsCvDrawGraphic(graphic)) {
        vgStartCvDrawIntro();
        return;
    }

    if (!kpOwns && vgIsCvStartGraphic(graphic)) {
        vgStartCvStartIntro();
        return;
    }

    if (!kpOwns && vgIsCourseScrollGraphic(graphic)) {
        vgStartCourseScrollIntro();
        return;
    }

    if (!kpOwns && vgIsWeatherGraphic(graphic)) {
        vgStartWeatherIntro();
        return;
    }

    if (kpOwns) {
        try {
            vgPrepareContent(graphic, vgGetRaceParam());
        } catch (err) {
            console.warn('Karāpiro graphic prepare failed', err);
        }
        if (vgUsesCssBackground(graphic)) {
            vgStartIntroPlayback(false, null);
            return;
        }
        const { isVideo, video } = vgLoadBackgroundAsset(graphic);
        vgStartIntroPlayback(isVideo, video);
        return;
    }

    if (vgIsSpeedGraphic(graphic) && vgMilfordCssGraphic(graphic)) {
        vgPrepareTrackerContent();
        vgStartIntroPlayback(false, null);
        return;
    }

    if (vgIsSpeedGraphic(graphic) && vgIsVideoTheme()) {
        vgPrepareTrackerContent();
        vgLoadSpeedFrame();
        const { isVideo, video } = vgLoadBackgroundAsset('speed');
        vgStartIntroPlayback(isVideo, video);
        return;
    }

    if (vgIsSpeedGraphic(graphic)) {
        vgStartSpeedIntro();
        return;
    }

    vgPrepareContent(graphic, vgGetRaceParam());
    if (vgUsesCssBackground(graphic)) {
        vgStartIntroPlayback(false, null);
        return;
    }
    const { isVideo, video } = vgLoadBackgroundAsset(graphic);
    vgStartIntroPlayback(isVideo, video);
}

function vgTriggerOut() {
    const graphic = vgPlayback.graphic;
    if (!vgKarapiroOwns(graphic)) {
        if (vgIsSpeedChartGraphic(graphic)) {
            vgStartSpeedChartOutro();
            return;
        }
        if (vgIsLiveTrackingGraphic(graphic)) {
            vgStartLiveTrackingOutro();
            return;
        }
        if (vgIsCvLeaderGraphic(graphic)) {
            vgStartCvLeaderOutro();
            return;
        }
        if (vgIsCvDrawGraphic(graphic)) {
            vgStartCvDrawOutro();
            return;
        }
        if (vgIsCvStartGraphic(graphic)) {
            vgStartCvStartOutro();
            return;
        }
        if (vgIsCourseScrollGraphic(graphic)) {
            vgStartCourseScrollOutro();
            return;
        }
        if (vgIsWeatherGraphic(graphic)) {
            vgStartWeatherOutro();
            return;
        }
    }
    const video = vgGetBgVideo();
    const isThemeVideo =
        !vgUsesCssBackground(graphic) &&
        !!video &&
        vgIsVideoTheme() &&
        vgIsVideoAsset(vgGetBackgroundSrc(graphic));

    if (
        vgPlayback.state === 'intro' &&
        isThemeVideo &&
        vgGetVideoProfile(graphic).pauseAtMs != null
    ) {
        vgClearPlaybackTimers();
        if (vgIsSpeedGraphic(graphic) && vgIsVideoTheme()) {
            vgEnterSpeedTrackerHold(video);
        } else {
            vgVideoGraphicEnterHold(video, graphic);
        }
        return;
    }

    if (vgPlayback.state !== 'hold' && vgPlayback.state !== 'intro') return;

    if (isThemeVideo && vgGetVideoProfile(graphic).playThrough) {
        vgMilfordFadeTextOut();
        return;
    }

    if (vgPlayback.state !== 'hold') return;
    vgSetStageState('outro');
    if (vgIsSpeedGraphic(graphic) && !isThemeVideo) {
        vgStartOutroPlayback(false, null);
        return;
    }
    vgStartOutroPlayback(isThemeVideo, video);
}

function vgTriggerClear() {
    vgClearPlaybackTimers();
    vgResetToIdle();
}

function vgMilfordRuntimeTracker(graphic) {
    return vgIsMilfordTheme() && vgIsSpeedGraphic(graphic ?? vgPlayback.graphic);
}

function vgPrepareTrackerContent() {
    const layer = vgGetLayerEl();
    if (!layer) return;
    layer.replaceChildren();
    vgSetLayerGraphicClass(layer, 'vg-layer--tracker');
    if (vgMilfordRuntimeTracker('speed')) {
        vgRenderMilfordTracker(layer);
        return;
    }
    if (vgMilfordCssGraphic('speed')) {
        vgAppendMilfordBoardChrome(layer, 'speed');
        return;
    }
    if (vgIsVideoTheme()) {
        return;
    }
    let label = 'Live tracking';
    try {
        const s = JSON.parse(localStorage.getItem(VG_LS_SPEED) || '{}');
        if (s.deviceId) label = `Tracker · device ${s.deviceId}`;
    } catch {
        /* ignore */
    }
    layer.appendChild(vgEl('p', 'vg-tracker-label', label));
}

function vgPrepareContent(graphic, raceParam) {
    const layer = vgGetLayerEl();
    const err = document.getElementById('vgError');
    if (!layer) return;
    if (graphic !== 'schedule') vgStopScheduleClock();
    if (vgKarapiroOwns(graphic)) {
        const race = vgFindRace(raceParam);
        const g = window.VmixKarapiro.canon(graphic);
        if (
            !race &&
            g !== 'title' &&
            g !== 'schedule' &&
            g !== 'weather' &&
            g !== 'brand' &&
            g !== 'coursescroll' &&
            g !== 'cvcourse' &&
            g !== 'cvsplits' &&
            g !== 'cvstart' &&
            g !== 'cvdraw' &&
            g !== 'cvpositions' &&
            g !== 'cvfollow' &&
            g !== 'cvboattags' &&
            g !== 'speedchart' &&
            g !== 'tracker' &&
            g !== 'livetracking'
        ) {
            if (err) {
                err.hidden = false;
                err.textContent = 'No race data — check regatta code and daysheet.';
            }
            layer.replaceChildren();
            return;
        }
        if (err) err.hidden = true;
        layer.classList.toggle('kp-refresh', vgHoldRefreshing);
        layer.replaceChildren();
        window.VmixKarapiro.render(layer, graphic, race);
        layer.classList.toggle('kp-refresh', vgHoldRefreshing);
        vgSyncLayerVisibility(layer);
        vgApplySavedLayout(graphic);
        window.VmixKarapiro.paintOps?.();
        return;
    }
    if (vgIsSpeedGraphic(graphic) || vgIsSpeedChartGraphic(graphic) || vgIsLiveTrackingGraphic(graphic) || vgIsCvLeaderGraphic(graphic) || vgIsWeatherGraphic(graphic)) return;

    const race = vgFindRace(raceParam);

    if (
        !race &&
        graphic !== 'title' &&
        graphic !== 'schedule' &&
        graphic !== 'hold' &&
        graphic !== 'cvboard' &&
        graphic !== 'cvcrewtags'
    ) {
        if (err) {
            err.hidden = false;
            err.textContent = 'No race data — check regatta code and daysheet.';
        }
        layer.replaceChildren();
        return;
    }
    if (err) err.hidden = true;

    layer.replaceChildren();
    layer.classList.toggle('kp-refresh', vgHoldRefreshing);
    if (graphic === 'title') vgRenderTitle(layer, race);
    else if (graphic === 'lower') vgRenderLower(layer, race);
    else if (graphic === 'draw') vgRenderDraw(layer, race);
    else if (graphic === 'results') vgRenderResults(layer, race);
    else if (graphic === 'schedule') vgRenderSchedule(layer, raceParam);
    else if (graphic === 'hold') vgRenderHold(layer);
    else if (graphic === 'cvboard') vgRenderMilfordCvBoard(layer, race);
    else if (graphic === 'cvcrewtags') vgRenderMilfordCvCrewTags(layer, race);
    else if (graphic === 'leader') {
        const lane = vgLeaderLane ?? vgGetLeaderLane();
        vgRenderLeader(layer, race, lane);
    }

    vgSyncLayerVisibility(layer);
    vgApplySavedLayout(graphic);
}

function vgApplySavedLayout(graphic) {
    const theme = document.body?.dataset?.vmixTheme;
    if (!theme || !graphic || !window.VmixLayout) return;
    window.VmixLayout.apply(theme, graphic);
    if (theme === 'kri') vgKriFitText(vgGetLayerEl());
}

function vgEl(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
}

/** Pixel intros extracted from the Milford MOVs (see public/assets/vmix/milford/css-graphics.json). */
const VG_MF_BOARD_INTRO = {
    draw: { kind: 'anim' },
    results: { kind: 'anim' },
    title: { kind: 'anim' },
    tracker: { kind: 'sprite' },
};

function vgAppendMilfordBoardChrome(layer, graphic) {
    if (!vgIsMilfordTheme()) return;
    const id = vgMilfordChromeAssetId(graphic);
    const spec = VG_MF_BOARD_INTRO[id];
    if (!spec) return;
    const wrap = vgEl('div', `mf-board mf-board--${id}`);
    wrap.setAttribute('aria-hidden', 'true');
    wrap.dataset.vgLayout = `mf-board-${id}`;
    if (spec.kind === 'sprite') {
        const intro = vgEl('div', `mf-board-intro mf-board-intro--${id} mf-board-intro--sprite`);
        intro.setAttribute('aria-hidden', 'true');
        wrap.appendChild(intro);
    } else {
        const intro = document.createElement('img');
        intro.className = `mf-board-intro mf-board-intro--${id} mf-board-intro--anim`;
        intro.src = `assets/vmix/milford/${id}-intro.webp?v=1`;
        intro.alt = '';
        intro.setAttribute('aria-hidden', 'true');
        wrap.appendChild(intro);
    }
    const plate = document.createElement('img');
    plate.className = `mf-board-plate mf-board-plate--${id}`;
    plate.src = `assets/vmix/milford/${id}-plate.png?v=1`;
    plate.alt = '';
    plate.setAttribute('aria-hidden', 'true');
    wrap.appendChild(plate);
    layer.appendChild(wrap);
}

function vgRestartMilfordIntros(layer) {
    if (!layer || layer.classList.contains('kp-refresh')) return;
    layer.querySelectorAll('.mf-board-intro--anim').forEach((el) => {
        if (el.tagName === 'IMG') {
            const src = el.getAttribute('src');
            el.removeAttribute('src');
            el.setAttribute('src', src);
        }
    });
}

function vgMilfordLowerImg(className, src, layoutId) {
    const img = document.createElement('img');
    img.className = className;
    img.src = src;
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    if (layoutId) img.dataset.vgLayout = layoutId;
    return img;
}

function vgAppendMilfordBoardRuntimeChrome(layer, mode) {
    const isResults = mode === 'results';
    const chrome = vgEl('div', `mf-draw-chrome${isResults ? ' mf-results-chrome' : ''}`);
    chrome.dataset.vgLayout = isResults ? 'mf-results-chrome' : 'mf-draw-chrome';
    chrome.setAttribute('aria-hidden', 'true');
    chrome.appendChild(
        vgMilfordLowerImg('mf-draw-bg', 'assets/vmix/milford/draw-bg.png?v=3', 'mf-draw-bg'),
    );
    const mountains = vgEl('div', 'mf-draw-mountains');
    mountains.dataset.vgLayout = 'mf-draw-mountains';
    mountains.setAttribute('aria-hidden', 'true');
    const mtnFill = document.createElement('img');
    mtnFill.className = 'mf-draw-mountains-fill';
    mtnFill.src = 'assets/vmix/milford/draw-mountains-fill.png?v=1';
    mtnFill.alt = '';
    const mtnOutline = document.createElement('img');
    mtnOutline.className = 'mf-draw-mountains-outline';
    mtnOutline.src = 'assets/vmix/milford/draw-mountains-outline.png?v=1';
    mtnOutline.alt = '';
    mountains.appendChild(mtnFill);
    mountains.appendChild(mtnOutline);
    chrome.appendChild(mountains);
    const panelWrap = vgEl('div', 'mf-draw-panel-wrap');
    panelWrap.dataset.vgLayout = isResults ? 'mf-results-panel' : 'mf-draw-panel';
    panelWrap.appendChild(
        vgMilfordLowerImg(
            'mf-draw-panel',
            isResults
                ? 'assets/vmix/milford/results-panel.png?v=2'
                : 'assets/vmix/milford/draw-panel.png?v=6',
            null,
        ),
    );
    chrome.appendChild(panelWrap);
    /* Static bar/rule PNGs replaced by CSS chips (draw + results). */
    chrome.appendChild(
        vgMilfordLowerImg(
            'mf-draw-bars',
            'assets/vmix/milford/draw-bars.png?v=1',
            'mf-draw-bars',
        ),
    );
    chrome.appendChild(
        vgMilfordLowerImg(
            'mf-draw-rule',
            'assets/vmix/milford/draw-rule.png?v=1',
            'mf-draw-rule',
        ),
    );
    const logoArt = vgEl('div', 'mf-draw-logo-art');
    logoArt.dataset.vgLayout = 'mf-draw-logo';
    logoArt.setAttribute('aria-hidden', 'true');
    const logoFull = document.createElement('img');
    logoFull.className = 'mf-draw-logo-full';
    logoFull.src = 'assets/vmix/milford/brand/milford-logo-colour-byline.svg?v=1';
    logoFull.alt = '';
    logoArt.appendChild(logoFull);
    chrome.appendChild(logoArt);
    layer.appendChild(chrome);

    const kicker = vgEl(
        'p',
        'mf-draw-kicker',
        isResults ? 'RACE RESULT' : 'DRAW',
    );
    kicker.dataset.vgLayout = isResults ? 'mf-results-kicker' : 'mf-draw-kicker';
    layer.appendChild(kicker);

    const laneLabel = vgEl(
        'p',
        'mf-draw-lane-label',
        isResults ? 'PLACING' : 'LANE',
    );
    laneLabel.dataset.vgLayout = isResults
        ? 'mf-results-placing-label'
        : 'mf-draw-lane-label';
    layer.appendChild(laneLabel);

    if (isResults) {
        const timeLabel = vgEl('p', 'mf-results-time-label', 'TIME');
        timeLabel.dataset.vgLayout = 'mf-results-time-label';
        layer.appendChild(timeLabel);
    }
}

function vgAppendMilfordDrawChrome(layer) {
    vgAppendMilfordBoardRuntimeChrome(layer, 'draw');
}

function vgAppendMilfordResultsChrome(layer) {
    vgAppendMilfordBoardRuntimeChrome(layer, 'results');
}

function vgAppendMilfordTitleChrome(layer) {
    const chrome = vgEl('div', 'mf-title-chrome');
    chrome.dataset.vgLayout = 'mf-title-chrome';
    chrome.setAttribute('aria-hidden', 'true');

    const bg = vgEl('div', 'mf-title-bg');
    bg.dataset.vgLayout = 'mf-title-bg';
    chrome.appendChild(bg);

    const tl = vgEl('div', 'mf-title-tl');
    tl.dataset.vgLayout = 'mf-title-tl';
    tl.setAttribute('aria-hidden', 'true');
    tl.appendChild(
        vgMilfordLowerImg(
            'mf-title-tl-shadow',
            'assets/vmix/milford/title-mountain-shadow.png?v=4',
            null,
        ),
    );
    tl.appendChild(
        vgMilfordLowerImg(
            'mf-title-tl-orange',
            'assets/vmix/milford/title-mountain-orange.png?v=4',
            null,
        ),
    );
    chrome.appendChild(tl);

    const mountains = vgEl('div', 'mf-draw-mountains mf-title-mountains');
    mountains.dataset.vgLayout = 'mf-title-mountains';
    mountains.setAttribute('aria-hidden', 'true');
    const mtnFill = document.createElement('img');
    mtnFill.className = 'mf-draw-mountains-fill';
    mtnFill.src = 'assets/vmix/milford/draw-mountains-fill.png?v=1';
    mtnFill.alt = '';
    const mtnOutline = document.createElement('img');
    mtnOutline.className = 'mf-draw-mountains-outline';
    mtnOutline.src = 'assets/vmix/milford/draw-mountains-outline.png?v=1';
    mtnOutline.alt = '';
    mountains.appendChild(mtnFill);
    mountains.appendChild(mtnOutline);
    chrome.appendChild(mountains);

    const logoArt = vgEl('div', 'mf-draw-logo-art mf-title-logo');
    logoArt.dataset.vgLayout = 'mf-title-logo';
    logoArt.setAttribute('aria-hidden', 'true');
    const logoFull = document.createElement('img');
    logoFull.className = 'mf-draw-logo-full';
    logoFull.src = 'assets/vmix/milford/brand/milford-logo-colour-byline.svg?v=1';
    logoFull.alt = '';
    logoArt.appendChild(logoFull);
    chrome.appendChild(logoArt);

    layer.appendChild(chrome);
}

function vgAppendMilfordLowerChrome(layer) {
    const chrome = vgEl('div', 'mf-lower-chrome');
    chrome.dataset.vgLayout = 'mf-lower-chrome';
    chrome.appendChild(
        vgMilfordLowerImg(
            'mf-lower-mountains',
            'assets/vmix/milford/lower-mountains.png?v=8',
            'mf-lower-mountains',
        ),
    );
    chrome.appendChild(
        vgMilfordLowerImg(
            'mf-lower-logo-dock',
            'assets/vmix/milford/lower-logo-dock.png?v=12',
            'mf-lower-logo-dock',
        ),
    );
    const logoArt = vgEl('div', 'mf-lower-logo-art');
    logoArt.dataset.vgLayout = 'mf-lower-logo-art';
    logoArt.setAttribute('aria-hidden', 'true');
    const mark = document.createElement('img');
    mark.className = 'mf-lower-logo-mark';
    mark.src = 'assets/vmix/milford/lower-logo-mark.png?v=10';
    mark.alt = '';
    const word = document.createElement('img');
    word.className = 'mf-lower-logo-word';
    word.src = 'assets/vmix/milford/lower-logo-word.png?v=10';
    word.alt = '';
    logoArt.appendChild(mark);
    logoArt.appendChild(word);
    chrome.appendChild(logoArt);
    chrome.appendChild(
        vgMilfordLowerImg(
            'mf-lower-bars',
            'assets/vmix/milford/lower-bars.png?v=10',
            'mf-lower-bars',
        ),
    );
    layer.appendChild(chrome);
}

const KRI_LOGO_MARK_SRC = 'assets/kri/kri-logo.png';
const KRI_SPONSOR_IMAGES_URL = 'data/kri-sponsor-images.json';
const KRI_SPONSOR_ASSETS = 'assets/kri/sponsors/';

/** @type {string[]} */
let vgKriSponsorImages = [];

async function vgLoadKriSponsorImages() {
    if (vgKriSponsorImages.length) return vgKriSponsorImages;
    try {
        const res = await fetch(KRI_SPONSOR_IMAGES_URL);
        if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data)) {
                vgKriSponsorImages = data.filter((name) => typeof name === 'string' && name.trim());
            }
        }
    } catch {
        /* ignore — sponsor plate hidden if list empty */
    }
    return vgKriSponsorImages;
}

function vgKriSponsorUrl(file) {
    return `${KRI_SPONSOR_ASSETS}${encodeURIComponent(file)}`;
}

/**
 * Sponsor logos the KRI page has fetched ahead of air: url -> { img, w, h, failed }.
 * A bar can then reserve the logo's width before its own <img> loads, and a missing file is never cued.
 * @type {Map<string, { img: HTMLImageElement, w: number, h: number, failed: boolean }>}
 */
const vgKriSponsorArt = new Map();

/** Fetch each sponsor logo once. Resolves when all have loaded or failed, or after 1.5 s. */
function vgKriPreloadSponsorArt() {
    if (!vgIsKriTheme()) return Promise.resolve();
    const pending = [];
    for (const file of vgKriSponsorImages) {
        const url = vgKriSponsorUrl(file);
        if (vgKriSponsorArt.has(url)) continue;
        const img = new Image();
        const art = { img, w: 0, h: 0, failed: false };
        vgKriSponsorArt.set(url, art);
        pending.push(
            new Promise((resolve) => {
                img.onload = () => {
                    art.w = img.naturalWidth;
                    art.h = img.naturalHeight;
                    resolve();
                };
                img.onerror = () => {
                    art.failed = true;
                    resolve();
                };
            }),
        );
        img.src = url;
    }
    if (!pending.length) return Promise.resolve();
    return Promise.race([Promise.all(pending), new Promise((resolve) => setTimeout(resolve, 1500))]);
}

function vgKriRandomSponsorUrl() {
    const files = vgKriSponsorArt.size
        ? vgKriSponsorImages.filter((file) => !vgKriSponsorArt.get(vgKriSponsorUrl(file))?.failed)
        : vgKriSponsorImages;
    if (!files.length) return '';
    return vgKriSponsorUrl(files[Math.floor(Math.random() * files.length)]);
}

/*
 * —— KRI broadcast package ——
 * Every KRI graphic is built from the same parts: a slanted bar (brand-blue
 * index cell + white body), navy / blue context tabs above it, and rows that
 * repeat the bar at list scale. Styles: vmix-kri-theme.css.
 */

const KRI_FONT_FACES = [
    '500 20px Barlow',
    '600 20px Barlow',
    '700 20px Barlow',
    '800 20px Barlow',
    '600 20px "Barlow Condensed"',
    '700 20px "Barlow Condensed"',
];

/** Self-hosted Barlow must be in before text is measured (auto-fit) or first cued on air. */
async function vgKriLoadFonts() {
    if (!vgIsKriTheme() || !document.fonts?.load) return;
    /* "ā" pulls the latin-ext subset too (Karāpiro, Whakatāne …). */
    const all = Promise.all(
        KRI_FONT_FACES.map((face) => document.fonts.load(face, 'Karāpiro 0123')),
    ).catch(() => {});
    /* Slow link: text measured in the fallback face is fitted again once Barlow lands. */
    all.then(() => vgKriFitText(vgGetLayerEl()));
    await Promise.race([all, new Promise((resolve) => setTimeout(resolve, 2500))]);
}

/** Suit art comes as 55×90 (transparent) or 1890² (on white); CSS crops each to the singlet. */
function vgKriTagSuitArt(img) {
    if (!img.naturalWidth || !img.naturalHeight) return;
    /* The data modules use a blank white square for "no suit": CSS swaps in the neutral singlet. */
    if (/placeholder-white\.svg/.test(img.currentSrc || img.src || '')) return;
    img.dataset.suit = img.naturalWidth / img.naturalHeight > 0.85 ? 'square' : 'tall';
}

/**
 * Square club-suit plates are painted on opaque white. For draw/results rows that
 * sit on the frosted card, knock near-white pixels to alpha so only the singlet remains.
 */
function vgKriKnockSuitPlate(img) {
    if (img.dataset.suit !== 'square' || img.dataset.kriKnocked === '1') return;
    if (!img.naturalWidth || !img.naturalHeight) return;
    try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const px = frame.data;
        for (let i = 0; i < px.length; i += 4) {
            const r = px[i];
            const g = px[i + 1];
            const b = px[i + 2];
            /* Near-white plate → transparent; keep coloured singlet ink. */
            if (r > 236 && g > 236 && b > 236) {
                px[i + 3] = 0;
            } else if (r > 220 && g > 220 && b > 220) {
                const t = (Math.min(r, g, b) - 220) / 36;
                px[i + 3] = Math.round(px[i + 3] * (1 - t));
            }
        }
        ctx.putImageData(frame, 0, 0);
        img.dataset.kriKnocked = '1';
        img.src = canvas.toDataURL('image/png');
    } catch {
        /* Cross-origin or tainted canvas — leave the source art alone. */
    }
}

/** Tag every club-suit image as it loads, including those the data modules build. */
function vgKriWatchSuitArt() {
    if (!vgIsKriTheme()) return;
    document.addEventListener(
        'load',
        (e) => {
            const img = e.target;
            if (img?.tagName !== 'IMG') return;
            if (/\/school-logos\//.test(img.currentSrc || img.src || '')) vgKriTagSuitArt(img);
        },
        true,
    );
}

function vgKriStage(kind) {
    const stage = vgEl('div', `kri-stage kri-stage--${kind}`);
    stage.dataset.vgLayout = 'kri-shell';
    return stage;
}

/** @param {{ text: string, tone?: string, id?: string }[]} tabs */
function vgKriTabs(tabs) {
    const row = vgEl('div', 'kri-tabs');
    for (const tab of tabs) {
        if (!tab || !String(tab.text || '').trim()) continue;
        const el = vgEl('span', `kri-tab${tab.tone ? ` kri-tab--${tab.tone}` : ''}`, tab.text);
        if (tab.id) el.dataset.vgLayout = tab.id;
        row.appendChild(el);
    }
    return row;
}

function vgKriMarkCell() {
    const cell = vgEl('div', 'kri-cell kri-cell--mark');
    const img = document.createElement('img');
    img.className = 'kri-mark';
    img.src = KRI_LOGO_MARK_SRC;
    img.alt = '';
    img.dataset.vgLayout = 'kri-lower-logo-mark';
    cell.appendChild(img);
    return cell;
}

/** Sponsor plate that closes a bar; null when no sponsor artwork is configured. */
function vgKriSponsorCell() {
    const src = vgKriRandomSponsorUrl();
    if (!src) return null;
    const cell = vgEl('div', 'kri-cell kri-cell--sponsor');
    cell.dataset.vgLayout = 'kri-lower-sponsor';
    const label = vgEl('span', 'kri-sponsor-label');
    label.appendChild(vgEl('span', '', 'Race'));
    label.appendChild(vgEl('span', '', 'Sponsor'));
    cell.appendChild(label);
    const img = document.createElement('img');
    img.className = 'kri-sponsor-logo';
    img.alt = '';
    img.dataset.vgLayout = 'kri-lower-sponsor-img';
    /* Known size: the cell is its final width from the first frame, so the title is fitted once. */
    const art = vgKriSponsorArt.get(src);
    if (art?.w && art?.h) {
        img.width = art.w;
        img.height = art.h;
    }
    /* Unknown size (cold cache): the logo widens the cell when it lands, so fit the title again. */
    const refit = () => vgKriFitText(vgGetLayerEl());
    img.addEventListener('load', refit, { once: true });
    img.addEventListener(
        'error',
        () => {
            cell.remove();
            refit();
        },
        { once: true },
    );
    img.src = src;
    cell.appendChild(img);
    return cell;
}

/**
 * Slanted headline bar: tabs, then [KRI mark | title (+ sub line) | sponsor].
 * Shared by the lower third, title card and the draw / results / schedule heads.
 */
function vgKriBar({ tabs = [], title, titleTag = 'h2', sub = '', sponsor = false, ids = {}, fit = '0.6' }) {
    const bar = vgEl('div', 'kri-bar');
    if (ids.bar) bar.dataset.vgLayout = ids.bar;
    bar.appendChild(vgKriTabs(tabs));

    const rail = vgEl('div', 'kri-rail');
    rail.appendChild(vgEl('span', 'kri-wake kri-wake--top'));
    rail.appendChild(vgEl('span', 'kri-wake kri-wake--bottom'));
    rail.appendChild(vgKriMarkCell());

    const body = vgEl('div', 'kri-cell kri-cell--body');
    const titleEl = vgEl(titleTag, 'kri-bar-title', title);
    titleEl.dataset.kriFit = fit;
    if (ids.title) titleEl.dataset.vgLayout = ids.title;
    body.appendChild(titleEl);
    if (sub) {
        const subEl = vgEl('p', 'kri-bar-sub', sub);
        if (ids.sub) subEl.dataset.vgLayout = ids.sub;
        body.appendChild(subEl);
    }
    rail.appendChild(body);

    if (sponsor) {
        const cell = vgKriSponsorCell();
        if (cell) rail.appendChild(cell);
    }
    bar.appendChild(rail);
    return bar;
}

/**
 * Club row suit, cropped to the singlet. The source art comes in two layouts
 * (55×90 transparent, 1890² on white) and both carry a tiny club code under
 * the suit that is unreadable at broadcast size.
 */
function vgKriSuit(info, layoutTarget, { knockPlate = false } = {}) {
    const wrap = vgEl('span', 'kri-suit');
    if (layoutTarget) wrap.dataset.vgLayoutTarget = layoutTarget;
    if (!info?.logoUrl) {
        wrap.classList.add('kri-suit--empty');
        return wrap;
    }
    const img = document.createElement('img');
    img.className = 'kri-suit-img';
    img.alt = '';
    const onReady = () => {
        vgKriTagSuitArt(img);
        if (knockPlate) vgKriKnockSuitPlate(img);
    };
    img.addEventListener('load', onReady);
    img.addEventListener('error', () => {
        img.remove();
        wrap.classList.add('kri-suit--empty');
    });
    img.src = info.logoUrl;
    if (img.complete) onReady();
    wrap.appendChild(img);
    return wrap;
}

/**
 * Draw / results suit badge — same language as the course underlay lane card:
 * white plate, singlet art, club code under the suit.
 */
function vgKriSuitBadge(info, codeLabel, layoutTarget) {
    const badge = vgEl('span', 'kri-suit-badge');
    if (layoutTarget) badge.dataset.vgLayoutTarget = layoutTarget;
    const suit = vgKriSuit(info, null, { knockPlate: false });
    badge.appendChild(suit);
    const label = vgEl(
        'span',
        'kri-suit-badge-code',
        String(codeLabel || '').trim() || '—',
    );
    badge.appendChild(label);
    if (!info?.logoUrl) badge.classList.add('kri-suit-badge--empty');
    return badge;
}

/** Start-list lanes 1..max occupied (vacant infield lanes stay visible). */
function vgKriDrawLaneEntries(race) {
    const byLane = new Map();
    let max = 0;
    for (const entry of race?.lanes || []) {
        const lane = Number(entry?.lane);
        if (!Number.isFinite(lane) || lane < 1) continue;
        if (!entry.code) continue;
        byLane.set(lane, entry);
        if (lane > max) max = lane;
    }
    const entries = [];
    for (let lane = 1; lane <= max; lane++) {
        entries.push(byLane.get(lane) || { lane, code: null });
    }
    return entries;
}

function vgKriClubName(code) {
    const club = vgParseClubCode(code);
    return vgClubInfo(club.id, vgState.lookup).name || String(code || '').trim();
}

/** Club names that appear more than once in a list, so those crews show their number. */
function vgKriRepeatedClubs(codes) {
    const seen = new Map();
    for (const code of codes) {
        const name = vgKriClubName(code);
        if (name) seen.set(name, (seen.get(name) || 0) + 1);
    }
    return new Set([...seen].filter(([, n]) => n > 1).map(([name]) => name));
}

function vgKriRow({ index, code, value = '', delta = '', tone = '', repeated = null, targets = {} }) {
    const club = vgParseClubCode(code);
    const info = code ? vgClubInfo(club.id, vgState.lookup) : { name: '', logoUrl: null };
    const li = vgEl('li', `kri-row${tone ? ` kri-row--${tone}` : ''}${code ? '' : ' kri-row--vacant'}`);

    const idx = vgEl('span', 'kri-row-idx');
    if (targets.index) idx.dataset.vgLayoutTarget = targets.index;
    idx.appendChild(document.createTextNode(index));
    li.appendChild(idx);

    const codeLabel = club.id
        ? club.id.toUpperCase()
        : String(code || '').trim().split(/\s+/)[0] || '';
    li.appendChild(vgKriSuitBadge(info, codeLabel, targets.logo));

    const name = vgEl('span', 'kri-row-name');
    name.dataset.kriFit = '0.66';
    if (targets.crew) name.dataset.vgLayoutTarget = targets.crew;
    if (!code) {
        name.textContent = '—';
    } else {
        const clubName = vgKriClubName(code);
        name.appendChild(document.createTextNode(clubName));
        if (club.crewNum && repeated?.has(clubName)) {
            name.appendChild(vgEl('span', 'kri-row-crew', club.crewNum));
        }
    }
    li.appendChild(name);

    const podium = tone === 'first' || tone === 'second' || tone === 'third';
    if (value || delta || podium) {
        const cell = vgEl('span', 'kri-row-value');
        /* Podium marks sit left of the clock (trophy / silver / bronze). */
        if (podium) {
            const medal = vgEl('span', `kri-row-medal kri-row-medal--${tone}`);
            medal.setAttribute('aria-hidden', 'true');
            cell.appendChild(medal);
        }
        const clock = vgEl('span', 'kri-row-clock');
        if (value) clock.appendChild(vgEl('span', 'kri-row-time', value));
        if (delta) clock.appendChild(vgEl('span', 'kri-row-delta', delta));
        if (clock.childElementCount) cell.appendChild(clock);
        li.appendChild(cell);
    }
    return li;
}

/** RowIT finish times as "m:ss.xx" / "mm:ss.xx" → seconds, or null. */
function vgKriParseRaceTime(raw) {
    const m = String(raw || '').trim().match(/^(\d+):(\d{2}(?:\.\d+)?)$/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
}

/** Gap behind the winner, e.g. "+0.35" / "+1:02.10". */
function vgKriFormatTimeDelta(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0.005) return '';
    if (seconds < 60) return `+${seconds.toFixed(2)}`;
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return `+${m}:${s.toFixed(2).padStart(5, '0')}`;
}

/** Row list on a fixed slot grid, so a 5-boat and a 9-boat board share one size. */
function vgKriRows(rows, { id, slots = 0 } = {}) {
    const list = vgEl('ul', 'kri-rows');
    if (id) list.dataset.vgLayout = id;
    const total = Math.max(slots, rows.length, 1);
    list.style.setProperty('--kri-slots', String(total));
    list.style.setProperty('--kri-count', String(Math.max(rows.length, 1)));
    rows.forEach((row, i) => {
        row.style.setProperty('--kri-i', String(i));
        list.appendChild(row);
    });
    return list;
}

function vgKriBoard(kind, bar, list) {
    const stage = vgKriStage(kind);
    const board = vgEl('div', `kri-board kri-board--${kind}`);
    board.dataset.vgLayout = `kri-panel-${kind}`;
    board.appendChild(bar);
    board.appendChild(list);
    stage.appendChild(board);
    return stage;
}

function vgKriRaceContext(race) {
    const round = vgFormatRoundLabel(race.round, race.division);
    return [`Race ${race.race}`, round].filter(Boolean).join(' · ');
}

/** KRI leader / CV lane tag: [lane | suit + crew] with an optional Leader tab. */
function vgKriTag(entry, laneNum, { leader = false, cvDraw = false, slot = null } = {}) {
    const club = vgParseClubCode(entry.code);
    const info = vgClubInfo(club.id, vgState.lookup);

    const card = vgEl('div', `vg-kri-leader-card kri-tag${cvDraw ? ' vg-kri-cv-draw-card' : ''}`);
    card.dataset.vgLayout = cvDraw ? 'cv-draw-card' : 'leader-card';
    if (cvDraw) {
        card.dataset.drawLane = String(laneNum);
        if (slot != null) card.dataset.cvSlot = String(slot);
    }

    /* vmix-kri-cv-draw.js adds / removes the Leader <p> in this wrap as the lead changes. */
    const tabs = vgEl('div', 'vg-kri-leader-badges kri-tag-tabs');
    tabs.dataset.vgLayout = cvDraw ? 'cv-draw-badges' : 'leader-badges';
    if (leader) {
        const badge = vgEl('p', 'vg-leader-badge', 'Leader');
        badge.dataset.vgLayout = cvDraw ? 'cv-draw-leader-badge' : 'leader-badge';
        tabs.appendChild(badge);
    }
    card.appendChild(tabs);

    const rail = vgEl('div', 'vg-kri-leader-panel kri-tag-rail');
    rail.dataset.vgLayout = cvDraw ? 'cv-draw-panel' : 'leader-panel';
    if (cvDraw && leader) rail.classList.add('vg-kri-cv-draw-panel--leader-glow');

    const lane = vgEl('span', 'vg-leader-badge-lane kri-tag-lane', String(laneNum));
    lane.dataset.vgLayout = cvDraw ? 'cv-draw-lane-badge' : 'leader-badge-lane';
    rail.appendChild(lane);
    rail.appendChild(vgKriSuit(info));

    const crewText = leader
        ? (info.name || String(entry?.code || '').trim())
        : (club.id ? club.id.toUpperCase() : '');
    const crew = vgEl('p', 'vg-leader-crew kri-tag-name', crewText);
    crew.dataset.vgLayout = cvDraw ? 'cv-draw-crew' : 'leader-crew';
    rail.appendChild(crew);

    card.appendChild(rail);
    return card;
}

/** Narrowest a wide sponsor logo may be squeezed (× bar height) to make room for a long title. */
const VG_KRI_SPONSOR_MIN_W = 1.35;

/**
 * Narrow a sponsor logo by up to `need` px, never below VG_KRI_SPONSOR_MIN_W.
 * With `onlyIfEnough` the logo is left alone unless it can give the whole amount.
 */
function vgKriSqueezeSponsor(logo, need, onlyIfEnough) {
    const rail = logo.closest('.kri-rail');
    const width = logo.offsetWidth;
    const spare = width - Math.min(width, (rail?.offsetHeight || 0) * VG_KRI_SPONSOR_MIN_W);
    if (spare <= 0 || (onlyIfEnough && spare < need + 1)) return;
    logo.style.maxWidth = `${width - Math.min(need + 1, spare)}px`;
}

/**
 * Fit single-line text marked data-kri-fit (value = smallest allowed scale) the way a CG
 * operator would set it instead of clipping. In order:
 *   1. bar titles only: a wide sponsor logo gives way, if that alone keeps the headline
 *      at full weight (so one race reads the same whichever sponsor is drawn);
 *   2. the condensed cut at full size;
 *   3. bar titles only: the sponsor logo gives what it can;
 *   4. the size steps down.
 */
function vgKriFitText(root) {
    if (!root) return;
    root.querySelectorAll('[data-kri-fit]').forEach((el) => {
        if (!el.clientWidth) return;
        el.classList.remove('kri-condensed');
        if (!el._kriFitMax) el._kriFitMax = parseFloat(getComputedStyle(el).fontSize) || 0;
        const max = el._kriFitMax;
        if (!max) return;
        el.style.fontSize = `${max}px`;
        const logo = el.classList.contains('kri-bar-title')
            ? el.closest('.kri-rail')?.querySelector('.kri-sponsor-logo')
            : null;
        if (logo) logo.style.maxWidth = '';
        const over = () => el.scrollWidth - el.clientWidth;
        if (over() <= 0) return;
        if (logo) {
            vgKriSqueezeSponsor(logo, over(), true);
            if (over() <= 0) return;
        }
        el.classList.add('kri-condensed');
        if (over() <= 0) return;
        if (logo) {
            vgKriSqueezeSponsor(logo, over(), false);
            if (over() <= 0) return;
        }
        const min = max * (parseFloat(el.dataset.kriFit) || 0.7);
        let size = max;
        while (over() > 0 && size > min) {
            size -= 1;
            el.style.fontSize = `${size}px`;
        }
    });
}

const VG_KP_FESTIVE_LS = 'altitudeHdKpFestive_v1';
const VG_KP_CHRISTMAS = { start: '2026-12-11', end: '2026-12-13' };

function vgKpTodayYmdNz() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Pacific/Auckland',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date());
}

function vgKpChristmasWindow() {
    const today = vgKpTodayYmdNz();
    return today >= VG_KP_CHRISTMAS.start && today <= VG_KP_CHRISTMAS.end;
}

/** Snow, candy bars, Santa hat: off for general use; on for Christmas weekend or ?festive=1. */
function vgKpFestive() {
    const p = new URLSearchParams(location.search);
    const q = String(p.get('festive') || '')
        .trim()
        .toLowerCase();
    if (q === '0' || q === 'false' || q === 'off' || q === 'no') return false;
    if (q === '1' || q === 'true' || q === 'on' || q === 'yes') return true;
    try {
        const ls = localStorage.getItem(VG_KP_FESTIVE_LS);
        if (ls === '0') return false;
        if (ls === '1') return true;
    } catch {
        /* ignore */
    }
    return vgKpChristmasWindow();
}

function vgKpRaceChip(race) {
    const n = race?.raceNum ?? race?.race ?? '';
    return n === '' ? 'R—' : `R${n}`;
}

function vgKpAbbr(code) {
    const club = vgParseClubCode(code);
    const id = (club.id || '').toUpperCase();
    return id ? id.slice(0, 4) : '—';
}

function vgKpLogo(size) {
    const wrap = vgEl('div', 'kp-logo');
    wrap.innerHTML =
        `<svg viewBox="0 0 100 126" width="${size}" height="${Math.round(size * 1.26)}" aria-hidden="true">` +
        ['#4a97ee', '#2e7de0', '#1b5cb4', '#12325e']
            .map((c, r) => {
                const y = r * 26;
                return (
                    `<path d="M2 ${4 + y} L38 ${40 + y} L74 ${4 + y}" stroke="${c}" stroke-width="9" fill="none"/>` +
                    `<path d="M26 ${4 + y} L62 ${40 + y} L98 ${4 + y}" stroke="${c}" stroke-width="9" fill="none"/>`
                );
            })
            .join('') +
        '</svg>';
    return wrap;
}

function vgKpSponsorBox() {
    const box = vgEl('div', 'kp-lower-sponsor');
    box.appendChild(vgEl('span', 'kp-lower-sponsor-label', 'Race sponsor'));
    const src = vgKriRandomSponsorUrl();
    if (src) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = '';
        box.appendChild(img);
    }
    return box;
}

function vgKpRowLogo(info) {
    if (info.logoUrl) {
        const img = document.createElement('img');
        img.className = 'kp-row-logo';
        img.src = info.logoUrl;
        img.alt = '';
        return img;
    }
    return vgEl('span', 'kp-row-logo kp-row-logo--empty');
}

function vgRenderKarapiroTitle(layer, race) {
    const day = race
        ? vgFormatDayLabel(race.dayLabel)
        : vgState.races[0]
          ? vgFormatDayLabel(vgState.races[0].dayLabel)
          : '';
    const root = vgEl('div', 'kp-title');
    root.appendChild(vgKpLogo(130));
    root.appendChild(vgEl('h1', 'kp-title-word', 'Karāpiro Rowing'));
    root.appendChild(
        vgEl('p', 'kp-title-kicker', vgKpFestive() ? 'Christmas Regatta' : (vgRegattaTitle() || 'Lake Karāpiro')),
    );
    const metaBits = ['Lake Karāpiro', day, '2000m'].filter(Boolean);
    root.appendChild(vgEl('p', 'kp-title-meta', metaBits.join(' · ')));
    const live = vgEl('p', 'kp-title-live');
    live.appendChild(vgEl('span', 'kp-live-dot'));
    live.appendChild(document.createTextNode('Live from Lake Karāpiro'));
    root.appendChild(live);
    layer.appendChild(root);
}

function vgRenderKarapiroLower(layer, race) {
    const fullName = vgExpandEventName(race.eventType, vgState.lookup);
    const roundLabel = vgFormatRoundLabel(race.round, race.division);
    const subParts = [
        roundLabel,
        vgFormatScheduleTime(race.startAt),
        race.progression,
    ].filter(Boolean);
    const wrap = vgEl('div', 'kp-lower');
    wrap.dataset.vgLayout = 'lower';
    const chip = vgEl('div', 'kp-chip', vgKpRaceChip(race));
    chip.dataset.vgLayout = 'lower-meta';
    wrap.appendChild(chip);
    const main = vgEl('div', 'kp-lower-main');
    const eventEl = vgEl('h2', 'kp-lower-event', fullName);
    eventEl.dataset.vgLayout = 'lower-event';
    main.appendChild(eventEl);
    if (subParts.length) {
        const sub = vgEl('p', 'kp-lower-sub', subParts.join(' · '));
        sub.dataset.vgLayout = 'lower-race';
        main.appendChild(sub);
    }
    wrap.appendChild(main);
    wrap.appendChild(vgKpSponsorBox());
    layer.appendChild(wrap);
}

function vgRenderKarapiroBoard(layer, race, mode) {
    const fullName = vgExpandEventName(race.eventType, vgState.lookup);
    const isResults = mode === 'results';
    const isSchedule = mode === 'schedule';
    const board = vgEl('div', 'kp-board');
    const head = vgEl('div', 'kp-board-head');
    head.dataset.vgLayout = isResults ? 'results-head' : isSchedule ? 'schedule-head' : 'draw-head';
    head.appendChild(vgEl('div', 'kp-chip', vgKpRaceChip(race)));
    const copy = vgEl('div', 'kp-board-copy');
    copy.appendChild(
        vgEl(
            'p',
            'kp-board-kicker',
            isResults ? 'Results' : isSchedule ? 'Upcoming' : 'Start list',
        ),
    );
    copy.appendChild(vgEl('h2', 'kp-board-title', isSchedule ? 'Schedule' : fullName));
    const meta = isSchedule
        ? vgScheduleMetaText()
        : `Race ${race.race} · ${vgFormatRoundLabel(race.round, race.division) || race.round || ''}`.trim();
    copy.appendChild(vgEl('p', 'kp-board-meta', meta));
    head.appendChild(copy);
    board.appendChild(head);

    const list = vgEl('ul', 'kp-rows');
    list.dataset.vgLayout = isResults ? 'results-lanes' : isSchedule ? 'schedule-rows' : 'draw-lanes';

    if (isSchedule) {
        const { current, upcoming } = vgGetUpcomingRaces(vgGetRaceParam(), 10);
        if (!upcoming.length) {
            list.appendChild(vgEl('li', 'kp-row kp-empty', 'No races on daysheet'));
        } else {
            for (const row of upcoming) {
                const li = vgEl('li', 'kp-row kp-row--schedule');
                if (current && row.race === current.race && row.raceNum === current.raceNum) {
                    li.classList.add('kp-row--current');
                }
                li.appendChild(vgEl('span', 'kp-sched-time', vgFormatScheduleTime(row.startAt)));
                li.appendChild(vgEl('span', 'kp-sched-race', `Race ${row.race}`));
                li.appendChild(
                    vgEl('span', 'kp-row-club', vgExpandEventName(row.eventType, vgState.lookup)),
                );
                const chip = vgEl(
                    'span',
                    'kp-sched-chip',
                    current && row.race === current.race ? 'On water' : vgFormatRoundLabel(row.round, row.division) || '—',
                );
                li.appendChild(chip);
                list.appendChild(li);
            }
        }
    } else if (isResults) {
        const result = vgState.results.get(race.raceNum);
        if (result?.placings?.length) {
            result.placings.forEach((p, i) => {
                const club = vgParseClubCode(p.competitor);
                const info = vgClubInfo(club.id, vgState.lookup);
                const li = vgEl('li', `kp-row kp-row--results${i === 0 ? ' kp-row--first' : ''}`);
                li.appendChild(vgEl('span', 'kp-lane', String(p.place)));
                li.appendChild(vgKpRowLogo(info));
                const name = vgEl('span', 'kp-row-club', info.name);
                name.dataset.vgLayoutTarget = 'results-crew';
                li.appendChild(name);
                li.appendChild(vgEl('span', 'kp-row-time', p.time || ''));
                list.appendChild(li);
            });
        } else {
            list.appendChild(vgEl('li', 'kp-row kp-empty', 'Results not available'));
        }
    } else {
        for (const lane of race.lanes) {
            if (!lane.code) continue;
            const club = vgParseClubCode(lane.code);
            const info = vgClubInfo(club.id, vgState.lookup);
            const li = vgEl('li', 'kp-row');
            li.appendChild(vgEl('span', 'kp-lane', String(lane.lane)));
            li.appendChild(vgKpRowLogo(info));
            const name = vgEl('span', 'kp-row-club', info.name);
            name.dataset.vgLayoutTarget = 'draw-crew';
            li.appendChild(name);
            li.appendChild(vgEl('span', 'kp-row-abbr', vgKpAbbr(lane.code)));
            list.appendChild(li);
        }
    }
    board.appendChild(list);
    const foot = vgEl('div', 'kp-board-foot');
    const laneCount = (race.lanes || []).filter((l) => l.code).length;
    foot.appendChild(
        vgEl('span', '', `Lake Karāpiro · 2000m${laneCount ? ` · ${laneCount} lanes` : ''}`),
    );
    board.appendChild(foot);
    layer.appendChild(board);
}

function vgRenderKarapiroLeader(layer, race, laneNum) {
    const entry = vgFindDrawLane(race, laneNum);
    if (!entry) return;
    const club = vgParseClubCode(entry.code);
    const info = vgClubInfo(club.id, vgState.lookup);
    const wrap = vgEl('div', 'vg-leader-wrap');
    wrap.dataset.vgLayout = 'leader-wrap';
    const card = vgEl('div', 'kp-leader');
    if (info.logoUrl) {
        const img = document.createElement('img');
        img.className = 'kp-leader-logo';
        img.src = info.logoUrl;
        img.alt = '';
        img.dataset.vgLayout = 'leader-logo';
        card.appendChild(img);
    }
    const copy = vgEl('div', 'kp-leader-copy');
    const kicker = vgEl('p', 'kp-leader-kicker', 'Leader');
    kicker.dataset.vgLayout = 'leader-badge';
    copy.appendChild(kicker);
    const name = vgEl('p', 'kp-leader-name vg-leader-crew', info.name);
    name.dataset.vgLayout = 'leader-crew';
    copy.appendChild(name);
    const lane = vgEl('p', 'kp-leader-lane', `Lane ${laneNum}`);
    lane.dataset.vgLayout = 'leader-badge-lane';
    copy.appendChild(lane);
    card.appendChild(copy);
    wrap.appendChild(card);
    layer.appendChild(wrap);
}

/**
 * KRI holding screen — full-frame card for weather / break / technical holds.
 * Copy is driven by URL fields so regatta officials can set the next check / end time in vMix.
 */
function vgRenderHold(layer) {
    vgSetLayerGraphicClass(layer, 'vg-layer--hold');
    layer.dataset.vgLayout = 'hold';
    if (!vgIsKriTheme()) {
        const fields = vgHoldFieldsFromSearch();
        const card = vgEl('div', 'vg-hold');
        card.appendChild(vgEl('p', 'vg-hold-tab', fields.tab));
        card.appendChild(vgEl('h1', 'vg-hold-headline', fields.headline));
        if (fields.detail) card.appendChild(vgEl('p', 'vg-hold-detail', fields.detail));
        if (fields.next) {
            const next = vgEl('div', 'vg-hold-next');
            next.appendChild(vgEl('span', 'vg-hold-next-label', fields.nextLabel));
            next.appendChild(vgEl('span', 'vg-hold-next-value', fields.next));
            card.appendChild(next);
        }
        layer.appendChild(card);
        return;
    }

    const fields = vgHoldFieldsFromSearch();
    const stage = vgKriStage('hold');
    stage.dataset.holdReason = fields.reason;

    const card = vgEl('div', 'kri-hold');
    card.dataset.vgLayout = 'kri-hold-card';
    card.dataset.holdReason = fields.reason;

    card.appendChild(
        vgKriTabs([{ text: fields.tab, tone: fields.reason === 'technical' ? 'blue' : '', id: 'hold-tab' }]),
    );

    const rail = vgEl('div', 'kri-rail kri-hold-rail');
    rail.appendChild(vgEl('span', 'kri-wake kri-wake--top'));
    rail.appendChild(vgEl('span', 'kri-wake kri-wake--bottom'));
    rail.appendChild(vgKriMarkCell());

    const body = vgEl('div', 'kri-cell kri-cell--body kri-hold-body');
    const headline = vgEl('h1', 'kri-hold-headline', fields.headline);
    headline.dataset.vgLayout = 'hold-headline';
    body.appendChild(headline);
    if (fields.detail) {
        const detail = vgEl('p', 'kri-hold-detail', fields.detail);
        detail.dataset.vgLayout = 'hold-detail';
        body.appendChild(detail);
    }
    rail.appendChild(body);
    card.appendChild(rail);

    if (fields.next) {
        const next = vgEl('div', 'kri-hold-next');
        next.dataset.vgLayout = 'hold-next';
        const label = vgEl('span', 'kri-hold-next-label', fields.nextLabel);
        label.dataset.vgLayout = 'hold-next-label';
        const value = vgEl('span', 'kri-hold-next-value', fields.next);
        value.dataset.vgLayout = 'hold-next-value';
        next.appendChild(label);
        next.appendChild(value);
        card.appendChild(next);
    }

    stage.appendChild(card);
    layer.appendChild(stage);
}

function vgRenderTitle(layer, race) {
    vgSetLayerGraphicClass(layer, 'vg-layer--title');
    layer.dataset.vgLayout = 'title';
    if (vgIsKarapiroTheme()) {
        vgRenderKarapiroTitle(layer, race);
        return;
    }
    const headline = vgRegattaTitle();
    const day = race
        ? vgFormatDayLabel(race.dayLabel)
        : vgState.races[0]
          ? vgFormatDayLabel(vgState.races[0].dayLabel)
          : '';
    if (vgIsKriTheme()) {
        const stage = vgKriStage('title');
        stage.appendChild(
            vgKriBar({
                tabs: [{ text: day, id: 'title-date' }],
                title: headline,
                titleTag: 'h1',
                ids: { bar: 'kri-panel-title', title: 'title-code' },
                fit: '0.42',
            }),
        );
        layer.appendChild(stage);
        return;
    }
    if (vgIsMilfordTheme()) {
        vgAppendMilfordTitleChrome(layer);
    }
    const codeEl = vgEl('h1', 'vg-title-code', headline);
    codeEl.dataset.vgLayout = 'title-code';
    layer.appendChild(codeEl);
    if (day) {
        const dayEl = vgEl('p', 'vg-title-date', day);
        dayEl.dataset.vgLayout = 'title-date';
        layer.appendChild(dayEl);
    }
}

function vgKriCapitalizeFirst(text) {
    const s = String(text || '').toLowerCase();
    if (!s) return s;
    return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Daysheet Round + Division columns → e.g. heat/1 → "Heat 1", final/A → "Final A". */
function vgFormatRoundLabel(round, division) {
    const r = String(round || '').trim();
    if (!r) return String(division || '').trim();
    const word = vgKriCapitalizeFirst(r);
    const div = String(division || '').trim();
    return div ? `${word} ${div}` : word;
}

function vgRenderLower(layer, race) {
    vgSetLayerGraphicClass(layer, 'vg-layer--lower');
    layer.dataset.vgLayout = 'lower';
    const fullName = vgExpandEventName(race.eventType, vgState.lookup);
    if (vgIsKarapiroTheme()) {
        vgRenderKarapiroLower(layer, race);
        return;
    }
    if (vgIsKriTheme()) {
        const stage = vgKriStage('lower');
        const progression = String(race.progression || '').trim();
        stage.appendChild(
            vgKriBar({
                tabs: [
                    { text: vgFormatRoundLabel(race.round, race.division), id: 'lower-meta' },
                    { text: `Race ${race.race}`, tone: 'blue', id: 'lower-race' },
                ],
                title: fullName,
                sub: progression ? progression.charAt(0).toUpperCase() + progression.slice(1) : '',
                sponsor: true,
                ids: { bar: 'kri-lower-wrap', title: 'lower-event', sub: 'lower-progression' },
            }),
        );
        layer.appendChild(stage);
        return;
    }
    const raceNumber = `Race ${race.race}`;
    const roundLabel = vgFormatRoundLabel(race.round, race.division);
    const progressionLabel = race.progression || '';

    if (vgIsMilfordBroadcastTheme()) {
        if (vgIsMilfordTheme()) {
            vgAppendMilfordLowerChrome(layer);
        }
        const metaEl = vgEl(
            'p',
            'vg-lower-meta',
            vgIsMilfordTheme() ? roundLabel.toLowerCase() : roundLabel,
        );
        metaEl.dataset.vgLayout = 'lower-meta';
        layer.appendChild(metaEl);

        if (vgIsMilfordTheme()) {
            const clock = vgFormatMilfordBarTime(race.startAt);
            const chip = vgMilfordRaceChip(race);
            const whiteText = [chip, clock].filter(Boolean).join(' | ');
            const lineEl = vgEl('p', 'vg-lower-race-line', whiteText);
            lineEl.dataset.vgLayout = 'lower-race-line';
            layer.appendChild(lineEl);
        } else {
            const raceEl = vgEl('p', 'vg-lower-race');
            raceEl.appendChild(
                vgEl(
                    'span',
                    'vg-lower-race-time',
                    vgFormatScheduleTime(race.startAt).replace(/\s+(am|pm)$/, '$1'),
                ),
            );
            raceEl.appendChild(vgEl('span', 'vg-lower-race-number', raceNumber));
            raceEl.dataset.vgLayout = 'lower-race';
            layer.appendChild(raceEl);
        }

        if (progressionLabel && !vgIsMilfordTheme()) {
            const progEl = vgEl('p', 'vg-lower-progression', progressionLabel);
            progEl.dataset.vgLayout = 'lower-progression';
            layer.appendChild(progEl);
        }

        const eventEl = vgEl('h2', 'vg-lower-event', fullName);
        eventEl.dataset.vgLayout = 'lower-event';
        layer.appendChild(eventEl);
        return;
    }

    const metaEl = vgEl('p', 'vg-lower-meta', raceNumber);
    metaEl.dataset.vgLayout = 'lower-meta';
    layer.appendChild(metaEl);

    const raceEl = vgEl('p', 'vg-lower-race');
    const timeLabel = vgFormatTime(race.startAt);
    raceEl.appendChild(vgEl('span', 'vg-lower-race-time', timeLabel));
    if (race.round) {
        raceEl.appendChild(document.createTextNode(' · '));
        raceEl.appendChild(vgEl('span', 'vg-lower-race-round', race.round));
    }
    if (progressionLabel) {
        raceEl.appendChild(vgEl('span', 'vg-lower-race-progression', progressionLabel));
    }
    raceEl.dataset.vgLayout = 'lower-race';
    layer.appendChild(raceEl);
    const eventEl = vgEl('h2', 'vg-lower-event', fullName);
    eventEl.dataset.vgLayout = 'lower-event';
    layer.appendChild(eventEl);
}

function vgThemeId() {
    return document.body?.dataset?.vmixTheme || '';
}

/** Milford draw/results use HTML lane numbers (panel plate is shape only). */
function vgShowLaneNumber(mode) {
    const theme = vgThemeId();
    if (theme === 'rnz-milford') return true;
    return theme !== 'kri' && theme !== 'beachsprints-milford';
}

function vgShowAthleteNames(mode) {
    if (mode === 'draw') return false;
    const theme = vgThemeId();
    return (
        theme !== 'kri' &&
        theme !== 'rnz-milford' &&
        theme !== 'beachsprints-milford'
    );
}

function vgBuildLaneRow(entry, lookup, mode) {
    const li = vgEl('li', `vg-lane${mode === 'draw' ? ' vg-lane--draw' : ''}`);
    const club = vgParseClubCode(entry.code);
    const info = vgClubInfo(club.id, lookup);
    if (vgShowLaneNumber(mode)) {
        const n = vgEl('span', 'vg-lane-n', String(entry.lane));
        n.dataset.vgLayoutTarget = mode === 'results' ? 'results-lane-n' : 'draw-lane-n';
        li.appendChild(n);
    }
    if (info.logoUrl) {
        const img = document.createElement('img');
        img.className = 'vg-lane-logo';
        img.src = info.logoUrl;
        img.alt = '';
        if (mode === 'draw') {
            img.dataset.vgLayoutTarget = 'draw-logo';
        } else {
            img.dataset.vgLayoutTarget = 'results-logo';
        }
        li.appendChild(img);
    } else {
        li.appendChild(vgEl('span', 'vg-lane-logo vg-lane-logo--empty', '—'));
    }
    const crew = vgEl('div', 'vg-lane-crew');
    crew.dataset.vgLayoutTarget = mode === 'draw' ? 'draw-crew' : 'results-crew';
    crew.appendChild(vgEl('span', 'vg-lane-club', info.name));
    if (entry.names && vgShowAthleteNames(mode)) {
        crew.appendChild(vgEl('span', 'vg-lane-names', entry.names));
    }
    li.appendChild(crew);
    if (entry.time) {
        li.appendChild(vgEl('span', 'vg-lane-time', entry.time));
    }
    return li;
}

function vgBuildKriStartCard(race, laneNum) {
    const lane = Number(laneNum);
    const entry = vgFindDrawLane(race, lane);
    const card = vgKriTag(entry || { code: '' }, lane, { leader: false });
    card.classList.add('vg-kri-cv-start-card');
    const code = (card.querySelector('.kri-tag-name')?.textContent || '').trim();
    if (!code) {
        card.classList.add('kri-tag--lane-only');
        card.querySelector('.kri-suit')?.remove();
        card.querySelector('.kri-tag-name')?.remove();
    }
    return card;
}

function vgBuildKriLeaderCard(race, laneNum, opts = {}) {
    if (opts.unnamed) {
        const card = vgEl('div', 'vg-kri-leader-card');
        card.dataset.vgLayout = 'leader-card';
        card.dataset.unnamed = '1';
        const badges = vgEl('div', 'vg-kri-leader-badges');
        badges.appendChild(vgEl('p', 'vg-leader-badge', 'Leader'));
        card.appendChild(badges);
        const panel = vgEl('div', 'vg-kri-leader-panel');
        panel.appendChild(vgEl('p', 'vg-leader-crew', 'Leader'));
        card.appendChild(panel);
        return card;
    }
    const entry = vgFindDrawLane(race, laneNum);
    if (!entry) return null;
    if (vgIsKriTheme()) return vgKriTag(entry, laneNum, { leader: true });

    const club = vgParseClubCode(entry.code);
    const info = vgClubInfo(club.id, vgState.lookup);

    const card = vgEl('div', 'vg-kri-leader-card');
    card.dataset.vgLayout = 'leader-card';

    const badges = vgEl('div', 'vg-kri-leader-badges');
    badges.dataset.vgLayout = 'leader-badges';
    const badge = vgEl('p', 'vg-leader-badge', 'Leader');
    badge.dataset.vgLayout = 'leader-badge';
    badges.appendChild(badge);
    const laneBadge = vgEl('p', 'vg-leader-badge-lane', `Lane ${laneNum}`);
    laneBadge.dataset.vgLayout = 'leader-badge-lane';
    badges.appendChild(laneBadge);
    card.appendChild(badges);

    const panel = vgEl('div', 'vg-kri-leader-panel');
    panel.dataset.vgLayout = 'leader-panel';

    if (info.logoUrl) {
        const img = document.createElement('img');
        img.className = 'vg-leader-logo';
        img.src = info.logoUrl;
        img.alt = '';
        img.dataset.vgLayout = 'leader-logo';
        panel.appendChild(img);
    } else {
        panel.appendChild(vgEl('span', 'vg-leader-logo vg-leader-logo--empty', '—'));
    }

    const crew = vgEl('p', 'vg-leader-crew', info.name);
    crew.dataset.vgLayout = 'leader-crew';
    panel.appendChild(crew);
    card.appendChild(panel);
    return card;
}

/** KRI CV draw overlay (h) — lane crew card; optional gold leader glow. */
function vgBuildKriCvSlotCard(slot) {
    const card = vgEl('div', 'vg-kri-leader-card vg-kri-cv-draw-card');
    card.dataset.vgLayout = 'cv-draw-card';
    card.dataset.cvSlot = String(slot);
    card.dataset.unnamed = '1';
    const badges = vgEl('div', 'vg-kri-leader-badges');
    badges.appendChild(vgEl('p', 'vg-leader-badge-lane', `CV ${slot}`));
    card.appendChild(badges);
    const panel = vgEl('div', 'vg-kri-leader-panel');
    panel.appendChild(vgEl('p', 'vg-leader-crew', `CV ${slot}`));
    card.appendChild(panel);
    return card;
}

function vgBuildKriCvDrawCard(race, laneNum, opts = {}) {
    if (opts.unnamed) return vgBuildKriCvSlotCard(opts.slot || laneNum || '');
    const entry = vgFindDrawLane(race, laneNum);
    if (!entry) return null;
    if (vgIsKriTheme()) {
        const card = vgKriTag(entry, laneNum, {
            leader: false,
            cvDraw: true,
            slot: opts.slot,
        });
        const code = (card.querySelector('.kri-tag-name')?.textContent || '').trim();
        if (!code) {
            card.classList.add('kri-tag--lane-only');
            card.querySelector('.kri-suit')?.remove();
            card.querySelector('.kri-tag-name')?.remove();
        }
        return card;
    }

    const club = vgParseClubCode(entry.code);
    const info = vgClubInfo(club.id, vgState.lookup);
    const isLeader = Boolean(opts.isLeader);

    const card = vgEl('div', 'vg-kri-leader-card vg-kri-cv-draw-card');
    card.dataset.vgLayout = 'cv-draw-card';
    card.dataset.drawLane = String(laneNum);
    if (opts.slot != null) card.dataset.cvSlot = String(opts.slot);

    const badges = vgEl('div', 'vg-kri-leader-badges');
    badges.dataset.vgLayout = 'cv-draw-badges';
    if (isLeader) {
        const badge = vgEl('p', 'vg-leader-badge', 'Leader');
        badge.dataset.vgLayout = 'cv-draw-leader-badge';
        badges.appendChild(badge);
    }
    const laneBadge = vgEl('p', 'vg-leader-badge-lane', `Lane ${laneNum}`);
    laneBadge.dataset.vgLayout = 'cv-draw-lane-badge';
    badges.appendChild(laneBadge);
    card.appendChild(badges);

    const panel = vgEl('div', 'vg-kri-leader-panel');
    panel.dataset.vgLayout = 'cv-draw-panel';
    if (isLeader) panel.classList.add('vg-kri-cv-draw-panel--leader-glow');

    if (info.logoUrl) {
        const img = document.createElement('img');
        img.className = 'vg-leader-logo';
        img.src = info.logoUrl;
        img.alt = '';
        img.dataset.vgLayout = 'cv-draw-logo';
        panel.appendChild(img);
    } else {
        panel.appendChild(vgEl('span', 'vg-leader-logo vg-leader-logo--empty', '—'));
    }

    const crew = vgEl('p', 'vg-leader-crew', info.name);
    crew.dataset.vgLayout = 'cv-draw-crew';
    panel.appendChild(crew);
    card.appendChild(panel);
    return card;
}

function vgRenderLeader(layer, race, laneNum, opts = {}) {
    vgSetLayerGraphicClass(layer, 'vg-layer--leader');
    layer.dataset.vgLayout = 'leader';
    layer.replaceChildren();

    const entry = vgFindDrawLane(race, laneNum);
    if (!entry) return;

    const club = vgParseClubCode(entry.code);
    const info = vgClubInfo(club.id, vgState.lookup);

    const wrap = vgEl('div', 'vg-leader-wrap');
    wrap.dataset.vgLayout = 'leader-wrap';
    if (opts.fadeIn) {
        wrap.classList.add('vg-leader-wrap--fade-in');
    }

    if (vgIsKarapiroTheme()) {
        vgRenderKarapiroLeader(layer, race, laneNum);
        return;
    }

    if (vgIsKriTheme()) {
        const card = vgBuildKriLeaderCard(race, laneNum);
        if (!card) return;
        wrap.appendChild(card);
        layer.appendChild(wrap);
        return;
    }

    if (vgIsMilfordTheme()) {
        vgRenderMilfordLeader(layer, race, laneNum, opts);
        return;
    }

    if (info.logoUrl) {
        const img = document.createElement('img');
        img.className = 'vg-leader-logo';
        img.src = info.logoUrl;
        img.alt = '';
        img.dataset.vgLayout = 'leader-logo';
        wrap.appendChild(img);
    } else {
        wrap.appendChild(vgEl('span', 'vg-leader-logo vg-leader-logo--empty', '—'));
    }

    const badge = vgEl('p', 'vg-leader-badge', 'Leader');
    badge.dataset.vgLayout = 'leader-badge';
    wrap.appendChild(badge);
    const laneBadge = vgEl('p', 'vg-leader-badge-lane', `Lane ${laneNum}`);
    laneBadge.dataset.vgLayout = 'leader-badge-lane';
    wrap.appendChild(laneBadge);
    const crew = vgEl('p', 'vg-leader-crew', info.name);
    crew.dataset.vgLayout = 'leader-crew';
    wrap.appendChild(crew);
    layer.appendChild(wrap);
}

function vgApplyMilfordLeaderCrestCutout(img, url) {
    if (!url || !img) return;
    img.dataset.logoSrc = url;
    img.src = url;
    if (!vgLeaderCrestCutoutCache) vgLeaderCrestCutoutCache = new Map();
    const cached = vgLeaderCrestCutoutCache.get(url);
    if (cached) {
        img.src = cached;
        return;
    }
    if (!vgLeaderCutoutModPromise) {
        vgLeaderCutoutModPromise = import('./regatta-nz/logo-cutout.js').catch(() => null);
    }
    vgLeaderCutoutModPromise.then((mod) => {
        if (!mod?.prepareLogoCutout) return;
        mod.prepareLogoCutout(url).then((dataUrl) => {
            const out = dataUrl || url;
            vgLeaderCrestCutoutCache.set(url, out);
            document.querySelectorAll('img.mf-leader-logo').forEach((el) => {
                if (el.dataset.logoSrc === url) el.src = out;
            });
        });
    });
}

let vgLeaderCrestCutoutCache = null;
let vgLeaderCutoutModPromise = null;

function vgRenderMilfordLeader(layer, race, laneNum, opts = {}) {
    vgSetLayerGraphicClass(layer, 'vg-layer--leader');
    layer.dataset.vgLayout = 'leader';
    layer.replaceChildren();

    const entry = vgFindDrawLane(race, laneNum);
    if (!entry) return;

    const club = vgParseClubCode(entry.code);
    const info = vgClubInfo(club.id, vgState.lookup);

    const root = vgEl('div', 'mf-leader');
    root.dataset.vgLayout = 'mf-leader';
    if (opts.fadeIn) root.classList.add('mf-leader--fade-in');

    const chrome = vgEl('div', 'mf-leader-chrome');
    chrome.dataset.vgLayout = 'mf-leader-chrome';
    chrome.setAttribute('aria-hidden', 'true');

    const navy = document.createElement('img');
    navy.className = 'mf-leader-navy';
    navy.src = 'assets/vmix/milford/leader-navy.png?v=4';
    navy.alt = '';
    navy.dataset.vgLayout = 'mf-leader-navy';
    chrome.appendChild(navy);

    const logoPlate = document.createElement('img');
    logoPlate.className = 'mf-leader-logo-plate';
    logoPlate.src = 'assets/vmix/milford/leader-logo-plate.png?v=5';
    logoPlate.alt = '';
    logoPlate.dataset.vgLayout = 'mf-leader-logo-plate';
    chrome.appendChild(logoPlate);

    const orange = document.createElement('img');
    orange.className = 'mf-leader-orange';
    orange.src = 'assets/vmix/milford/leader-orange.png?v=4';
    orange.alt = '';
    orange.dataset.vgLayout = 'mf-leader-orange';
    chrome.appendChild(orange);

    const infoWhite = document.createElement('img');
    infoWhite.className = 'mf-leader-info-white';
    infoWhite.src = 'assets/vmix/milford/leader-info-white.png?v=4';
    infoWhite.alt = '';
    infoWhite.dataset.vgLayout = 'mf-leader-info-white';
    chrome.appendChild(infoWhite);

    root.appendChild(chrome);

    if (info.logoUrl) {
        const img = document.createElement('img');
        img.className = 'mf-leader-logo vg-leader-logo';
        img.alt = '';
        img.dataset.vgLayout = 'leader-logo';
        root.appendChild(img);
        vgApplyMilfordLeaderCrestCutout(img, info.logoUrl);
    } else {
        const empty = vgEl('span', 'mf-leader-logo mf-leader-logo--empty vg-leader-logo vg-leader-logo--empty', '—');
        empty.dataset.vgLayout = 'leader-logo';
        root.appendChild(empty);
    }

    const badge = vgEl('p', 'mf-leader-badge vg-leader-badge', 'Leader');
    badge.dataset.vgLayout = 'leader-badge';
    root.appendChild(badge);

    const laneBadge = vgEl('p', 'mf-leader-lane vg-leader-badge-lane', `Lane ${laneNum}`);
    laneBadge.dataset.vgLayout = 'leader-badge-lane';
    root.appendChild(laneBadge);

    const crewName = info.name || String(entry.code || '').trim();
    const crew = vgEl('p', 'mf-leader-crew vg-leader-crew', crewName);
    crew.dataset.vgLayout = 'leader-crew';
    root.appendChild(crew);

    layer.appendChild(root);
}

function vgRenderMilfordRaceHead(head, race, layoutId) {
    const fullName = vgExpandEventName(race.eventType, vgState.lookup);
    head.appendChild(vgEl('h2', 'vg-draw-event', fullName));

    /* Draw/results: CSS chips sized to text (orange race + white/grey time+round). */
    if (
        (layoutId === 'draw-head' || layoutId === 'results-head') &&
        vgIsMilfordTheme()
    ) {
        const isResults = layoutId === 'results-head';
        const meta = vgEl(
            'div',
            `vg-draw-meta mf-draw-meta-bar${isResults ? ' mf-results-meta-bar' : ''}`,
        );
        const raceChip = vgEl('span', 'mf-draw-chip mf-draw-chip--race');
        raceChip.appendChild(
            vgEl(
                'span',
                'mf-draw-chip-label',
                `Race ${vgMilfordRaceChip(race)}`,
            ),
        );
        meta.appendChild(raceChip);

        const roundLabel = vgFormatRoundLabel(race.round, race.division);
        const time = vgFormatCompactScheduleTime(race.startAt);
        if (time || roundLabel) {
            const infoChip = vgEl(
                'span',
                `mf-draw-chip mf-draw-chip--info${isResults ? ' mf-draw-chip--info-grey' : ''}`,
            );
            const label = vgEl('span', 'mf-draw-chip-label');
            if (time) {
                label.appendChild(vgEl('span', 'vg-draw-meta-time', time));
            }
            if (time && roundLabel) {
                label.appendChild(document.createTextNode(' '));
            }
            if (roundLabel) {
                label.appendChild(
                    vgEl('span', 'vg-draw-meta-round-label', roundLabel),
                );
            }
            infoChip.appendChild(label);
            meta.appendChild(infoChip);
        }
        meta.appendChild(vgEl('span', 'mf-draw-meta-rule'));
        head.appendChild(meta);
        head.dataset.vgLayout = layoutId;
        return;
    }

    const meta = vgEl('p', 'vg-draw-meta');
    meta.appendChild(vgEl('span', 'vg-draw-meta-race', `Race ${race.race}`));
    const roundLabel = vgFormatRoundLabel(race.round, race.division);
    if (roundLabel) {
        const roundEl = vgEl('span', 'vg-draw-meta-round');
        roundEl.appendChild(
            vgEl(
                'span',
                'vg-draw-meta-time',
                vgFormatCompactScheduleTime(race.startAt),
            ),
        );
        roundEl.appendChild(document.createTextNode(' '));
        roundEl.appendChild(
            vgEl('span', 'vg-draw-meta-round-label', roundLabel),
        );
        meta.appendChild(roundEl);
    }
    head.appendChild(meta);
    head.dataset.vgLayout = layoutId;
}

function vgRenderDraw(layer, race) {
    vgSetLayerGraphicClass(layer, 'vg-layer--draw');
    layer.dataset.vgLayout = 'draw';
    const fullName = vgExpandEventName(race.eventType, vgState.lookup);
    const metaText = `Race ${race.race} · ${race.round}${race.division ? ` · Div ${race.division}` : ''}`;

    if (vgIsKarapiroTheme()) {
        vgRenderKarapiroBoard(layer, race, 'draw');
        return;
    }

    if (vgIsKriTheme()) {
        const entries = vgKriDrawLaneEntries(race);
        const repeated = vgKriRepeatedClubs(entries.map((lane) => lane.code).filter(Boolean));
        const rows = entries.map((lane) =>
            vgKriRow({
                index: String(lane.lane),
                code: lane.code,
                repeated,
                targets: { index: 'draw-lane-n', logo: 'draw-logo', crew: 'draw-crew' },
            }),
        );
        if (!rows.length) {
            rows.push(vgEl('li', 'kri-row kri-row--empty', 'Start list not available'));
        }
        const bar = vgKriBar({
            tabs: [
                { text: 'Start List', id: 'draw-kicker' },
                { text: vgKriRaceContext(race), tone: 'blue', id: 'draw-meta' },
            ],
            title: fullName,
            sponsor: true,
            ids: { bar: 'draw-head', title: 'draw-title' },
        });
        layer.appendChild(
            vgKriBoard('draw', bar, vgKriRows(rows, { id: 'draw-lanes', slots: VG_KRI_BOARD_SLOTS })),
        );
        return;
    }

    if (vgIsMilfordTheme()) {
        vgAppendMilfordDrawChrome(layer);
    }

    const head = vgEl('div', 'vg-draw-head');
    if (vgIsMilfordBroadcastTheme()) {
        vgRenderMilfordRaceHead(head, race, 'draw-head');
    } else {
        head.appendChild(vgEl('p', 'vg-draw-meta', metaText));
        head.appendChild(vgEl('h2', 'vg-draw-event', fullName));
        head.dataset.vgLayout = 'draw-head';
    }
    layer.appendChild(head);

    const list = vgEl('ul', 'vg-draw-lanes');
    list.dataset.vgLayout = 'draw-lanes';
    for (const lane of race.lanes) {
        if (!lane.code) continue;
        list.appendChild(
            vgBuildLaneRow(
                {
                    lane: lane.lane,
                    code: lane.code,
                },
                vgState.lookup,
                'draw',
            ),
        );
    }
    layer.appendChild(list);
}

function vgRenderSchedule(layer, raceParam) {
    vgSetLayerGraphicClass(layer, 'vg-layer--schedule');
    layer.dataset.vgLayout = 'schedule';

    const { current, upcoming } = vgGetUpcomingRaces(raceParam, VG_KRI_SCHEDULE_SLOTS);

    if (vgIsKarapiroTheme()) {
        vgRenderKarapiroBoard(layer, current || { race: '', raceNum: '', lanes: [], eventType: '', round: '', division: '' }, 'schedule');
        vgStartScheduleClock();
        return;
    }

    let prevTimeKey = '';
    const rows = upcoming.map((race, i) => {
        /* Blue fill only on the first / next race in the list — everything else stays neutral. */
        const isNext = i === 0;
        const li = vgEl('li', `kri-row kri-row--schedule${isNext ? ' kri-row--current' : ''}`);
        const timeKey = race.startAt instanceof Date && !Number.isNaN(race.startAt)
            ? `${race.startAt.getHours()}:${race.startAt.getMinutes()}`
            : vgFormatScheduleTime(race.startAt);
        const showTime = timeKey !== prevTimeKey;
        prevTimeKey = timeKey;
        const [clock, meridiem] = vgFormatScheduleTime(race.startAt).split(' ');
        const time = vgEl('span', `kri-row-idx${showTime ? '' : ' kri-row-idx--blank'}`, clock || '');
        if (meridiem) time.appendChild(vgEl('small', '', meridiem));
        li.appendChild(time);
        /* Race codes without the repeating "RACE" label — e.g. "1 (A)". */
        li.appendChild(vgEl('span', 'kri-row-race', String(race.race || '').trim() || '—'));
        const name = vgEl('span', 'kri-row-name', vgExpandEventName(race.eventType, vgState.lookup));
        name.dataset.kriFit = '0.66';
        li.appendChild(name);
        const roundCell = vgEl('span', 'kri-row-value');
        roundCell.appendChild(
            vgEl('span', 'kri-row-time', vgFormatRoundLabel(race.round, race.division) || '—'),
        );
        li.appendChild(roundCell);
        return li;
    });
    if (!rows.length) {
        rows.push(vgEl('li', 'kri-row kri-row--empty', 'No races on daysheet'));
    }
    const bar = vgKriBar({
        tabs: [
            { text: 'Schedule', id: 'schedule-kicker' },
            { text: vgScheduleMetaText(), tone: 'blue', id: 'schedule-meta' },
        ],
        title: 'Coming Up',
        sub: vgRegattaTitle(),
        ids: { bar: 'schedule-head', title: 'schedule-title' },
    });
    layer.appendChild(
        vgKriBoard(
            'schedule',
            bar,
            vgKriRows(rows, { id: 'schedule-rows', slots: VG_KRI_SCHEDULE_SLOTS }),
        ),
    );
    vgStartScheduleClock();
}

function vgRenderMilfordCvBoard(layer, race) {
    vgSetLayerGraphicClass(layer, 'vg-layer--cvboard');
    layer.dataset.vgLayout = 'cvboard';
    if (!vgIsMilfordTheme()) {
        layer.appendChild(vgEl('p', 'vg-error', 'CV board is Milford-only'));
        return;
    }

    const root = vgEl('div', 'mf-cvboard');
    root.dataset.vgLayout = 'mf-cvboard';
    root.style.setProperty('--mf-cvboard-shift', '0px');

    const shadow = document.createElement('img');
    shadow.className = 'mf-cvboard-shadow';
    shadow.src = 'assets/vmix/milford/cvboard-shadow.png?v=1';
    shadow.alt = '';
    shadow.setAttribute('aria-hidden', 'true');
    root.appendChild(shadow);

    const orange = document.createElement('img');
    orange.className = 'mf-cvboard-orange';
    orange.src = 'assets/vmix/milford/cvboard-orange.png?v=1';
    orange.alt = '';
    orange.setAttribute('aria-hidden', 'true');
    root.appendChild(orange);

    const panel = vgEl('div', 'mf-cvboard-panel');
    panel.dataset.vgLayout = 'mf-cvboard-panel';
    panel.appendChild(vgEl('div', 'mf-cvboard-panel-bg'));

    const splitLabel = vgEl('div', 'mf-cvboard-split-label');
    splitLabel.hidden = true;
    splitLabel.dataset.vgLayout = 'mf-cvboard-split-label';
    panel.appendChild(splitLabel);

    const list = vgEl('div', 'mf-cvboard-list');
    list.dataset.vgLayout = 'mf-cvboard-list';
    panel.appendChild(list);
    root.appendChild(panel);

    const timer = vgEl('div', 'mf-cvboard-timer');
    timer.dataset.vgLayout = 'mf-cvboard-timer';
    timer.appendChild(vgEl('div', 'mf-cvboard-timer-bg'));
    timer.appendChild(vgEl('span', 'mf-cvboard-clock', '0:00.0'));
    const logo = document.createElement('img');
    logo.className = 'mf-cvboard-logo';
    logo.src = 'assets/vmix/milford/brand/milford-logo-colour-byline.svg?v=1';
    logo.alt = 'Milford';
    timer.appendChild(logo);
    root.appendChild(timer);

    const obase = document.createElement('div');
    obase.className = 'mf-cvboard-obase';
    obase.setAttribute('aria-hidden', 'true');
    const obaseImg = document.createElement('img');
    obaseImg.className = 'mf-cvboard-obase-img';
    obaseImg.src = 'assets/vmix/milford/cvboard-orange-bar.png?v=1';
    obaseImg.alt = '';
    obase.appendChild(obaseImg);
    root.appendChild(obase);

    layer.appendChild(root);
    window.VmixMilfordCvBoard?.mount(root);
}

function vgRenderMilfordCvCrewTags(layer, race) {
    vgSetLayerGraphicClass(layer, 'vg-layer--cvcrewtags');
    layer.dataset.vgLayout = 'cvcrewtags';
    if (!vgIsMilfordTheme()) {
        layer.appendChild(vgEl('p', 'vg-error', 'CV crew tags are Milford-only'));
        return;
    }
    void race;
    window.VmixMilfordCvCrewTags?.mount(layer);
}

function vgRenderMilfordTracker(layer) {
    vgSetLayerGraphicClass(layer, 'vg-layer--tracker');
    layer.dataset.vgLayout = 'tracker';
    if (!vgIsMilfordTheme()) {
        layer.appendChild(vgEl('p', 'vg-error', 'Tracker is Milford-only'));
        return;
    }

    const root = vgEl('div', 'mf-tracker');
    root.dataset.vgLayout = 'mf-tracker';
    root.style.setProperty('--mf-tracker-t', '0');

    const bar = vgEl('div', 'mf-tracker-bar');
    bar.dataset.vgLayout = 'mf-tracker-bar';
    /* Orange behind navy so the navy mountain edge reads on top */
    const orange = vgEl('div', 'mf-tracker-orange');
    orange.appendChild(vgEl('div', 'mf-tracker-time mf-tracker-elapsed-value', '0:00.0'));
    bar.appendChild(orange);
    bar.appendChild(vgEl('div', 'mf-tracker-navy'));

    const title = vgEl('div', 'mf-tracker-title');
    title.innerHTML = 'RACE<br>TRACKER';
    bar.appendChild(title);

    const scale = vgEl('div', 'mf-tracker-scale');
    scale.dataset.vgLayout = 'mf-tracker-scale';
    const ticks = vgEl('div', 'mf-tracker-ticks');
    [
        ['0m', '', 0],
        ['500m', '', 0.25],
        ['1000m', '', 0.5],
        ['1500m', '', 0.75],
        ['2000m', 'mf-tracker-tick--end', 1],
    ].forEach(([label, extra, t]) => {
        const tick = vgEl('div', `mf-tracker-tick${extra ? ` ${extra}` : ''}`);
        tick.style.setProperty('--tick-t', `${t * 100}%`);
        tick.appendChild(document.createElement('i'));
        tick.appendChild(vgEl('span', '', label));
        ticks.appendChild(tick);
    });
    scale.appendChild(ticks);
    const dot = vgEl('div', 'mf-tracker-dot');
    dot.setAttribute('aria-hidden', 'true');
    scale.appendChild(dot);
    bar.appendChild(scale);

    const pace = vgEl('div', 'mf-tracker-pace');
    pace.dataset.vgLayout = 'mf-tracker-pace';
    const paceLabel = vgEl('div', 'mf-tracker-pace-label');
    paceLabel.innerHTML = 'RACE<br>PACE';
    pace.appendChild(paceLabel);
    pace.appendChild(vgEl('div', 'mf-tracker-pace-value', '—'));
    pace.appendChild(vgEl('div', 'mf-tracker-pace-unit', '/500m'));
    bar.appendChild(pace);

    root.appendChild(bar);
    layer.appendChild(root);
    window.VmixMilfordTracker?.mount(root);
}

function vgRenderResults(layer, race) {
    vgSetLayerGraphicClass(layer, 'vg-layer--results');
    layer.dataset.vgLayout = 'results';
    const fullName = vgExpandEventName(race.eventType, vgState.lookup);
    const metaText = `Race ${race.race} · ${race.round} · Results`;

    if (vgIsKarapiroTheme()) {
        vgRenderKarapiroBoard(layer, race, 'results');
        return;
    }

    if (vgIsKriTheme()) {
        const result = vgState.results.get(race.raceNum);
        const placings = result?.placings || [];
        const repeated = vgKriRepeatedClubs(placings.map((p) => p.competitor));
        const winnerSecs = (() => {
            const win = placings.find((p) => p.place === 1 && /\d/.test(p.time));
            return win ? vgKriParseRaceTime(win.time) : null;
        })();
        const rows = placings.map((p) => {
            /* RowIT files non-finishers (SCR / DNS / DNF …) under place 99 with the code as the time. */
            const finished = p.place < 90 && /\d/.test(p.time);
            let tone = '';
            if (!finished) tone = 'out';
            else if (p.place === 1) tone = 'first';
            else if (p.place === 2) tone = 'second';
            else if (p.place === 3) tone = 'third';
            const secs = finished ? vgKriParseRaceTime(p.time) : null;
            const delta =
                finished && p.place > 1 && winnerSecs != null && secs != null
                    ? vgKriFormatTimeDelta(secs - winnerSecs)
                    : '';
            return vgKriRow({
                index: finished ? String(p.place) : '–',
                code: p.competitor,
                value: p.time,
                delta,
                tone,
                repeated,
                targets: { index: 'results-lane-n', logo: 'results-logo', crew: 'results-crew' },
            });
        });
        if (!rows.length) {
            rows.push(vgEl('li', 'kri-row kri-row--empty', 'Results not available'));
        }
        const status = String(result?.status || '').trim();
        const bar = vgKriBar({
            tabs: [
                { text: status ? `${status} Results` : 'Results', id: 'results-kicker' },
                { text: vgKriRaceContext(race), tone: 'blue', id: 'results-meta' },
            ],
            title: fullName,
            sponsor: true,
            ids: { bar: 'results-head', title: 'results-title' },
        });
        layer.appendChild(
            vgKriBoard(
                'results',
                bar,
                vgKriRows(rows, { id: 'results-lanes', slots: VG_KRI_BOARD_SLOTS }),
            ),
        );
        return;
    }

    if (vgIsMilfordTheme()) {
        vgAppendMilfordResultsChrome(layer);
    }

    const head = vgEl('div', 'vg-draw-head');
    if (vgIsMilfordBroadcastTheme()) {
        vgRenderMilfordRaceHead(head, race, 'results-head');
    } else {
        head.appendChild(vgEl('p', 'vg-draw-meta', metaText));
        head.appendChild(vgEl('h2', 'vg-draw-event', fullName));
        head.dataset.vgLayout = 'results-head';
    }
    layer.appendChild(head);

    const result = vgState.results.get(race.raceNum);
    const list = vgEl('ul', 'vg-draw-lanes vg-draw-lanes--results');
    list.dataset.vgLayout = 'results-lanes';
    if (result?.placings?.length) {
        for (const p of result.placings) {
            const laneRef = { lane: p.place, code: p.competitor };
            list.appendChild(
                vgBuildLaneRow(
                    {
                        lane: p.place,
                        code: p.competitor,
                        names: vgCompetitorNames(race, laneRef),
                        time: p.time,
                    },
                    vgState.lookup,
                    'results',
                ),
            );
        }
    } else {
        list.appendChild(vgEl('li', 'vg-lane vg-lane--empty', 'Results not available'));
    }
    layer.appendChild(list);
}

function vgRefreshHoldContent() {
    vgRefreshLiveRaceContent();
}

let vgLastAppliedCueId = 0;

function vgKnownGraphic(raw) {
    const key = String(raw || '').toLowerCase();
    return vgGraphicFromShortcut(key) || VG_GRAPHIC_ALIASES[key] || null;
}

/** Lane keys while a leader / course graphic is already up. */
function vgHandleLaneShortcut(lane) {
    if (
        (vgPlayback.graphic === 'leader' || vgPlayback.graphic === 'cvleader') &&
        (vgIsMilfordBroadcastTheme() || vgIsKriTheme()) &&
        vgPlayback.state !== 'idle'
    ) {
        if (lane < 1 || lane > 9) return;
        if (vgPlayback.graphic === 'cvleader') {
            vgSetLeaderLane(lane);
            window.KriVmixCvLeader?.setLane?.(lane);
        } else {
            vgSelectLeaderLane(lane);
        }
        return;
    }
    if (vgIsCourseScrollGraphic(vgPlayback.graphic) && vgPlayback.state !== 'idle') {
        const maxLane = window.KriVmixCourseScroll?.LANE_COUNT || 10;
        if (lane >= 1 && lane <= maxLane) {
            if (lane <= 8) vgSetLeaderLane(lane);
            window.KriVmixCourseScroll?.setLeaderLane?.(lane);
        }
    }
}

function vgHandleRemoteTrigger(raw) {
    if (!raw) return;
    try {
        vgApplyCue(JSON.parse(raw));
    } catch {
        /* ignore */
    }
}

/** URL / hub cue. A new graphic replaces whatever is already on. */
function vgApplyCue(msg) {
    if (!msg || !msg.action) return;
    if (msg.id && msg.id === vgLastAppliedCueId) return;
    if (msg.id) vgLastAppliedCueId = msg.id;
    window.AltitudeHdCvBroadcast?.ingestCue?.(msg);
    // Mode and map cues still carry the shared race. Follow it without
    // posting live_race, cv_mode, start_hold, or lane_map back to the CV app.
    if (msg.action === 'step') {
        if (msg.liveRace) vgAdoptCentralRace(msg.liveRace);
        if (msg.step === 1 || msg.step === -1) vgStepLiveRace(msg.step);
        return;
    }
    const announced = String(msg.liveRace || msg.race || '').trim();
    if (announced && vgAdoptCentralRace(announced)) vgRefreshLiveRaceContent();
    if (msg.action === 'mode' || msg.action === 'lanemap' || msg.action === 'clearmap') return;
    if (msg.action === 'out') {
        vgTriggerOut();
        return;
    }
    if (msg.action === 'clear') {
        vgTriggerClear();
        return;
    }
    if (msg.action === 'in' && msg.graphic) {
        const graphic = vgKnownGraphic(msg.graphic);
        if (graphic) {
            if (vgPlayback.state !== 'idle') vgTriggerClear();
            vgTriggerIn(graphic);
            vgPublishCvMode(graphic);
        }
    }
    if (msg.lane) vgHandleLaneShortcut(msg.lane);
}

function vgBindKeyboard() {
    document.addEventListener('keydown', (e) => {
        if (e.repeat) return;
        if (e.target?.closest?.('input, textarea, select')) return;
        if (vgIsKarapiroTheme() && window.VmixKarapiro?.onKey(e)) return;
        const key = e.key.toLowerCase();
        if (key === ' ' || key === 'enter') {
            e.preventDefault();
            vgPlayGraphicFromUrl();
            return;
        }
        if (key === 'o') {
            e.preventDefault();
            vgTriggerOut();
            return;
        }
        if (key === 'c' && !vgIsKriTheme()) {
            e.preventDefault();
            vgTriggerClear();
            return;
        }
        if (key === 'n') {
            e.preventDefault();
            vgStepLiveRace(1);
            return;
        }
        if (key === 'p') {
            e.preventDefault();
            /* CV board: P = animated 2nd/3rd pass on sample/offline demo feed.
               Never fall through to race-step on those boards — remount flashes logos. */
            if (vgPlayback.graphic === 'cvboard') {
                if (window.VmixMilfordCvBoard?.demoSwapPlaces?.(2, 3)) return;
                if (
                    window.VmixMilfordCvBoard?.useSample?.() ||
                    window.VmixMilfordCvBoard?.canDemoSwap?.()
                ) {
                    return;
                }
            }
            vgStepLiveRace(-1);
            return;
        }
        if (
            (vgPlayback.graphic === 'leader' || vgPlayback.graphic === 'cvleader') &&
            (vgIsMilfordBroadcastTheme() || vgIsKriTheme()) &&
            vgPlayback.state !== 'idle'
        ) {
            const lane = parseInt(e.key, 10);
            if (lane >= 1 && lane <= 9) {
                e.preventDefault();
                vgHandleLaneShortcut(lane);
                return;
            }
        }
        if (vgIsCourseScrollGraphic(vgPlayback.graphic) && vgPlayback.state !== 'idle') {
            const lane = key === '0' ? 10 : parseInt(key, 10);
            const maxLane = window.KriVmixCourseScroll?.LANE_COUNT || 10;
            if (Number.isFinite(lane) && lane >= 1 && lane <= maxLane) {
                e.preventDefault();
                vgHandleLaneShortcut(lane);
                return;
            }
        }
        const graphic = vgGraphicFromShortcut(key) || VG_GRAPHIC_ALIASES[key];
        if (graphic) {
            e.preventDefault();
            /* Restart even if another graphic is already playing (L used to look dead). */
            if (vgPlayback.state !== 'idle') vgTriggerClear();
            vgTriggerIn(graphic);
            vgPublishCvMode(graphic);
        }
    });

    window.addEventListener('storage', (e) => {
        if (e.key === VG_LS_LEADER_LANE) {
            const lane = vgGetLeaderLane();
            if (vgPlayback.graphic === 'leader' && vgPlayback.state !== 'idle') {
                vgApplyLeaderLane(lane);
            } else if (vgPlayback.graphic === 'cvleader' && vgPlayback.state !== 'idle') {
                window.KriVmixCvLeader?.setLane?.(lane);
            } else if (vgIsCourseScrollGraphic(vgPlayback.graphic) && vgPlayback.state !== 'idle') {
                window.KriVmixCourseScroll?.setLeaderLane?.(lane);
            } else {
                vgLeaderLane = lane;
            }
        }
        if (e.key === VG_LS_LIVE_RACE) {
            try {
                const v = localStorage.getItem(VG_LS_LIVE_RACE);
                if (v != null && String(v).trim()) vgLiveRaceOverride = String(v).trim();
            } catch {
                /* ignore */
            }
            vgRefreshLiveRaceContent();
        }
        if (e.key === VG_LS_TRIGGER) vgHandleRemoteTrigger(e.newValue);
    });

    document.addEventListener('altitudehd:liverace', (e) => {
        const race = e.detail?.race;
        if (race != null && String(race).trim()) {
            vgLiveRaceOverride = String(race).trim();
        }
        vgRefreshLiveRaceContent();
    });
}

function vgCueListenEnabled() {
    const params = new URLSearchParams(location.search);
    if (params.get('cue') === '0' || params.get('listen') === '0') return false;
    if (vgIsLayoutDevMode()) return false;
    return location.protocol === 'http:' || location.protocol === 'https:';
}

/**
 * Long-poll /api/vmix-cue so a URL (or the hub buttons) can take a graphic
 * while the vMix Web Browser input is not the active window.
 * The first response only records the current id, so a stale cue is not replayed on reload.
 */
/** Milford leader card follows the named boat furthest along the frame. */
function vgBindLeaderFromAssignment() {
    document.addEventListener('altitudehd:cvbroadcast', () => {
        if (vgPlayback.graphic !== 'leader' || vgPlayback.state === 'idle') return;
        if (window.AltitudeHdCvBroadcast?.getMode?.() !== 'leader') return;
        const broadcast = window.AltitudeHdCvBroadcast;
        const map = window.AltitudeHdCvBoatMap;
        if (!broadcast || !map?.frontBoat) return;
        const front = map.frontBoat(
            {
                boats: broadcast.getBoats(),
                boat_direction: broadcast.getDirection(),
            },
            vgFindRace(vgGetRaceParam()),
            vgState.lookup,
            { mode: 'leader', laneMap: broadcast.getLaneMap() },
        );
        if (!front?.named || !front.drawLane || front.drawLane === vgGetLeaderLane()) return;
        vgApplyLeaderLane(front.drawLane);
    });
}

function vgStartCuePoll() {
    if (!vgCueListenEnabled()) return;
    let seen = 0;
    let primed = false;
    let stopped = false;

    const tick = async () => {
        if (stopped) return;
        const url = primed
            ? `/api/vmix-cue?after=${encodeURIComponent(seen)}`
            : '/api/vmix-cue?boot=1';
        try {
            const res = await fetch(url, {
                cache: 'no-store',
                headers: { Accept: 'application/json' },
            });
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json();
            if (stopped) return;
            const id = Number(data?.id) || 0;
            if (!primed) {
                primed = true;
                seen = id;
                window.AltitudeHdCvBroadcast?.ingestCue?.(data);
                if (data?.liveRace) {
                    if (vgAdoptCentralRace(data.liveRace)) vgRefreshLiveRaceContent();
                } else {
                    const urlRace = new URLSearchParams(location.search).get('race');
                    const fallback = urlRace != null ? String(urlRace).trim() : '';
                    if (fallback) {
                        vgSetLiveRace(fallback);
                        vgPublishLiveRace();
                    }
                }
            } else if (id !== seen) {
                seen = id;
                if (data?.action) vgApplyCue(data);
            }
            tick();
        } catch {
            window.setTimeout(tick, 1500);
        }
    };

    tick();
    window.addEventListener('pagehide', () => {
        stopped = true;
    });
}

function vgBindRemoteTriggers() {
    const params = new URLSearchParams(location.search);
    const action = (params.get('action') || params.get('a') || '').toLowerCase();
    if (action === 'out' || action === 'o') {
        vgTriggerOut();
        return;
    }
    if (action === 'clear' || action === 'c') {
        vgTriggerClear();
        return;
    }
    const g = params.get('g') || params.get('graphic');
    if (!g) return;
    const graphic = vgResolveGraphicAlias(g);
    if (!graphic) return;
    if (params.get('autoplay') === '1' || params.get('play') === '1') {
        vgTriggerIn(graphic);
        vgPublishCvMode(graphic);
    }
}

function vgCsvFingerprint(daysheetText, competitorsText, resultsText) {
    return `${daysheetText}\n\x1e${competitorsText}\n\x1e${resultsText}`;
}

async function vgReload() {
    vgState.regattaCode = vgGetRegattaCode();
    const [lookup, daysheetText, competitorsText, resultsText, , regattaTitle] =
        await Promise.all([
            vgLoadLookup(),
            vgFetchRegattaFile('daysheet'),
            vgFetchRegattaFile('competitors'),
            vgFetchRegattaFile('results'),
            vgLoadKriSponsorImages().then(vgKriPreloadSponsorArt),
            vgLoadRegattaTitle(vgState.regattaCode),
        ]);
    const fingerprint = vgCsvFingerprint(daysheetText, competitorsText, resultsText);
    const changed =
        fingerprint !== vgState.csvFingerprint ||
        regattaTitle !== vgState.regattaTitle;
    vgState.csvFingerprint = fingerprint;
    vgState.regattaTitle = regattaTitle;
    vgState.lookup = lookup;
    vgState.races = vgParseDaysheet(daysheetText);
    vgState.competitors = vgParseCompetitors(competitorsText);
    vgState.results = vgParseResults(resultsText);
    return changed;
}

async function vgInit() {
    vgEnableBrowserPreview();
    vgKriWatchSuitArt();
    window.VmixKarapiro?.init?.();
    vgInitLiveRaceOverride();
    vgLeaderLane = vgGetLeaderLane();
    vgResetToIdle();
    vgBindKeyboard();

    try {
        await Promise.all([vgReload(), vgKriLoadFonts()]);
        window.VmixKarapiro?.paintOps?.();
        /* The layout editor (?dev=1) previews before the daysheet is in; show it again with data. */
        if (vgIsLayoutDevMode() && vgPlayback.graphic) vgDevPreviewHold(vgPlayback.graphic);
    } catch (e) {
        const err = document.getElementById('vgError');
        if (err) {
            err.hidden = false;
            err.textContent =
                e instanceof Error ? e.message : 'Failed to load graphics data';
        }
    }

    vgBindRemoteTriggers();
    vgStartCuePoll();
    vgBindLeaderFromAssignment();
    window.AltitudeHdCvBroadcast?.startBoatPoll?.();

    try {
        const ch = new BroadcastChannel('altitudehd-rowit');
        ch.addEventListener('message', async (e) => {
            if (e.data?.action !== 'reload') return;
            try {
                const changed = await vgReload();
                if (changed && !vgIsLayoutDevMode()) vgRefreshHoldContent();
            } catch {
                /* ignore */
            }
        });
    } catch {
        /* BroadcastChannel unavailable */
    }

    document.addEventListener('altitudehd:rowit', async () => {
        try {
            const changed = await vgReload();
            if (changed && !vgIsLayoutDevMode()) vgRefreshHoldContent();
        } catch {
            /* ignore */
        }
    });

    document.addEventListener('altitudehd:liverace', () => vgRefreshHoldContent());
    document.addEventListener('altitudehd:leaderlane', (e) => {
        const lane = vgClampLeaderLane(e.detail?.lane);
        if (vgPlayback.graphic === 'leader' && vgPlayback.state !== 'idle') {
            vgApplyLeaderLane(lane);
        } else if (vgPlayback.graphic === 'cvleader' && vgPlayback.state !== 'idle') {
            window.KriVmixCvLeader?.setLane?.(lane);
        } else if (vgIsCourseScrollGraphic(vgPlayback.graphic) && vgPlayback.state !== 'idle') {
            window.KriVmixCourseScroll?.setLeaderLane?.(lane);
        } else {
            vgLeaderLane = lane;
        }
    });
    document.addEventListener('altitudehd:vmixtrigger', (e) => {
        vgHandleRemoteTrigger(JSON.stringify(e.detail || {}));
    });

    window.addEventListener('message', (e) => {
        if (e.data?.type !== 'altitudehd:vg') return;
        if (!vgIsSpeedGraphic(vgPlayback.graphic)) return;
        if (vgIsVideoTheme()) return;
        if (e.data.phase === 'hold' && vgPlayback.state === 'intro') {
            vgClearPlaybackTimers();
            vgEnterHold();
        }
        if (e.data.phase === 'idle' && vgPlayback.state === 'outro') {
            vgClearPlaybackTimers();
            vgResetToIdle();
        }
    });

    setInterval(async () => {
        try {
            const archive = window.RegattaCsvArchive;
            if (archive?.isLiveCsvPollDay) {
                const live = await archive.isLiveCsvPollDay(vgGetRegattaCode());
                if (!live) return;
            }
            const changed = await vgReload();
            if (changed && !vgIsLayoutDevMode()) {
                vgRefreshHoldContent();
            }
        } catch {
            /* ignore refresh errors */
        }
    }, 60000);
}

/** Dev layout editor (?dev=1) — show graphic on hold with background + text visible. */
function vgDevPreviewHold(graphic) {
    vgClearPlaybackTimers();
    vgPlayback.graphic = graphic;
    if (vgIsSpeedChartGraphic(graphic)) {
        vgSetStageState('hold');
        vgShowBackground(false);
        vgShowTextLayer(false);
        window.KriVmixSpeedChart?.show({
            raceContext: vgBuildSpeedChartRaceContext(),
        }).catch(() => {});
        return;
    }
    if (vgIsLiveTrackingGraphic(graphic)) {
        vgSetStageState('hold');
        vgShowBackground(false);
        vgShowTextLayer(false);
        window.KriVmixLiveTracking?.show({
            raceContext: vgBuildSpeedChartRaceContext(),
        }).catch(() => {});
        return;
    }
    if (vgIsCvLeaderGraphic(graphic)) {
        vgSetStageState('hold');
        vgShowBackground(false);
        vgShowTextLayer(false);
        const race = vgFindRace(vgGetRaceParam());
        window.KriVmixCvLeader?.show({
            race,
            lane: vgGetLeaderLane(),
        }).catch(() => {});
        return;
    }
    if (vgIsCvDrawGraphic(graphic)) {
        vgSetStageState('hold');
        vgShowBackground(false);
        vgShowTextLayer(false);
        const race = vgFindRace(vgGetRaceParam());
        window.KriVmixCvDraw?.show({ race }).catch(() => {});
        return;
    }
    if (vgIsCvStartGraphic(graphic) && vgIsKriTheme()) {
        vgSetStageState('hold');
        vgShowBackground(false);
        vgShowTextLayer(false);
        const race = vgFindRace(vgGetRaceParam());
        window.KriVmixCvStart?.show({ race }).catch(() => {});
        return;
    }
    if (vgIsCourseScrollGraphic(graphic)) {
        vgSetStageState('hold');
        vgShowBackground(false);
        vgShowTextLayer(false);
        window.KriVmixCourseScroll?.show({
            raceContext: vgBuildSpeedChartRaceContext(),
            leaderLane: vgGetLeaderLane(),
        }).catch(() => {});
        return;
    }
    if (vgMilfordRuntimeTracker(graphic) || (vgIsSpeedGraphic(graphic) && vgMilfordCssGraphic(graphic))) {
        vgPrepareTrackerContent();
    } else if (vgIsSpeedGraphic(graphic) && vgIsVideoTheme()) {
        vgPrepareTrackerContent();
    } else if (graphic === 'leader') {
        vgPrepareContent(graphic, vgGetRaceParam());
        vgShowLeaderForConfiguredLane();
        vgUpdateBgGraphicClass();
    } else {
        vgPrepareContent(graphic, vgGetRaceParam());
    }
    const assetKey = vgIsSpeedGraphic(graphic) ? 'speed' : graphic;
    let isVideo = false;
    let video = null;
    if (!vgUsesCssBackground(graphic)) {
        const loaded = vgLoadBackgroundAsset(assetKey);
        isVideo = loaded.isVideo;
        video = loaded.video;
    }
    vgSetStageState('hold');
    if (vgUsesCssBackground(graphic) && vgApplyExampleVideoUnderlay(graphic)) {
        /* example race plate under CSS panels */
    } else {
        vgShowBackground(!vgUsesCssBackground(graphic));
    }
    if (vgMilfordRuntimeTracker(graphic)) {
        vgShowTextLayer(true);
        vgApplySavedLayout(graphic);
    } else if (vgIsSpeedGraphic(graphic) && vgMilfordCssGraphic(graphic)) {
        vgShowTextLayer(true);
        vgLoadSpeedFrame();
        vgShowMap(true, false);
        vgSendSpeedOverlayPhase('hold');
        vgApplySavedLayout(graphic);
    } else if (vgIsSpeedGraphic(graphic) && vgIsVideoTheme()) {
        vgShowTextLayer(false);
        vgLoadSpeedFrame();
        vgShowMap(true, false);
        vgSendSpeedOverlayPhase('hold');
    } else {
        vgShowTextLayer(true);
        vgApplySavedLayout(graphic);
    }
    if (isVideo && video) {
        vgDevSeekVideoHold();
    }
}

window.VmixGraphics = {
    triggerIn: vgTriggerIn,
    triggerOut: vgTriggerOut,
    triggerClear: vgTriggerClear,
    getState: () => vgPlayback.state,
    getRace: () => vgFindRace(vgGetRaceParam()),
    devPreviewHold: vgDevPreviewHold,
    devSeekVideoHold: vgDevSeekVideoHold,
    devHoldVideoTimeMs: vgDevHoldVideoTimeMs,
    buildKriLeaderCard: vgBuildKriLeaderCard,
    buildKriStartCard: vgBuildKriStartCard,
    buildKriCvDrawCard: vgBuildKriCvDrawCard,
    buildKriCvSlotCard: vgBuildKriCvSlotCard,
    findRace: vgFindRace,
    getRaceParam: vgGetRaceParam,
    getLookup: () => vgState.lookup,
    /** Preview helper: replace results map from CSV text and refresh hold. */
    seedResultsCsv(text) {
        vgState.results = vgParseResults(text || '');
        if (vgPlayback.graphic === 'results' && vgPlayback.state !== 'idle') {
            vgHoldRefreshing = true;
            try {
                vgPrepareContent('results', vgGetRaceParam());
            } finally {
                vgHoldRefreshing = false;
            }
        }
    },
};
window.AltitudeHdVmix = window.VmixGraphics;

document.addEventListener('DOMContentLoaded', vgInit);
