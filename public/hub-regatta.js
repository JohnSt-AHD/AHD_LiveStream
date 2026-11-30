/**
 * Daysheet schedule board — parse RowIT CSV, clock modes, race window display.
 */
const LS_CLOCK = 'altitudeHdClock_v2';

const MONTHS = {
    january: 0,
    jan: 0,
    february: 1,
    feb: 1,
    march: 2,
    mar: 2,
    april: 3,
    apr: 3,
    may: 4,
    june: 5,
    jun: 5,
    july: 6,
    jul: 6,
    august: 7,
    aug: 7,
    september: 8,
    sep: 8,
    sept: 8,
    october: 9,
    oct: 9,
    november: 10,
    nov: 10,
    december: 11,
    dec: 11,
};

const DAYSHEET_WINDOW = 6;
const DAYSHEET_UPCOMING = 2;

const STATUS_LABEL = {
    upcoming: 'Upcoming',
    live: 'On the course',
    finished: 'Finished',
    results: 'Results available',
};

function parseCsvLine(line) {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inQ) {
            if (c === '"' && line[i + 1] === '"') {
                cur += '"';
                i++;
            } else if (c === '"') {
                inQ = false;
            } else {
                cur += c;
            }
        } else if (c === '"') {
            inQ = true;
        } else if (c === ',') {
            out.push(cur);
            cur = '';
        } else {
            cur += c;
        }
    }
    out.push(cur);
    return out;
}

function parseDayHeader(line) {
    const m = line.match(
        /DAY\s+\d+:\s+\w+\s+(\d{1,2})(?:st|nd|rd|th)\s+(\w+)\s+(\d{4})/i,
    );
    if (!m) return null;
    const month = MONTHS[m[2].toLowerCase()];
    if (month === undefined) return null;
    return new Date(parseInt(m[3], 10), month, parseInt(m[1], 10));
}

function parseRaceLabel(raw) {
    const s = String(raw || '').trim();
    const withParen = s.match(/^(\d+)\s*\(([^)]*)\)\s*$/);
    if (withParen) {
        const inner = withParen[2].trim();
        const letter = inner.match(/^[A-Za-z]$/);
        return {
            raceNum: parseInt(withParen[1], 10),
            raceLetter: letter ? letter[0].toUpperCase() : '',
            label: letter
                ? `${withParen[1]} (${letter[0].toUpperCase()})`
                : withParen[1],
        };
    }
    const plain = s.match(/^(\d+)$/);
    if (plain) {
        return {
            raceNum: parseInt(plain[1], 10),
            raceLetter: '',
            label: plain[1],
        };
    }
    return { raceNum: null, label: s };
}

