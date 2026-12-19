/**
 * Themed safety fleet map — /api/traccar snapshot + geofences.
 * Theme via window.SafetyMapTheme (see safety-map-themes.js).
 */
const API_BASE = '/api/traccar';
const SAFETY_THEME = window.SafetyMapTheme || window.SafetyMapThemes?.rnz || {};
function mapRefreshMs() {
    if (SAFETY_THEME.mapRefreshMs) return SAFETY_THEME.mapRefreshMs;
    return window.AltitudeHdMapRefresh?.getIntervalMs() ?? 10000;
}
function mapRefreshHiddenMs() {
    if (SAFETY_THEME.mapRefreshHiddenMs) return SAFETY_THEME.mapRefreshHiddenMs;
    return mapRefreshMs();
}
function fullSnapshotRefreshMs() {
    return SAFETY_THEME.fullSnapshotRefreshMs || 15 * 60 * 1000;
}

const STOP_SPEED_MPS = 0.5;
const STOP_MIN_MS = 30 * 60 * 1000;
const MOVE_RESET_M = 35;
const LS_STOPPED = SAFETY_THEME.lsStopped || 'rnzRowsafeStoppedOutside';

/** Recent GPS trace on map: samples expire after ~2 min; fill colour from speed. */
const LIVE_TRAIL_TTL_MS = 2 * 60 * 1000;
const LIVE_TRAIL_DEDUPE_MOVE_M = 4;
const LIVE_TRAIL_DEDUPE_MS = 8000;
const KRI_DEMO_TRAIL_TTL_MS = 60 * 1000;
const KRI_DEMO_TRAIL_DEDUPE_MS = 400;
const KRI_DEMO_TRAIL_DEDUPE_MOVE_M = 2;
const KRI_DEMO_SPEED_MIN_MPS = 3;
const KRI_DEMO_SPEED_MAX_MPS = 10;
let kriDemoSpeedRangeApplied = false;
let liveTrailLayer = null;
const deviceLiveTrails = new Map();
let mapTrailVisible = true;

/** On-water list: recent fix window and minimum speed (m/s) for “moving”. */
const ON_WATER_FIX_MAX_MIN = 30;

let devices = [];
let positions = {};
let geofences = [];
let groups = [];
let groupLookup = new Map();

let map = null;
const markersByDeviceId = new Map();
/** @type {(() => void) | null} */
let mapSmoothUnsub = null;
let mapInitialFitDone = false;
let pollTimer = null;
let lastFullSnapshotAt = 0;
let demoAnimTimer = null;
let geofenceLayer = null;
let courseOverlayLayer = null;

/** Latest boundary + stopped timer (for red alerts & map styling). */
let lastFenceParts = [];
let lastStoppedState = {};
/** Device IDs with active (unacknowledged) capsize alerts. */
let activeCapsizeDeviceIds = new Set();
/** Device IDs where a coach is on the way (still visible, not shouting). */
let respondingCapsizeDeviceIds = new Set();

function deviceColorsEnabled() {
    return Boolean(SAFETY_THEME.enableDeviceColors && window.RnzDeviceColors);
}

function syncDeviceColorRegistry() {
    if (!deviceColorsEnabled()) return;
    window.RnzDeviceColors.sync(devices.map((d) => d.id));
}

function devicePalette(deviceId) {
    if (!deviceColorsEnabled()) return null;
    return window.RnzDeviceColors.get(deviceId);
}

function mapTrailToggleEnabled() {
    return Boolean(SAFETY_THEME.enableTrailToggle && document.getElementById('rnzMapTrailBtn'));
}

function isLiveTrailVisible() {
    if (!mapTrailToggleEnabled()) return true;
    return mapTrailVisible;
}

function loadMapTrailPref() {
    if (!mapTrailToggleEnabled()) return true;
    try {
        return localStorage.getItem(SAFETY_THEME.lsMapTrail || 'rnzRowsafeMapTrail') !== '0';
    } catch {
        return true;
    }
}

function saveMapTrailPref(visible) {
    const key = SAFETY_THEME.lsMapTrail || 'rnzRowsafeMapTrail';
    try {
        localStorage.setItem(key, visible ? '1' : '0');
    } catch {
        /* ignore */
    }
}

function updateMapTrailButton() {
    const btn = document.getElementById('rnzMapTrailBtn');
    if (!btn) return;
    btn.classList.toggle('rnz-map-follow-btn--active', mapTrailVisible);
    btn.setAttribute('aria-pressed', mapTrailVisible ? 'true' : 'false');
    btn.textContent = mapTrailVisible ? 'Path dots' : 'Path dots off';
    btn.title = mapTrailVisible
        ? 'Hide recent GPS path dots on the map'
        : 'Show recent GPS path dots on the map';
}

function wireMapTrail() {
    if (!mapTrailToggleEnabled()) return;
    mapTrailVisible = loadMapTrailPref();
    updateMapTrailButton();
    const btn = document.getElementById('rnzMapTrailBtn');
    btn?.addEventListener('click', () => {
        mapTrailVisible = !mapTrailVisible;
        saveMapTrailPref(mapTrailVisible);
        updateMapTrailButton();
        if (!mapTrailVisible) deviceLiveTrails.clear();
        redrawLiveTrail();
    });
}

/** Map follow fleet (RNZ RowSafe). */
let mapFollowFleet = false;
let mapFollowOnlyId = null;
let capsizeEventMarker = null;
let mapIgnoreMoveEvents = false;
let followRotateIndex = 0;
let followRotateDeviceIds = null;
let followRotateTimer = null;
/** @type {Set<number>} Device IDs excluded from map follow rotation */
let followExcludedDeviceIds = new Set();
/** @type {Set<number>|null} Legacy inclusion list pending migration from localStorage */
let followLegacyIncludedIds = null;

const LS_FOLLOW_EXCLUDED = 'rnzRowsafeFollowExcludedDeviceIds';
const LS_FOLLOW_DEVICES_LEGACY = 'rnzRowsafeFollowDeviceIds';

function normalizeDeviceId(id) {
    if (id == null || id === '') return null;
    const n = Number(id);
    return Number.isFinite(n) ? n : String(id);
}

function deviceIdsEqual(a, b) {
    return normalizeDeviceId(a) === normalizeDeviceId(b);
}

function positionForDevice(deviceOrId) {
    const id = typeof deviceOrId === 'object' ? deviceOrId?.id : deviceOrId;
    const key = normalizeDeviceId(id);
    if (key == null) return null;
    return positions[key] ?? positions[id] ?? positions[String(id)] ?? null;
}

function loadFollowExcludedDeviceIds() {
    const excluded = new Set();
    try {
        const rawExcluded = localStorage.getItem(LS_FOLLOW_EXCLUDED);
        if (rawExcluded) {
            const arr = JSON.parse(rawExcluded);
            if (Array.isArray(arr)) {
                arr.map(normalizeDeviceId)
                    .filter((id) => id != null && id !== '')
                    .forEach((id) => excluded.add(id));
            }
            return excluded;
        }
        const rawLegacy = localStorage.getItem(LS_FOLLOW_DEVICES_LEGACY);
        if (rawLegacy && rawLegacy !== 'all') {
            const arr = JSON.parse(rawLegacy);
            if (Array.isArray(arr) && arr.length) {
                followLegacyIncludedIds = new Set(
                    arr.map(normalizeDeviceId).filter((id) => id != null && id !== ''),
                );
            }
        }
    } catch {
        /* ignore */
    }
    return excluded;
}

function saveFollowExcludedDeviceIds() {
    try {
        if (!followExcludedDeviceIds.size) {
            localStorage.removeItem(LS_FOLLOW_EXCLUDED);
        } else {
            localStorage.setItem(
                LS_FOLLOW_EXCLUDED,
                JSON.stringify([...followExcludedDeviceIds].sort((a, b) => a - b)),
            );
        }
    } catch {
        /* ignore */
    }
}

function migrateLegacyFollowSelectionIfNeeded() {
    if (!followLegacyIncludedIds) return;
    const candidateIds = getActiveFollowCandidates().map((t) => normalizeDeviceId(t.device.id));
    followExcludedDeviceIds = new Set(
        candidateIds.filter((id) => !followLegacyIncludedIds.has(id)),
    );
    followLegacyIncludedIds = null;
    try {
        localStorage.removeItem(LS_FOLLOW_DEVICES_LEGACY);
    } catch {
        /* ignore */
    }
    saveFollowExcludedDeviceIds();
}

function isDeviceFollowExcluded(deviceId) {
    const key = normalizeDeviceId(deviceId);
    if (key == null) return false;
    for (const id of followExcludedDeviceIds) {
        if (deviceIdsEqual(id, key)) return true;
    }
    return false;
}

function addFollowExcluded(deviceId) {
    const key = normalizeDeviceId(deviceId);
    if (key != null) followExcludedDeviceIds.add(key);
}

function removeFollowExcluded(deviceId) {
    const key = normalizeDeviceId(deviceId);
    if (key == null) return;
    for (const id of [...followExcludedDeviceIds]) {
        if (deviceIdsEqual(id, key)) followExcludedDeviceIds.delete(id);
    }
}

function isDeviceFollowSelected(deviceId) {
    return !isDeviceFollowExcluded(deviceId);
}

function getActiveFollowCandidates() {
    const activeMin = mapFollowActiveMinutes();
    const targets = [];
    for (const d of devices) {
        const pos = positionForDevice(d);
        if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') continue;
        if (Number.isNaN(pos.latitude) || Number.isNaN(pos.longitude)) continue;
        if (!isFixWithinMinutes(pos.fixTime, activeMin)) continue;
        targets.push({
            device: d,
            pos,
            lat: pos.latitude,
            lng: pos.longitude,
        });
    }
    targets.sort((a, b) =>
        String(a.device.name).localeCompare(String(b.device.name), undefined, { sensitivity: 'base' }),
    );
    return targets;
}

function getActiveFollowTargets() {
    const targets = getActiveFollowCandidates();
    if (mapFollowOnlyId != null) {
        return targets.filter((t) => deviceIdsEqual(t.device.id, mapFollowOnlyId));
    }
    if (!followExcludedDeviceIds.size) return targets;
    return targets.filter((t) => !isDeviceFollowExcluded(t.device.id));
}

function setOnWaterListOpen(open) {
    if (open) setCapsizeLogOpen(false);
    document.body.classList.toggle('rnz-onwater-open', open);
    const btn = document.getElementById('hubStatOnWater');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open) return;
    const list = document.getElementById('rnzOnWaterBoatsList');
    if (list && !list.childElementCount && !String(list.textContent || '').trim()) {
        list.innerHTML = '<p class="rnz-list-empty">No on-water boats to show yet.</p>';
    }
}

function setCapsizeLogOpen(open) {
    if (open) {
        document.body.classList.remove('rnz-onwater-open');
        const onWaterBtn = document.getElementById('hubStatOnWater');
        if (onWaterBtn) onWaterBtn.setAttribute('aria-expanded', 'false');
    }
    document.body.classList.toggle('rnz-capsize-log-open', open);
    const btn = document.getElementById('hubStatWarnings');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) void syncRowsafeCapsizeDayLog();
}

function formatCapsizeDuration(startedAt, endedAt) {
    if (!startedAt || !endedAt || endedAt < startedAt) return '';
    const totalSec = Math.round((endedAt - startedAt) / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    if (min <= 0) return `${sec} s`;
    return `${min} min ${sec} s`;
}

function capsizeEventPopupHtml(event) {
    const log = window.CrewSightCapsizeDayLog;
    const boat =
        event.deviceId && event.name && event.deviceId !== event.name
            ? `${event.name} · ${event.deviceId}`
            : event.name || event.deviceId || 'Capsize';
    const occurred = event.startedAt && log?.formatNzTime ? log.formatNzTime(event.startedAt) : '—';
    const loc =
        event.lat != null && event.lon != null
            ? `${Number(event.lat).toFixed(5)}, ${Number(event.lon).toFixed(5)}`
            : 'No GPS';
    const status =
        event.status === 'cleared'
            ? 'Crew safe'
            : event.status === 'responding' || event.status === 'acknowledged'
              ? 'On the way'
              : 'Active';
    const rows = [
        ['Occurred', occurred],
        ['Location', loc],
        ['Status', status],
    ];
    if (event.status === 'responding' || event.status === 'acknowledged') {
        const when = event.respondingAt || event.ackedAt;
        rows.push(['On the way', event.respondingBy || event.ackedBy || 'A coach']);
        if (when && log?.formatNzTime) rows.push(['On the way at', log.formatNzTime(when)]);
    }
    if (event.status === 'cleared') {
        rows.push(['Cleared by', event.ackedBy || 'Unknown']);
        if (event.ackedAt && log?.formatNzTime) rows.push(['Cleared at', log.formatNzTime(event.ackedAt)]);
        const duration = formatCapsizeDuration(event.startedAt, event.ackedAt);
        if (duration) rows.push(['Alarm open', duration]);
    } else if (event.status === 'active') {
        rows.push(['Cleared by', 'Not cleared yet']);
    }
    if (event.ackSource) {
        const source =
            event.ackSource === 'rowsafe'
                ? 'RowSafe'
                : event.ackSource === 'manager'
                  ? 'CrewSight Manager'
                  : event.ackSource === 'athlete'
                    ? 'Athlete'
                    : event.ackSource;
        rows.push(['Cleared from', source]);
    }
    return (
        `<div class="rnz-capsize-event-popup">` +
        `<strong>${escapeHtml(boat)}</strong>` +
        rows
            .map(
                ([label, value]) =>
                    `<div><span>${escapeHtml(label)}</span> ${escapeHtml(value)}</div>`,
            )
            .join('') +
        `</div>`
    );
}

function showCapsizeEventOnMap(eventId) {
    const log = window.CrewSightCapsizeDayLog;
    const event = log?.list?.().find((entry) => String(entry.id) === String(eventId));
    if (!event) return;

    const apply = () => {
        if (mapFollowFleet) disableMapFollowFromUser();
        if (map) {
            map.closePopup();
            map.invalidateSize();
        }
        if (capsizeEventMarker) {
            capsizeEventMarker.remove();
            capsizeEventMarker = null;
        }
        const hasLoc =
            event.lat != null &&
            event.lon != null &&
            Number.isFinite(Number(event.lat)) &&
            Number.isFinite(Number(event.lon));
        const html = capsizeEventPopupHtml(event);
        if (hasLoc && map) {
            const lat = Number(event.lat);
            const lon = Number(event.lon);
            mapIgnoreMoveEvents = true;
            map.flyTo([lat, lon], Math.max(map.getZoom(), 16), { duration: 0.7 });
            setTimeout(() => {
                mapIgnoreMoveEvents = false;
            }, 950);
            capsizeEventMarker = L.circleMarker([lat, lon], {
                radius: 10,
                color: '#7f1d1d',
                weight: 2,
                fillColor: '#ef4444',
                fillOpacity: 0.9,
            }).addTo(map);
            capsizeEventMarker.bindPopup(html, { maxWidth: 280 }).openPopup();
        } else if (map) {
            L.popup({ maxWidth: 280 })
                .setLatLng(map.getCenter())
                .setContent(html)
                .openOn(map);
        }
        setCapsizeLogOpen(false);
    };

    if (document.body.classList.contains('rnz-view-compare')) {
        document.getElementById('rnzViewMap')?.click();
        setTimeout(apply, 180);
        return;
    }
    apply();
}

function wireCapsizeLogButton() {
    const btn = document.getElementById('hubStatWarnings');
    if (!btn || btn.tagName !== 'BUTTON' || btn.dataset.rnzCapsizeBound === '1') return;
    btn.dataset.rnzCapsizeBound = '1';
    btn.addEventListener('click', () => {
        setCapsizeLogOpen(!document.body.classList.contains('rnz-capsize-log-open'));
    });
    const list = document.getElementById('safetyCapsizeLog');
    if (list && list.dataset.rnzCapsizeBound !== '1') {
        list.dataset.rnzCapsizeBound = '1';
        list.addEventListener('click', (e) => {
            const item = e.target.closest('[data-capsize-event-id]');
            if (!item) return;
            showCapsizeEventOnMap(item.getAttribute('data-capsize-event-id'));
        });
    }
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') setCapsizeLogOpen(false);
    });
    document.addEventListener('click', (e) => {
        if (!document.body.classList.contains('rnz-capsize-log-open')) return;
        if (e.target.closest('#hubStatWarnings') || e.target.closest('#rnzCapsizeLogPanel')) return;
        setCapsizeLogOpen(false);
    });
}

