/**
 * Shared CV job + crew assignment for the broadcast hub and vMix overlays.
 *
 * Modes: leader, start, identify, timing.
 * A graphic key publishes the mode on /api/vmix-cue and to the CV app.
 * Start makes the CV look for the start blocks and each crew.
 * The drone is used for timing, and only on a day the drone is switched on.
 */
(function (global) {
    const MODES = ['leader', 'start', 'identify', 'timing'];
    const MANUAL = new Set(['leader', 'start', 'identify']);
    const LS_STREAM = 'altitudeHdCvStreamId';
    const LS_CV = 'altitudeHdCvServerUrl_v1';
    const LS_RACE = 'altitudeHdLiveRace_v1';
    const LS_REGATTA = 'altitudeHdRegattaCode_v1';
    const LS_DRONE_DAY = 'altitudeHdCvDroneDay_v1';

    const state = {
        mode: '',
        laneMap: [],
        mapSig: '[]',
        race: '',
        boats: [],
        direction: 'left_to_right',
        pollTimer: null,
    };

    function modeForGraphic(graphic) {
        const g = String(graphic || '');
        if (g === 'cvstart' || g === 'startlist') return 'start';
        if (g === 'cvcrewtags' || g === 'cvboattags' || g === 'cvdraw') return 'identify';
        if (g === 'cvfollow' || g === 'cvleader' || g === 'leader') return 'leader';
        if (
            g === 'cvpositions' ||
            g === 'cvboard' ||
            g === 'cvsplits' ||
            g === 'cvcourse' ||
            g === 'coursescroll'
        ) {
            return 'timing';
        }
        return '';
    }

    function isManual(mode) {
        return MANUAL.has(mode || state.mode);
    }

    function normalizeMap(raw) {
        const list = Array.isArray(raw) ? raw : [];
        const out = [];
        const seen = new Set();
        for (const row of list) {
            const slot = Number(row?.slot);
            const lane = Number(row?.lane);
            if (!Number.isFinite(slot) || !Number.isFinite(lane)) continue;
            if (slot < 1 || lane < 1 || slot > 16 || lane > 16) continue;
            if (seen.has(slot)) continue;
            seen.add(slot);
            out.push({ slot, lane, locked: row?.locked !== false });
        }
        out.sort((a, b) => a.slot - b.slot);
        return out;
    }

    function dispatch() {
        const detail = {
            mode: state.mode,
            laneMap: state.laneMap.slice(),
            race: state.race,
            boats: state.boats.slice(),
            direction: state.direction,
            drone: state.mode === 'timing',
        };
        try {
            document.dispatchEvent(new CustomEvent('altitudehd:cvbroadcast', { detail }));
        } catch {
            /* ignore */
        }
    }

    function ingestCue(row) {
        if (!row || typeof row !== 'object') return;
        let changed = false;
        if (typeof row.cvMode === 'string' && MODES.includes(row.cvMode) && row.cvMode !== state.mode) {
            state.mode = row.cvMode;
            changed = true;
        }
        if (Array.isArray(row.laneMap)) {
            const next = normalizeMap(row.laneMap);
            const sig = JSON.stringify(next);
            if (sig !== state.mapSig) {
                state.laneMap = next;
                state.mapSig = sig;
                changed = true;
            }
        }
        const race = String(row.liveRace || row.race || '').trim();
        if (race && race !== state.race) {
            state.race = race;
            changed = true;
        }
        if (changed) dispatch();
    }

    function clearLocalMap() {
        if (!state.laneMap.length && state.mapSig === '[]') return;
        state.laneMap = [];
        state.mapSig = '[]';
        dispatch();
    }

    function cvUrl() {
        try {
            const fromApi = global.AltitudeHdCvStatus?.getCvServerUrl?.();
            if (fromApi) return String(fromApi).replace(/\/+$/, '');
        } catch {
            /* ignore */
        }
        try {
            const stored = localStorage.getItem(LS_CV);
            if (stored && stored.trim()) return stored.trim().replace(/\/+$/, '');
        } catch {
            /* ignore */
        }
        return 'http://127.0.0.1:8790';
    }

    function regattaCode() {
        try {
            return (
                global.AltitudeHdHub?.getRegattaCode?.() ||
                localStorage.getItem(LS_REGATTA) ||
                'wktc2026r2'
            );
        } catch {
            return 'wktc2026r2';
        }
    }

    function raceLabel() {
        if (state.race) return state.race;
        try {
            return localStorage.getItem(LS_RACE) || '';
        } catch {
            return '';
        }
    }

    async function postCue(payload) {
        const res = await fetch('/api/vmix-cue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(payload),
            cache: 'no-store',
        });
        if (!res.ok) throw new Error(`cue HTTP ${res.status}`);
        const data = await res.json();
        ingestCue(data);
        return data;
    }

    function droneDay() {
        try {
            const value = localStorage.getItem(LS_DRONE_DAY);
            if (value == null) return true;
            return value === '1' || value === 'true';
        } catch {
            return true;
        }
    }

    function setDroneDay(on) {
        droneDayTouchedAt = Date.now();
        try {
            localStorage.setItem(LS_DRONE_DAY, on ? '1' : '0');
        } catch {
            /* ignore */
        }
        pushToLaptop({ source: 'drone-day' }).catch(() => {});
        try {
            document.dispatchEvent(new CustomEvent('altitudehd:cvbroadcast'));
        } catch {
            /* ignore */
        }
    }

    function droneRequired() {
        return droneDay() && state.mode === 'timing';
    }

    function detectorStartMode() {
        if (state.mode === 'start') return 'on';
        return 'off';
    }

    let droneDayTouchedAt = 0;

    function rememberDroneDay(on) {
        if (Date.now() - droneDayTouchedAt < 2500) return false;
        const next = on ? '1' : '0';
        try {
            if (localStorage.getItem(LS_DRONE_DAY) === next) return false;
            localStorage.setItem(LS_DRONE_DAY, next);
        } catch {
            return false;
        }
        return true;
    }

    async function pushToLaptop(extra) {
        const mode = state.mode || '';
        const cloud = {
            live_race: String(raceLabel() || ''),
            regatta: String(regattaCode() || '').trim().toLowerCase(),
            race_source: extra?.source || 'broadcast',
            lane_map: state.laneMap.map((row) => ({
                slot: row.slot,
                lane: row.lane,
                locked: true,
            })),
        };
        const body = { cloud };
        if (extra?.source === 'cv-mode') {
            cloud.cv_mode = mode;
            if (mode === 'start') body.tracking = { start_mode: 'on' };
        }
        if (extra?.source === 'drone-day') {
            body.drone = { enabled: droneDay() };
            cloud.drone_required = droneRequired();
        }
        if (extra?.boatCount > 0) body.race_boat_count = extra.boatCount;
        const res = await fetch(`${cvUrl()}/api/config`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(5000),
            mode: 'cors',
        });
        if (!res.ok) throw new Error(`CV HTTP ${res.status}`);
        return true;
    }

    async function publishMode(mode) {
        if (!MODES.includes(mode) || mode === state.mode) return false;
        await postCue({ mode });
        pushToLaptop({ source: 'cv-mode' }).catch(() => {});
        return true;
    }

    async function publishLaneMap(map) {
        const laneMap = normalizeMap(map);
        await postCue({ laneMap });
        pushToLaptop({ source: 'lane-map' }).catch(() => {});
        return laneMap;
    }

    async function publishClearMap() {
        clearLocalMap();
        await postCue({ clearMap: '1' });
        pushToLaptop({ source: 'lane-map' }).catch(() => {});
    }

    function noteBoats(data) {
        const boats = Array.isArray(data?.boats) ? data.boats : [];
        const normalized = boats
            .map((boat, index) => {
                const slot = Number(boat?.slot);
                const lane = Number(boat?.lane);
                const x = Number(boat?.x);
                const y = Number(boat?.y);
                return {
                    slot: Number.isFinite(slot) ? slot : Number.isFinite(lane) ? lane : index + 1,
                    lane: Number.isFinite(lane) ? lane : null,
                    x: Number.isFinite(x) ? x : null,
                    y: Number.isFinite(y) ? y : null,
                    detected: boat?.detected !== false,
                };
            })
            .filter((boat) => boat.slot >= 1);
        const direction = String(
            data?.boat_direction || data?.boatDirection || state.direction || 'left_to_right',
        );
        state.boats = normalized;
        state.direction = direction;
        const sig = normalized
            .map((b) => b.slot)
            .sort((a, b) => a - b)
            .join(',');
        if (sig === state.boatSig && direction === state.dirSig) return;
        state.boatSig = sig;
        state.dirSig = direction;
        dispatch();
    }

    async function pullBoats() {
        const laptop = cvUrl();
        try {
            const res = await fetch(`${laptop}/api/race`, {
                cache: 'no-store',
                signal: AbortSignal.timeout(1200),
                mode: 'cors',
            });
            if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data?.boats) && data.boats.length) {
                    noteBoats(data);
                    return;
                }
            }
        } catch {
            /* try the graphics-PC position store */
        }
        let streamId = 'kri-live';
        try {
            streamId = localStorage.getItem(LS_STREAM) || streamId;
        } catch {
            /* ignore */
        }
        try {
            const res = await fetch(
                `/api/cv-position?streamId=${encodeURIComponent(streamId)}`,
                { cache: 'no-store', signal: AbortSignal.timeout(1200) },
            );
            if (!res.ok) return;
            const data = await res.json();
            if (data && data.stale) return;
            noteBoats(data);
        } catch {
            /* CV quiet */
        }
    }

    function startBoatPoll() {
        if (state.pollTimer != null) return;
        pullBoats();
        state.pollTimer = setInterval(pullBoats, 1000);
    }

    /** Left-to-right on screen becomes lane 1, 2, 3… of the current draw. */
    function matchLeftToRight(boats, crews) {
        const detected = (boats || [])
            .filter((b) => Number.isFinite(Number(b.slot)) && Number.isFinite(Number(b.x)))
            .sort((a, b) => Number(a.x) - Number(b.x));
        const lanes = (crews || [])
            .filter((c) => c && Number.isFinite(Number(c.lane)))
            .sort((a, b) => Number(a.lane) - Number(b.lane));
        return detected.slice(0, lanes.length).map((boat, i) => ({
            slot: Number(boat.slot),
            lane: Number(lanes[i].lane),
            locked: true,
        }));
    }

    global.AltitudeHdCvBroadcast = {
        MODES,
        modeForGraphic,
        isManual,
        getMode: () => state.mode,
        getLaneMap: () => state.laneMap.slice(),
        getBoats: () => state.boats.slice(),
        getDirection: () => state.direction,
        droneRequired,
        droneDay,
        rememberDroneDay,
        setDroneDay,
        detectorStartMode,
        ingestCue,
        clearLocalMap,
        publishMode,
        publishLaneMap,
        publishClearMap,
        pushToLaptop,
        noteBoats,
        startBoatPoll,
        matchLeftToRight,
        normalizeMap,
    };
})(typeof window !== 'undefined' ? window : globalThis);
