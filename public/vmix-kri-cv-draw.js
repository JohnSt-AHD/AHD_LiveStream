/**

 * KRI CV crew tags (h) — the same lane ticket as the start, one per CV boat.

 * The ticket runs up the course, with a gap between the CV point and the blue plate.

 */

(function (global) {

    const INTRO_MS = 2500;

    const OUTRO_MS = 2500;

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

    const DEFAULT_BOAT_COUNT = 8;



    let root = null;

    let svg = null;

    let pollTimer = null;

    let activeRace = null;

    let raceBoatCount = DEFAULT_BOAT_COUNT;

    let instances = [];

    let lastMapSig = '';

    let leaderSlot = null;

    let rafId = null;

    let lastFrameTs = 0;

    let staleTicks = 0;



    function params() {

        return new URLSearchParams(location.search);

    }



    function pollMs() {

        const n = parseInt(params().get('poll') || '200', 10);

        return Number.isFinite(n) ? Math.max(100, Math.min(n, 2000)) : 200;

    }



    function smoothTauMs() {

        const n = parseInt(params().get('smooth') || String(SMOOTH_TAU_MS), 10);

        if (n === 0) return 0;

        return Number.isFinite(n) ? Math.max(80, Math.min(n, 1200)) : SMOOTH_TAU_MS;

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



    async function resolveRaceBoatCount() {

        const fromUrl = parseInt(params().get('raceBoats') || '', 10);

        if (Number.isFinite(fromUrl) && fromUrl >= 1) {

            return Math.min(16, fromUrl);

        }

        const cv = global.AltitudeHdCvOverlay;

        if (cv?.fetchPosition) {

            try {

                const data = await cv.fetchPosition();

                const fromPost = parseInt(data?.race_boat_count || data?.raceBoatCount || '', 10);

                if (Number.isFinite(fromPost) && fromPost >= 1) {

                    return Math.min(16, fromPost);

                }

            } catch {

                /* ignore */

            }

        }

        const api = cv?.laptopApiBase?.();

        if (api) {

            try {

                const res = await fetch(`${api}/api/config`, { cache: 'no-store' });

                if (res.ok) {

                    const cfg = await res.json();

                    const n = parseInt(cfg?.race_boat_count, 10);

                    if (Number.isFinite(n) && n >= 1) return Math.min(16, n);

                }

            } catch {

                /* ignore */

            }

        }

        return DEFAULT_BOAT_COUNT;

    }



    function resetDrawCardLayout(cardEl) {

        if (!cardEl) return;

        cardEl.style.position = 'relative';

        cardEl.style.left = '0';

        cardEl.style.top = '0';

        cardEl.style.margin = '0';

    }



    function measureLineLength(cardEl) {

        const h = cardEl?.offsetHeight || 0;

        return h > 0 ? Math.max(80, h * 2) : DEFAULT_LINE_LENGTH;

    }



    function boxAnchor(inst, ax, ay) {

        const dist = inst.lineLength * BOX_DISTANCE_FACTOR;

        return {

            bx: ax + dist * COS45,

            by: ay - dist * SIN45,

        };

    }



    function lineUnit(ax, ay, bx, by) {

        const dx = bx - ax;

        const dy = by - ay;

        const len = Math.hypot(dx, dy) || 1;

        return { ux: dx / len, uy: dy / len, len };

    }



    function connectorEnd(inst, ax, ay, bx, by) {

        const { ux, uy } = lineUnit(ax, ay, bx, by);

        let extend = 40;

        const card = inst.cardEl;

        if (card) {

            const panel = card.querySelector('.vg-kri-leader-panel');

            const w = (panel || card).offsetWidth || card.offsetWidth || 180;

            const h = card.offsetHeight || 100;

            extend = Math.max(32, Math.min(w * 0.45, h * 0.55, 80));

        }

        return {

            ex: bx + ux * extend,

            ey: by + uy * extend,

        };

    }



    function connectorPoints(inst, ax, ay, bx, by) {

        const { ux, uy } = lineUnit(ax, ay, bx, by);

        const px = -uy;

        const py = ux;

        const { ex, ey } = connectorEnd(inst, ax, ay, bx, by);

        return [

            [ax + px * W_THIN, ay + py * W_THIN],

            [ax - px * W_THIN, ay - py * W_THIN],

            [ex - px * W_THICK, ey - py * W_THICK],

            [ex + px * W_THICK, ey + py * W_THICK],

        ]

            .map((pt) => pt.join(','))

            .join(' ');

    }



    function positionCard(inst, bx, by) {

        inst.cardWrap.style.left = `${bx}px`;

        inst.cardWrap.style.top = `${by}px`;

    }



    const CV_GAP = 56;



    function applyAnchor(inst, ax, ay) {

        const h = inst.cardWrap.offsetHeight || 68;

        const deg = -90;

        const rad = (deg * Math.PI) / 180;

        const sx = ax + CV_GAP * Math.cos(rad);

        const sy = ay + CV_GAP * Math.sin(rad);

        inst.cardWrap.style.left = `${sx}px`;

        inst.cardWrap.style.top = `${sy - h / 2}px`;

        inst.cardWrap.style.transformOrigin = 'left center';

        inst.cardWrap.style.transform = `rotate(${deg}deg)`;

        inst.connector.classList.add('kri-cv-draw__connector--hidden');

    }



    function mapCvPoint(data, x, y) {

        const cv = global.AltitudeHdCvOverlay;

        if (!cv?.mapPoint) return null;

        const refW = Number(data.refW) || DEFAULT_REF_W;

        const refH = Number(data.refH) || DEFAULT_REF_H;

        const offset = data.offset || cv.venueOffset?.(data.venue) || { x: 0, y: 0 };

        return cv.mapPoint(x, y, refW, refH, offset);

    }



    function ensureRoot(stage) {

        if (root) return root;

        const host = stage || document.querySelector('.vg-stage');

        if (!host) return null;



        root = document.createElement('div');

        root.id = 'kriCvDrawRoot';

        root.className = 'kri-cv-draw';

        root.setAttribute('role', 'img');

        root.setAttribute('aria-label', 'CV draw boats');



        svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

        svg.classList.add('kri-cv-draw__svg');

        svg.setAttribute('viewBox', `0 0 ${OUT_W} ${OUT_H}`);

        svg.setAttribute('preserveAspectRatio', 'none');

        root.appendChild(svg);

        host.appendChild(root);

        return root;

    }



    function destroyInstances() {

        for (const inst of instances) {

            inst.cardWrap?.remove();

        }

        instances = [];

        if (svg) svg.replaceChildren();

    }



    function mountInstances(race, count, boatDirection) {

        destroyInstances();

        const map = global.AltitudeHdCvBoatMap;

        const lookup = global.VmixGraphics?.getLookup?.() || null;

        const build = global.VmixGraphics?.buildKriCvDrawCard;

        if (!race || !map || !build) return;



        const broadcast = global.AltitudeHdCvBroadcast;
        const mode = broadcast?.getMode?.() || '';
        const useMap = mode === 'identify' || mode === 'start' || mode === 'leader' || mode === 'timing';
        const laneMap = broadcast?.getLaneMap?.() || [];

        for (let slot = 1; slot <= count; slot++) {

            let draw = null;
            if (useMap) {
                const lane = map.resolveLane?.({ slot }, mode, laneMap);
                draw = lane ? map.drawForLane?.(lane, race, lookup) : null;
            } else {
                draw = map.mapSlotToDraw(slot, race, boatDirection, lookup);
            }

            if (!draw?.lane && !useMap) continue;



            const connector = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');

            connector.classList.add('kri-cv-draw__connector');

            connector.dataset.slot = String(slot);

            svg.appendChild(connector);



            const cardWrap = document.createElement('div');

            cardWrap.className = 'kri-cv-draw__card-wrap';

            cardWrap.dataset.slot = String(slot);



            const cardEl = draw?.lane
                ? build(race, draw.lane, { slot, isLeader: false })
                : global.VmixGraphics?.buildKriCvSlotCard?.(slot);

            if (!cardEl) continue;

            resetDrawCardLayout(cardEl);

            cardWrap.appendChild(cardEl);

            root.appendChild(cardWrap);



            const lineLength = measureLineLength(cardEl);



            instances.push({

                slot,

                drawLane: draw?.lane ?? null,

                connector,

                cardWrap,

                cardEl,

                lineLength,

                ax: 0,

                ay: 0,

                targetAx: 0,

                targetAy: 0,

                hasPos: false,

                hasSmooth: false,

            });

        }

    }



    function setLeaderGlow(slot) {

        if (leaderSlot === slot) return;

        leaderSlot = slot;

        for (const inst of instances) {

            const panel = inst.cardEl?.querySelector('.vg-kri-leader-panel');

            const badgeWrap = inst.cardEl?.querySelector('.vg-kri-leader-badges');

            if (!panel) continue;

            const isLeader = inst.slot === slot;

            panel.classList.toggle('vg-kri-cv-draw-panel--leader-glow', isLeader);

            inst.cardEl.classList.toggle('vg-kri-cv-draw-card--leader', isLeader);

            if (badgeWrap) {

                let leaderBadge = badgeWrap.querySelector('.vg-leader-badge');

                if (isLeader && !leaderBadge) {

                    leaderBadge = document.createElement('p');

                    leaderBadge.className = 'vg-leader-badge';

                    leaderBadge.textContent = 'Leader';

                    badgeWrap.insertBefore(leaderBadge, badgeWrap.firstChild);

                } else if (!isLeader && leaderBadge) {

                    leaderBadge.remove();

                }

            }

        }

    }



    function pickLeaderSlot(enriched, data) {

        if (!enriched?.length) return null;

        const lx = Number(data?.x);

        const ly = Number(data?.y);

        if (!Number.isFinite(lx) || !Number.isFinite(ly)) return null;

        let best = null;

        let bestDist = Infinity;

        for (const boat of enriched) {

            const dist = Math.abs(Number(boat.x) - lx) + Math.abs(Number(boat.y) - ly);

            if (dist < bestDist) {

                bestDist = dist;

                best = boat.slot;

            }

        }

        return best;

    }



    function smoothFrame(ts) {

        if (!root) {

            rafId = null;

            return;

        }

        if (!lastFrameTs) lastFrameTs = ts;

        const dt = Math.min(48, ts - lastFrameTs);

        lastFrameTs = ts;

        const tau = smoothTauMs();

        let moving = false;



        for (const inst of instances) {

            if (!inst.hasPos) continue;

            if (tau <= 0) {

                inst.ax = inst.targetAx;

                inst.ay = inst.targetAy;

            } else {

                const blend = 1 - Math.exp(-dt / tau);

                inst.ax += (inst.targetAx - inst.ax) * blend;

                inst.ay += (inst.targetAy - inst.ay) * blend;

                if (

                    Math.abs(inst.targetAx - inst.ax) > 0.25 ||

                    Math.abs(inst.targetAy - inst.ay) > 0.25

                ) {

                    moving = true;

                }

            }

            applyAnchor(inst, inst.ax, inst.ay);

        }



        if (moving) {

            rafId = requestAnimationFrame(smoothFrame);

        } else {

            rafId = null;

            lastFrameTs = 0;

        }

    }



    function requestSmooth() {

        if (rafId == null) {

            lastFrameTs = 0;

            rafId = requestAnimationFrame(smoothFrame);

        }

    }



    function updatePositions(data) {

        const race = activeRace || global.VmixGraphics?.findRace?.(global.VmixGraphics?.getRaceParam?.());

        const map = global.AltitudeHdCvBoatMap;

        if (!race || !map) return;



        const broadcast = global.AltitudeHdCvBroadcast;
        if (broadcast?.noteBoats) broadcast.noteBoats(data);
        const enriched = map.enrichCvBoats(data, race, global.VmixGraphics?.getLookup?.() || null, {
            mode: broadcast?.getMode?.() || '',
            laneMap: broadcast?.getLaneMap?.() || [],
        });
        const mapSig = JSON.stringify(broadcast?.getLaneMap?.() || []);
        if (mapSig !== lastMapSig) {
            lastMapSig = mapSig;
            mountInstances(activeRace, raceBoatCount, String(data?.boat_direction || 'left_to_right'));
        }

        const bySlot = {};

        for (const boat of enriched) bySlot[boat.slot] = boat;



        for (const inst of instances) {

            const boat = bySlot[inst.slot];

            if (!boat) {

                inst.hasPos = false;

                inst.connector.classList.add('kri-cv-draw__connector--hidden');

                continue;

            }

            const pt = mapCvPoint(data, boat.x, boat.y);

            if (!pt) continue;

            inst.targetAx = Math.max(0, Math.min(OUT_W, pt.left));

            inst.targetAy = Math.max(0, Math.min(OUT_H, pt.top));

            if (!inst.hasSmooth) {

                inst.ax = inst.targetAx;

                inst.ay = inst.targetAy;

                inst.hasSmooth = true;

            }

            inst.hasPos = true;

            applyAnchor(inst, inst.ax, inst.ay);

        }



        requestSmooth();

    }



    async function tick() {

        if (!root || !global.AltitudeHdCvOverlay?.fetchPosition) return;

        try {

            const data = await global.AltitudeHdCvOverlay.fetchPosition();

            if (!data || data.stale) {

                staleTicks += 1;

                if (staleTicks >= 3) root.classList.add('kri-cv-draw--stale');

                return;

            }

            staleTicks = 0;

            root.classList.remove('kri-cv-draw--stale');

            updatePositions(data);

        } catch {

            staleTicks += 1;

            if (staleTicks >= 3) root.classList.add('kri-cv-draw--stale');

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



        activeRace = opts.race || global.VmixGraphics?.findRace?.(global.VmixGraphics?.getRaceParam?.()) || null;

        raceBoatCount = opts.boatCount || (await resolveRaceBoatCount());

        const direction =

            opts.boatDirection ||

            (await global.AltitudeHdCvOverlay?.fetchPosition?.().catch(() => null))?.boat_direction ||

            'left_to_right';



        mountInstances(activeRace, raceBoatCount, direction);

        leaderSlot = null;



        root.classList.remove('kri-cv-draw--outro', 'kri-cv-draw--hold', 'kri-cv-draw--stale');

        root.classList.add('kri-cv-draw--intro');

        void root.offsetWidth;

        root.classList.add('kri-cv-draw--visible');



        for (const inst of instances) {

            const ax = OUT_W * 0.35;

            const ay = OUT_H * (0.35 + (inst.slot - 1) * 0.04);

            inst.ax = ax;

            inst.ay = ay;

            inst.targetAx = ax;

            inst.targetAy = ay;

            inst.hasPos = true;

            inst.hasSmooth = true;

            applyAnchor(inst, ax, ay);

        }



        startPoll();

        await wait(INTRO_MS);

        root.classList.remove('kri-cv-draw--intro');

        root.classList.add('kri-cv-draw--hold');

    }



    async function hide() {

        clearPoll();

        if (rafId != null) {

            cancelAnimationFrame(rafId);

            rafId = null;

        }

        if (!root) return;

        root.classList.remove('kri-cv-draw--hold', 'kri-cv-draw--intro');

        root.classList.add('kri-cv-draw--outro');

        await wait(OUTRO_MS);

        destroy();

    }



    function destroy() {

        clearPoll();

        if (rafId != null) {

            cancelAnimationFrame(rafId);

            rafId = null;

        }

        if (root) {

            root.classList.remove(

                'kri-cv-draw--visible',

                'kri-cv-draw--intro',

                'kri-cv-draw--hold',

                'kri-cv-draw--outro',

                'kri-cv-draw--stale',

            );

        }

    }



    function remove() {

        destroy();

        destroyInstances();

        leaderSlot = null;

        activeRace = null;

        if (root) {

            root.remove();

            root = null;

            svg = null;

        }

    }



    global.KriVmixCvDraw = {

        INTRO_MS,

        OUTRO_MS,

        show,

        hide,

        destroy,

        remove,

    };

})(typeof window !== 'undefined' ? window : globalThis);


