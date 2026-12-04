/**
 * Map CV stable slots to daysheet draw lanes for the active live race.
 * CV sends geometry (slot, x, y, laneCoord); overlay resolves crew/logo from draw.
 */
(function (global) {
    function normalizeDirection(value) {
        const raw = String(value || 'left_to_right').toLowerCase().replace(/-/g, '_');
        if (raw === 'overhead' || raw === 'right_to_left' || raw === 'left_to_right') return raw;
        if (raw === 'twizel') return 'right_to_left';
        if (raw === 'karapiro') return 'left_to_right';
        return 'left_to_right';
    }

    /** Lanes in screen order (slot 1 first) for the given boat direction. */
    function lanesInScreenOrder(race, boatDirection) {
        const lanes = (race?.lanes || [])
            .filter((entry) => entry && entry.code)
            .sort((a, b) => a.lane - b.lane);
        const dir = normalizeDirection(boatDirection);
        if (dir === 'overhead') {
            return [...lanes].reverse();
        }
        return lanes;
    }

    function parseClubCode(code) {
        const raw = String(code || '').trim();
        const m = raw.match(/^([a-z0-9]+)(?:\s*[-.]?\s*(\d+))?$/i);
        if (!m) return { id: raw.toLowerCase(), crewNum: '' };
        return { id: m[1].toLowerCase(), crewNum: m[2] || '' };
    }

    function clubInfo(clubId, lookup) {
        const id = String(clubId || '').toLowerCase();
        if (!id || !lookup?.clubs) {
            return { name: String(clubId || '').toUpperCase(), logoUrl: null };
        }
        const club = lookup.clubs[id];
        if (!club) return { name: id.toUpperCase(), logoUrl: null };
        return {
            name: club.name || id.toUpperCase(),
            logoUrl: club.logo
                ? `assets/school-logos/${encodeURIComponent(club.logo)}`
                : null,
        };
    }

    function enrichLaneEntry(entry, lookup) {
        const club = parseClubCode(entry.code);
        const info = clubInfo(club.id, lookup);
        return {
            lane: entry.lane,
            code: entry.code,
            label: info.name,
            shortLabel: club.id ? club.id.toUpperCase() : String(entry.code || '').trim(),
            logoUrl: info.logoUrl,
        };
    }

    /** slot (1..N) → draw lane row with crew/logo for the live race. */
    function mapSlotToDraw(slot, race, boatDirection, lookup) {
        const lanes = lanesInScreenOrder(race, boatDirection);
        const idx = Number(slot) - 1;
        if (!Number.isFinite(idx) || idx < 0 || idx >= lanes.length) return null;
        return enrichLaneEntry(lanes[idx], lookup);
    }

    function drawForLane(lane, race, lookup) {
        const entry = (race?.lanes || []).find(
            (row) => row && row.code && Number(row.lane) === Number(lane),
        );
        return entry ? enrichLaneEntry(entry, lookup) : null;
    }

    /**
     * Identify (boat tags) uses only a payload lock plus that boat's lane.
     * A stored lane map must not name an unlocked boat. Leader may still
     * follow a manual lane-map row. Timing may use the lane on the boat when
     * nothing is locked. Start never guesses from screen order.
     */
    function resolveLane(boat, mode, laneMap) {
        if (mode === 'identify') {
            if (boat?.locked !== true) return null;
            const lane = Number(boat?.lane);
            return Number.isFinite(lane) && lane >= 1 ? lane : null;
        }
        const slot = Number(boat?.slot);
        const locked = (laneMap || []).find(
            (row) => Number(row?.slot) === slot && row?.locked !== false,
        );
        if (locked && Number.isFinite(Number(locked.lane))) return Number(locked.lane);
        if (mode === 'leader') {
            if (boat?.locked === true) {
                const lane = Number(boat?.lane ?? boat?.slot);
                if (Number.isFinite(lane) && lane >= 1) return lane;
            }
            return null;
        }
        if (mode === 'start') return null;
        const lane = Number(boat?.lane);
        return Number.isFinite(lane) ? lane : null;
    }

    function screenScore(boat, data) {
        const chain = Number(boat?.chainage_m);
        if (Number.isFinite(chain)) return chain;
        const dir = normalizeDirection(
            data?.boat_direction ||
                data?.boatDirection ||
                (data?.venue === 'twizel' ? 'right_to_left' : 'left_to_right'),
        );
        const x = Number(boat?.x);
        if (!Number.isFinite(x)) return -Infinity;
        return dir === 'right_to_left' ? -x : x;
    }

    /** Attach crew/logo. With a CV mode, names come only from the lane map. */
    function enrichCvBoats(data, race, lookup, options) {
        const boats = Array.isArray(data?.boats) ? data.boats : [];
        const mode = options?.mode || '';
        const laneMap = options?.laneMap;
        const useAssignment = mode === 'leader' || mode === 'start' || mode === 'identify' || mode === 'timing';
        const direction =
            data?.boat_direction ||
            data?.boatDirection ||
            (data?.venue === 'twizel' ? 'right_to_left' : 'left_to_right');
        return boats.map((boat) => {
            let draw = null;
            let named = false;
            if (useAssignment) {
                const lane = resolveLane(boat, mode, laneMap || []);
                draw = lane ? drawForLane(lane, race, lookup) : null;
                named = Boolean(draw);
            } else {
                draw = mapSlotToDraw(boat.slot, race, direction, lookup);
                named = Boolean(draw);
            }
            return {
                ...boat,
                drawLane: draw?.lane ?? null,
                label: draw?.label || null,
                shortLabel: named ? draw.shortLabel : null,
                logoUrl: draw?.logoUrl || null,
                named,
            };
        });
    }

    /** Boat furthest along the frame. Name is set only when the slot is locked. */
    function frontBoat(data, race, lookup, options) {
        const enriched = enrichCvBoats(data, race, lookup, options);
        if (!enriched.length) return null;
        const ranked = [...enriched].sort(
            (a, b) => screenScore(b, data) - screenScore(a, data),
        );
        return ranked[0] || null;
    }

    /** Pick draw lane nearest to CV leader x,y. */
    function leaderDrawLane(data, race, lookup) {
        const enriched = enrichCvBoats(data, race, lookup);
        if (!enriched.length) return null;
        const lx = Number(data?.x);
        const ly = Number(data?.y);
        if (!Number.isFinite(lx) || !Number.isFinite(ly)) return null;
        let best = null;
        let bestDist = Infinity;
        for (const boat of enriched) {
            const dist = Math.abs(Number(boat.x) - lx) + Math.abs(Number(boat.y) - ly);
            if (dist < bestDist) {
                bestDist = dist;
                best = boat;
            }
        }
        return best?.drawLane ?? null;
    }

    global.AltitudeHdCvBoatMap = {
        normalizeDirection,
        lanesInScreenOrder,
        mapSlotToDraw,
        drawForLane,
        resolveLane,
        enrichCvBoats,
        frontBoat,
        leaderDrawLane,
    };
})(typeof window !== 'undefined' ? window : globalThis);
