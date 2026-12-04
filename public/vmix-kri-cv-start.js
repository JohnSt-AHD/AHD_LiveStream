/**
 * KRI CV start (i). The KRI crew card is centred on the lane and turned along it.
 */
(function (global) {
    const INTRO_MS = 2500;
    const OUTRO_MS = 2500;
    const OUT_W = 1920;
    const OUT_H = 1080;
    const LS_CV_URL = 'altitudeHdCvServerUrl_v1';
    const DEFAULT_CV = 'http://127.0.0.1:8790';

    let root = null;
    let pollTimer = null;
    let activeRace = null;
    let cards = new Map();
    /** Occupied lane numbers from the live scratch list. Null means nobody is scratched. */
    let occupiedLanes = null;
    let scratchKnown = false;
    let lastSnap = null;

    function params() {
        return new URLSearchParams(location.search);
    }

    function pollMs() {
        const n = parseInt(params().get('poll') || '200', 10);
        return Number.isFinite(n) ? Math.max(100, Math.min(n, 2000)) : 200;
    }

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

    function clearPoll() {
        if (pollTimer != null) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
    }

    function wait(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function ensureRoot() {
        if (root) return root;
        const host = document.querySelector('.vg-stage');
        if (!host) return null;
        root = document.createElement('div');
        root.id = 'kriCvStartRoot';
        root.className = 'kri-cv-start';
        root.setAttribute('aria-label', 'CV start');
        host.appendChild(root);
        return root;
    }

    function overlayPoint(block, snap) {
        const fw = Math.max(1, Number(snap?.frame_w) || 1920);
        const fh = Math.max(1, Number(snap?.frame_h) || 1080);
        const x = Number(block?.x);
        const y = Number(block?.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        return {
            lane: Number(block.lane) || Number(block.slot) || 0,
            ax: (x / fw) * OUT_W,
            ay: (y / fh) * OUT_H,
            angle: Number(block.angle),
        };
    }

    function laneNumbers(raw) {
        if (!Array.isArray(raw)) return [];
        const out = [];
        for (const item of raw) {
            if (typeof item === 'boolean' || item == null || typeof item === 'object') continue;
            const n = typeof item === 'number' ? item : Number(String(item).trim());
            if (!Number.isInteger(n) || n < 1) continue;
            out.push(n);
        }
        return out;
    }

    function noteScratchList(raw, configMode) {
        // A stale flush blanks cv_mode and the scratch list together. An empty
        // list is "nobody scratched", never "scratch every lane". Ignore that
        // flush so it cannot wipe tickets that are already up.
        if (scratchKnown && !String(configMode || '').trim()) return;
        const nums = laneNumbers(raw);
        occupiedLanes = nums.length ? new Set(nums) : null;
        scratchKnown = true;
    }

    function laneScratched(lane) {
        if (!scratchKnown || !occupiedLanes) return false;
        return !occupiedLanes.has(lane);
    }

    function placeCard(card, ax, ay, angle) {
        const deg = Number.isFinite(angle) ? angle : -90;
        const h = card.wrap.offsetHeight || 68;
        card.wrap.style.left = `${ax}px`;
        card.wrap.style.top = `${ay - h / 2}px`;
        card.wrap.style.transformOrigin = 'left center';
        card.wrap.style.transform = `rotate(${deg}deg)`;
    }

    /** Room for the tag. A horizontal tag grows to the right; a turned tag is a narrow column. */
    function snapOnScreen(snap) {
        const blocks = Array.isArray(snap?.start_blocks) ? snap.start_blocks : [];
        return blocks.some((block) => pointOnScreen(overlayPoint(block, snap)));
    }

    function pointOnScreen(pt) {
        if (!pt) return false;
        const ang = Math.abs(Number(pt.angle));
        const growsRight = !Number.isFinite(ang) || ang < 45 || ang > 135;
        const maxX = growsRight ? OUT_W - 160 : OUT_W - 36;
        return pt.ax >= 12 && pt.ax <= maxX && pt.ay >= 16 && pt.ay <= OUT_H - 16;
    }

    function syncCards(snap) {
        if (!root) return;
        const liveRace = global.VmixGraphics?.findRace?.(global.VmixGraphics?.getRaceParam?.());
        if (liveRace && liveRace.race !== activeRace?.race) {
            activeRace = liveRace;
            cards.forEach((card) => card.wrap.remove());
            cards = new Map();
        }
        if (!scratchKnown) return;
        const blocks = Array.isArray(snap?.start_blocks) ? snap.start_blocks : [];
        blocks.forEach((block) => {
            const pt = overlayPoint(block, snap);
            if (!pt || pt.lane < 1) return;
            // A finger can still sit on a scratched daysheet lane. That crew has no ticket.
            if (laneScratched(pt.lane)) return;
            // The restored start job often piles every lane on the right edge.
            // That frame must not pull tickets that are already on screen off it.
            if (!pointOnScreen(pt)) return;
            let card = cards.get(pt.lane);
            if (!card) {
                const wrap = document.createElement('div');
                wrap.className = 'kri-cv-start__card-wrap';
                const built = global.VmixGraphics?.buildKriStartCard?.(activeRace, pt.lane);
                if (built) wrap.appendChild(built);
                root.appendChild(wrap);
                card = { wrap };
                cards.set(pt.lane, card);
            }
            placeCard(card, pt.ax, pt.ay, pt.angle);
        });
        cards.forEach((card, lane) => {
            if (!laneScratched(lane)) return;
            card.wrap.remove();
            cards.delete(lane);
        });
    }

    async function tick() {
        if (!root) return;
        const origin = cvOrigin();
        try {
            const [raceRes, cfgRes] = await Promise.all([
                fetch(`${origin}/api/race`, { cache: 'no-store' }),
                fetch(`${origin}/api/config`, { cache: 'no-store' }),
            ]);
            if (!root) return;
            let cfg = null;
            let data = null;
            if (cfgRes.ok) cfg = await cfgRes.json();
            if (raceRes.ok) data = await raceRes.json();
            if (!root) return;
            const raceMode = String(data?.cv_mode || '');
            // Stay on screen until the fade-out key. A cleared cv_mode, or a
            // restored start job whose blocks sit off the frame, must not
            // replace the row that is already up.
            if (cfg && raceMode === 'start') noteScratchList(cfg?.cloud?.lane_map, cfg?.cloud?.cv_mode);
            if (raceMode === 'start' && snapOnScreen(data)) lastSnap = data;
            if (!root || !lastSnap || !scratchKnown) return;
            syncCards(lastSnap);
        } catch {
            /* CV laptop offline: keep the last lanes */
        }
    }

    function startPoll() {
        clearPoll();
        tick();
        pollTimer = setInterval(tick, pollMs());
    }

    async function show(opts = {}) {
        ensureRoot();
        if (!root) return;
        activeRace = opts.race || null;
        occupiedLanes = null;
        scratchKnown = false;
        lastSnap = null;
        cards.forEach((card) => {
            card.wrap.remove();
        });
        cards = new Map();
        root.classList.remove('kri-cv-start--outro', 'kri-cv-start--hold');
        root.classList.add('kri-cv-start--intro');
        void root.offsetWidth;
        root.classList.add('kri-cv-start--visible');
        startPoll();
        await wait(INTRO_MS);
        if (!root) return;
        root.classList.remove('kri-cv-start--intro');
        root.classList.add('kri-cv-start--hold');
    }

    async function hide() {
        clearPoll();
        if (!root) return;
        root.classList.remove('kri-cv-start--hold', 'kri-cv-start--intro');
        root.classList.add('kri-cv-start--outro');
        await wait(OUTRO_MS);
        destroy();
    }

    function destroy() {
        clearPoll();
        if (root) {
            root.classList.remove(
                'kri-cv-start--visible',
                'kri-cv-start--intro',
                'kri-cv-start--hold',
                'kri-cv-start--outro',
            );
        }
    }

    function remove() {
        clearPoll();
        cards.forEach((card) => {
            card.wrap.remove();
        });
        cards = new Map();
        activeRace = null;
        occupiedLanes = null;
        scratchKnown = false;
        lastSnap = null;
        if (root) {
            root.remove();
            root = null;
        }
    }

    global.KriVmixCvStart = {
        INTRO_MS,
        OUTRO_MS,
        show,
        hide,
        destroy,
        remove,
    };
})(typeof window !== 'undefined' ? window : globalThis);