function parseTimeOnDay(timeStr, dayDate) {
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

function formatYmd(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function formatClock(d) {
    return d.toLocaleString(undefined, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function formatRaceTime(d) {
    return d.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
    });
}

function headerColumnIndex(headerCols, name) {
    if (!headerCols) return -1;
    const want = name.toLowerCase();
    return headerCols.findIndex((h) => (h || '').trim().toLowerCase() === want);
}

function parseDaysheetCsv(text) {
    const lines = text.split(/\r?\n/);
    const races = [];
    let dayDate = null;
    let dayLabel = '';
    let headerCols = null;
    let progressionIdx = -1;

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (/^DAY\s+\d+:/i.test(trimmed)) {
            dayLabel = trimmed;
            dayDate = parseDayHeader(trimmed);
            headerCols = null;
            progressionIdx = -1;
            continue;
        }

        if (!dayDate) continue;
        if (/^Race,/i.test(trimmed)) {
            headerCols = parseCsvLine(trimmed);
            progressionIdx = headerColumnIndex(headerCols, 'progression');
            continue;
        }

        const cols = parseCsvLine(trimmed);
        if (cols.length < 5) continue;

        const raceInfo = parseRaceLabel(cols[0]);
        if (!raceInfo.raceNum) continue;

        const startAt = parseTimeOnDay(cols[1], dayDate);
        if (!startAt) continue;

        races.push({
            raceNum: raceInfo.raceNum,
            race: raceInfo.label,
            startAt,
            eventNum: cols[2].trim(),
            eventName: cols[3].trim(),
            round: cols[4].trim(),
            division: cols[5] ? cols[5].trim() : '',
            progression:
                progressionIdx >= 0 ? (cols[progressionIdx] || '').trim() : '',
            lanes: parseLanes(cols, headerCols),
            dayLabel,
        });
    }

    races.sort((a, b) => a.startAt - b.startAt);
    return races;
}

function isCrewCell(raw) {
    const s = String(raw || '').trim();
    if (!s || s === '-' || /^-+\s*$/.test(s)) return false;
    if (/cancelled/i.test(s)) return false;
    return true;
}

function parseLanes(cols, headerCols) {
    if (headerCols?.length) {
        const hasLaneCols = headerCols.some((h) =>
            /^lane[_\s-]?\d+$/i.test((h || '').trim()),
        );
        if (!hasLaneCols) return [];
        const lanes = [];
        for (let i = 0; i < headerCols.length; i++) {
            const h = (headerCols[i] || '').trim().toLowerCase();
            const m = h.match(/^lane[_\s-]?(\d+)$/);
            if (!m) continue;
            const crew = (cols[i] || '').trim();
            if (!isCrewCell(crew)) continue;
            lanes.push({ lane: parseInt(m[1], 10), crew });
        }
        lanes.sort((a, b) => a.lane - b.lane);
        if (lanes.length) return lanes;
    }
    const lanes = [];
    for (let lane = 1; lane <= 9; lane++) {
        const idx = 5 + lane;
        if (idx >= cols.length) break;
        const crew = (cols[idx] || '').trim();
        lanes.push({ lane, crew: isCrewCell(crew) ? crew : null });
    }
    let lastUsed = 0;
    for (const l of lanes) {
        if (l.crew) lastUsed = l.lane;
    }
    if (!lastUsed) return [];
    return lanes.filter((l) => l.lane <= lastUsed);
}

function parseResultPlacings(cols) {
    const placings = [];
    for (let i = 6; i + 2 < cols.length; i += 3) {
        const place = parseInt(cols[i], 10);
        const competitor = cols[i + 1].trim();
        const time = cols[i + 2].trim();
        if (!Number.isFinite(place) || place < 1 || !competitor) {
            continue;
        }
        placings.push({ place, competitor, time });
    }
    placings.sort((a, b) => a.place - b.place);
    return placings;
}

function parseResultsCsv(text) {
    const map = new Map();
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || !/^\d/.test(trimmed)) continue;
        const cols = parseCsvLine(trimmed);
        if (cols.length < 6) continue;
        const raceNum = parseInt(cols[0], 10);
        if (!Number.isFinite(raceNum)) continue;
        map.set(raceNum, {
            status: cols[5].trim(),
            eventNum: cols[1].trim(),
            round: cols[2].trim(),
            division: cols[3].trim(),
            placings: parseResultPlacings(cols),
        });
    }
    return map;
}

function loadClockSettings() {
    const defaults = {
        mode: 'fixed',
        fixedDate: '2026-09-19',
        fixedTime: '08:30',
        offsetMinutes: 0,
        autoRefresh: true,
    };
    try {
        const raw = localStorage.getItem(LS_CLOCK);
        if (!raw) return defaults;
        return { ...defaults, ...JSON.parse(raw) };
    } catch {
        return defaults;
    }
}

function saveClockSettings(s) {
    try {
        localStorage.setItem(LS_CLOCK, JSON.stringify(s));
    } catch {
        /* ignore */
    }
}

function getEffectiveNow(settings) {
    let base;
    if (settings.mode === 'fixed') {
        const [y, mo, d] = (settings.fixedDate || '').split('-').map(Number);
        const [h, mi] = (settings.fixedTime || '09:00').split(':').map(Number);
        base = new Date(y, (mo || 1) - 1, d || 1, h || 0, mi || 0, 0, 0);
    } else {
        base = new Date();
    }
    const offsetMs = (Number(settings.offsetMinutes) || 0) * 60 * 1000;
    return new Date(base.getTime() + offsetMs);
}

function racesOnDate(races, date) {
    const ymd = formatYmd(date);
    return races.filter((r) => formatYmd(r.startAt) === ymd);
}