function followOneCrew(deviceId) {
    deviceId = normalizeDeviceId(deviceId);
    if (deviceId == null || deviceId === '') return;
    const device = devices.find((d) => deviceIdsEqual(d.id, deviceId));
    const pos = device ? positionForDevice(device) : null;
    if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') return;

    const applyFollow = () => {
        mapFollowOnlyId = deviceId;
        if (map) {
            map.closePopup();
            map.invalidateSize();
        }
        if (mapFollowEnabled()) {
            mapFollowFleet = true;
            saveMapFollowPref(true);
            updateMapFollowButton();
            startFollowRotateTimer();
            resetFollowRotationState();
            followActiveDevicesOnMap(true);
            if (map && getActiveFollowTargets().length === 0) {
                mapIgnoreMoveEvents = true;
                map.flyTo([pos.latitude, pos.longitude], Math.max(map.getZoom(), 15), { duration: 0.65 });
                setTimeout(() => {
                    mapIgnoreMoveEvents = false;
                }, 950);
            }
        } else if (map) {
            map.flyTo([pos.latitude, pos.longitude], Math.max(map.getZoom(), 15), { duration: 0.65 });
        }
        const marker = markersByDeviceId.get(deviceId) || markersByDeviceId.get(String(deviceId));
        if (marker) setTimeout(() => marker.openPopup(), 400);
        setOnWaterListOpen(false);
    };

    if (document.body.classList.contains('rnz-view-compare')) {
        document.getElementById('rnzViewMap')?.click();
        setTimeout(applyFollow, 180);
        return;
    }
    applyFollow();
}

function wireOnWaterListButton() {
    const btn = document.getElementById('hubStatOnWater');
    if (!btn || btn.tagName !== 'BUTTON' || btn.dataset.rnzOnWaterBound === '1') return;
    btn.dataset.rnzOnWaterBound = '1';
    btn.addEventListener('click', () => {
        setOnWaterListOpen(!document.body.classList.contains('rnz-onwater-open'));
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            setOnWaterListOpen(false);
            setCapsizeLogOpen(false);
        }
    });
    document.addEventListener('click', (e) => {
        if (!document.body.classList.contains('rnz-onwater-open')) return;
        if (e.target.closest('#hubStatOnWater') || e.target.closest('#rnzSidebar')) return;
        setOnWaterListOpen(false);
    });
}

function getCurrentFollowTargetDeviceId() {
    if (!mapFollowFleet || !mapFollowEnabled()) return null;
    const targets = getActiveFollowTargets();
    if (!targets.length) return null;
    syncFollowRotationState(targets);
    return (targets[followRotateIndex] || targets[0]).device.id;
}

function onWaterFollowUi(deviceId) {
    if (!mapFollowFleet || !mapFollowEnabled()) {
        return { cardClasses: '', headExtra: '' };
    }
    const picked = isDeviceFollowSelected(deviceId);
    const current = normalizeDeviceId(getCurrentFollowTargetDeviceId()) === normalizeDeviceId(deviceId);
    let cardClasses = '';
    if (picked) cardClasses += ' rnz-onwater-card--follow-picked';
    if (current) cardClasses += ' rnz-onwater-card--follow-current';
    const btnClass = picked ? ' rnz-onwater-follow-btn--on' : '';
    const headExtra =
        `<button type="button" class="rnz-onwater-follow-btn${btnClass}" data-follow-device-id="${deviceId}" ` +
        `aria-pressed="${picked ? 'true' : 'false'}" ` +
        `title="${picked ? 'Following on map — click to stop' : 'Follow this boat on map'}">` +
        `<span class="rnz-onwater-follow-btn__icon" aria-hidden="true"></span>` +
        `<span class="rnz-onwater-follow-btn__label">${picked ? 'Following' : 'Follow'}</span></button>`;
    return { cardClasses, headExtra };
}

function updateOnWaterFollowHint() {
    const hint = document.getElementById('rnzOnWaterFollowHint');
    if (!hint) return;
    const show = mapFollowFleet && mapFollowEnabled();
    hint.hidden = !show;
}

function updateOnWaterFollowHighlights() {
    if (!mapFollowFleet || !mapFollowEnabled()) {
        document
            .querySelectorAll('.rnz-onwater-card[data-device-id]')
            .forEach((card) => {
                card.classList.remove('rnz-onwater-card--follow-picked', 'rnz-onwater-card--follow-current');
                const btn = card.querySelector('.rnz-onwater-follow-btn');
                if (btn) {
                    btn.classList.remove('rnz-onwater-follow-btn--on');
                    btn.setAttribute('aria-pressed', 'false');
                    const label = btn.querySelector('.rnz-onwater-follow-btn__label');
                    if (label) label.textContent = 'Follow';
                    btn.title = 'Follow this boat on map';
                }
            });
        return;
    }
    const currentId = getCurrentFollowTargetDeviceId();
    document.querySelectorAll('.rnz-onwater-card[data-device-id]').forEach((card) => {
        const id = normalizeDeviceId(card.dataset.deviceId);
        const picked = isDeviceFollowSelected(id);
        card.classList.toggle('rnz-onwater-card--follow-picked', picked);
        card.classList.toggle('rnz-onwater-card--follow-current', normalizeDeviceId(id) === normalizeDeviceId(currentId));
        const btn = card.querySelector('.rnz-onwater-follow-btn');
        if (btn) {
            btn.classList.toggle('rnz-onwater-follow-btn--on', picked);
            btn.setAttribute('aria-pressed', picked ? 'true' : 'false');
            const label = btn.querySelector('.rnz-onwater-follow-btn__label');
            if (label) label.textContent = picked ? 'Following' : 'Follow';
            btn.title = picked ? 'Following on map — click to stop' : 'Follow this boat on map';
        }
    });
}

function refreshOnWaterFollowUi() {
    updateOnWaterFollowHint();
    renderOnWaterBoats(lastFenceParts);
    updateMapFollowButton();
}

function onWaterFollowClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const btn = e.currentTarget;
    if (!btn) return;
    toggleFollowDeviceSelection(btn.getAttribute('data-follow-device-id'));
}

function bindOnWaterFollowButtons(container) {
    if (!container || !mapFollowEnabled()) return;
    container.querySelectorAll('[data-follow-device-id]').forEach((btn) => {
        btn.removeEventListener('click', onWaterFollowClick);
        btn.addEventListener('click', onWaterFollowClick);
    });
}

function toggleFollowDeviceSelection(deviceId) {
    deviceId = normalizeDeviceId(deviceId);
    if (deviceId == null || deviceId === '' || !mapFollowEnabled()) return;

    const onCard = document.querySelector(
        `.rnz-onwater-card[data-device-id="${CSS.escape(String(deviceId))}"]`,
    );
    const inFleet = devices.some((d) => deviceIdsEqual(d.id, deviceId));
    if (!onCard && !inFleet) return;

    if (!mapFollowFleet) {
        mapFollowFleet = true;
        saveMapFollowPref(true);
        updateMapFollowButton();
        startFollowRotateTimer();
    }

    const candidates = getActiveFollowCandidates();
    const candidateIds = new Set(candidates.map((t) => normalizeDeviceId(t.device.id)));

    if (isDeviceFollowExcluded(deviceId)) {
        removeFollowExcluded(deviceId);
    } else {
        if (candidateIds.size && !candidateIds.has(deviceId)) return;
        addFollowExcluded(deviceId);
        if (candidateIds.size && followExcludedDeviceIds.size >= candidateIds.size) {
            removeFollowExcluded(deviceId);
            return;
        }
    }

    saveFollowExcludedDeviceIds();
    resetFollowRotationState();
    followActiveDevicesOnMap(true);
    updateOnWaterFollowHighlights();
    updateMapFollowButton();
}

function wireOnWaterFollowSelect() {
    const sidebar = document.getElementById('rnzSidebar');
    if (sidebar && sidebar.dataset.rnzFollowSelectBound !== '1') {
        sidebar.dataset.rnzFollowSelectBound = '1';
        sidebar.addEventListener(
            'click',
            (e) => {
                const btn = e.target.closest('[data-follow-device-id]');
                if (!btn) return;
                e.preventDefault();
                e.stopPropagation();
                toggleFollowDeviceSelection(btn.getAttribute('data-follow-device-id'));
            },
            true,
        );
    }

    const onWater = document.getElementById('rnzOnWaterBoatsList');
    if (!onWater || onWater.dataset.rnzFollowSelectBound === '1') return;
    onWater.dataset.rnzFollowSelectBound = '1';
    onWater.addEventListener(
        'click',
        (e) => {
            const btn = e.target.closest('[data-follow-device-id]');
            if (!btn) return;
            e.preventDefault();
            e.stopPropagation();
            toggleFollowDeviceSelection(btn.getAttribute('data-follow-device-id'));
        },
        true,
    );
}

function mapFollowEnabled() {
    return Boolean(SAFETY_THEME.enableMapFollow && document.getElementById('rnzMapFollowBtn'));
}

function mapFollowRotateMs() {
    return (SAFETY_THEME.mapFollowRotateSec ?? 30) * 1000;
}

function mapFollowActiveMinutes() {
    return SAFETY_THEME.onWaterActiveMinutes ?? SAFETY_THEME.mapFollowActiveMinutes ?? 5;
}

function loadMapFollowPref() {
    if (!mapFollowEnabled()) return false;
    const key = SAFETY_THEME.lsMapFollow || 'rnzRowsafeMapFollow';
    try {
        return localStorage.getItem(key) !== '0';
    } catch {
        return true;
    }
}

function saveMapFollowPref(enabled) {
    const key = SAFETY_THEME.lsMapFollow || 'rnzRowsafeMapFollow';
    try {
        localStorage.setItem(key, enabled ? '1' : '0');
    } catch {
        /* ignore */
    }
}

function updateMapFollowButton() {
    const btn = document.getElementById('rnzMapFollowBtn');
    if (!btn) return;
    btn.classList.toggle('rnz-map-follow-btn--active', mapFollowFleet);
    btn.setAttribute('aria-pressed', mapFollowFleet ? 'true' : 'false');
    const targets = getActiveFollowTargets();
    if (mapFollowFleet && targets.length > 1) {
        const current = targets[followRotateIndex] || targets[0];
        btn.setAttribute(
            'aria-label',
            `Follow fleet: ${current.device.name} (${followRotateIndex + 1} of ${targets.length}, rotates every ${SAFETY_THEME.mapFollowRotateSec ?? 30}s)`,
        );
    } else if (mapFollowFleet && targets.length === 1) {
        btn.setAttribute('aria-label', `Follow fleet: ${targets[0].device.name}`);
    } else {
        btn.setAttribute('aria-label', 'Follow fleet');
    }
}

function stopFollowRotateTimer() {
    if (followRotateTimer) {
        clearInterval(followRotateTimer);
        followRotateTimer = null;
    }
}

function startFollowRotateTimer() {
    stopFollowRotateTimer();
    if (!mapFollowFleet || !mapFollowEnabled()) return;
    followRotateTimer = setInterval(() => {
        if (!mapFollowFleet) return;
        const targets = getActiveFollowTargets();
        if (targets.length <= 1) return;
        followRotateIndex = (followRotateIndex + 1) % targets.length;
        followActiveDevicesOnMap(true);
    }, mapFollowRotateMs());
}

function refreshFollowRotateTimer(targetCount) {
    if (!mapFollowFleet) return;
    if (targetCount <= 1) {
        stopFollowRotateTimer();
        return;
    }
    if (!followRotateTimer) startFollowRotateTimer();
}

function resetFollowRotationState() {
    followRotateIndex = 0;
    followRotateDeviceIds = null;
}

function disableMapFollowFromUser() {
    if (!mapFollowFleet || mapIgnoreMoveEvents) return;
    mapFollowOnlyId = null;
    mapFollowFleet = false;
    saveMapFollowPref(false);
    stopFollowRotateTimer();
    resetFollowRotationState();
    updateMapFollowButton();
    updateOnWaterFollowHint();
    renderOnWaterBoats(lastFenceParts);
}

