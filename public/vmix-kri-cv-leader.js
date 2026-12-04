/**
 * KRI live stream — CV-linked leader card with tapered connector line.
 * Polls /api/cv-position. The arrow tip sits on the box centre line, 50 px
 * above the detection box. The card continues from that point at 45°.
 * No venue offset on this path.
 */
(function (global) {
    const INTRO_MS = 2500;
    const OUTRO_MS = 2500;
    const FADE_MS = 1500;
    const STAGGER_MS = 1000;
    const DEFAULT_LINE_LENGTH = 136;
    const BOX_DISTANCE_FACTOR = 0.75;
    const W_THIN = 1.5;
    const W_THICK = 14;
    const COS45 = Math.SQRT1_2;
    const SIN45 = Math.SQRT1_2;
    const OUT_W = 1920;
    const OUT_H = 1080;
    const DEFAULT_REF_W = 1280;
    const DEFAULT_REF_H = 720;
    const SMOOTH_TAU_MS = 280;

    let root = null;
    let svg = null;
    let connector = null;
    let cardWrap = null;
    let cardEl = null;
    let pollTimer = null;
    let activeRace = null;
    let activeLane = 4;
    let lineLength = DEFAULT_LINE_LENGTH;
    let lastAnchor = null;
    let rafId = null;
    let smoothAx = 0;
    let smoothAy = 0;
    let targetAx = 0;
    let targetAy = 0;
    let hasSmooth = false;
    let lastFrameTs = 0;
    let staleTicks = 0;

    function smoothTauMs() {
        const n = parseInt(params().get('smooth') || String(SMOOTH_TAU_MS), 10);
        if (n === 0) return 0;
        return Number.isFinite(n) ? Math.max(80, Math.min(n, 1200)) : SMOOTH_TAU_MS;
    }

    function stopSmoothLoop() {
        if (rafId != null) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
        lastFrameTs = 0;
    }

    function resetSmooth() {
        stopSmoothLoop();
        hasSmooth = false;
        smoothAx = 0;
        smoothAy = 0;
        targetAx = 0;
        targetAy = 0;
    }

    let rafRequestedAt = 0;

    function stepSmooth(now) {
        if (!hasSmooth) return false;
        if (!lastFrameTs) lastFrameTs = now;
        let dt = now - lastFrameTs;
        if (!Number.isFinite(dt) || dt < 0) dt = 0;
        if (dt > 400) dt = 400;
        lastFrameTs = now;
        const tau = smoothTauMs();
        if (tau <= 0 || dt === 0) {
            if (tau <= 0) {
                smoothAx = targetAx;
                smoothAy = targetAy;
            }
        } else {
            const blend = 1 - Math.exp(-dt / tau);
            smoothAx += (targetAx - smoothAx) * blend;
            smoothAy += (targetAy - smoothAy) * blend;
        }
        const dx = targetAx - smoothAx;
        const dy = targetAy - smoothAy;
        if (dx * dx + dy * dy < 0.25) {
            smoothAx = targetAx;
            smoothAy = targetAy;
            applyAnchor(smoothAx, smoothAy);
            return false;
        }
        applyAnchor(smoothAx, smoothAy);
        return true;
    }

    function setTargetAnchor(ax, ay) {
        targetAx = ax;
        targetAy = ay;
        if (!hasSmooth) {
            smoothAx = ax;
            smoothAy = ay;
            hasSmooth = true;
            lastFrameTs = performance.now();
            applyAnchor(ax, ay);
            return;
        }
        const now = performance.now();
        const moving = stepSmooth(now);
        if (!moving) return;
        if (rafId != null && now - rafRequestedAt < 250) return;
        if (rafId != null) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
        rafRequestedAt = now;
        rafId = requestAnimationFrame(smoothFrame);
    }

    function smoothFrame(ts) {
        if (!root || !hasSmooth) {
            rafId = null;
            return;
        }
        if (!stepSmooth(ts)) {
            rafId = null;
            return;
        }
        rafRequestedAt = ts;
        rafId = requestAnimationFrame(smoothFrame);
    }

    function params() {
        return new URLSearchParams(location.search);
    }

    function pollMs() {
        const n = parseInt(params().get('poll') || '200', 10);
        return Number.isFinite(n) ? Math.max(100, Math.min(n, 2000)) : 200;
    }

    function clearPoll() {
        if (pollTimer != null) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
    }

    function wait(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function ensureRoot(stage) {
        if (root) return root;
        const host = stage || document.querySelector('.vg-stage');
        if (!host) return null;

        root = document.createElement('div');
        root.id = 'kriCvLeaderRoot';
        root.className = 'kri-cv-leader';
        root.setAttribute('role', 'img');
        root.setAttribute('aria-label', 'CV leader');

        svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.classList.add('kri-cv-leader__svg');
        svg.setAttribute('viewBox', `0 0 ${OUT_W} ${OUT_H}`);
        svg.setAttribute('preserveAspectRatio', 'none');

        connector = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        connector.classList.add('kri-cv-leader__connector');
        connector.setAttribute('points', '');
        svg.appendChild(connector);

        cardWrap = document.createElement('div');
        cardWrap.className = 'kri-cv-leader__card-wrap';

        root.appendChild(svg);
        root.appendChild(cardWrap);
        host.appendChild(root);
        return root;
    }

    function buildCard(race, lane) {
        const build = global.VmixGraphics?.buildKriLeaderCard;
        if (!build) return null;
        return build(race, lane);
    }

    function mountCard(race, lane) {
        if (!cardWrap) return null;
        cardWrap.replaceChildren();
        cardEl = buildCard(race, lane);
        if (!cardEl) return null;
        cardWrap.appendChild(cardEl);
        const h = cardEl.offsetHeight;
        if (h > 0) lineLength = Math.max(80, h * 2);
        return cardEl;
    }

    /** 1 = card up-right of the boat (default). -1 = card up-left so a right-edge boat stays on screen. */
    let calloutSide = 1;

    function cardSpanPx() {
        const w = cardEl?.offsetWidth || 0;
        return w > 0 ? w : 0;
    }

    /**
     * Horizontal distance from the placement point to the outer card edge:
     * the 45° connector plus the card width, in 1920-wide graphics pixels.
     * The placement point is already in page pixels (no venue offset).
     */
    function calloutReach() {
        const span = cardSpanPx();
        if (!span) return 0;
        return lineLength * BOX_DISTANCE_FACTOR * COS45 + span;
    }

    function resolveCalloutSide(ax) {
        const reach = calloutReach();
        if (!reach) return calloutSide;
        const pad = 8;
        const slack = 32;
        const rightEdge = ax + reach;
        const leftEdge = ax - reach;
        if (calloutSide >= 0) {
            if (rightEdge > OUT_W - pad && leftEdge >= pad) calloutSide = -1;
        } else if (leftEdge < pad || rightEdge <= OUT_W - pad - slack) {
            calloutSide = 1;
        }
        return calloutSide;
    }

    function boxAnchor(ax, ay) {
        const side = resolveCalloutSide(ax);
        const dist = lineLength * BOX_DISTANCE_FACTOR;
        return {
            bx: ax + side * dist * COS45,
            by: ay - dist * SIN45,
            side,
        };
    }

    function lineUnit(ax, ay, bx, by) {
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.hypot(dx, dy) || 1;
        return { ux: dx / len, uy: dy / len, len };
    }

    /** Extend connector past the box anchor so the line reads as going behind the panel. */
    function connectorEnd(ax, ay, bx, by) {
        const { ux, uy } = lineUnit(ax, ay, bx, by);
        let extend = 40;
        if (cardEl) {
            const panel = cardEl.querySelector('.vg-kri-leader-panel');
            const w = (panel || cardEl).offsetWidth || cardEl.offsetWidth || 180;
            const h = cardEl.offsetHeight || 100;
            extend = Math.max(32, Math.min(w * 0.45, h * 0.55, 80));
        }
        return {
            ex: bx + ux * extend,
            ey: by + uy * extend,
        };
    }

    function connectorPoints(ax, ay, bx, by) {
        const { ux, uy } = lineUnit(ax, ay, bx, by);
        const px = -uy;
        const py = ux;
        const { ex, ey } = connectorEnd(ax, ay, bx, by);
        return [
            [ax + px * W_THIN, ay + py * W_THIN],
            [ax - px * W_THIN, ay - py * W_THIN],
            [ex - px * W_THICK, ey - py * W_THICK],
            [ex + px * W_THICK, ey + py * W_THICK],
        ]
            .map((pt) => pt.join(','))
            .join(' ');
    }

    function positionCard(bx, by, side) {
        if (!cardWrap) return;
        cardWrap.style.left = `${bx}px`;
        cardWrap.style.top = `${by}px`;
        cardWrap.style.transform = side < 0
            ? 'translate(-100%, -100%)'
            : 'translate(0, -100%)';
    }

    function applyAnchor(ax, ay) {
        if (!connector) return;
        const { bx, by, side } = boxAnchor(ax, ay);
        connector.setAttribute('points', connectorPoints(ax, ay, bx, by));
        positionCard(bx, by, side);
        lastAnchor = { ax, ay, bx, by, side };
    }

    let cardUnnamed = false;

    function boatByKey(boats, key, value) {
        const n = Number(value);
        if (!Number.isFinite(n)) return null;
        return boats.find((boat) => Number(boat?.[key]) === n) || null;
    }

    function nearestBoat(boats, data) {
        const lx = Number(data?.x);
        const ly = Number(data?.y);
        if (!Number.isFinite(lx) || !Number.isFinite(ly)) return null;
        let best = null;
        let bestDist = Infinity;
        for (const boat of boats) {
            const dist = Math.abs(Number(boat.x) - lx) + Math.abs(Number(boat.y) - ly);
            if (dist < bestDist) {
                bestDist = dist;
                best = boat;
            }
        }
        return best;
    }

    /** Manual CV leader: the lane, slot, or track the analysis window selected. */
    function selectedLeader(data, boats) {
        if (Number(data?.auto) === 1) return null;
        if (!Number.isFinite(Number(data?.leader_slot)) &&
            !Number.isFinite(Number(data?.leader_lane)) &&
            !Number.isFinite(Number(data?.leader_track)) &&
            !Number.isFinite(Number(data?.x))) {
            return null;
        }
        return (
            boatByKey(boats, 'slot', data?.leader_slot) ||
            boatByKey(boats, 'track_id', data?.leader_track) ||
            boatByKey(boats, 'drawLane', data?.leader_lane) ||
            boatByKey(boats, 'lane', data?.leader_lane) ||
            nearestBoat(boats, data)
        );
    }

    function withCrew(boat) {
        if (!boat || (boat.named && boat.drawLane)) return boat;
        const lane = Number(boat?.lane ?? boat?.drawLane);
        const draw = global.AltitudeHdCvBoatMap?.drawForLane?.(
            lane,
            activeRace,
            global.VmixGraphics?.getLookup?.() || null,
        );
        if (!draw) return boat;
        return {
            ...boat,
            drawLane: draw.lane,
            named: true,
            label: draw.label,
            shortLabel: draw.shortLabel,
            logoUrl: draw.logoUrl,
        };
    }

    /** Follow the selected CV crew, or the front boat by screen x when none is selected. */
    function leaderAnchor(data) {
        const broadcast = global.AltitudeHdCvBroadcast;
        const map = global.AltitudeHdCvBoatMap;
        if (!map?.frontBoat) return null;
        const boats = Array.isArray(data?.boats) ? data.boats : [];
        if (!boats.length) return null;
        const live = global.VmixGraphics?.findRace?.(global.VmixGraphics?.getRaceParam?.());
        if (live && live.race !== activeRace?.race) {
            activeRace = live;
            if (!cardUnnamed && activeLane) mountCard(activeRace, activeLane);
        }
        broadcast?.noteBoats?.(data);
        const lookup = global.VmixGraphics?.getLookup?.() || null;
        const laneMap = broadcast?.getLaneMap?.() || [];
        const enriched = map.enrichCvBoats
            ? map.enrichCvBoats(data, activeRace, lookup, { mode: 'leader', laneMap })
            : boats;
        const front = withCrew(selectedLeader(data, enriched)) || map.frontBoat(data, activeRace, lookup, {
            mode: 'leader',
            laneMap,
        });
        if (!front) return null;
        if (front.named && front.drawLane) {
            if (cardUnnamed || activeLane !== front.drawLane) {
                cardUnnamed = false;
                activeLane = front.drawLane;
                mountCard(activeRace, activeLane);
            }
        } else if (!cardUnnamed) {
            cardUnnamed = true;
            mountUnnamed();
        }
        return placementPoint(data, front);
    }

    function mountUnnamed() {
        if (!cardWrap) return;
        const build = global.VmixGraphics?.buildKriLeaderCard;
        if (!build) return;
        cardWrap.replaceChildren();
        cardEl = build(activeRace, null, { unnamed: true });
        if (cardEl) cardWrap.appendChild(cardEl);
    }

    const LS_CV_URL = 'altitudeHdCvServerUrl_v1';
    const DEFAULT_CV = 'http://127.0.0.1:8790';

    function cvOrigin() {
        const fromUrl = (params().get('cvLaptop') || params().get('laptop') || '').replace(/\/+$/, '');
        if (fromUrl) return fromUrl;
        try {
            const stored = localStorage.getItem(LS_CV_URL);
            if (stored) return stored.replace(/\/+$/, '');
        } catch {
            /* the local CV laptop is the default */
        }
        return DEFAULT_CV;
    }

    function framePoint(snap, x, y) {
        const fw = Math.max(1, Number(snap?.frame_w) || Number(snap?.refW) || OUT_W);
        const fh = Math.max(1, Number(snap?.frame_h) || Number(snap?.refH) || OUT_H);
        if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return null;
        return { left: (Number(x) / fw) * OUT_W, top: (Number(y) / fh) * OUT_H };
    }

    /** The named leader's start lane, or the furthest start lane when that lane is missing. */
    function startBlockAnchor(snap) {
        const blocks = Array.isArray(snap?.start_blocks) ? snap.start_blocks : [];
        if (!blocks.length) return null;
        const match = blocks.find((block) => Number(block.lane) === Number(activeLane));
        const block = match || blocks.reduce((best, item) => (
            Number(item.x) > Number(best.x) ? item : best
        ));
        return framePoint(snap, block.x, block.y);
    }

    async function laptopSnapshot() {
        try {
            const res = await fetch(`${cvOrigin()}/api/race`, { cache: 'no-store' });
            if (!res.ok) return null;
            return res.json();
        } catch {
            return null;
        }
    }

    const NORTH_PX = 50;

    /**
     * (mapped center x, mapped box-top y − 50) in 1920×1080 page pixels.
     * Venue offset is not applied. A boat with no box sits 50 px above its center.
     */
    function placementPoint(data, boat) {
        const cv = global.AltitudeHdCvOverlay;
        if (!cv?.mapPoint) return null;
        const refW = Number(data?.refW) || Number(data?.frame_w) || DEFAULT_REF_W;
        const refH = Number(data?.refH) || Number(data?.frame_h) || DEFAULT_REF_H;
        const cx = Number(boat?.x ?? data?.x);
        const cy = Number(boat?.y ?? data?.y);
        if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
        const zero = { x: 0, y: 0 };
        const center = cv.mapPoint(cx, cy, refW, refH, zero);
        const x1 = Number(boat?.x1);
        const y1 = Number(boat?.y1);
        const x2 = Number(boat?.x2);
        const y2 = Number(boat?.y2);
        if (![x1, y1, x2, y2].every((n) => Number.isFinite(n))) {
            return { left: center.left, top: center.top - NORTH_PX };
        }
        const topEdge = cv.mapPoint(cx, Math.min(y1, y2), refW, refH, zero);
        return { left: center.left, top: topEdge.top - NORTH_PX };
    }

    function applyLiveAnchor(anchor) {
        if (!root || !anchor) return false;
        staleTicks = 0;
        root.classList.remove('kri-cv-leader--stale');
        setTargetAnchor(anchor.left, anchor.top);
        return true;
    }

    function markQuiet() {
        staleTicks += 1;
        if (root && staleTicks >= 3) root.classList.add('kri-cv-leader--stale');
    }

    async function tick() {
        if (!root || !global.AltitudeHdCvOverlay?.fetchPosition) return;
        try {
            const data = await global.AltitudeHdCvOverlay.fetchPosition();
            if (!root) return;
            const boats = Array.isArray(data?.boats) ? data.boats : [];
            if (data && !data.stale && (boats.length || Number.isFinite(Number(data.x)))) {
                const anchor = leaderAnchor(data) || placementPoint(data, data);
                if (applyLiveAnchor(anchor)) return;
            }
            const race = await laptopSnapshot();
            const raceBoats = Array.isArray(race?.boats) ? race.boats : [];
            if (race && raceBoats.length) {
                if (applyLiveAnchor(leaderAnchor(race) || startBlockAnchor(race))) return;
            }
            if (applyLiveAnchor(startBlockAnchor(race))) return;
            markQuiet();
        } catch {
            markQuiet();
        }
    }

    function startPoll() {
        clearPoll();
        tick();
        pollTimer = setInterval(tick, pollMs());
    }

    async function show(opts = {}) {
        ensureRoot(document.querySelector('.vg-stage'));
        if (!root) return;

        if (global.AltitudeHdCvOverlay?.ensureStreamId) {
            await global.AltitudeHdCvOverlay.ensureStreamId();
        }

        if (!root) return;

        activeRace = opts.race || null;
        activeLane = opts.lane ?? activeLane;
        mountCard(activeRace, activeLane);

        root.classList.remove(
            'kri-cv-leader--outro',
            'kri-cv-leader--hold',
            'kri-cv-leader--stale',
        );
        root.classList.add('kri-cv-leader--intro');
        void root.offsetWidth;
        root.classList.add('kri-cv-leader--visible');

        if (lastAnchor) {
            setTargetAnchor(lastAnchor.ax, lastAnchor.ay);
        } else {
            setTargetAnchor(OUT_W * 0.35, OUT_H * 0.55);
        }

        startPoll();
        await wait(INTRO_MS);
        if (!root) return;
        root.classList.remove('kri-cv-leader--intro');
        root.classList.add('kri-cv-leader--hold');
    }

    async function hide() {
        clearPoll();
        if (!root) return;
        root.classList.remove('kri-cv-leader--hold', 'kri-cv-leader--intro');
        root.classList.add('kri-cv-leader--outro');
        await wait(OUTRO_MS);
        destroy();
    }

    function destroy() {
        clearPoll();
        stopSmoothLoop();
        if (root) {
            root.classList.remove(
                'kri-cv-leader--visible',
                'kri-cv-leader--intro',
                'kri-cv-leader--hold',
                'kri-cv-leader--outro',
                'kri-cv-leader--stale',
            );
        }
    }

    function remove() {
        clearPoll();
        stopSmoothLoop();
        resetSmooth();
        lastAnchor = null;
        calloutSide = 1;
        activeRace = null;
        cardEl = null;
        if (root) {
            root.remove();
            root = null;
            svg = null;
            connector = null;
            cardWrap = null;
        }
    }

    function setLane(lane) {
        activeLane = lane;
        if (!activeRace || !root) return;
        mountCard(activeRace, activeLane);
        if (lastAnchor) setTargetAnchor(lastAnchor.ax, lastAnchor.ay);
    }

    global.KriVmixCvLeader = {
        INTRO_MS,
        OUTRO_MS,
        FADE_MS,
        STAGGER_MS,
        show,
        hide,
        destroy,
        remove,
        setLane,
    };
})(typeof window !== 'undefined' ? window : globalThis);