/** One daysheet race can be several event rows (same race label and start). */
function groupDayRaces(dayRaces) {
    const groups = [];
    const byKey = new Map();
    dayRaces.forEach((race, index) => {
        const key = race.race;
        let group = byKey.get(key);
        if (!group) {
            group = {
                key,
                race: race.race,
                raceNum: race.raceNum,
                startAt: race.startAt,
                events: [],
                firstIndex: index,
            };
            byKey.set(key, group);
            groups.push(group);
        }
        group.events.push(race);
        if (race.startAt < group.startAt) group.startAt = race.startAt;
    });
    return groups;
}

/**
 * Six races: the next two still to start, and the current / finished races
 * before them. At the start or end of the day the window still fills to six
 * when that many races exist.
 * currentIndex stays an index into the flat day-race list.
 */
function findRaceWindow(dayRaces, effectiveNow) {
    if (!dayRaces.length) {
        return { currentIndex: -1, slots: [] };
    }

    let currentIndex = -1;
    for (let i = 0; i < dayRaces.length; i++) {
        if (dayRaces[i].startAt <= effectiveNow) currentIndex = i;
        else break;
    }

    const groups = groupDayRaces(dayRaces);
    const firstUpcoming = groups.findIndex((g) => g.startAt > effectiveNow);

    let start;
    let end;
    if (firstUpcoming < 0) {
        start = Math.max(0, groups.length - DAYSHEET_WINDOW);
        end = groups.length;
    } else if (firstUpcoming === 0) {
        start = 0;
        end = Math.min(DAYSHEET_WINDOW, groups.length);
    } else {
        const upcomingCount = Math.min(
            DAYSHEET_UPCOMING,
            groups.length - firstUpcoming,
        );
        const pastCount = DAYSHEET_WINDOW - upcomingCount;
        start = Math.max(0, firstUpcoming - pastCount);
        end = Math.min(groups.length, start + DAYSHEET_WINDOW);
        if (end - start < DAYSHEET_WINDOW && start > 0) {
            start = Math.max(0, end - DAYSHEET_WINDOW);
        }
    }

    const slots = groups.slice(start, end).map((group) => ({
        group,
        race: group.events[0],
    }));

    return { currentIndex, slots };
}

function daysheetStatus(group, effectiveNow, liveKey, results) {
    if (raceHasPublishedResults(results, group.raceNum)) return 'results';
    if (group.startAt > effectiveNow) return 'upcoming';
    if (liveKey && group.key === liveKey) return 'live';
    return 'finished';
}

function raceLabelMatches(raceLabel, selected) {
    const label = String(raceLabel || '').trim();
    const sel = String(selected || '').trim();
    if (!label || !sel) return false;
    if (label === sel) return true;
    const num = parseInt(sel, 10);
    const rowNum = parseInt(label, 10);
    if (!Number.isFinite(num) || rowNum !== num) return false;
    const letter = sel.match(/\(([A-Za-z])\)/i)?.[1]?.toUpperCase();
    if (letter) return label.toUpperCase().includes(`(${letter})`);
    return true;
}

/** True when RowIT results CSV has a published row for this race number. */
function raceHasPublishedResults(results, raceNum) {
    if (!results || typeof results.get !== 'function') return false;
    const row = results.get(Number(raceNum));
    if (!row) return false;
    if (Array.isArray(row.placings) && row.placings.length > 0) return true;
    const status = String(row.status || '').trim();
    return Boolean(status);
}

function countDaysheetCrews(race) {
    const lanes = race?.lanes;
    if (!Array.isArray(lanes)) return 0;
    return lanes.filter((l) => l && l.crew).length;
}

/**
 * Suggest the live graphic / CV race from schedule time + published results.
 *
 * Prefer the next race after the latest RowIT result (handles delayed programmes).
 * Fall back to daysheet clock when no results are in yet today.
 * Manual ± on the hub still overrides until auto is resumed.
 */