function syncFollowRotationState(targets) {
    const ids = targets.map((t) => normalizeDeviceId(t.device.id));
    if (!followRotateDeviceIds || followRotateDeviceIds.join(',') !== ids.join(',')) {
        const prevId = followRotateDeviceIds?.[followRotateIndex];
        followRotateDeviceIds = ids;
        const newIdx = prevId != null ? ids.indexOf(prevId) : -1;
        followRotateIndex = newIdx >= 0 ? newIdx : 0;
    }
    if (followRotateIndex >= targets.length) followRotateIndex = 0;
}

function panToFollowTarget(target, animate = false) {
    if (!map || !target) return;
    mapIgnoreMoveEvents = true;
    const zoom = Math.min(Math.max(map.getZoom(), 15), 17);
    if (animate && typeof map.flyTo === 'function') {
        map.flyTo([target.lat, target.lng], zoom, { duration: 0.85 });
        setTimeout(() => {
            mapIgnoreMoveEvents = false;
        }, 950);
        return;
    }
    map.setView([target.lat, target.lng], zoom);
    setTimeout(() => {
        mapIgnoreMoveEvents = false;
    }, 500);
}

function followActiveDevicesOnMap(animateRotate = false) {
    if (!mapFollowFleet || !map || !mapFollowEnabled()) return;
    const targets = getActiveFollowTargets();
    if (targets.length === 0) return;

    syncFollowRotationState(targets);
    const target = targets[followRotateIndex] || targets[0];
    panToFollowTarget(target, animateRotate);
    refreshFollowRotateTimer(targets.length);
    updateMapFollowButton();
    updateOnWaterFollowHighlights();
}

function wireMapFollow() {
    if (!mapFollowEnabled()) return;

    followExcludedDeviceIds = loadFollowExcludedDeviceIds();
    mapFollowFleet = loadMapFollowPref();
    updateMapFollowButton();
    updateOnWaterFollowHint();
    if (mapFollowFleet) {
        startFollowRotateTimer();
    }

    const btn = document.getElementById('rnzMapFollowBtn');
    btn?.addEventListener('click', () => {
        mapFollowOnlyId = null;
        mapFollowFleet = !mapFollowFleet;
        saveMapFollowPref(mapFollowFleet);
        if (mapFollowFleet) {
            resetFollowRotationState();
            startFollowRotateTimer();
            followActiveDevicesOnMap(true);
        } else {
            stopFollowRotateTimer();
            resetFollowRotationState();
            updateMapFollowButton();
        }
        refreshOnWaterFollowUi();
    });

    const mapEl = document.getElementById('map');
    if (!map || !mapEl || mapEl.dataset.rnzFollowBound === '1') return;
    mapEl.dataset.rnzFollowBound = '1';

    const onUserMapMove = () => {
        if (mapIgnoreMoveEvents || !mapFollowFleet) return;
        disableMapFollowFromUser();
    };
    map.on('dragstart', onUserMapMove);
    map.on('zoomstart', onUserMapMove);
}

function updateRnzLiveSpeedChart() {
    if (!SAFETY_THEME.enableLiveSpeedChart || !window.RowsafeLiveSpeedChart) return;
    const activeMin = mapFollowActiveMinutes();
    const samples = [];
    const activeIds = [];

    for (const d of devices) {
        const pos = positions[d.id];
        if (!pos || !isFixWithinMinutes(pos.fixTime, activeMin)) continue;
        activeIds.push(String(d.id));
        samples.push({
            deviceId: d.id,
            deviceName: d.name,
            athleteId: athleteIdForDevice(d),
            position: pos,
            speed: pos.speed,
            fixTime: pos.fixTime,
        });
    }

    window.RowsafeLiveSpeedChart.recordSamples(samples);
    window.RowsafeLiveSpeedChart.draw(activeIds);
}

function wireRnzLiveSpeedChart() {
    if (!SAFETY_THEME.enableLiveSpeedChart || !document.getElementById('rnzLiveSpeedChart')) return;
    const redraw = () => updateRnzLiveSpeedChart();
    window.addEventListener('resize', redraw);
}

function escapeHtml(value) {
    if (value == null) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function matchesThemeGeofenceName(name) {
    if (typeof SAFETY_THEME.matchGeofenceName === 'function') {
        return SAFETY_THEME.matchGeofenceName(name);
    }
    if (!name || typeof name !== 'string') return false;
    const n = name.toLowerCase();
    return (
        n.includes('rowing') ||
        n.includes('rnz') ||
        n.includes('rowsafe') ||
        n.includes('rowinghub') ||
        n.includes('new zealand') ||
        n.includes('row nz')
    );
}

function parseGeofenceArea(areaStr) {
    if (!areaStr || typeof areaStr !== 'string') return null;
    const s = areaStr.trim();

    const circleM = s.match(/CIRCLE\s*\(\s*([\d.-]+)\s+([\d.-]+)\s*,\s*([\d.]+)\s*\)/i);
    if (circleM) {
        return {
            type: 'circle',
            lat: parseFloat(circleM[1]),
            lon: parseFloat(circleM[2]),
            radiusM: parseFloat(circleM[3]),
        };
    }

    const polyM = s.match(/POLYGON\s*\(\s*\(\s*([^)]+)\)\s*\)/i);
    if (polyM) {
        const ring = [];
        const parts = polyM[1].split(',');
        for (const part of parts) {
            const bits = part.trim().split(/\s+/);
            if (bits.length >= 2) {
                const lat = parseFloat(bits[0]);
                const lon = parseFloat(bits[1]);
                if (!Number.isNaN(lat) && !Number.isNaN(lon)) {
                    ring.push([lat, lon]);
                }
            }
        }
        if (ring.length >= 3) {
            return { type: 'polygon', ring };
        }
    }

    if (/^LINESTRING/i.test(s)) {
        const inner = s.replace(/^LINESTRING\s*\(\s*/i, '').replace(/\s*\)\s*$/i, '');
        const pts = [];
        inner.split(',').forEach((seg) => {
            const bits = seg.trim().split(/\s+/);
            if (bits.length >= 2) {
                const lat = parseFloat(bits[0]);
                const lon = parseFloat(bits[1]);
                if (!Number.isNaN(lat) && !Number.isNaN(lon)) pts.push([lat, lon]);
            }
        });
        if (pts.length >= 2) {
            return { type: 'line', points: pts };
        }
    }

    return null;
}

function haversineM(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toR = (d) => (d * Math.PI) / 180;
    const dLat = toR(lat2 - lat1);
    const dLon = toR(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pointInPolygon(lat, lon, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const yi = ring[i][0];
        const xi = ring[i][1];
        const yj = ring[j][0];
        const xj = ring[j][1];
        const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
        if (intersect) inside = !inside;
    }
    return inside;
}

function isInsideBoundaryParts(lat, lon, parts) {
    for (const p of parts) {
        if (p.type === 'circle') {
            if (haversineM(lat, lon, p.lat, p.lon) <= p.radiusM + 1) return true;
        } else if (p.type === 'polygon') {
            if (pointInPolygon(lat, lon, p.ring)) return true;
        }
    }
    return false;
}

function getMatchedGeofences(all) {
    const list = Array.isArray(all) ? all : [];
    const named = list.filter((g) => g && matchesThemeGeofenceName(g.name));
    if (named.length > 0) return { geofences: named, mode: 'name' };
    const withArea = list.filter((g) => {
        const p = parseGeofenceArea(g && g.area);
        return p && (p.type === 'circle' || p.type === 'polygon');
    });
    return { geofences: withArea, mode: withArea.length ? 'all-shapes' : 'none' };
}

function boundaryPartsFromGeofences(list) {
    const parts = [];
    for (const g of list) {
        const parsed = parseGeofenceArea(g && g.area);
        if (!parsed) continue;
        if (parsed.type === 'circle' || parsed.type === 'polygon') {
            parts.push(parsed);
        }
    }
    return parts;
}

function getOnWaterExcludeParts(allGeofences) {
    const matcher = SAFETY_THEME.onWaterExcludeGeofenceName;
    if (typeof matcher !== 'function') return null;
    const list = (Array.isArray(allGeofences) ? allGeofences : []).filter((g) => g && matcher(g.name));
    return boundaryPartsFromGeofences(list);
}

function getOnWaterBoundaryParts(boundaryParts) {
    const excludeParts = getOnWaterExcludeParts(geofences);
    if (excludeParts !== null) return excludeParts;
    return boundaryParts;
}

function onWaterBoundaryLabel() {
    return SAFETY_THEME.onWaterExcludeLabel || SAFETY_THEME.boundaryLabel || 'boundary';
}

function geofenceNamesAtPoint(lat, lon) {
    const names = [];
    for (const g of geofences) {
        if (!g) continue;
        const parsed = parseGeofenceArea(g.area);
        if (!parsed || (parsed.type !== 'circle' && parsed.type !== 'polygon')) continue;
        if (isInsideBoundaryParts(lat, lon, [parsed])) {
            const name =
                typeof g.name === 'string' && g.name.trim() ? g.name.trim() : `Zone ${g.id}`;
            names.push(name);
        }
    }
    names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    return names;
}

function formatGeofenceAtPoint(lat, lon) {
    const names = geofenceNamesAtPoint(lat, lon);
    if (names.length === 0) return '—';
    return names.join(', ');
}

function deviceOnWaterCrew(device) {
    if (!device) return { clubName: '', logoUrl: null };
    if (device.demoClubName) {
        return { clubName: device.demoClubName, logoUrl: device.demoLogoUrl || null };
    }
    return { clubName: '', logoUrl: null };
}

let lastKriWarningCount = 0;

function refreshKriAthleteSearch(boundaryParts) {
    if (!document.body?.classList.contains('kri-page') || !window.KriAthleteSearch) return;
    const onWater = window.KriAthleteSearch.refreshOnWater(devices, positions, boundaryParts, {
        getOnWaterParts: getOnWaterBoundaryParts,
        isOnWater(d, pos, parts) {
            if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') {
                return false;
            }
            if (Number.isNaN(pos.latitude) || Number.isNaN(pos.longitude)) return false;
            if (!isMovingRecently(pos, ON_WATER_FIX_MAX_MIN, STOP_SPEED_MPS)) return false;
            if (isInsideBoundaryParts(pos.latitude, pos.longitude, parts)) return false;
            return true;
        },
    });
    window.KriAthleteSearch.renderSearchResults();
    updateKriHubStatsFromUi(lastKriWarningCount, onWater.length);
}

