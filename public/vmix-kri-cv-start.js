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

    function placeCard(card, ax, ay, angle) {
        const deg = Number.isFinite(angle) ? angle : -90;
        const h = card.wrap.offsetHeight || 68;
        card.wrap.style.left = `${ax}px`;
        card.wrap.style.top = `${ay - h / 2}px`;
        card.wrap.style.transformOrigin = 'left center';
        card.wrap.style.transform = `rotate(${deg}deg)`;
    }

    function syncCards(snap) {
        if (!root) return;
        const blocks = Array.isArray(snap?.start_blocks) ? snap.start_blocks : [];
        const live = new Set();
        blocks.forEach((block) => {
            const pt = overlayPoint(block, snap);
            if (!pt || pt.lane < 1) return;
            live.add(pt.lane);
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
            if (live.has(lane)) return;
            card.wrap.remove();
            cards.delete(lane);
        });
    }

    async function tick() {
        if (!root) return;
        try {
            const res = await fetch(`${cvOrigin()}/api/race`, { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            if (String(data?.cv_mode || '') !== 'start') {
                syncCards({ start_blocks: [] });
                return;
            }
            syncCards(data);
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