function pickSuggestedLiveRace(dayRaces, results, effectiveNow) {
    if (!dayRaces?.length) {
        return { race: null, reason: 'no_races', boatCount: 0 };
    }

    let lastDone = -1;
    for (let i = 0; i < dayRaces.length; i++) {
        if (raceHasPublishedResults(results, dayRaces[i].raceNum)) {
            lastDone = i;
        }
    }

    if (lastDone >= 0) {
        if (lastDone >= dayRaces.length - 1) {
            const race = dayRaces[lastDone];
            return {
                race,
                reason: 'last_with_results',
                boatCount: countDaysheetCrews(race),
                advanced: 0,
            };
        }
        const race = dayRaces[lastDone + 1];
        return {
            race,
            reason: 'after_results',
            boatCount: countDaysheetCrews(race),
            advanced: 1,
        };
    }

    // No published results yet — follow schedule clock
    let idx = -1;
    for (let i = 0; i < dayRaces.length; i++) {
        if (dayRaces[i].startAt <= effectiveNow) idx = i;
        else break;
    }
    if (idx < 0) {
        const first = dayRaces[0];
        return {
            race: first,
            reason: 'before_first',
            boatCount: countDaysheetCrews(first),
            advanced: 0,
        };
    }
    const race = dayRaces[idx];
    return {
        race,
        reason: 'by_schedule',
        boatCount: countDaysheetCrews(race),
        advanced: 0,
    };
}

async function fetchCsvText(url) {
    const trimmed = (url || '').trim();
    if (!trimmed) throw new Error('No URL configured');

    if (window.RegattaCsvArchive?.fetchCsvUrl) {
        return window.RegattaCsvArchive.fetchCsvUrl(trimmed);
    }

    try {
        const res = await fetch(
            `/api/fetch-csv?url=${encodeURIComponent(trimmed)}`,
        );
        if (res.ok) return res.text();
    } catch {
        /* direct */
    }

    const res = await fetch(trimmed);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
}

function getCsvUrl(id) {
    if (window.AltitudeHdHub && typeof window.AltitudeHdHub.getCsvUrl === 'function') {
        return window.AltitudeHdHub.getCsvUrl(id);
    }
    const code = window.AltitudeHdHub?.getRegattaCode?.() || 'wktc2026r2';
    const defaults = {
        daysheet: `https://l.rowit.nz/altitude/${code}/daysheet.csv`,
        results: `https://l.rowit.nz/altitude/${code}/results.csv`,
    };
    return defaults[id] || '';
}

const boardState = {
    races: [],
    results: new Map(),
    settings: loadClockSettings(),
    refreshTimer: null,
    tickTimer: null,
    loading: false,
};

function maxLaneInSlots(slots) {
    let max = 0;
    for (const slot of slots) {
        for (const event of slot.group.events) {
            for (const lane of event.lanes || []) {
                if (lane && lane.crew && lane.lane > max) max = lane.lane;
            }
        }
    }
    return max;
}

function windowHasProgression(slots) {
    return slots.some((slot) =>
        slot.group.events.some((event) => event.progression),
    );
}

function laneCrewMap(event) {
    const map = new Map();
    for (const lane of event.lanes || []) {
        if (lane && lane.lane && lane.crew) map.set(lane.lane, lane.crew);
    }
    return map;
}

function formatResultLine(result) {
    if (!result) return '—';
    const places = (result.placings || [])
        .map((p) => `${p.place} ${p.competitor}${p.time ? ` ${p.time}` : ''}`)
        .join(' · ');
    if (result.status && places) return `${result.status} · ${places}`;
    return result.status || places || '—';
}

function sheetCell(tag, className, text, attrs) {
    const cell = document.createElement(tag);
    if (className) cell.className = className;
    if (text != null && text !== '') cell.textContent = text;
    if (attrs) {
        for (const [key, value] of Object.entries(attrs)) {
            if (value != null && value !== '') cell.setAttribute(key, value);
        }
    }
    return cell;
}