function flyToDeviceOnMap(lat, lng, deviceId, fromUser = false) {
    if (!map || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (fromUser) disableMapFollowFromUser();
    const targetZoom = Math.max(map.getZoom(), 15);
    if (typeof map.flyTo === 'function') {
        map.flyTo([lat, lng], targetZoom, { duration: 0.65 });
    } else {
        map.setView([lat, lng], targetZoom);
    }
    const mk = markersByDeviceId.get(deviceId);
    if (mk) {
        setTimeout(() => mk.openPopup(), 400);
    }
}

function countOnWaterBoats(boundaryParts) {
    const parts = getOnWaterBoundaryParts(boundaryParts);
    if (!parts || parts.length === 0) return 0;
    let n = 0;
    for (const d of devices) {
        const pos = positions[d.id];
        if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') continue;
        if (Number.isNaN(pos.latitude) || Number.isNaN(pos.longitude)) continue;
        if (!isMovingRecently(pos, ON_WATER_FIX_MAX_MIN, STOP_SPEED_MPS)) continue;
        if (isInsideBoundaryParts(pos.latitude, pos.longitude, parts)) continue;
        n += 1;
    }
    return n;
}

function updateKriHubStatsFromUi(warningCount, onWaterCount) {
    if (!document.body?.classList.contains('kri-page')) return;
    const warnEl = document.getElementById('hubStatWarnings');
    const onWaterEl = document.getElementById('hubStatOnWater');
    const competitorsEl = document.getElementById('hubStatOnWaterCompetitors');
    if (onWaterEl) onWaterEl.textContent = `${onWaterCount} boat${onWaterCount === 1 ? '' : 's'} on water`;
    if (competitorsEl) {
        const competitorCount = window.KriAthleteSearch?.countOnWaterCompetitors?.() ?? 0;
        competitorsEl.textContent = `${competitorCount} competitor${competitorCount === 1 ? '' : 's'} on water`;
    }
    if (warnEl) {
        warnEl.textContent = `${warningCount} warning${warningCount === 1 ? '' : 's'}`;
        warnEl.dataset.level = warningCount > 0 ? 'alert' : '';
    }
}

function geofenceDrawStyle(g, isMatch) {
    if (isCrewSightHazardGeofence(g)) {
        const color = SAFETY_THEME.geofenceHazardColor || '#dc2626';
        const fill = SAFETY_THEME.geofenceHazardFill || '#ef4444';
        return {
            color,
            weight: 3,
            fillColor: fill,
            fillOpacity: 0.28,
            dashArray: '2 6',
        };
    }
    if (typeof SAFETY_THEME.classifyGeofenceName === 'function') {
        const kind = SAFETY_THEME.classifyGeofenceName(g.name);
        if (kind === 'hidden') return null;
        if (kind === 'hazard') {
            const color = SAFETY_THEME.geofenceHazardColor || '#dc2626';
            const fill = SAFETY_THEME.geofenceHazardFill || '#ef4444';
            return { color, weight: 3, fillColor: fill, fillOpacity: 0.32, dashArray: '2 6' };
        }
        if (kind === 'marshal') {
            const color = SAFETY_THEME.geofenceMarshalColor || '#b45309';
            const fill = SAFETY_THEME.geofenceMarshalFill || '#fbbf24';
            return { color, weight: 3, fillColor: fill, fillOpacity: 0.28 };
        }
        if (kind === 'warmupline') {
            const color = SAFETY_THEME.geofenceWarmupLineColor || '#ea580c';
            const fill = SAFETY_THEME.geofenceWarmupLineFill || '#fb923c';
            return { color, weight: 3, fillColor: fill, fillOpacity: 0.22 };
        }
        if (kind === 'boundary' || isMatch) {
            const matchColor = SAFETY_THEME.geofenceMatchColor || '#0f766e';
            const matchFill = SAFETY_THEME.geofenceMatchFill || '#14b8a6';
            return { color: matchColor, weight: 3, fillColor: matchFill, fillOpacity: 0.18 };
        }
        return { color: '#64748b', weight: 2, fillColor: '#94a3b8', fillOpacity: 0.08 };
    }

    const matchColor = SAFETY_THEME.geofenceMatchColor || '#0f766e';
    const matchFill = SAFETY_THEME.geofenceMatchFill || '#14b8a6';
    return isMatch
        ? { color: matchColor, weight: 3, fillColor: matchFill, fillOpacity: 0.18 }
        : { color: '#64748b', weight: 2, fillColor: '#94a3b8', fillOpacity: 0.08 };
}

/** CrewSight hazard zones (attributes.kind) — also match legacy Pylons naming. */
function isCrewSightHazardGeofence(g) {
    if (!g) return false;
    const kind = String(g.attributes?.kind || g.kind || '').toLowerCase();
    if (kind === 'hazard') return true;
    if (typeof SAFETY_THEME.classifyGeofenceName === 'function') {
        return SAFETY_THEME.classifyGeofenceName(g.name) === 'hazard';
    }
    const n = String(g.name || '').toLowerCase();
    return n.includes('pylon');
}

function drawGeofencesOnMap(allGeofences, matchedList) {
    if (!geofenceLayer || !map) return;
    geofenceLayer.clearLayers();
    const matchedIds = new Set((matchedList || []).map((g) => g.id));
    // RowSafe hides boat-park clutter, but still draws hazard zones.
    const hazardsOnly = SAFETY_THEME.showGeofencesOnMap === false;
    const source = Array.isArray(allGeofences) ? allGeofences : [];
    const list = hazardsOnly ? source.filter(isCrewSightHazardGeofence) : [...source];
    if (!list.length) return;
    list.sort((a, b) => Number(isCrewSightHazardGeofence(a)) - Number(isCrewSightHazardGeofence(b)));

    for (const g of list) {
        const parsed = parseGeofenceArea(g && g.area);
        if (!parsed) continue;
        const hazard = isCrewSightHazardGeofence(g);
        const isMatch = !hazard && matchedIds.has(g.id);
        const style = geofenceDrawStyle(g, isMatch);
        if (!style) continue;
        const boundaryTag = SAFETY_THEME.boundaryPopup || 'Boundary';
        const kind = hazard
            ? 'hazard'
            : typeof SAFETY_THEME.classifyGeofenceName === 'function'
              ? SAFETY_THEME.classifyGeofenceName(g.name)
              : isMatch
                ? 'boundary'
                : 'other';
        const popupTag =
            kind === 'hazard'
                ? 'Hazard area'
                : kind === 'marshal'
                  ? 'Marshal zone'
                  : kind === 'warmupline'
                    ? 'Warm-up area'
                    : kind === 'boundary' || isMatch
                      ? boundaryTag
                      : 'Other';

        if (parsed.type === 'circle') {
            L.circle([parsed.lat, parsed.lon], {
                radius: parsed.radiusM,
                ...style,
            })
                .bindPopup(`<strong>${escapeHtml(g.name || 'Geofence')}</strong><br>${popupTag}`)
                .addTo(geofenceLayer);
        } else if (parsed.type === 'polygon') {
            L.polygon(parsed.ring, style)
                .bindPopup(`<strong>${escapeHtml(g.name || 'Geofence')}</strong><br>${popupTag}`)
                .addTo(geofenceLayer);
        } else if (parsed.type === 'line') {
            const lineColor =
                kind === 'hazard'
                    ? SAFETY_THEME.geofenceHazardColor || '#dc2626'
                    : kind === 'marshal'
                      ? SAFETY_THEME.geofenceMarshalColor || '#b45309'
                      : kind === 'warmupline'
                        ? SAFETY_THEME.geofenceWarmupLineColor || '#ea580c'
                        : '#64748b';
            const lineWeight =
                kind === 'hazard' || kind === 'marshal' || kind === 'warmupline' ? 3 : 2;
            const lineDash =
                kind === 'hazard' || kind === 'marshal' || kind === 'warmupline'
                    ? '2 6'
                    : '6 4';
            L.polyline(parsed.points, {
                color: lineColor,
                weight: lineWeight,
                dashArray: lineDash,
                opacity: 0.92,
            })
                .bindPopup(`<strong>${escapeHtml(g.name || 'Geofence')}</strong> (${popupTag})`)
                .addTo(geofenceLayer);
        }
    }
}

function loadStoppedState() {
    try {
        return JSON.parse(localStorage.getItem(LS_STOPPED)) || {};
    } catch {
        return {};
    }
}

function saveStoppedState(obj) {
    try {
        localStorage.setItem(LS_STOPPED, JSON.stringify(obj));
    } catch {
        /* ignore */
    }
}

function updateStoppedTracking(parts) {
    const state = loadStoppedState();
    const now = Date.now();
    const deviceIds = new Set(devices.map((d) => d.id));
    const next = { ...state };

    for (const id of Object.keys(next)) {
        if (!deviceIds.has(Number(id))) delete next[id];
    }

    for (const d of devices) {
        const pos = positions[d.id];
        if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') {
            delete next[d.id];
            continue;
        }
        const outside = parts.length > 0 ? !isInsideBoundaryParts(pos.latitude, pos.longitude, parts) : false;
        const slow = typeof pos.speed === 'number' && pos.speed < STOP_SPEED_MPS;

        if (!outside || !slow || parts.length === 0) {
            delete next[d.id];
            continue;
        }

        const prev = next[d.id];
        if (!prev) {
            next[d.id] = { t: now, lat: pos.latitude, lng: pos.longitude };
            continue;
        }

        if (haversineM(prev.lat, prev.lng, pos.latitude, pos.longitude) > MOVE_RESET_M) {
            next[d.id] = { t: now, lat: pos.latitude, lng: pos.longitude };
        }
    }

    saveStoppedState(next);
    return next;
}

/**
 * Outside RNZ boundary and (no fix for 30+ min OR slow outside 30+ min tracked).
 */
function isCriticalOutsideAlert(device, pos, parts, stoppedState) {
    if (!parts || parts.length === 0) return false;
    if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') return false;
    if (isInsideBoundaryParts(pos.latitude, pos.longitude, parts)) return false;
    const fixMs = pos.fixTime ? new Date(pos.fixTime).getTime() : 0;
    const fixAgeMs = fixMs > 0 ? Date.now() - fixMs : Number.POSITIVE_INFINITY;
    const slow = typeof pos.speed === 'number' && pos.speed < STOP_SPEED_MPS;
    const st = stoppedState[device.id];
    const stationaryLong = slow && st && Date.now() - st.t >= STOP_MIN_MS;
    const offlineLong = fixAgeMs >= STOP_MIN_MS;
    return offlineLong || stationaryLong;
}

function showBoundaryCriticalAlert(device, position) {
    if (SAFETY_THEME.disableBoundaryWarnings) return false;
    return isCriticalOutsideAlert(device, position, lastFenceParts, lastStoppedState);
}

function deviceCrewFields(device) {
    const attrs = device?.attributes || {};
    const name =
        String(attrs.name || device?.name || device?.uniqueId || '').trim() || 'Device';
    const coach = String(attrs.coach || attrs.athleteId || device?.athleteId || '').trim();
    const boatName = String(attrs.boatName || '').trim();
    const boatClass = String(attrs.boatClass || '').trim();
    const rowerName = String(attrs.rowerName || '').trim();
    const title = rowerName || name;
    const detailParts = [];
    if (coach && coach !== title) detailParts.push(`Coach ${coach}`);
    if (boatName) detailParts.push(boatName);
    if (boatClass) detailParts.push(boatClass);
    return {
        title,
        detail: detailParts.join(' · '),
        name,
        coach,
        boatName,
        boatClass,
        rowerName,
    };
}

function athleteIdForDevice(device) {
    if (!device) return '';
    const attrs =
        device.attributes && typeof device.attributes === 'object' ? device.attributes : {};
    const raw = device.athleteId ?? attrs.athleteId ?? attrs.athlete ?? attrs.coach ?? '';
    return String(raw || '').trim();
}

function athleteMetaHtml(device, { compact = false } = {}) {
    const crew = deviceCrewFields(device);
    if (!crew.detail && !crew.coach && !crew.boatName && !crew.boatClass) {
        const label = '—';
        if (compact) {
            return `<span class="rnz-meta-athlete" title="Crew">${label}</span>`;
        }
        return `<span class="rnz-fleet-athlete" title="Crew">Crew: <strong>${label}</strong></span>`;
    }
    const label = escapeHtml(crew.detail || `Coach ${crew.coach}`);
    if (compact) {
        return `<span class="rnz-meta-athlete" title="Coach and boat">${label}</span>`;
    }
    return `<span class="rnz-fleet-athlete" title="Coach and boat">${label}</span>`;
}

function formatDevicePace(positionOrMps, deviceLabel, athleteId) {
    const CS = window.RowsafeCoachSpeed;
    if (CS && positionOrMps && typeof positionOrMps === 'object') {
        const mps = CS.resolveCoachSpeedMps(positionOrMps);
        return CS.formatSpeedToken(mps, deviceLabel, athleteId);
    }
    const RS = window.RowingSpeed;
    const speedMps = typeof positionOrMps === 'number' ? positionOrMps : null;
    if (CS && speedMps != null) {
        return CS.formatSpeedToken(speedMps, deviceLabel, athleteId);
    }
    if (RS && typeof speedMps === 'number' && !Number.isNaN(speedMps)) {
        const labelParts = [deviceLabel];
        if (athleteId) labelParts.push(athleteId);
        return RS.formatPaceWithPrognostic(speedMps, ...labelParts, { suffix: false });
    }
    if (typeof speedMps !== 'number' || Number.isNaN(speedMps)) return '—';
    return `${(speedMps * 3.6).toFixed(1)} km/h`;
}

function formatSpeedKmh(positionOrMps, deviceLabel, athleteId) {
    return formatDevicePace(positionOrMps, deviceLabel, athleteId);
}

function formatStrokeRate(pos) {
    const sr = pos?.strokeRate ?? pos?.attributes?.strokeRate;
    if (sr == null || Number.isNaN(Number(sr))) return '—';
    if (pos?.strokeRateValid === false) return '—';
    return `${Math.round(Number(sr))} spm`;
}

function formatDistanceFromRnz(meters) {
    if (!Number.isFinite(meters)) return '—';
    if (meters < 1000) return `${Math.round(meters)} m`;
    return `${(meters / 1000).toFixed(1)} km`;
}

function initMap() {
    const center = SAFETY_THEME.mapCenter || [-36.85, 174.76];
    const zoom = SAFETY_THEME.mapZoom || 5;
    map = L.map('map', {
        zoomControl: true,
        attributionControl: true,
    }).setView(center, zoom);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);

    geofenceLayer = L.layerGroup().addTo(map);
    liveTrailLayer = L.layerGroup().addTo(map);

    if (document.body?.classList.contains('rnz-page')) {
        window.RnzRowsafeMap = {
            getMap: () => map,
            getDevices: () => devices.slice(),
        };
    }

    if (SAFETY_THEME.enableCourseOverlay) {
        if (!map.getPane('kriCoursePane')) {
            map.createPane('kriCoursePane');
            map.getPane('kriCoursePane').style.zIndex = 420;
        }
        courseOverlayLayer = L.layerGroup([], { pane: 'kriCoursePane' }).addTo(map);
        if (window.KriRowingCourseOverlay) {
            window.KriRowingCourseOverlay.mount(map, courseOverlayLayer);
        }
    }

    setTimeout(() => map.invalidateSize(), 100);
    window.addEventListener('resize', () => {
        if (map) map.invalidateSize();
    });

    if (document.body.classList.contains('kri-page')) {
        map.on('zoomend', syncKriOverlayZoom);
        let kriZoomRaf = null;
        map.on('zoom', () => {
            if (kriZoomRaf) return;
            kriZoomRaf = requestAnimationFrame(() => {
                kriZoomRaf = null;
                syncKriOverlayZoom();
            });
        });
        syncKriOverlayZoom();
    }

    if (window.RowsafeMapSmooth) {
        if (mapSmoothUnsub) mapSmoothUnsub();
        mapSmoothUnsub = window.RowsafeMapSmooth.onDisplayTick((deviceId, lat, lon) => {
            const marker = markersByDeviceId.get(deviceId);
            if (marker) marker.setLatLng([lat, lon]);
        });
    }
}

function syncKriOverlayZoom() {
    if (!document.body.classList.contains('kri-page') || !map) return;
    const markersApi = window.KriSafetyMarkers;
    const zoom = map.getZoom();
    const labelScale = markersApi?.getLabelZoomScale?.(zoom) ?? 1;
    const mapEl = document.getElementById('map');
    if (mapEl) {
        mapEl.style.setProperty('--kri-label-scale', String(labelScale));
        mapEl.classList.toggle('kri-map--labels-hidden', labelScale <= 0);
    }
    if (markersByDeviceId.size > 0 || isKriDemoMode()) {
        updateMapMarkers();
    }
}

function isLiveUpdatesEnabled() {
    const el = document.getElementById('liveUpdatesToggle');
    return el ? el.checked : true;
}

function isKriDemoMode() {
    return (
        SAFETY_THEME.enableDemoMode &&
        window.KriSafetyDemo &&
        typeof window.KriSafetyDemo.isEnabled === 'function' &&
        window.KriSafetyDemo.isEnabled()
    );
}

function stopDemoAnimation() {
    if (demoAnimTimer) {
        clearInterval(demoAnimTimer);
        demoAnimTimer = null;
    }
}

function ensureKriDemoSpeedRange() {
    const color = window.AltitudeHdSpeedColor;
    if (!color?.setRange || !color?.getRange) return;
    if (isKriDemoMode()) {
        if (!kriDemoSpeedRangeApplied) {
            color.setRange(KRI_DEMO_SPEED_MIN_MPS, KRI_DEMO_SPEED_MAX_MPS);
            kriDemoSpeedRangeApplied = true;
        }
        return;
    }
    if (kriDemoSpeedRangeApplied) {
        color.setRange(0, 6);
        kriDemoSpeedRangeApplied = false;
    }
}

