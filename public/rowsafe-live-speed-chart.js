/**
 * Live speed vs time chart for RNZ RowSafe map (Coach app path-pace method).
 */
(function (global) {
    const DEVICE_COLORS = global.RnzDeviceColors?.PALETTE?.map((c) => c.fill) || [
        '#38bdf8',
        '#a78bfa',
        '#4ade80',
        '#fb923c',
        '#f472b6',
        '#facc15',
        '#2dd4bf',
        '#818cf8',
    ];
    const WINDOW_MS = 5 * 60 * 1000;
    const LIVE_CHART_DENSIFY_SEC = 0.25;
    const LIVE_SPEED_SMOOTH = { tauSec: 4, maxAccelMps2: 2.5, glitchHoldAboveMps: 1.5 };

    const coachSpeed = () => global.RowsafeCoachSpeed;

    /** @type {Map<string, { points: { t: number, speedMps: number }[] }>} */
    const buffers = new Map();
    /** @type {Map<string, number>} */
    const deviceOrder = new Map();
    /** @type {Map<string, string>} */
    const deviceLabels = new Map();
    /** @type {Map<string, string|null>} */
    const deviceAthleteIds = new Map();

    function deviceColor(deviceId) {
        const colors = global.RnzDeviceColors;
        if (colors) return colors.fill(deviceId);
        if (!deviceOrder.has(deviceId)) {
            deviceOrder.set(deviceId, deviceOrder.size);
        }
        return DEVICE_COLORS[deviceOrder.get(deviceId) % DEVICE_COLORS.length];
    }

    function prune(buf, now) {
        const cutoff = now - WINDOW_MS;
        buf.points = buf.points.filter((p) => p.t >= cutoff);
    }

    function smoothSpeedTimeSeries(points, opts = {}) {
        if (points.length <= 1) return points.map((p) => ({ ...p }));

        const tauSec = opts.tauSec ?? 12;
        const maxAccel = opts.maxAccelMps2 ?? 1.0;
        const glitchHold = opts.glitchHoldAboveMps ?? 1.5;
        const out = [{ tMs: points[0].tMs, value: points[0].value }];

        for (let i = 1; i < points.length; i++) {
            const prev = out[out.length - 1];
            const sample = points[i];
            const dtSec = Math.max(0.05, (sample.tMs - prev.tMs) / 1000);

            let target = sample.value;
            if (target < 0.3 && prev.value >= glitchHold) {
                target = prev.value * Math.exp(-dtSec / 18);
            }

            const maxDelta = maxAccel * dtSec;
            const clamped = Math.max(prev.value - maxDelta, Math.min(prev.value + maxDelta, target));
            const alpha = 1 - Math.exp(-dtSec / tauSec);
            const value = prev.value + alpha * (clamped - prev.value);
            out.push({ tMs: sample.tMs, value: Math.max(0, value) });
        }

        return out;
    }

    function densifyTimeSeries(points, stepSec = 0.25) {
        if (points.length <= 1) return points.map((p) => ({ ...p }));

        const stepMs = Math.max(50, stepSec * 1000);
        const out = [{ ...points[0] }];

        for (let i = 0; i < points.length - 1; i++) {
            const a = points[i];
            const b = points[i + 1];
            const span = b.tMs - a.tMs;
            if (span <= 0) continue;

            for (let tMs = a.tMs + stepMs; tMs < b.tMs; tMs += stepMs) {
                const f = (tMs - a.tMs) / span;
                out.push({ tMs, value: a.value + f * (b.value - a.value) });
            }
            out.push({ ...b });
        }

        return out;
    }

    function paceTicks(minMps, maxMps, plotH) {
        const fastSec = 500 / Math.max(maxMps, 0.3);
        const slowSec = 500 / Math.max(minMps, 0.3);
        const span = Math.max(1, slowSec - fastSec);
        const room = Math.max(1, (plotH || 80) / 22);
        let step = 30;
        for (const candidate of [5, 10, 15, 20, 30]) {
            if (span / candidate <= room) {
                step = candidate;
                break;
            }
        }
        const start = Math.ceil(fastSec / step) * step;
        const ticks = [];
        for (let sec = start; sec <= slowSec + 0.01; sec += step) {
            const whole = Math.round(sec);
            const m = Math.floor(whole / 60);
            const s = whole % 60;
            ticks.push({
                mps: 500 / whole,
                label: `${m}:${String(s).padStart(2, '0')}`,
            });
        }
        return ticks;
    }

    function niceTicks(min, max, count) {
        if (max <= min) return [min];
        const span = max - min;
        const step = 10 ** Math.floor(Math.log10(span / count));
        const err = span / step / count;
        let tickStep = step;
        if (err >= 7.5) tickStep = step * 10;
        else if (err >= 3.5) tickStep = step * 5;
        else if (err >= 1.5) tickStep = step * 2;
        const start = Math.ceil(min / tickStep) * tickStep;
        const ticks = [];
        for (let v = start; v <= max + tickStep * 0.01; v += tickStep) ticks.push(v);
        return ticks.length ? ticks : [min, max];
    }

    function liveSpeedVsTimeSeries(activeDeviceIds) {
        const CS = coachSpeed();
        return activeDeviceIds
            .filter((id) => (buffers.get(id)?.points.length ?? 0) >= 2)
            .map((id) => {
                const pts = buffers.get(id).points;
                const t0 = pts[0].t;
                const smoothed = densifyTimeSeries(
                    smoothSpeedTimeSeries(
                        pts.map((p) => ({ tMs: p.t, value: p.speedMps })),
                        LIVE_SPEED_SMOOTH,
                    ),
                    LIVE_CHART_DENSIFY_SEC,
                );
                const label = deviceLabels.get(id) || id;
                const athleteId = deviceAthleteIds.get(id) ?? null;
                const latestMps = pts.length ? pts[pts.length - 1].speedMps : null;
                return {
                    id,
                    label,
                    athleteId,
                    latestToken:
                        CS && latestMps != null
                            ? CS.formatSpeedToken(latestMps, label, athleteId)
                            : null,
                    color: deviceColor(id),
                    points: smoothed.map((p) => ({
                        x: (p.tMs - t0) / 1000,
                        y: p.value,
                    })),
                };
            });
    }

    const LS_MODE = 'rnz_live_chart_mode';
    const MOVING_MIN_MPS = 1.2;
    const SANITY_MAX_MPS = 7.5;
    let chartMode = 'speed';
    try {
        const saved = global.localStorage?.getItem(LS_MODE);
        if (saved === 'speed' || saved === 'prognostic') chartMode = saved;
    } catch {
        /* ignore */
    }

    function displayY(speedMps, label, athleteId) {
        if (chartMode !== 'prognostic') return speedMps;
        const RS = global.RowingSpeed;
        if (!RS) return null;
        const boat = RS.parseBoatClass(label, athleteId);
        return RS.prognosticPercent(speedMps, boat);
    }

    function formatTick(value, span) {
        if (chartMode === 'prognostic') {
            const digits = span < 12 ? 1 : 0;
            return `${value.toFixed(digits)}%`;
        }
        const RS = global.RowingSpeed;
        if (!RS || value < 0.25) return '—';
        return RS.formatSplit500m(value).replace(/\.0$/, '');
    }

    function syncModeButtons() {
        const doc = global.document;
        if (!doc) return;
        doc.querySelectorAll('[data-live-chart-mode]').forEach((btn) => {
            const on = btn.getAttribute('data-live-chart-mode') === chartMode;
            btn.classList.toggle('is-active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        const canvas = doc.getElementById('rnzLiveSpeedChart');
        if (canvas) {
            canvas.setAttribute(
                'aria-label',
                chartMode === 'prognostic'
                    ? 'Prognostic versus time for active boats'
                    : 'Pace versus time for active boats',
            );
        }
    }

    function drawMultiSeriesChart(canvas, series) {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(global.devicePixelRatio || 1, 2);
        const cssW = canvas.clientWidth || 320;
        const cssH = canvas.clientHeight || 160;
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const expanded = !!global.document.body?.classList.contains('rnz-chart-fullscreen');
        const w = cssW;
        const h = cssH;
        const padL = expanded ? 72 : 58;
        const padR = expanded ? 16 : 10;
        const padT = 10;
        const padB = expanded ? 48 : 36;
        const tickSize = expanded ? 13 : 11;
        const legendSize = expanded ? 14 : 11;
        const lineW = expanded ? 3 : 2.25;
        const plotW = Math.max(1, w - padL - padR);
        const plotH = Math.max(1, h - padT - padB);

        ctx.clearRect(0, 0, w, h);
        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0, '#0f172a');
        bg.addColorStop(1, '#1e293b');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        const plotted = [];
        for (const s of series) {
            const points = [];
            for (const p of s.points) {
                const y = displayY(p.y, s.label, s.athleteId);
                if (y == null || !Number.isFinite(y)) continue;
                points.push({ x: p.x, y, speedMps: p.y });
            }
            if (points.length >= 2) plotted.push({ ...s, points });
        }

        if (!plotted.length) {
            ctx.fillStyle = '#94a3b8';
            ctx.font = `${expanded ? 16 : 13}px system-ui`;
            const msg =
                chartMode === 'prognostic' && series.some((s) => s.points.length >= 2)
                    ? 'No boat class on these crews, so prognostic is unavailable.'
                    : 'Waiting for boats on the water…';
            ctx.fillText(msg, padL, padT + 28);
            return;
        }

        const xs = plotted.flatMap((s) => s.points.map((p) => p.x));
        let minX = Math.min(...xs);
        let maxX = Math.max(...xs);
        if (maxX - minX < 1e-6) maxX = minX + 1;

        let lo = Infinity;
        let hi = -Infinity;
        for (const s of plotted) {
            for (const p of s.points) {
                if (p.speedMps < MOVING_MIN_MPS || p.speedMps > SANITY_MAX_MPS) continue;
                if (p.y < lo) lo = p.y;
                if (p.y > hi) hi = p.y;
            }
        }
        const minWindow = chartMode === 'prognostic' ? 8 : 0.4;
        const minPad = chartMode === 'prognostic' ? 1.5 : 0.08;
        let minY = chartMode === 'prognostic' ? 40 : 0;
        let maxY = chartMode === 'prognostic' ? 110 : 6;
        if (Number.isFinite(lo) && Number.isFinite(hi)) {
            const padY = Math.max(minPad, (hi - lo) * 0.22);
            minY = lo - padY;
            maxY = hi + padY;
            if (maxY - minY < minWindow) {
                const mid = (lo + hi) / 2;
                minY = mid - minWindow / 2;
                maxY = mid + minWindow / 2;
            }
            if (chartMode !== 'prognostic') minY = Math.max(0, minY);
        }
        if (maxY - minY < 1e-6) maxY = minY + 1;

        const sx = (x) => padL + ((x - minX) / (maxX - minX)) * plotW;
        const sy = (y) => padT + plotH - ((y - minY) / (maxY - minY)) * plotH;
        const span = maxY - minY;

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1;
        ctx.font = `${tickSize}px system-ui`;
        ctx.fillStyle = '#cbd5e1';
        ctx.textAlign = 'right';
        const yTicks = chartMode === 'prognostic' ? niceTicks(minY, maxY, 4) : paceTicks(minY, maxY, plotH);
        let lastPy = -999;
        for (const tick of yTicks) {
            const ty = typeof tick === 'number' ? tick : tick.mps;
            const label = typeof tick === 'number' ? formatTick(ty, span) : tick.label;
            const py = sy(ty);
            if (py < padT + 8 || py > padT + plotH - 4) continue;
            if (Math.abs(py - lastPy) < 16) continue;
            lastPy = py;
            ctx.beginPath();
            ctx.moveTo(padL, py);
            ctx.lineTo(padL + plotW, py);
            ctx.stroke();
            ctx.fillText(label, padL - 6, py + 4);
        }
        ctx.textAlign = 'center';
        ctx.fillStyle = '#94a3b8';
        for (const tx of niceTicks(minX, maxX, expanded ? 6 : 4)) {
            const px = sx(tx);
            ctx.beginPath();
            ctx.moveTo(px, padT);
            ctx.lineTo(px, padT + plotH);
            ctx.stroke();
            ctx.fillText(`${Math.round(tx)}s`, px, padT + plotH + 14);
        }

        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, padT, plotW, plotH);
        ctx.clip();
        for (const s of plotted) {
            ctx.beginPath();
            s.points.forEach((p, i) => {
                const px = sx(p.x);
                const py = sy(p.y);
                if (i === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            });
            ctx.strokeStyle = s.color;
            ctx.lineWidth = lineW;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.stroke();
        }
        ctx.restore();

        let lx = padL;
        const ly = h - 8;
        ctx.textAlign = 'left';
        ctx.font = `${legendSize}px system-ui`;
        const RS = global.RowingSpeed;
        for (const s of plotted) {
            const last = s.points[s.points.length - 1];
            let caption = s.label;
            if (RS && last) {
                if (chartMode === 'prognostic') {
                    const pct = displayY(last.speedMps, s.label, s.athleteId);
                    if (pct != null) caption = `${s.label}  ${pct.toFixed(0)}%`;
                } else {
                    const split = RS.formatSplit500m(last.speedMps);
                    if (split !== '—') caption = `${s.label}  ${split}`;
                }
            }
            const swatch = expanded ? 12 : 10;
            const width = swatch + 6 + ctx.measureText(caption).width + 16;
            if (lx > padL && lx + width > w - 4) break;
            ctx.fillStyle = s.color;
            ctx.fillRect(lx, ly - swatch + 2, swatch, swatch);
            ctx.fillStyle = '#e2e8f0';
            ctx.fillText(caption, lx + swatch + 6, ly);
            lx += width;
        }
    }

    /**
     * @param {{ deviceId: string, deviceName?: string, athleteId?: string|null, position?: object, speed?: number, fixTime?: string|number }[]} samples
     */
    function recordSamples(samples) {
        const now = Date.now();
        const seen = new Set();
        const CS = coachSpeed();

        for (const sample of samples || []) {
            const deviceId = sample.deviceId != null ? String(sample.deviceId) : '';
            if (!deviceId) continue;
            seen.add(deviceId);
            if (sample.deviceName) deviceLabels.set(deviceId, String(sample.deviceName));
            if (sample.athleteId !== undefined) {
                deviceAthleteIds.set(deviceId, sample.athleteId ? String(sample.athleteId) : null);
            }

            const pos = sample.position || sample;
            const speed = CS ? CS.resolveCoachSpeedMps(pos) : sample.speed;
            if (speed == null) continue;

            const fixMs = sample.fixTime ? new Date(sample.fixTime).getTime() : NaN;
            const t = Number.isFinite(fixMs) ? fixMs : now;

            let buf = buffers.get(deviceId);
            if (!buf) {
                buf = { points: [] };
                buffers.set(deviceId, buf);
                deviceColor(deviceId);
            }

            const prev = buf.points[buf.points.length - 1];
            if (prev && Math.abs(t - prev.t) < 80) {
                prev.speedMps = speed;
                prune(buf, now);
                continue;
            }

            buf.points.push({ t, speedMps: speed });
            prune(buf, now);
        }

        for (const id of buffers.keys()) {
            if (!seen.has(id)) {
                const buf = buffers.get(id);
                prune(buf, now);
                if (!buf.points.length) buffers.delete(id);
            }
        }
    }

    /** @param {string[]} activeDeviceIds */
    function draw(activeDeviceIds) {
        const canvas = global.document.getElementById('rnzLiveSpeedChart');
        if (!canvas) return;
        syncModeButtons();
        const series = liveSpeedVsTimeSeries(activeDeviceIds || []);
        drawMultiSeriesChart(canvas, series);
    }

    function bindModeButtons() {
        const doc = global.document;
        if (!doc) return;
        doc.querySelectorAll('[data-live-chart-mode]').forEach((btn) => {
            if (btn.dataset.bound === '1') return;
            btn.dataset.bound = '1';
            btn.addEventListener('click', () => {
                const next = btn.getAttribute('data-live-chart-mode');
                if (next !== 'speed' && next !== 'prognostic') return;
                chartMode = next;
                try {
                    global.localStorage?.setItem(LS_MODE, chartMode);
                } catch {
                    /* ignore */
                }
                draw([...buffers.keys()]);
            });
        });
        syncModeButtons();
    }

    bindModeButtons();

    global.RowsafeLiveSpeedChart = {
        recordSamples,
        draw,
        clear() {
            buffers.clear();
            deviceOrder.clear();
            deviceLabels.clear();
            deviceAthleteIds.clear();
        },
    };
})(typeof window !== 'undefined' ? window : globalThis);