function renderDaysheetTable(slots, results, effectiveNow, liveKey) {
    const maxLane = maxLaneInSlots(slots);
    const showProg = windowHasProgression(slots);
    const table = document.createElement('table');
    table.className = 'hub-daysheet';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const headers = ['Race', 'Time', 'Event', 'Event name', 'Round', 'Div'];
    if (showProg) headers.push('Prog');
    for (let lane = 1; lane <= maxLane; lane++) headers.push(String(lane));
    headers.push('Result');
    for (const label of headers) {
        headRow.appendChild(sheetCell('th', '', label, { scope: 'col' }));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const slot of slots) {
        const group = slot.group;
        const status = daysheetStatus(group, effectiveNow, liveKey, results);
        const result = results.get(group.raceNum) || null;
        const resultText = formatResultLine(result);
        const span = String(group.events.length);
        const statusLabel = STATUS_LABEL[status] || status;

        group.events.forEach((event, index) => {
            const tr = document.createElement('tr');
            tr.className = `hub-daysheet-row is-${status}`;
            tr.dataset.race = group.race;
            tr.tabIndex = 0;
            tr.setAttribute('role', 'button');
            tr.setAttribute(
                'aria-label',
                `Race ${group.race}, ${statusLabel}. ${event.eventName}. Select for graphics`,
            );
            tr.setAttribute('aria-pressed', 'false');

            if (index === 0) {
                const raceCell = sheetCell(
                    'td',
                    'hub-daysheet-racecell',
                    group.race,
                    { rowspan: span },
                );
                const badge = document.createElement('span');
                badge.className = 'hub-daysheet-graphics';
                badge.textContent = 'Graphics';
                raceCell.appendChild(badge);
                tr.appendChild(raceCell);
                tr.appendChild(
                    sheetCell('td', 'hub-daysheet-time', formatRaceTime(group.startAt), {
                        rowspan: span,
                    }),
                );
            }

            tr.appendChild(sheetCell('td', '', event.eventNum));
            tr.appendChild(sheetCell('td', 'hub-daysheet-event', event.eventName));
            tr.appendChild(sheetCell('td', '', event.round));
            tr.appendChild(sheetCell('td', '', event.division || ''));
            if (showProg) {
                tr.appendChild(sheetCell('td', 'hub-daysheet-prog', event.progression || ''));
            }

            const crews = laneCrewMap(event);
            for (let lane = 1; lane <= maxLane; lane++) {
                const crew = crews.get(lane) || '';
                tr.appendChild(
                    sheetCell('td', crew ? 'hub-daysheet-lane' : 'hub-daysheet-lane is-empty', crew, {
                        title: crew,
                    }),
                );
            }

            if (index === 0) {
                tr.appendChild(
                    sheetCell('td', 'hub-daysheet-result', resultText, {
                        rowspan: span,
                    }),
                );
            }

            tbody.appendChild(tr);
        });
    }
    table.appendChild(tbody);
    return table;
}

function graphicRaceId() {
    return window.AltitudeHdLiveRace?.getLiveRace?.() || '';
}

function syncGraphicSelection() {
    const board = document.getElementById('hubRaceBoard');
    const selected = graphicRaceId();
    if (board) {
        board.querySelectorAll('[data-race]').forEach((row) => {
            const on = raceLabelMatches(row.dataset.race, selected);
            row.classList.toggle('is-graphics', on);
            row.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    }

    const status = document.getElementById('hubScheduleStatus');
    const base = status?.dataset.base;
    if (!status || base == null) return;
    const rows = board ? [...board.querySelectorAll('[data-race]')] : [];
    const shown = rows.some((row) => raceLabelMatches(row.dataset.race, selected));
    status.textContent =
        selected && rows.length && !shown
            ? `${base} · Graphics on race ${selected} (outside this window)`
            : base;
}

function selectGraphicRace(race) {
    if (!race) return;
    if (window.AltitudeHdLiveRace?.setLiveRace) {
        window.AltitudeHdLiveRace.setLiveRace(race);
    }
    syncGraphicSelection();
}

function bindDaysheetSelection() {
    const board = document.getElementById('hubRaceBoard');
    if (!board || board.dataset.selectBound === '1') return;
    board.dataset.selectBound = '1';

    board.addEventListener('click', (event) => {
        const row = event.target.closest('[data-race]');
        if (!row || !board.contains(row)) return;
        selectGraphicRace(row.dataset.race);
    });
    board.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const row = event.target.closest('[data-race]');
        if (!row || !board.contains(row)) return;
        event.preventDefault();
        selectGraphicRace(row.dataset.race);
    });
}