function applyDemoSnapshotToUi() {
    if (!window.KriSafetyDemo) return;
    ensureKriDemoSpeedRange();
    window.KriSafetyDemo.setGeofences(geofences);
    window.KriSafetyDemo.tick(performance.now());
    const snap = window.KriSafetyDemo.getSnapshot();
    devices = snap.devices;
    positions = snap.positions;

    const { geofences: matched } = getMatchedGeofences(geofences);
    const parts = boundaryPartsFromGeofences(matched);
    const stoppedState = updateStoppedTracking(parts);

    lastFenceParts = parts;
    lastStoppedState = stoppedState;

    drawGeofencesOnMap(geofences, matched);
    renderFenceAndLists(parts, stoppedState);
    renderCapsizeAlerts();
    clearSnapshotError();
    refreshKriAthleteSearch(parts);
    renderFleetDevices();
    renderOnWaterBoats(parts);
    updateMapMarkers();
    recordLiveTrailSamples();
    redrawLiveTrail();

    const ts = document.getElementById('lastUpdate');
    if (ts) ts.textContent = `Last updated: demo (${snap.phase.replace(/_/g, ' ')})`;
}

function startDemoAnimation() {
    stopDemoAnimation();
    if (!isKriDemoMode()) return;
    demoAnimTimer = setInterval(() => {
        if (!isKriDemoMode()) return;
        applyDemoSnapshotToUi();
    }, 200);
}

async function loadGeofencesSnapshot() {
    const result = await rowsafeSnapshotFetch();
    if (!result.ok) {
        showError(result.error || `Request failed: ${result.status}`);
        return false;
    }
    const data = result.data;
    geofences = Array.isArray(data.geofences) ? data.geofences : [];
    groups = Array.isArray(data.groups) ? data.groups : [];
    groupLookup = buildGroupLookup(groups);
    return true;
}

async function bootstrapMapData() {
    if (isKriDemoMode()) {
        stopPolling();
        const ok = await loadGeofencesSnapshot();
        if (!ok) return;
        window.KriSafetyDemo?.reset?.();
        applyDemoSnapshotToUi();
        startDemoAnimation();
        return;
    }
    ensureKriDemoSpeedRange();
    stopDemoAnimation();
    if (window.CrewSightQuietHours?.isQuietHours?.()) {
        applyQuietHoursUi(true);
        stopPolling();
        return;
    }
    await updateData({ forceSnapshot: true, directSnapshot: true });
    startPolling();
}

function applyQuietHoursUi(paused) {
    const quiet = window.CrewSightQuietHours;
    if (!quiet) return;
    quiet.setBannerVisible?.('quietHoursBanner', paused, {
        parent: document.body,
        insertBefore: document.getElementById('hubStatsBar') || document.querySelector('main'),
    });
    const ts = document.getElementById('lastUpdate');
    if (ts && paused) {
        ts.textContent = quiet.MESSAGE || 'Monitoring paused overnight';
    }
    const err = document.getElementById('rnzSnapshotError');
    if (err && paused) {
        err.hidden = true;
        err.textContent = '';
    }
}

function currentPollIntervalMs() {
    if (typeof document !== 'undefined' && document.hidden && SAFETY_THEME.mapRefreshHiddenMs) {
        return mapRefreshHiddenMs();
    }
    return mapRefreshMs();
}

function startPolling() {
    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
    if (isKriDemoMode()) return;
    if (!isLiveUpdatesEnabled()) return;
    if (window.CrewSightQuietHours?.isQuietHours?.()) {
        applyQuietHoursUi(true);
        return;
    }
    applyQuietHoursUi(false);
    pollTimer = setInterval(updateData, currentPollIntervalMs());
}

function onMapVisibilityChange() {
    if (!pollTimer || isKriDemoMode() || !isLiveUpdatesEnabled()) return;
    startPolling();
    if (!document.hidden) {
        void updateData();
    }
}

function stopPolling() {
    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
    deviceLiveTrails.clear();
    if (window.RowsafeMapSmooth) window.RowsafeMapSmooth.clearTracks();
    redrawLiveTrail();
}

function wireLiveToggle() {
    const toggle = document.getElementById('liveUpdatesToggle');
    if (!toggle) return;
    toggle.addEventListener('change', () => {
        if (isKriDemoMode()) return;
        if (isLiveUpdatesEnabled()) {
            startPolling();
            updateData();
        } else {
            stopPolling();
        }
    });
}

function wireFleetDockResize() {
    const dock = document.getElementById('rnzFleetDock');
    if (!dock || dock.dataset.rnzResizeBound === '1') return;
    dock.dataset.rnzResizeBound = '1';
    dock.addEventListener('toggle', () => {
        setTimeout(() => map && map.invalidateSize(), 80);
    });
}

function buildGroupLookup(groupList) {
    const map = new Map();
    for (const g of Array.isArray(groupList) ? groupList : []) {
        if (!g || g.id == null) continue;
        const id = Number(g.id);
        if (!Number.isFinite(id)) continue;
        const name =
            typeof g.name === 'string' && g.name.trim() ? g.name.trim() : `Group ${g.id}`;
        map.set(id, name);
    }
    return map;
}

function groupLabelForDevice(device) {
    const raw = device && (device.groupId ?? device.groupid);
    if (raw == null || raw === '') return '—';
    const id = Number(raw);
    if (!Number.isFinite(id)) return '—';
    if (groupLookup.has(id)) return groupLookup.get(id);
    return `Group #${id}`;
}

function mergeDevicesFromPositions(deviceList, positionsMap) {
    const list = Array.isArray(deviceList) ? deviceList.slice() : [];
    const seen = new Set(list.map((d) => d && d.id).filter((id) => id != null));

    for (const key of Object.keys(positionsMap)) {
        const id = Number(key);
        if (!Number.isFinite(id) || seen.has(id)) continue;
        const pos = positionsMap[id];
        let name = `Device ${id}`;
        if (pos && typeof pos.deviceName === 'string' && pos.deviceName.trim()) {
            name = pos.deviceName.trim();
        }
        list.push({ id, name });
        seen.add(id);
    }

    list.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' }));
    return list;
}

function isPositionRecent(fixTime) {
    const fixTimeDate = new Date(fixTime);
    const now = new Date();
    return (now - fixTimeDate) / (1000 * 60) < 5;
}

/** RowSafe drops the map dot 5 minutes after the last report. Capsize pins stay. */
function shouldHideStaleRowsafeMarker(device, position) {
    if (SAFETY_THEME.id !== 'rnz') return false;
    if (!device || !position) return false;
    if (activeCapsizeDeviceIds.has(device.id) || respondingCapsizeDeviceIds.has(device.id)) {
        return false;
    }
    if (position.attributes?.capsize === true) return false;
    return !isPositionRecent(position.fixTime);
}

function isFixWithinMinutes(fixTime, maxMinutes) {
    const fixTimeDate = new Date(fixTime);
    if (Number.isNaN(fixTimeDate.getTime())) return false;
    const now = new Date();
    return (now - fixTimeDate) / (1000 * 60) <= maxMinutes;
}

/** Moving recently: fix age and speed at or above slow/stopped threshold. */
function isMovingRecently(pos, maxFixAgeMinutes, minSpeedMps) {
    if (!pos || !pos.fixTime) return false;
    if (!isFixWithinMinutes(pos.fixTime, maxFixAgeMinutes)) return false;
    if (typeof pos.speed !== 'number' || Number.isNaN(pos.speed)) return false;
    return pos.speed >= minSpeedMps;
}

function liveTrailSettings() {
    if (isKriDemoMode()) {
        return {
            ttlMs: KRI_DEMO_TRAIL_TTL_MS,
            dedupeMoveM: KRI_DEMO_TRAIL_DEDUPE_MOVE_M,
            dedupeMs: KRI_DEMO_TRAIL_DEDUPE_MS,
            skipRecentCheck: true,
            useLines: true,
        };
    }
    return {
        ttlMs: LIVE_TRAIL_TTL_MS,
        dedupeMoveM: LIVE_TRAIL_DEDUPE_MOVE_M,
        dedupeMs: LIVE_TRAIL_DEDUPE_MS,
        skipRecentCheck: false,
        useLines: false,
    };
}

function speedMpsForTrailColor(speed) {
    return window.AltitudeHdSpeedColor.speedMpsForColor(speed);
}

function trailSpeedToColor(speedMps) {
    return window.AltitudeHdSpeedColor.speedToRainbowColor(speedMps);
}

function recordLiveTrailSamples() {
    if (!isLiveUpdatesEnabled() && !isKriDemoMode()) return;
    if (!isLiveTrailVisible()) {
        if (deviceLiveTrails.size) {
            deviceLiveTrails.clear();
            redrawLiveTrail();
        }
        return;
    }
    const { ttlMs, dedupeMoveM, dedupeMs, skipRecentCheck } = liveTrailSettings();
    const now = Date.now();
    const deviceIdSet = new Set(devices.map((d) => d.id));

    for (const id of [...deviceLiveTrails.keys()]) {
        if (!deviceIdSet.has(id)) {
            deviceLiveTrails.delete(id);
            continue;
        }
        const pruned = deviceLiveTrails.get(id).filter((p) => now - p.addedAt <= ttlMs);
        if (pruned.length === 0) {
            deviceLiveTrails.delete(id);
        } else {
            deviceLiveTrails.set(id, pruned);
        }
    }

    for (const d of devices) {
        const pos = positions[d.id];
        if (
            !pos ||
            typeof pos.latitude !== 'number' ||
            typeof pos.longitude !== 'number' ||
            Number.isNaN(pos.latitude) ||
            Number.isNaN(pos.longitude) ||
            (!skipRecentCheck && !isPositionRecent(pos.fixTime))
        ) {
            continue;
        }

        let arr = deviceLiveTrails.get(d.id);
        if (!arr) {
            arr = [];
            deviceLiveTrails.set(d.id, arr);
        }
        arr = arr.filter((p) => now - p.addedAt <= ttlMs);

        const last = arr[arr.length - 1];
        if (
            last &&
            haversineM(last.lat, last.lng, pos.latitude, pos.longitude) < dedupeMoveM &&
            now - last.addedAt < dedupeMs
        ) {
            deviceLiveTrails.set(d.id, arr);
            continue;
        }

        const CS = window.RowsafeCoachSpeed;
        const resolved = CS ? CS.resolveCoachSpeedMps(pos) : null;
        const spd =
            resolved != null
                ? resolved
                : typeof pos.speed === 'number' && !Number.isNaN(pos.speed)
                  ? pos.speed
                  : 0;
        arr.push({ lat: pos.latitude, lng: pos.longitude, speed: spd, addedAt: now });
        deviceLiveTrails.set(d.id, arr);
    }
}

function redrawLiveTrail() {
    if (!liveTrailLayer || !map) return;
    liveTrailLayer.clearLayers();
    if (!isLiveTrailVisible()) return;
    const { ttlMs, useLines } = liveTrailSettings();
    const now = Date.now();

    for (const arr of deviceLiveTrails.values()) {
        const points = arr.filter((p) => now - p.addedAt <= ttlMs);
        if (points.length === 0) continue;

        if (useLines && points.length >= 2) {
            for (let i = 1; i < points.length; i += 1) {
                const a = points[i - 1];
                const b = points[i];
                const color = trailSpeedToColor(speedMpsForTrailColor(b.speed));
                L.polyline(
                    [
                        [a.lat, a.lng],
                        [b.lat, b.lng],
                    ],
                    {
                        color,
                        weight: 2,
                        opacity: 0.55,
                        lineCap: 'round',
                        lineJoin: 'round',
                        interactive: false,
                    },
                ).addTo(liveTrailLayer);
            }
            continue;
        }

        for (const p of points) {
            const color = trailSpeedToColor(speedMpsForTrailColor(p.speed));
            L.circleMarker([p.lat, p.lng], {
                radius: 4,
                weight: 1,
                color: 'rgba(0,0,0,0.28)',
                fillColor: color,
                fillOpacity: 0.82,
                interactive: false,
            }).addTo(liveTrailLayer);
        }
    }
}

