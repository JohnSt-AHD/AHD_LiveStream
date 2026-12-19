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

    const PROGNOSTIC_BAND_PCTS = [60, 70, 80, 90, 100];
    const CREW_DASHES = [[], [9, 5], [2, 4], [12, 4, 2, 4], [16, 6], [1, 3], [7, 3, 2, 3], [18, 5, 3, 5]];

    function paceBandFromPrognostic(pct) {
        if (pct == null || !Number.isFinite(pct)) return 'idle';
        if (pct < 60) return 'blue';
        if (pct < 70) return 'green';
        if (pct < 80) return 'yellow';
        if (pct < 90) return 'orange';
        if (pct < 100) return 'red';
        return 'purple';
    }

    function zoneColorForPrognostic(pct) {
        switch (paceBandFromPrognostic(pct)) {
            case 'green':
                return '#34d399';
            case 'yellow':
                return '#fbbf24';
            case 'orange':
                return '#f97316';
            case 'red':
                return '#ef4444';
            case 'purple':
                return '#c084fc';
            default:
                return '#00e5ff';
        }
    }

    function parseHexColor(hex) {
        const h = String(hex || '').replace('#', '');
        const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
        return {
            r: parseInt(full.slice(0, 2), 16) || 0,
            g: parseInt(full.slice(2, 4), 16) || 0,
            b: parseInt(full.slice(4, 6), 16) || 0,
        };
    }

    function prognosticWash(hex, alpha) {
        const { r, g, b } = parseHexColor(hex);
        const rn = r / 255;
        const gn = g / 255;
        const bn = b / 255;
        const max = Math.max(rn, gn, bn);
        const min = Math.min(rn, gn, bn);
        const d = max - min;
        let hue = 0;
        if (d !== 0) {
            if (max === rn) hue = ((gn - bn) / d) % 6;
            else if (max === gn) hue = (bn - rn) / d + 2;
            else hue = (rn - gn) / d + 4;
            hue *= 60;
            if (hue < 0) hue += 360;
        }
        return `hsla(${hue.toFixed(1)}, 88%, 34%, ${alpha})`;
    }

    function boatClassForSeries(series) {
        const RS = global.RowingSpeed;
        if (!RS) return null;
        return RS.parseBoatClass(series.label, series.athleteId);
    }

    function speedMpsForPrognostic(pct, boatClass) {
        const RS = global.RowingSpeed;
        const refSec = RS?.reference2kSec?.(boatClass);
        if (refSec == null || !Number.isFinite(pct) || pct <= 0) return null;
        return (20 * pct) / refSec;
    }

    function zoneBandsForBoat(boatClass) {
        if (!boatClass) return [];
        return PROGNOSTIC_BAND_PCTS.map((pct) => {
            const mps = speedMpsForPrognostic(pct, boatClass);
            if (mps == null) return null;
            const y = chartMode === 'prognostic' ? pct : mps;
            return { pct, y, mps };
        }).filter(Boolean);
    }

    function zoneColorAtY(y, bands) {
        if (!bands.length || !Number.isFinite(y)) return zoneColorForPrognostic(null);
        const sorted = [...bands].sort((a, b) => a.y - b.y);
        let floorPct = 0;
        for (const band of sorted) {
            if (y >= band.y) floorPct = band.pct;
            else break;
        }
        return zoneColorForPrognostic(floorPct);
    }

    function segmentPolylineByBands(points, bands) {
        if (points.length < 2) return [];
        if (!bands.length) return [{ color: '#0b1f3a', points }];
        const thresholds = [...new Set(bands.map((b) => b.y))]
            .filter((y) => Number.isFinite(y))
            .sort((a, b) => a - b);
        const path = [{ ...points[0] }];
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1];
            const b = points[i];
            if (a.y !== b.y) {
                const lo = Math.min(a.y, b.y);
                const hi = Math.max(a.y, b.y);
                const crossings = [];
                for (const ty of thresholds) {
                    if (ty <= lo || ty >= hi) continue;
                    const t = (ty - a.y) / (b.y - a.y);
                    if (t > 0 && t < 1) crossings.push({ x: a.x + t * (b.x - a.x), y: ty, speedMps: a.speedMps });
                }
                crossings.sort((p, q) => (a.y < b.y ? p.y - q.y : q.y - p.y));
                path.push(...crossings);
            }
            path.push({ ...b });
        }
        const out = [];
        let curColor = zoneColorAtY(path[0].y, bands);
        let curPts = [path[0]];
        for (let i = 1; i < path.length; i++) {
            const prev = path[i - 1];
            const next = path[i];
            const rising = next.y >= prev.y;
            const sampleY = thresholds.some((ty) => Math.abs(next.y - ty) < 1e-9)
                ? next.y + (rising ? 1e-6 : -1e-6)
                : next.y;
            const nextColor = zoneColorAtY(sampleY, bands);
            if (nextColor !== curColor) {
                curPts.push(next);
                if (curPts.length >= 2) out.push({ color: curColor, points: curPts });
                curColor = nextColor;
                curPts = [next];
            } else {
                curPts.push(next);
            }
        }
        if (curPts.length >= 2) out.push({ color: curColor, points: curPts });
        return out;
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
        const padR = expanded ? 42 : 34;
        const padT = expanded ? 28 : 22;
        const padB = expanded ? 48 : 36;
        const tickSize = expanded ? 13 : 11;
        const legendSize = expanded ? 14 : 11;
        const lineW = expanded ? 3 : 2.5;
        const plotW = Math.max(1, w - padL - padR);
        const plotH = Math.max(1, h - padT - padB);

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(11, 31, 58, 0.16)';
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
        ctx.fillStyle = '#0b1f3a';
        ctx.font = `600 ${expanded ? 14 : 12}px system-ui, sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillText(chartMode === 'prognostic' ? 'Prognostic vs time' : 'Pace vs time', padL, 16);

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
            ctx.fillStyle = '#1e3a5f';
            ctx.font = `${expanded ? 16 : 13}px system-ui`;
            const msg =
                chartMode === 'prognostic' && series.some((s) => s.points.length >= 2)
                    ? 'No boat class on these crews, so prognostic is unavailable.'
                    : 'Waiting for boats on the water…';
            ctx.fillText(msg, padL, padT + 28);
            return;
        }

        for (const s of plotted) {
            s.boatClass = boatClassForSeries(s);
            s.bands = zoneBandsForBoat(s.boatClass);
            s.dash = plotted.length > 1 ? CREW_DASHES[plotted.indexOf(s) % CREW_DASHES.length] : [];
        }
        const boatClasses = [...new Set(plotted.map((s) => s.boatClass).filter(Boolean))];
        const guideBands =
            chartMode === 'prognostic'
                ? PROGNOSTIC_BAND_PCTS.map((pct) => ({ pct, y: pct }))
                : boatClasses.length === 1
                  ? zoneBandsForBoat(boatClasses[0])
                  : [];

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
        if (guideBands.length) {
            const bandYs = guideBands.map((b) => b.y).filter((y) => Number.isFinite(y)).sort((a, b) => a - b);
            const below = [...bandYs].reverse().find((y) => y <= minY);
            const above = bandYs.find((y) => y >= maxY);
            if (below != null) minY = Math.min(minY, below);
            if (above != null) maxY = Math.max(maxY, above);
            const padY = Math.max(chartMode === 'prognostic' ? 1.5 : 0.08, (maxY - minY) * 0.06);
            minY -= padY;
            maxY += padY;
            if (chartMode !== 'prognostic') minY = Math.max(0, minY);
        }
        if (maxY - minY < 1e-6) maxY = minY + 1;

        const sx = (x) => padL + ((x - minX) / (maxX - minX)) * plotW;
        const sy = (y) => padT + plotH - ((y - minY) / (maxY - minY)) * plotH;
        const span = maxY - minY;

        ctx.strokeStyle = 'rgba(11, 31, 58, 0.12)';
        ctx.lineWidth = 1;
        ctx.font = `${tickSize}px system-ui`;
        ctx.fillStyle = '#1e3a5f';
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
        ctx.fillStyle = '#1e3a5f';
        for (const tx of niceTicks(minX, maxX, expanded ? 6 : 4)) {
            const px = sx(tx);
            ctx.beginPath();
            ctx.moveTo(px, padT);
            ctx.lineTo(px, padT + plotH);
            ctx.stroke();
            ctx.fillText(`${Math.round(tx)}s`, px, padT + plotH + 14);
        }

        for (const band of guideBands) {
            const py = sy(band.y);
            if (py < padT || py > padT + plotH) continue;
            const bandColor = zoneColorForPrognostic(band.pct);
            ctx.save();
            ctx.setLineDash([5, 4]);
            ctx.strokeStyle = prognosticWash(bandColor, 0.95);
            ctx.lineWidth = 1.75;
            ctx.beginPath();
            ctx.moveTo(padL, py);
            ctx.lineTo(padL + plotW, py);
            ctx.stroke();
            ctx.restore();
            ctx.fillStyle = prognosticWash(bandColor, 1);
            ctx.font = '600 10px system-ui, sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(`${band.pct}%`, padL + plotW + 4, py + 3);
        }

        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, padT, plotW, plotH);
        ctx.clip();
        const baselineY = padT + plotH;
        for (const s of plotted) {
            const segs = segmentPolylineByBands(s.points, s.bands);
            if (plotted.length === 1) {
                for (const seg of segs) {
                    if (seg.points.length < 2) continue;
                    ctx.beginPath();
                    seg.points.forEach((p, i) => {
                        const px = sx(p.x);
                        const py = sy(p.y);
                        if (i === 0) ctx.moveTo(px, py);
                        else ctx.lineTo(px, py);
                    });
                    const segLast = seg.points[seg.points.length - 1];
                    const segFirst = seg.points[0];
                    ctx.lineTo(sx(segLast.x), baselineY);
                    ctx.lineTo(sx(segFirst.x), baselineY);
                    ctx.closePath();
                    const top = Math.min(...seg.points.map((p) => sy(p.y)));
                    const area = ctx.createLinearGradient(0, top, 0, baselineY);
                    area.addColorStop(0, prognosticWash(seg.color, 0.78));
                    area.addColorStop(1, prognosticWash(seg.color, 0.46));
                    ctx.fillStyle = area;
                    ctx.fill();
                }
            }
            ctx.lineWidth = lineW;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.setLineDash(s.dash);
            for (const seg of segs) {
                if (seg.points.length < 2) continue;
                const segRgb = parseHexColor(seg.color);
                ctx.beginPath();
                seg.points.forEach((p, i) => {
                    const px = sx(p.x);
                    const py = sy(p.y);
                    if (i === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                });
                ctx.strokeStyle = seg.color;
                ctx.shadowColor = `rgba(${segRgb.r}, ${segRgb.g}, ${segRgb.b}, 0.45)`;
                ctx.shadowBlur = 8;
                ctx.stroke();
                ctx.shadowBlur = 0;
            }
            ctx.setLineDash([]);
            const end = s.points[s.points.length - 1];
            const endColor = zoneColorAtY(end.y, s.bands);
            ctx.beginPath();
            ctx.arc(sx(end.x), sy(end.y), 4, 0, Math.PI * 2);
            ctx.fillStyle = endColor;
            ctx.fill();
            ctx.strokeStyle = '#0b1f3a';
            ctx.lineWidth = 1.5;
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
            const swatch = expanded ? 22 : 18;
            const width = swatch + 6 + ctx.measureText(caption).width + 16;
            if (lx > padL && lx + width > w - 4) break;
            const lastColor = last ? zoneColorAtY(last.y, s.bands) : '#0b1f3a';
            ctx.strokeStyle = lastColor;
            ctx.lineWidth = 2.5;
            ctx.setLineDash(s.dash);
            ctx.beginPath();
            ctx.moveTo(lx, ly - 4);
            ctx.lineTo(lx + swatch, ly - 4);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = '#0b1f3a';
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