function updateClockDisplay(effectiveNow) {
    const el = document.getElementById('hubClockDisplay');
    if (!el) return;
    const s = boardState.settings;
    const mode =
        s.mode === 'fixed'
            ? 'Fixed clock'
            : 'Live clock';
    const off =
        s.offsetMinutes && Number(s.offsetMinutes) !== 0
            ? ` · offset ${s.offsetMinutes > 0 ? '+' : ''}${s.offsetMinutes} min`
            : '';
    el.textContent = `${mode}${off} — ${formatClock(effectiveNow)}`;
}

function renderBoard() {
    const list = document.getElementById('hubRaceBoard');
    const status = document.getElementById('hubScheduleStatus');
    if (!list) {
        document.dispatchEvent(
            new CustomEvent('altitudehd:schedule', {
                detail: {
                    dayRaces: [],
                    currentRace: null,
                    suggested: { race: null, reason: 'no_board', boatCount: 0 },
                },
            }),
        );
        return;
    }

    const effectiveNow = getEffectiveNow(boardState.settings);
    updateClockDisplay(effectiveNow);

    const dayRaces = racesOnDate(boardState.races, effectiveNow);
    const { currentIndex, slots } = findRaceWindow(dayRaces, effectiveNow);
    const liveKey = currentIndex >= 0 ? dayRaces[currentIndex].race : '';

    list.replaceChildren();
    if (slots.length) {
        list.appendChild(
            renderDaysheetTable(
                slots,
                boardState.results,
                effectiveNow,
                liveKey,
            ),
        );
    }

    if (status) {
        if (!boardState.races.length) {
            status.textContent = boardState.loading
                ? 'Loading daysheet…'
                : 'No race list yet — waiting for daysheet or competitor names.';
        } else if (!dayRaces.length) {
            const days = [
                ...new Set(boardState.races.map((r) => r.dayLabel)),
            ];
            status.textContent = `No races on ${formatYmd(effectiveNow)}. Regatta days: ${days.slice(0, 3).join('; ')}${days.length > 3 ? '…' : ''}`;
        } else {
            const day = dayRaces[0].dayLabel.replace(/^DAY\s+\d+:\s*/i, '');
            const cur =
                currentIndex >= 0
                    ? `Race ${dayRaces[currentIndex].race}`
                    : 'Before first race';
            const hasLanes = dayRaces.some((r) => r.lanes?.length);
            const laneNote = hasLanes
                ? ''
                : ' · lane draw when daysheet publishes';
            status.textContent = `${day} · ${dayRaces.length} races · ${cur}${laneNote}`;
        }
        status.dataset.base = status.textContent;
    }

    document.dispatchEvent(
        new CustomEvent('altitudehd:schedule', {
            detail: {
                dayRaces,
                currentRace:
                    currentIndex >= 0 ? dayRaces[currentIndex] : null,
                suggested: pickSuggestedLiveRace(
                    dayRaces,
                    boardState.results,
                    effectiveNow,
                ),
                resultsCount: boardState.results?.size || 0,
                effectiveNow: effectiveNow.toISOString(),
            },
        }),
    );

    syncGraphicSelection();
}

async function reloadData() {
    const daysheetUrl = getCsvUrl('daysheet');
    const resultsUrl = getCsvUrl('results');
    boardState.loading = true;
    renderBoard();

    try {
        const [daysheetText, resultsText] = await Promise.all([
            fetchCsvText(daysheetUrl),
            fetchCsvText(resultsUrl).catch(() => ''),
        ]);
        boardState.races = parseDaysheetCsv(daysheetText);
        boardState.results = resultsText
            ? parseResultsCsv(resultsText)
            : new Map();
    } catch (e) {
        const status = document.getElementById('hubScheduleStatus');
        if (status) {
            status.textContent =
                e instanceof Error ? e.message : 'Failed to load daysheet';
        }
        boardState.races = [];
        boardState.results = new Map();
    } finally {
        boardState.loading = false;
        renderBoard();
    }
}