function formatDateTime(dateString) {
    const date = new Date(dateString);
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${hours}:${minutes}:${seconds}`;
}

function setMarkerCapsizeFlash(marker, active) {
    if (!marker) return;
    const el = typeof marker.getElement === 'function' ? marker.getElement() : marker._path;
    if (!el) return;
    const boat = el.querySelector?.('.kri-boat-marker');
    if (boat) {
        boat.classList.toggle('rnz-marker-capsize', !!active);
        return;
    }
    el.classList.toggle('rnz-marker-capsize', !!active);
}

function isKriDemoBoatDevice(device) {
    return isKriDemoMode() && window.KriSafetyMarkers?.isDemoBoatDevice?.(device);
}

function resolvePositionHeading(position) {
    const compass = position?.attributes?.compass;
    if (typeof compass === 'number' && Number.isFinite(compass)) return compass;
    if (typeof position?.courseHeading === 'number' && Number.isFinite(position.courseHeading)) {
        return position.courseHeading;
    }
    if (typeof position?.course === 'number' && Number.isFinite(position.course)) {
        return position.course;
    }
    return 0;
}

/** Raw GPS for safety; display glide uses RowsafeMapSmooth (client-only). */
function syncMapDisplayTracks() {
    if (!window.RowsafeMapSmooth) return;
    window.RowsafeMapSmooth.syncTracks(devices, positions, {
        isOnline: (pos) => isPositionRecent(pos.fixTime),
    });
}

function markerDisplayLatLng(device, position) {
    const raw = { lat: position.latitude, lon: position.longitude };
    if (!window.RowsafeMapSmooth) return raw;
    const display = window.RowsafeMapSmooth.displayLatLng(device.id);
    return display || raw;
}

function updateKriDemoBoatMarker(device, position, latlng, fill, stroke, capsizeAlert) {
    const markersApi = window.KriSafetyMarkers;
    if (!markersApi?.createIcon) return null;

    const heading = resolvePositionHeading(position);
    const kind = device.demoMarkerKind === 'safety' ? 'safety' : 'shell';
    const size = markersApi.getBoatPixelSize?.(map, position.latitude, kind) ?? { w: 14, h: 38 };
    const icon = markersApi.createIcon({
        kind,
        fill,
        stroke,
        heading,
        capsize: capsizeAlert,
        width: size.w,
        height: size.h,
    });
    if (!icon) return null;

    const z = device.demoMarkerKind === 'safety' ? 450 : 350;
    let marker = markersByDeviceId.get(device.id);
    const needsReplace = marker && typeof marker.setRadius === 'function';

    if (!marker || needsReplace) {
        if (marker) marker.remove();
        marker = L.marker(latlng, { icon, zIndexOffset: z }).addTo(map);
        markersByDeviceId.set(device.id, marker);
    } else {
        marker.setLatLng(latlng);
        marker.setIcon(icon);
        marker.setZIndexOffset(z);
    }
    return marker;
}

function syncCapsizeMapAlertUi() {
    if (!SAFETY_THEME.enableCapsize) return;
    const mapStage = document.querySelector('.rnz-map-stage');
    if (mapStage) {
        mapStage.classList.toggle('rnz-map-stage--capsize-alert', activeCapsizeDeviceIds.size > 0);
    }
}

function updateMapMarkers() {
    if (!map) return;

    syncMapDisplayTracks();

    const latlngs = [];
    const seenIds = new Set();

    devices.forEach((device) => {
        const position = positions[device.id];
        if (
            !position ||
            typeof position.latitude !== 'number' ||
            typeof position.longitude !== 'number' ||
            Number.isNaN(position.latitude) ||
            Number.isNaN(position.longitude) ||
            shouldHideStaleRowsafeMarker(device, position)
        ) {
            const existing = markersByDeviceId.get(device.id);
            if (existing) {
                existing.remove();
                markersByDeviceId.delete(device.id);
            }
            return;
        }

        seenIds.add(device.id);
        const { lat, lon } = markerDisplayLatLng(device, position);
        const latlng = [lat, lon];
        const online = isPositionRecent(position.fixTime);
        const capsizeAlert = activeCapsizeDeviceIds.has(device.id);
        const capsizeResponding = !capsizeAlert && respondingCapsizeDeviceIds.has(device.id);
        const critical = showBoundaryCriticalAlert(device, position);
        let fill = critical ? '#fecaca' : online ? '#14b8a6' : '#94a3b8';
        let stroke = critical ? '#b91c1c' : online ? '#0f766e' : '#475569';
        const coachLaunch =
            String(device?.attributes?.role || position?.attributes?.role || '').toLowerCase() ===
                'coach' ||
            String(device?.attributes?.source || position?.attributes?.source || '').toLowerCase() ===
                'manager' ||
            String(device?.attributes?.boatClass || position?.attributes?.boatClass || '').toLowerCase() ===
                'coach' ||
            /^coach\s/i.test(String(device?.uniqueId || device?.name || ''));
        if (capsizeAlert) {
            fill = '#fecaca';
            stroke = '#b91c1c';
        } else if (capsizeResponding) {
            fill = '#fde68a';
            stroke = '#b45309';
        } else if (isKriDemoMode()) {
            if (device.demoMarkerFill) {
                fill = device.demoMarkerFill;
                stroke = device.demoMarkerStroke || device.demoMarkerFill;
            } else {
                fill = '#60a5fa';
                stroke = '#1e40af';
            }
        } else if (deviceColorsEnabled()) {
            const palette = devicePalette(device.id);
            if (palette) {
                fill = palette.fill;
                stroke = palette.stroke;
            }
        }
        if (coachLaunch && !capsizeAlert && !capsizeResponding) {
            fill = '#f59e0b';
            stroke = '#b45309';
        }
        const fillOpacity =
            capsizeAlert || capsizeResponding || critical
                ? 0.92
                : online || deviceColorsEnabled()
                  ? 0.92
                  : 0.55;
        const radius = capsizeAlert || capsizeResponding || critical ? 14 : 11;
        const weight = capsizeAlert || capsizeResponding || critical ? 3 : 2;

        let marker;
        if (isKriDemoBoatDevice(device)) {
            marker = updateKriDemoBoatMarker(device, position, latlng, fill, stroke, capsizeAlert);
        } else {
            const existing = markersByDeviceId.get(device.id);
            if (existing && typeof existing.setRadius !== 'function') {
                existing.remove();
                markersByDeviceId.delete(device.id);
            }
            marker = markersByDeviceId.get(device.id);
            if (!marker) {
                marker = L.circleMarker(latlng, {
                    radius,
                    weight,
                    color: stroke,
                    fillColor: fill,
                    fillOpacity,
                    className: capsizeAlert
                        ? 'rnz-marker-capsize'
                        : capsizeResponding
                          ? 'rnz-marker-capsize-responding'
                          : '',
                }).addTo(map);
                markersByDeviceId.set(device.id, marker);
            } else {
                marker.setLatLng(latlng);
                marker.setStyle({ fillColor: fill, color: stroke, radius, weight, fillOpacity });
                setMarkerCapsizeFlash(marker, capsizeAlert);
                const el = typeof marker.getElement === 'function' ? marker.getElement() : marker._path;
                el?.classList.toggle('rnz-marker-capsize-responding', !!capsizeResponding && !capsizeAlert);
            }
        }

        if (marker) {
            const athleteId = athleteIdForDevice(device);
            const pace = formatDevicePace(position, device.name, athleteId);
            const fix = formatDateTime(position.fixTime);
            const addr = escapeHtml(position.address || 'Unknown');
            const crew = deviceCrewFields(device);
            const label = `${crew.title || device.name || 'Boat'}  ${pace}`;
            const tip = marker.getTooltip?.();
            if (!tip) {
                marker.bindTooltip(label, {
                    permanent: true,
                    direction: 'top',
                    offset: [0, -6],
                    className: 'rnz-boat-label',
                    opacity: 1,
                });
            } else if (tip.getContent() !== label) {
                tip.setContent(label);
            }
            const crewLine = crew.detail
                ? `<div class="rnz-popup-crew">${escapeHtml(crew.detail)}</div>`
                : athleteId
                  ? `<div><strong>Athlete:</strong> ${escapeHtml(athleteId)}</div>`
                  : '';
            const capsizeLine = capsizeAlert
                ? `<div><strong>Capsize:</strong> Active — not acknowledged</div>`
                : capsizeResponding
                  ? `<div><strong>Capsize:</strong> ${escapeHtml(
                        window.AltitudeHdCapsizeAlarm?.onTheWayLine?.(
                            position?.attributes?.capsizeRespondingBy || position?.capsizeRespondingBy,
                        ) || 'A coach is on the way',
                    )}</div>`
                  : '';
            const palette = devicePalette(device.id);
            const popupAccent = palette
                ? `<div class="rnz-popup-accent" style="background:${palette.fill}"></div>`
                : '';
            marker.bindPopup(
                popupAccent +
                    `<div class="rnz-popup-body">` +
                    `<div class="rnz-popup-title">${escapeHtml(crew.title)}</div>` +
                    crewLine +
                    capsizeLine +
                    `<div><strong>Pace:</strong> ${pace}</div>` +
                    `<div><strong>Last fix:</strong> ${fix}</div>` +
                    `<div><strong>Location:</strong> ${addr}</div></div>`,
                { maxWidth: 340, minWidth: 220, className: palette ? 'rnz-popup--device' : '' },
            );
        }

        latlngs.push(latlng);
    });

    const orphanIds = [...markersByDeviceId.keys()].filter((id) => !seenIds.has(id));
    orphanIds.forEach((id) => {
        const marker = markersByDeviceId.get(id);
        if (marker) marker.remove();
        markersByDeviceId.delete(id);
    });

    if (latlngs.length > 0 && !mapInitialFitDone && !mapFollowFleet) {
        map.fitBounds(L.latLngBounds(latlngs), { padding: [48, 48], maxZoom: 15 });
        mapInitialFitDone = true;
    }

    const hadInitialFit = mapInitialFitDone;
    followActiveDevicesOnMap(!hadInitialFit && latlngs.length > 0);
    if (latlngs.length > 0 && mapFollowFleet) {
        mapInitialFitDone = true;
    }
    updateRnzLiveSpeedChart();
}

function renderFenceAndLists(parts, stoppedState) {
    if (SAFETY_THEME.disableBoundaryWarnings) {
        return;
    }

    const warnEl = document.getElementById('rnzWarningsList');
    const warnBox = document.getElementById('rnzWarningBox');

    const warnings = [];
    const now = Date.now();

    if (parts.length > 0) {
        for (const d of devices) {
            const pos = positions[d.id];
            if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') continue;
            const inside = isInsideBoundaryParts(pos.latitude, pos.longitude, parts);
            if (!inside) {
                if (isCriticalOutsideAlert(d, pos, parts, stoppedState)) {
                    const fixMs = pos.fixTime ? new Date(pos.fixTime).getTime() : 0;
                    const fixAgeMs = fixMs > 0 ? now - fixMs : null;
                    const slow = typeof pos.speed === 'number' && pos.speed < STOP_SPEED_MPS;
                    const st = stoppedState[d.id];
                    let detail = 'No fix for 30+ min';
                    if (fixAgeMs != null && fixAgeMs < STOP_MIN_MS && slow && st) {
                        detail = `Stationary outside ~${Math.floor((now - st.t) / 60000)} min`;
                    } else if (fixAgeMs != null && fixAgeMs >= STOP_MIN_MS) {
                        detail = `Last fix ${Math.floor(fixAgeMs / 60000)} min ago`;
                    }
                    warnings.push({ device: d, pos, detail });
                }
            }
        }
    }

    if (isKriDemoMode()) {
        for (const d of devices) {
            if (!d.demoBoundaryWarning) continue;
            const pos = positions[d.id];
            if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') continue;
            if (warnings.some((w) => w.device.id === d.id)) continue;
            warnings.push({ device: d, pos, detail: 'Stationary in dam zone (demo)' });
        }
    }

    if (warnEl && warnBox) {
        if (warnings.length === 0) {
            if (SAFETY_THEME.warningsEmptyVisible) {
                warnBox.hidden = false;
                if (warnBox.tagName === 'DETAILS') warnBox.open = false;
                warnEl.innerHTML = `<p class="rnz-list-empty">${escapeHtml(SAFETY_THEME.warningsEmptyMessage || 'No active warnings.')}</p>`;
            } else {
                warnBox.hidden = true;
                warnEl.innerHTML = '';
            }
        } else {
            warnBox.hidden = false;
            if (warnBox.tagName === 'DETAILS') warnBox.open = true;
            warnEl.innerHTML =
                '<ul class="rnz-alert-list rnz-alert-list--critical">' +
                warnings
                    .map((w) => {
                        const pos = w.pos;
                        const hasLoc =
                            pos &&
                            typeof pos.latitude === 'number' &&
                            typeof pos.longitude === 'number' &&
                            !Number.isNaN(pos.latitude) &&
                            !Number.isNaN(pos.longitude);
                        const nameHtml = hasLoc
                            ? `<button type="button" class="device-name--fly device-name--fly-inline" data-fly-lat="${pos.latitude}" data-fly-lng="${pos.longitude}" data-device-id="${w.device.id}" title="Show on map">${escapeHtml(w.device.name)}</button>`
                            : `<strong>${escapeHtml(w.device.name)}</strong>`;
                        const boundary = SAFETY_THEME.boundaryLabel || 'boundary';
                        return `<li>${nameHtml} — ${escapeHtml(w.detail)} (outside ${escapeHtml(boundary)}).</li>`;
                    })
                    .join('') +
                '</ul>';
        }
    }

    if (document.body?.classList.contains('kri-page')) {
        lastKriWarningCount = warnings.length;
        updateKriHubStatsFromUi(warnings.length, countOnWaterBoats(parts));
    }
}

async function syncRowsafeCapsizeDayLog() {
    const log = window.CrewSightCapsizeDayLog;
    const alarm = window.AltitudeHdCapsizeAlarm;
    if (!log) return;
    const activeIds = [];
    const seen = new Set();
    for (const d of devices || []) {
        const pos = positions[d.id] ?? positions[d.uniqueId];
        const tipped = Boolean(pos?.capsize) || Boolean(alarm?.readAlarm?.(pos));
        if (!tipped) continue;
        const uniqueId = String(d.uniqueId || d.name || d.id || '').trim();
        if (!uniqueId || seen.has(uniqueId)) continue;
        seen.add(uniqueId);
        activeIds.push(uniqueId);
        log.upsertActive({
            deviceId: uniqueId,
            name: d.name || uniqueId,
            lat: pos?.latitude,
            lon: pos?.longitude,
        });
        if (alarm?.isAlertResponding?.(d.id, pos) || alarm?.readPhase?.(pos) === 'responding') {
            const who =
                String(pos?.attributes?.capsizeRespondingBy || pos?.capsizeRespondingBy || '').trim() ||
                'A coach';
            log.acknowledge([uniqueId], who, pos?.attributes?.capsizeRespondingSource || 'remote');
        }
    }
    const listEl = document.getElementById('safetyCapsizeLog');
    log.renderList(listEl);
    let serverOk = false;
    if (typeof log.fetchShared === 'function') {
        try {
            const events = await log.fetchShared();
            if (Array.isArray(events)) {
                log.replaceFromServer(events);
                serverOk = true;
            }
        } catch {
            /* keep local log if proxy/API is down */
        }
    }
    if (!serverOk) log.markMissingCleared(activeIds);
    log.renderList(listEl);
}

function renderCapsizeAlerts() {
    if (!SAFETY_THEME.enableCapsize || !window.AltitudeHdCapsizeAlarm) return;
    const listEl = document.getElementById('safetyCapsizeList');
    const alerts = window.AltitudeHdCapsizeAlarm.updateCapsizeAlerts(devices, positions);
    activeCapsizeDeviceIds = new Set(
        alerts.filter((a) => a.phase !== 'responding').map((a) => a.deviceId),
    );
    respondingCapsizeDeviceIds = new Set(
        alerts.filter((a) => a.phase === 'responding').map((a) => a.deviceId),
    );
    syncCapsizeMapAlertUi();
    window.AltitudeHdCapsizeAlarm.renderCapsizePanel(
        listEl,
        alerts,
        () => {
            syncRowsafeCapsizeDayLog();
            renderCapsizeAlerts();
            updateMapMarkers();
            renderFleetDevices();
        },
        { alwaysVisible: SAFETY_THEME.capsizePanelAlwaysVisible },
    );
    document.body.classList.toggle('rnz-has-alarm', alerts.length > 0);
    syncRowsafeCapsizeDayLog();
}

function rowsafeSnapshotFetch(options = {}) {
    const ts = window.AltitudeHdTrackerSource;
    if (ts) return ts.fetchSnapshot(options);
    const bus = window.AltitudeHdTraccarSnapshot;
    if (bus) return bus.fetchSnapshot(options);
    const params = new URLSearchParams({ action: 'snapshot' });
    if (options.refreshGeofences) params.set('refreshGeofences', '1');
    if (window.AltitudeHdTrackerSource) {
        window.AltitudeHdTrackerSource.applySource(params);
    }
    return fetch(`${API_BASE}?${params.toString()}`)
        .then(async (response) => {
            const data = await response.json().catch(() => ({}));
            return {
                ok: response.ok,
                status: response.status,
                data,
                error: response.ok ? null : data.error || `Request failed: ${response.status}`,
            };
        })
        .catch((err) => ({
            ok: false,
            status: 0,
            data: {},
            error: err.message || 'Network error',
        }));
}

function rowsafePositionsFetch(options = {}) {
    const ts = window.AltitudeHdTrackerSource;
    if (ts) return ts.fetchPositions(options);
    const bus = window.AltitudeHdTraccarSnapshot;
    if (bus) return bus.fetchPositions(options);
    const params = new URLSearchParams({ action: 'positions' });
    if (window.AltitudeHdTrackerSource) {
        window.AltitudeHdTrackerSource.applySource(params);
    }
    return fetch(`${API_BASE}?${params.toString()}`)
        .then(async (response) => {
            const data = await response.json().catch(() => ({}));
            return {
                ok: response.ok,
                status: response.status,
                data,
                error: response.ok ? null : data.error || `Request failed: ${response.status}`,
            };
        })
        .catch((err) => ({
            ok: false,
            status: 0,
            data: {},
            error: err.message || 'Network error',
        }));
}

function pruneFollowDeviceSelection() {
    if (!followExcludedDeviceIds.size && !followLegacyIncludedIds) return;
    migrateLegacyFollowSelectionIfNeeded();
    if (!followExcludedDeviceIds.size) return;
    const candidateIds = new Set(getActiveFollowCandidates().map((t) => normalizeDeviceId(t.device.id)));
    for (const id of [...followExcludedDeviceIds]) {
        let found = false;
        for (const candidateId of candidateIds) {
            if (deviceIdsEqual(id, candidateId)) {
                found = true;
                break;
            }
        }
        if (!found) followExcludedDeviceIds.delete(id);
    }
    saveFollowExcludedDeviceIds();
}

function applySnapshotResult(result) {
    if (!result?.ok) {
        showError(result?.error || `Request failed: ${result?.status ?? ''}`);
        return false;
    }

    const data = result.data;
    const isLite = data.lite === true;
    const rawDevices = Array.isArray(data.devices) ? data.devices : [];
    positions = {};
    (Array.isArray(data.positions) ? data.positions : []).forEach((pos) => {
        if (pos && pos.deviceId != null) {
            const key = normalizeDeviceId(pos.deviceId);
            if (key != null) positions[key] = pos;
        }
    });

    if (!isLite) {
        geofences = Array.isArray(data.geofences) ? data.geofences : [];
        groups = Array.isArray(data.groups) ? data.groups : [];
        groupLookup = buildGroupLookup(groups);
        lastFullSnapshotAt = Date.now();
    }

    devices = mergeDevicesFromPositions(rawDevices, positions);
    syncDeviceColorRegistry();
    pruneFollowDeviceSelection();

    const { geofences: matched } = getMatchedGeofences(geofences);
    const parts = boundaryPartsFromGeofences(matched);
    const stoppedState = updateStoppedTracking(parts);

    lastFenceParts = parts;
    lastStoppedState = stoppedState;

    if (!isLite) {
        drawGeofencesOnMap(geofences, matched);
    }
    renderFenceAndLists(parts, stoppedState);
    renderCapsizeAlerts();
    clearSnapshotError();
    refreshKriAthleteSearch(parts);
    renderFleetDevices();
    renderOnWaterBoats(parts);
    recordLiveTrailSamples();
    updateMapMarkers();
    redrawLiveTrail();
    updateTimestamp();

    if (map) {
        requestAnimationFrame(() => map.invalidateSize());
    }

    try {
        window.dispatchEvent(
            new CustomEvent('rowsafe:snapshot', {
                detail: { devices, positions, polledAt: Date.now() },
            }),
        );
    } catch {
        /* ignore */
    }

    return true;
}

async function updateData(options = {}) {
    if (isKriDemoMode()) {
        applyDemoSnapshotToUi();
        return;
    }
    if (window.CrewSightQuietHours?.isQuietHours?.()) {
        applyQuietHoursUi(true);
        stopPolling();
        return;
    }
    try {
        const needFull =
            options.forceSnapshot ||
            !lastFullSnapshotAt ||
            Date.now() - lastFullSnapshotAt >= fullSnapshotRefreshMs();
        const fetchOpts = {};
        if (options.forceSnapshot) fetchOpts.force = true;
        if (options.directSnapshot) fetchOpts.direct = true;
        if (needFull && lastFullSnapshotAt && !options.forceSnapshot) {
            fetchOpts.refreshGeofences = true;
        }
        const result = needFull
            ? await rowsafeSnapshotFetch(fetchOpts)
            : await rowsafePositionsFetch(fetchOpts);
        applySnapshotResult(result);
    } catch (error) {
        console.error('Error loading snapshot:', error);
        showError(error.message || 'Failed to load device data');
    }
}

function isWalkupCheckInDevice(device) {
    const attrs = device?.attributes || {};
    return attrs.noGps === true || String(attrs.source || '').toLowerCase() === 'walkup';
}

function renderFleetDevices() {
    const container = document.getElementById('rnzFleetDevicesList');
    if (!container) return;

    if (devices.length === 0) {
        container.innerHTML =
            '<div class="error rnz-fleet-dock-error">No devices or positions for this account. Check Vercel environment variables (Traccar credentials).</div>';
        return;
    }

    let html = '';

    devices.forEach((device) => {
        const position = positions[device.id];
        const walkup = isWalkupCheckInDevice(device);
        const isOnline = walkup || (position && isPositionRecent(position.fixTime));
        const statusClass = isOnline ? 'online' : 'offline';
        const statusText = walkup ? 'Check-in' : isOnline ? 'Online' : 'Offline';
        const critical = showBoundaryCriticalAlert(device, position);
        const capsizeAlert = activeCapsizeDeviceIds.has(device.id);
        const capsizeResponding = !capsizeAlert && respondingCapsizeDeviceIds.has(device.id);
        const rowCriticalClass = critical ? ' rnz-fleet-row--critical' : '';
        const rowCapsizeClass = capsizeAlert
            ? ' rnz-fleet-row--capsize-alert'
            : capsizeResponding
              ? ' rnz-fleet-row--capsize-responding'
              : '';
        const groupName = escapeHtml(groupLabelForDevice(device));
        const hasLoc =
            position &&
            typeof position.latitude === 'number' &&
            typeof position.longitude === 'number' &&
            !Number.isNaN(position.latitude) &&
            !Number.isNaN(position.longitude);
        const crew = deviceCrewFields(device);
        const nameHtml = hasLoc
            ? `<button type="button" class="device-name device-name--fly rnz-fleet-name-btn" data-fly-lat="${position.latitude}" data-fly-lng="${position.longitude}" data-device-id="${device.id}" title="Show on map">${escapeHtml(crew.title)}</button>`
            : `<span class="rnz-fleet-name">${escapeHtml(crew.title)}</span>`;
        const walkupMeta = walkup
            ? `<span class="rnz-fleet-walkup" title="Logbook check-in (no GPS)">No GPS · logbook</span>`
            : '';

        html += `
            <div class="rnz-fleet-row${rowCriticalClass}${rowCapsizeClass}${walkup ? ' rnz-fleet-row--walkup' : ''}">
                <div class="rnz-fleet-row-top">
                    ${nameHtml}
                    <span class="device-status ${statusClass}">${statusText}</span>
                </div>
                <div class="rnz-fleet-meta rnz-fleet-meta--split">
                    ${
                        crew.detail
                            ? `<span class="rnz-fleet-crew">${escapeHtml(crew.detail)}</span>`
                            : `<span class="rnz-fleet-group" title="Traccar group">Group: <strong>${groupName}</strong></span>`
                    }
                    ${walkupMeta}
                </div>
            </div>
        `;
    });

    container.innerHTML = html;
}

function renderOnWaterBoats(boundaryParts) {
    const el = document.getElementById('rnzOnWaterBoatsList');
    if (!el) return;

    if (SAFETY_THEME.onWaterMode === 'active-recent') {
        const activeMin = SAFETY_THEME.onWaterActiveMinutes ?? 5;
        const rnzParts = boundaryParts && boundaryParts.length ? boundaryParts : lastFenceParts;
        const core = window.RnzSafetyCore;
        const boats = [];
        const walkups = [];

        for (const d of devices) {
            if (isWalkupCheckInDevice(d)) {
                walkups.push({
                    device: d,
                    pos: null,
                    distM: null,
                    geofenceLabel: 'Logbook check-in',
                    walkup: true,
                });
                continue;
            }
            const pos = positionForDevice(d);
            if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') continue;
            if (Number.isNaN(pos.latitude) || Number.isNaN(pos.longitude)) continue;
            const recentActive =
                core?.isRecentlyActiveForOnWater?.(pos, d, activeMin) ||
                isFixWithinMinutes(pos.fixTime, activeMin);
            if (!recentActive) continue;
            const distM =
                core?.distanceFromRnzM?.(pos.latitude, pos.longitude, rnzParts) ?? null;
            const geofenceLabel = formatGeofenceAtPoint(pos.latitude, pos.longitude);
            boats.push({ device: d, pos, distM, geofenceLabel, walkup: false });
        }

        boats.sort((a, b) =>
            String(a.device.name).localeCompare(String(b.device.name), undefined, { sensitivity: 'base' }),
        );
        walkups.sort((a, b) =>
            String(a.device.name).localeCompare(String(b.device.name), undefined, { sensitivity: 'base' }),
        );
        const all = [...walkups, ...boats];

        if (all.length === 0) {
            el.innerHTML = `<p class="rnz-list-empty">No devices with a recent GPS fix or walk-up check-in in the last ${activeMin} minutes.</p>`;
            return;
        }

        el.innerHTML = all
            .map(({ device, pos, distM, geofenceLabel, walkup }) => {
                const followUi = walkup
                    ? { cardClasses: ' rnz-onwater-card--walkup', headExtra: '' }
                    : onWaterFollowUi(device.id);
                const palette = devicePalette(device.id);
                const colorAttrs = palette
                    ? ` style="--rnz-device-color:${palette.fill};--rnz-device-stroke:${palette.stroke}"`
                    : '';
                const colorMark = palette
                    ? `<span class="rnz-onwater-color-mark" style="background:${palette.fill}" aria-hidden="true"></span>`
                    : '';
                const crew = deviceCrewFields(device);
                const nameHtml = walkup
                    ? `<span class="rnz-onwater-card-name">${escapeHtml(crew.title)}</span>`
                    : `<button type="button" class="rnz-onwater-card-name device-name--fly" ` +
                      `data-fly-lat="${pos.latitude}" data-fly-lng="${pos.longitude}" data-device-id="${device.id}" ` +
                      `title="Find and follow on map">${escapeHtml(crew.title)}</button>`;
                const pace = walkup ? '—' : formatDevicePace(pos, device.name, athleteIdForDevice(device));
                const stroke = walkup ? '—' : formatStrokeRate(pos);
                const fromRnz = walkup ? '—' : formatDistanceFromRnz(distM);
                const crewMeta = crew.detail
                    ? `<p class="rnz-onwater-card-crew">${escapeHtml(crew.detail)}</p>`
                    : '';
                return (
                    `<article class="rnz-onwater-card${followUi.cardClasses}${palette ? ' rnz-onwater-card--device-color' : ''}" data-device-id="${device.id}"${colorAttrs}>` +
                    `<div class="rnz-onwater-card-head">` +
                    colorMark +
                    `<div class="rnz-onwater-card-titles">` +
                    nameHtml +
                    crewMeta +
                    `</div>` +
                    `${followUi.headExtra}` +
                    `</div>` +
                    `<dl class="rnz-onwater-stats">` +
                    `<div class="rnz-onwater-stat rnz-onwater-stat--pace"><dt>Pace</dt><dd>${pace}</dd></div>` +
                    `<div class="rnz-onwater-stat rnz-onwater-stat--stroke"><dt>Stroke</dt><dd>${stroke}</dd></div>` +
                    `<div class="rnz-onwater-stat rnz-onwater-stat--distance"><dt>From RNZ</dt><dd>${fromRnz}</dd></div>` +
                    `</dl>` +
                    `<p class="rnz-onwater-geofence">` +
                    `<span class="rnz-onwater-geofence-label">${walkup ? 'Status' : 'Geofence'}</span> ` +
                    `<span class="rnz-onwater-geofence-value">${escapeHtml(geofenceLabel)}</span>` +
                    `</p></article>`
                );
            })
            .join('');
        bindOnWaterFollowButtons(el);
        return;
    }

    const usesExclude = typeof SAFETY_THEME.onWaterExcludeGeofenceName === 'function';
    const parts = getOnWaterBoundaryParts(boundaryParts);
    const label = onWaterBoundaryLabel();

    if (usesExclude && (!parts || parts.length === 0)) {
        el.innerHTML =
            `<p class="rnz-list-empty">Define a ${escapeHtml(label)} geofence in Traccar to detect boats on the lake.</p>`;
        return;
    }

    if (!parts || parts.length === 0) {
        el.innerHTML =
            `<p class="rnz-list-empty">${escapeHtml(SAFETY_THEME.emptyBoundaryHint || 'Define geofences in Traccar to detect boats outside the boundary.')}</p>`;
        return;
    }

    const boats = [];
    for (const d of devices) {
        const pos = positions[d.id];
        if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') continue;
        if (Number.isNaN(pos.latitude) || Number.isNaN(pos.longitude)) continue;
        if (!isMovingRecently(pos, ON_WATER_FIX_MAX_MIN, STOP_SPEED_MPS)) continue;
        if (isInsideBoundaryParts(pos.latitude, pos.longitude, parts)) continue;
        boats.push({ device: d, pos });
    }

    boats.sort((a, b) => String(a.device.name).localeCompare(String(b.device.name), undefined, { sensitivity: 'base' }));

    if (boats.length === 0) {
        el.innerHTML =
            `<p class="rnz-list-empty">No boats match right now (need last fix within 30 min, speed ≥ 0.5 m/s, outside ${escapeHtml(label)}).</p>`;
        return;
    }

    const placeholderLogo = 'assets/school-logos/placeholder-white.svg';
    const isKri = document.body?.classList.contains('kri-page');

    el.innerHTML = boats
        .map(({ device, pos }) => {
            const pace = formatDevicePace(pos, device.name, athleteIdForDevice(device));
            const fix = formatDateTime(pos.fixTime);
            const crew = deviceOnWaterCrew(device);
            const logoHtml = crew.logoUrl
                ? `<img class="rnz-onwater-logo" src="${escapeHtml(crew.logoUrl)}" alt="" loading="lazy">`
                : crew.clubName
                  ? `<img class="rnz-onwater-logo rnz-onwater-logo--placeholder" src="${placeholderLogo}" alt="">`
                  : '';
            const crewHtml = crew.clubName
                ? `<span class="rnz-onwater-crew">${escapeHtml(crew.clubName)}</span>`
                : '';

            const boatInfo = isKri ? window.KriAthleteSearch?.getBoatInfo?.(device.id) : null;
            const athletes = boatInfo?.athletes || [];
            const crewExpanded =
                isKri && window.KriAthleteSearch?.isCrewExpanded?.(device.id);
            const crewToggle =
                isKri && athletes.length
                    ? `<button type="button" class="rnz-onwater-crew-toggle" data-device-id="${device.id}" aria-expanded="${crewExpanded ? 'true' : 'false'}">${crewExpanded ? 'Hide athletes' : 'Athletes'}</button>`
                    : '';
            const crewPanel =
                isKri && athletes.length
                    ? `<div class="rnz-onwater-crew-panel" id="rnz-onwater-crew-${device.id}"${crewExpanded ? '' : ' hidden'}>` +
                      `<ul class="rnz-onwater-crew-list">` +
                      athletes
                          .map(
                              (name) =>
                                  `<li><button type="button" class="rnz-onwater-athlete-fly" ` +
                                  `data-fly-lat="${pos.latitude}" data-fly-lng="${pos.longitude}" data-device-id="${device.id}">` +
                                  `${escapeHtml(name)}</button></li>`,
                          )
                          .join('') +
                      `</ul></div>`
                    : isKri && boatInfo && !athletes.length && (boatInfo.crew || boatInfo.clubName)
                      ? `<div class="rnz-onwater-crew-panel rnz-onwater-crew-panel--muted" id="rnz-onwater-crew-${device.id}"${crewExpanded ? '' : ' hidden'}>` +
                        `<p class="rnz-onwater-crew-empty">No athlete names in competitors CSV for this crew.</p>` +
                        `</div>`
                      : '';

            return (
                `<div class="rnz-onwater-item">` +
                `<div class="rnz-onwater-item-top">` +
                `<button type="button" class="rnz-onwater-row device-name--fly" ` +
                `data-fly-lat="${pos.latitude}" data-fly-lng="${pos.longitude}" data-device-id="${device.id}" ` +
                `title="Show on map">` +
                `<span class="rnz-onwater-primary">` +
                `<span class="rnz-onwater-name">${escapeHtml(device.name)}</span>` +
                logoHtml +
                crewHtml +
                `</span>` +
                `<span class="rnz-onwater-meta">${pace} · last ${escapeHtml(fix)}</span>` +
                `</button>` +
                crewToggle +
                `</div>` +
                crewPanel +
                `</div>`
            );
        })
        .join('');
}

function wireDeviceNameFlyTo() {
    const handler = (e) => {
        if (e.target.closest('[data-follow-device-id]')) return;
        const btn = e.target.closest('.device-name--fly');
        if (!btn || !map) return;
        const lat = parseFloat(btn.dataset.flyLat);
        const lng = parseFloat(btn.dataset.flyLng);
        const id = Number(btn.dataset.deviceId);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        flyToDeviceOnMap(lat, lng, id, true);
    };

    const fleet = document.getElementById('rnzFleetDevicesList');
    if (fleet && fleet.dataset.rnzFlyBound !== '1') {
        fleet.dataset.rnzFlyBound = '1';
        fleet.addEventListener('click', handler);
    }

    const onWater = document.getElementById('rnzOnWaterBoatsList');
    if (onWater && onWater.dataset.rnzFlyBound !== '1') {
        onWater.dataset.rnzFlyBound = '1';
        onWater.addEventListener('click', (e) => {
            if (e.target.closest('[data-follow-device-id]')) return;
            const card = e.target.closest('.rnz-onwater-card');
            if (!card || card.classList.contains('rnz-onwater-card--walkup')) return;
            const nameBtn = card.querySelector('.device-name--fly');
            followOneCrew(nameBtn?.dataset.deviceId || card.dataset.deviceId);
        });
    }

    const warnList = document.getElementById('rnzWarningsList');
    if (warnList && warnList.dataset.rnzFlyBound !== '1') {
        warnList.dataset.rnzFlyBound = '1';
        warnList.addEventListener('click', handler);
    }

    const capsizeList = document.getElementById('safetyCapsizeList');
    if (capsizeList && capsizeList.dataset.rnzFlyBound !== '1') {
        capsizeList.dataset.rnzFlyBound = '1';
        capsizeList.addEventListener('click', handler);
    }
}

function updateTimestamp() {
    const now = new Date();
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    const s = String(now.getSeconds()).padStart(2, '0');
    const el = document.getElementById('lastUpdate');
    if (el) el.textContent = `Last updated: ${h}:${m}:${s}`;
}

function clearSnapshotError() {
    const errEl = document.getElementById('rnzSnapshotError');
    if (errEl) {
        errEl.hidden = true;
        errEl.textContent = '';
    }
}

function showError(message) {
    const errEl = document.getElementById('rnzSnapshotError');
    if (errEl) {
        errEl.hidden = false;
        errEl.textContent = message;
    }
    const fleet = document.getElementById('rnzFleetDevicesList');
    if (fleet) {
        fleet.innerHTML = `<div class="error">${escapeHtml(message)}</div>`;
    }
    const onWater = document.getElementById('rnzOnWaterBoatsList');
    if (onWater) {
        onWater.innerHTML = '';
    }
}

function updateRnzFullscreenLayoutVars() {
    const header = document.querySelector('.rnz-header');
    const stats = document.querySelector('.hub-stats-bar');
    const footer = document.querySelector('.rnz-footer');
    const bottoms = [];
    if (header) bottoms.push(header.getBoundingClientRect().bottom);
    if (stats) {
        const r = stats.getBoundingClientRect();
        if (r.height > 0) bottoms.push(r.bottom);
    }
    const h = Math.ceil(Math.max(56, ...bottoms));
    const f = footer ? Math.ceil(footer.getBoundingClientRect().height) : 0;
    document.documentElement.style.setProperty('--rnz-fs-header-h', `${h}px`);
    document.documentElement.style.setProperty('--rnz-fs-footer-h', `${f}px`);
}

function syncRnzFullscreenExitBtn() {
    const exitBtn = document.getElementById('rnzMapFullscreenExitBtn');
    if (!exitBtn) return;
    const anyOn = document.body.classList.contains('rnz-map-fullscreen')
        || document.body.classList.contains('rnz-chart-fullscreen');
    exitBtn.hidden = !anyOn;
}

function redrawRnzLiveSpeedChartSoon() {
    setTimeout(() => {
        if (typeof updateRnzLiveSpeedChart === 'function') updateRnzLiveSpeedChart();
    }, 80);
}

function setRnzMapFullscreen(on) {
    if (on) setRnzChartFullscreen(false);
    document.body.classList.toggle('rnz-map-fullscreen', on);
    syncRnzFullscreenExitBtn();
    if (on) updateRnzFullscreenLayoutVars();
    setTimeout(() => map && map.invalidateSize(), 80);
}

function setRnzChartFullscreen(on) {
    if (on) {
        document.body.classList.remove('rnz-map-fullscreen');
        setTimeout(() => map && map.invalidateSize(), 80);
    }
    document.body.classList.toggle('rnz-chart-fullscreen', on);
    const expandBtn = document.getElementById('rnzChartExpandBtn');
    if (expandBtn) {
        expandBtn.hidden = on;
        expandBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    syncRnzFullscreenExitBtn();
    if (on) updateRnzFullscreenLayoutVars();
    redrawRnzLiveSpeedChartSoon();
}

window.RnzMapFullscreen = {
    enter: () => setRnzMapFullscreen(true),
    exit: () => setRnzMapFullscreen(false),
    toggle: () => setRnzMapFullscreen(!document.body.classList.contains('rnz-map-fullscreen')),
};

window.RnzChartFullscreen = {
    enter: () => setRnzChartFullscreen(true),
    exit: () => setRnzChartFullscreen(false),
    toggle: () => setRnzChartFullscreen(!document.body.classList.contains('rnz-chart-fullscreen')),
};

function wireRnzMapFullscreen() {
    const exitBtn = document.getElementById('rnzMapFullscreenExitBtn');
    const mapExpand = document.getElementById('rnzMapMobileExpandBtn');
    const chartExpand = document.getElementById('rnzChartExpandBtn');
    if (mapExpand && mapExpand.dataset.bound !== '1') {
        mapExpand.dataset.bound = '1';
        mapExpand.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            setRnzMapFullscreen(true);
        });
    }
    if (chartExpand && chartExpand.dataset.bound !== '1') {
        chartExpand.dataset.bound = '1';
        chartExpand.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            setRnzChartFullscreen(true);
        });
    }
    if (exitBtn && exitBtn.dataset.bound !== '1') {
        exitBtn.dataset.bound = '1';
        exitBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            setRnzMapFullscreen(false);
            setRnzChartFullscreen(false);
        });
    }
    if (!exitBtn && !mapExpand && !chartExpand) return;
    if (document.documentElement.dataset.rnzFsBound === '1') return;
    document.documentElement.dataset.rnzFsBound = '1';
    window.addEventListener('resize', () => {
        const mapOn = document.body.classList.contains('rnz-map-fullscreen');
        const chartOn = document.body.classList.contains('rnz-chart-fullscreen');
        if (mapOn || chartOn) updateRnzFullscreenLayoutVars();
        if (mapOn) setTimeout(() => map && map.invalidateSize(), 50);
        if (chartOn) redrawRnzLiveSpeedChartSoon();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (document.body.classList.contains('rnz-chart-fullscreen')) {
            setRnzChartFullscreen(false);
            return;
        }
        if (document.body.classList.contains('rnz-map-fullscreen')) {
            setRnzMapFullscreen(false);
        }
    });
}

window.addEventListener('altitudehd:speed-color-range', () => {
    redrawLiveTrail();
});

window.addEventListener('altitudehd:map-refresh-rate', () => {
    if (isKriDemoMode()) return;
    if (isLiveUpdatesEnabled()) startPolling();
});

window.addEventListener('kri-demo-changed', () => {
    bootstrapMapData();
});

window.addEventListener('kri-race-updated', () => {
    if (isKriDemoMode()) {
        applyDemoSnapshotToUi();
        return;
    }
    if (document.body?.classList.contains('kri-page')) {
        refreshKriAthleteSearch(lastFenceParts);
        renderOnWaterBoats(lastFenceParts);
    }
});

window.addEventListener('kri-demo-capsize-started', () => {
    if (isKriDemoMode()) applyDemoSnapshotToUi();
});

window.addEventListener('kri-demo-capsize-ended', () => {
    if (isKriDemoMode()) applyDemoSnapshotToUi();
});

window.addEventListener('kri-fly-to-device', (e) => {
    const d = e.detail;
    if (!d) return;
    flyToDeviceOnMap(d.lat, d.lng, d.deviceId);
});

function onTrackerSourceChanged() {
    if (isKriDemoMode()) return;
    lastFullSnapshotAt = 0;
    updateData({ forceSnapshot: true });
}

window.trackerSourcePageRefresh = onTrackerSourceChanged;
window.addEventListener('altitudehd:tracker-source', onTrackerSourceChanged);

window.RnzFollowFleet = {
    toggle: toggleFollowDeviceSelection,
    getExcluded: () => [...followExcludedDeviceIds],
    isFollowing: isDeviceFollowSelected,
};

function wireQuietHours() {
    const quiet = window.CrewSightQuietHours;
    if (!quiet?.onQuietHoursChange) return;
    let primed = false;
    quiet.onQuietHoursChange((paused) => {
        applyQuietHoursUi(paused);
        if (!primed) {
            primed = true;
            // bootstrapMapData owns the first fetch / poll start
            if (paused) stopPolling();
            return;
        }
        if (paused) {
            stopPolling();
            return;
        }
        if (isKriDemoMode()) return;
        if (!isLiveUpdatesEnabled()) return;
        void updateData({ forceSnapshot: true, directSnapshot: true });
        startPolling();
    });
}

function bootSafetyMapPage() {
    try {
        initMap();
    } catch (err) {
        console.error('[safety-map] initMap failed:', err);
    }
    wireMapFollow();
    wireOnWaterListButton();
    wireCapsizeLogButton();
    wireMapTrail();
    wireRnzLiveSpeedChart();
    if (SAFETY_THEME.mapRefreshMs && window.AltitudeHdMapRefresh?.formatShort) {
        document.querySelectorAll('[data-map-refresh-hint]').forEach((el) => {
            el.textContent = window.AltitudeHdMapRefresh.formatShort(SAFETY_THEME.mapRefreshMs);
        });
    }
    wireLiveToggle();
    wireFleetDockResize();
    wireRnzMapFullscreen();
    wireDeviceNameFlyTo();
    wireOnWaterFollowSelect();
    wireQuietHours();
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onMapVisibilityChange);
    }
    void bootstrapMapData();
}

function scheduleSafetyMapBoot() {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bootSafetyMapPage);
    } else {
        bootSafetyMapPage();
    }
    window.addEventListener('load', () => {
        if (isKriDemoMode() || devices.length > 0 || !isLiveUpdatesEnabled()) return;
        void bootstrapMapData();
    });
}

scheduleSafetyMapBoot();