function applySettingsFromDom() {
    const modeLive = document.getElementById('hubClockModeLive');
    const fixedDate = document.getElementById('hubClockFixedDate');
    const fixedTime = document.getElementById('hubClockFixedTime');
    const offset = document.getElementById('hubClockOffset');
    const autoRefresh = document.getElementById('hubAutoRefresh');

    boardState.settings = {
        mode: modeLive && modeLive.checked ? 'live' : 'fixed',
        fixedDate: fixedDate ? fixedDate.value : '2026-09-19',
        fixedTime: fixedTime ? fixedTime.value : '08:30',
        offsetMinutes: offset ? parseInt(offset.value, 10) || 0 : 0,
        autoRefresh: autoRefresh ? autoRefresh.checked : false,
    };
    saveClockSettings(boardState.settings);
    syncFixedInputsDisabled();
    setupRefreshTimer();
    renderBoard();
}

function syncFixedInputsDisabled() {
    const fixed = boardState.settings.mode === 'fixed';
    const fixedDate = document.getElementById('hubClockFixedDate');
    const fixedTime = document.getElementById('hubClockFixedTime');
    if (fixedDate) fixedDate.disabled = !fixed;
    if (fixedTime) fixedTime.disabled = !fixed;
}

async function isCsvPollLiveDay() {
    const archive = window.RegattaCsvArchive;
    if (!archive?.isLiveCsvPollDay) return true;
    const code = window.AltitudeHdHub?.getRegattaCode?.() || 'wktc2026r2';
    return archive.isLiveCsvPollDay(code);
}

function setupRefreshTimer() {
    if (boardState.refreshTimer) {
        clearInterval(boardState.refreshTimer);
        boardState.refreshTimer = null;
    }
    if (!boardState.settings.autoRefresh) return;
    boardState.refreshTimer = setInterval(async () => {
        if (!(await isCsvPollLiveDay())) return;
        reloadData();
    }, 60_000);
}

function setupTickTimer() {
    if (boardState.tickTimer) clearInterval(boardState.tickTimer);
    boardState.tickTimer = setInterval(() => {
        if (boardState.settings.mode === 'live') renderBoard();
    }, 30_000);
}

function bindClockControls() {
    const s = boardState.settings;
    const modeLive = document.getElementById('hubClockModeLive');
    const modeFixed = document.getElementById('hubClockModeFixed');
    const fixedDate = document.getElementById('hubClockFixedDate');
    const fixedTime = document.getElementById('hubClockFixedTime');
    const offset = document.getElementById('hubClockOffset');
    const autoRefresh = document.getElementById('hubAutoRefresh');
    const reloadBtn = document.getElementById('hubScheduleReload');

    if (modeLive) modeLive.checked = s.mode === 'live';
    if (modeFixed) modeFixed.checked = s.mode === 'fixed';
    if (fixedDate) fixedDate.value = s.fixedDate;
    if (fixedTime) fixedTime.value = s.fixedTime;
    if (offset) offset.value = String(s.offsetMinutes);
    if (autoRefresh) autoRefresh.checked = s.autoRefresh;

    syncFixedInputsDisabled();

    const onChange = () => applySettingsFromDom();
    [modeLive, modeFixed, fixedDate, fixedTime, offset, autoRefresh].forEach(
        (el) => {
            if (el) el.addEventListener('change', onChange);
        },
    );
    if (offset) offset.addEventListener('input', onChange);

    if (reloadBtn) {
        reloadBtn.addEventListener('click', () => reloadData());
    }
    for (const id of ['hubResultsRefresh', 'hubResultsRefreshBoard']) {
        const btn = document.getElementById(id);
        if (btn) btn.addEventListener('click', () => reloadData());
    }
}

function initRegattaBoard() {
    const section = document.getElementById('hubScheduleSection');
    if (!section || section.dataset.bound === '1') return;
    section.dataset.bound = '1';

    bindClockControls();
    bindDaysheetSelection();
    setupTickTimer();
    setupRefreshTimer();

    document.addEventListener('altitudehd:liverace', () => syncGraphicSelection());

    document.addEventListener('altitudehd:urls', () => reloadData());
    reloadData();
}

document.addEventListener('DOMContentLoaded', initRegattaBoard);

window.AltitudeHdRegattaBoard = {
    parseDaysheetCsv,
    parseResultsCsv,
    getEffectiveNow,
    loadClockSettings,
    racesOnDate,
    findRaceWindow,
    pickSuggestedLiveRace,
    raceHasPublishedResults,
    countDaysheetCrews,
    formatRaceTime,
    formatClock,
    formatYmd,
    fetchCsvText,
    getCsvUrl,
};
