/**
 * Venue design tab — maps, topology, cameras, network, gear, bump-in guide.
 */
(function () {
    let VENUES = {};
    const LS_VENUE = 'altitudeHdVenueId_v1';
    const LS_PROFILE = 'altitudeHdVenueProfile_v1';
    const LS_KIT = 'altitudeHdVenueKit_v1';
    const LS_PORTS = 'altitudeHdVenuePorts_v1';
    const LS_PINS = 'altitudeHdVenuePins_v1';
    const SS_TOKEN = 'altitudeHdVenueUnlock_v1';
    const PROFILES = [
        { id: 'small', name: 'Small regatta' },
        { id: 'maadi', name: 'Full rollout (Maadi)' },
    ];
    const KIT_OPTIONS = [
        { id: 'bfinal', label: 'B-final setup', ids: ['drone-3', 'atem', 'bfinal'] },
        { id: 'drone2', label: 'Drone 2', ids: ['drone-2', 'follow'] },
        { id: 'start', label: 'Start cameras', ids: ['start-ptz', 'start-maki', 'start-cam', 'start-sw', 'bridge-tx'] },
        { id: 'slowmo', label: 'Slow-mo camera', ids: ['slowmo'] },
        { id: 'screens', label: 'Big screen', ids: ['venue-screens', 'screens'] },
        { id: 'roaming', label: 'Roaming camera', ids: ['roaming'] },
        { id: 'barge', label: 'Barge', ids: ['barge'] },
        { id: 'podium', label: 'Podium', ids: ['podium'] },
    ];
    const SMALL_OFF = new Set(['bfinal', 'drone2', 'slowmo', 'screens', 'roaming', 'podium']);
    const PANELS = ['map', 'topology', 'network', 'cameras', 'gear', 'crew', 'guide'];
    const CAMERA_FLEET = [
        { id: 'ptz', label: 'BirdDog PTZ', units: ['BirdDog 120p', 'BirdDog X1', 'BirdDog X1 Ultra', 'BirdDog X4'] },
        { id: 'maki', label: 'BirdDog Maki', units: ['BirdDog Maki 1', 'BirdDog Maki 2'] },
        { id: 'hx2000', label: 'Panasonic HX2000', units: ['Panasonic HX2000 1', 'Panasonic HX2000 2', 'Panasonic HX2000 3'] },
        { id: 'canon', label: 'Canon follow camera', units: ['Canon follow camera'] },
        { id: 'drone', label: 'Race drone', units: ['DJI Mavic 4 (1)', 'DJI Mavic 4 (2)', 'DJI Mavic 3 (1)', 'DJI Mavic 3 (2)'] },
    ];
    const CV_DRONE = 'DJI Matrice 4E';
    const KIND_COLOR = {
        camera: '#0079d1',
        switch: '#0c1f3d',
        hq: '#111111',
        rf: '#b45309',
        output: '#1f6b4a',
        pc: '#334155',
    };

    const root = document.getElementById('hubVenueRoot');
    if (!root) return;

    const state = {
        venueId: readVenue(),
        profile: readProfile(),
        kit: null,
        panel: 'map',
        mapId: null,
        pinId: null,
        graphId: null,
        showCables: false,
    };

    let leafletMap = null;
    let leafletLayer = null;
    let cableLayer = null;
    const CABLE_STYLE = {
        wan: { color: '#1f6b4a', weight: 3 },
        fibre: { color: '#0079d1', weight: 4 },
        lan: { color: '#64748b', weight: 3 },
        poe: { color: '#0c1f3d', weight: 3 },
        rf: { color: '#b45309', weight: 3, dashArray: '8 6' },
    };

    function readVenue() {
        try {
            const stored = localStorage.getItem(LS_VENUE);
            if (stored && VENUES[stored]) return stored;
        } catch {
            /* ignore */
        }
        return VENUES.karapiro ? 'karapiro' : Object.keys(VENUES)[0];
    }

    function readProfile() {
        try {
            const stored = localStorage.getItem(LS_PROFILE);
            if (stored === 'small' || stored === 'maadi') return stored;
        } catch {
            /* ignore */
        }
        return 'maadi';
    }

    function kitStore() {
        try {
            return JSON.parse(localStorage.getItem(LS_KIT) || '{}') || {};
        } catch {
            return {};
        }
    }

    function venueHasOption(raw, option) {
        const ids = new Set([
            ...(raw?.devices || []).map((row) => row.id),
            ...(raw?.cameras || []).map((row) => row.id),
            ...(raw?.graph?.nodes || []).map((row) => row.id),
        ]);
        return option.ids.some((id) => ids.has(id));
    }

    function defaultKit(profile) {
        const kit = {};
        KIT_OPTIONS.forEach((option) => {
            kit[option.id] = profile === 'small' ? !SMALL_OFF.has(option.id) : true;
        });
        return kit;
    }

    function readKit(venueId) {
        const stored = kitStore()[venueId];
        const kit = defaultKit(state.profile);
        if (stored && typeof stored === 'object') {
            KIT_OPTIONS.forEach((option) => {
                if (typeof stored[option.id] === 'boolean') kit[option.id] = stored[option.id];
            });
        }
        return kit;
    }

    function saveKit(venueId, kit) {
        state.kit = kit;
        const all = kitStore();
        all[venueId] = kit;
        try {
            localStorage.setItem(LS_KIT, JSON.stringify(all));
        } catch {
            /* ignore */
        }
    }

    function kitMatches(raw, kit, profile) {
        const expected = defaultKit(profile);
        return KIT_OPTIONS.every((option) => !venueHasOption(raw, option) || Boolean(kit[option.id]) === expected[option.id]);
    }

    function rolloutLabel(raw) {
        const kit = state.kit || readKit(raw.id);
        if (kitMatches(raw, kit, 'small')) return 'Small regatta';
        if (kitMatches(raw, kit, 'maadi')) return 'Full rollout (Maadi)';
        return 'Custom setup';
    }

    function saveProfile(profile) {
        state.profile = profile === 'small' ? 'small' : 'maadi';
        try {
            localStorage.setItem(LS_PROFILE, state.profile);
        } catch {
            /* ignore */
        }
        saveKit(state.venueId, defaultKit(state.profile));
    }

    function hiddenFor(venueId) {
        const hidden = new Set();
        const raw = VENUES[venueId];
        const kit = state.kit || readKit(venueId);
        KIT_OPTIONS.forEach((option) => {
            if (!kit[option.id]) option.ids.forEach((id) => hidden.add(id));
        });
        (raw?.hideAlways || []).forEach((id) => hidden.add(id));
        return hidden;
    }

    function keepId(id, hidden) {
        return !id || !hidden.has(id);
    }

    function textHidden(text, hidden) {
        const value = String(text || '').toLowerCase();
        if (hidden.has('slowmo') && value.includes('slow-mo')) return true;
        if (hidden.has('podium') && value.includes('podium')) return true;
        if ((hidden.has('venue-screens') || hidden.has('screens')) && (value.includes('big screen') || value.includes('venue screen') || value.includes('venue feed'))) return true;
        if (hidden.has('roaming') && value.includes('roaming')) return true;
        if (hidden.has('drone-2') && value.includes('drone 2')) return true;
        if (hidden.has('drone-3') && value.includes('drone 3')) return true;
        if (hidden.has('atem') && value.includes('atem')) return true;
        if (hidden.has('bfinal') && value.includes('b-final')) return true;
        if (hidden.has('follow') && value.includes('follow')) return true;
        if (hidden.has('barge') && value.includes('barge')) return true;
        if (hidden.has('start-ptz') && (value.includes('start ptz') || value.includes('start close') || value.includes('start maki') || value.includes('start camera') || value.includes('start switch') || value.includes('start bridge') || value.includes('wireless bridge') || value.includes('start audio') || value.includes('start / starter') || value.includes('start ndi') || value.includes('start picture'))) return true;
        if (hidden.has('finish-ptz') && (value.includes('finish ptz') || value.includes('finish camera') || value.includes('finish maki') || value.includes('finish static'))) return true;
        return false;
    }

    function sourceEnabled(source, hidden) {
        const value = String(source || '').toLowerCase();
        if (hidden.has('drone-2') && value.includes('drone 2')) return false;
        if (hidden.has('follow') && value.includes('follow')) return false;
        if (hidden.has('barge') && value.includes('barge')) return false;
        if (hidden.has('slowmo') && value.includes('slow-mo')) return false;
        if (hidden.has('roaming') && value.includes('roaming')) return false;
        if (hidden.has('drone-3') && value.includes('drone 3')) return false;
        return true;
    }

    function filterIoCheck(io, hidden) {
        if (!io) return io;
        const alwaysInputs = (io.alwaysInputs || []).filter((row) => sourceEnabled(row.source, hidden));
        const bigEventInputs = (io.bigEventInputs || []).filter((row) => sourceEnabled(row.source, hidden));
        const maadiInputs = (io.maadiInputs || []).filter((row) => sourceEnabled(row.source, hidden));
        const screensOn = !hidden.has('venue-screens') && !hidden.has('screens');
        const outputs = (io.outputs || []).map((row) => {
            if (!screensOn && /big screen/i.test(row.dest)) return { ...row, dest: 'Spare — big screen not required' };
            return row;
        });
        const used = alwaysInputs.length + bigEventInputs.length;
        return {
            ...io,
            summary: used + ' Kiloview input' + (used === 1 ? '' : 's') + ' used for the kit ticked on this sheet.',
            alwaysInputs,
            bigEventInputs,
            maadiInputs,
            outputs,
        };
    }

    function applyProfile(raw) {
        if (!raw) return null;
        if (!state.kit) state.kit = readKit(raw.id);
        const hidden = hiddenFor(raw.id);
        const v = JSON.parse(JSON.stringify(raw));
        v.profile = state.profile;
        v.rollout = rolloutLabel(raw);
        v.devices = (v.devices || []).filter((row) => keepId(row.id, hidden));
        v.cameras = (v.cameras || []).filter((row) => keepId(row.id, hidden));
        v.pcs = (v.pcs || []).filter((row) => !textHidden(row.name, hidden) && !textHidden(row.role, hidden));
        v.audio = (v.audio || []).filter((row) => !textHidden(row.item + ' ' + row.place + ' ' + row.role, hidden));
        v.switches = (v.switches || []).filter((row) => !textHidden(row.place + ' ' + row.role, hidden));
        v.links = (v.links || []).filter((row) => !textHidden(row.from + ' ' + row.to + ' ' + row.carries, hidden));
        v.gear = (v.gear || []).filter((row) => {
            if (hidden.has('podium') && /BirdDog HDMI|Podium|Confidence/.test(row.item)) return false;
            if ((hidden.has('screens') || hidden.has('venue-screens')) && /Confidence/.test(row.item)) return false;
            if (hidden.has('drone-3') && /Drone 3|ATEM|B-final/.test(row.item)) return false;
            if (raw.id === 'coastal' && /Finish|Podium|Slow-mo/.test(row.item)) return false;
            return !textHidden(row.item + ' ' + row.where, hidden);
        });
        if (hidden.has('drone-2')) {
            v.gear = v.gear.map((row) => {
                if (row.item === 'Drones + controllers' || row.item === 'Drones') return { ...row, qty: 1 };
                if (row.item === 'Drone gimbal (on aircraft)') return { ...row, qty: 1 };
                return row;
            });
        }
        if (raw.id === 'coastal') {
            v.gear = v.gear.map((row) => {
                if (row.item === 'BirdDog PTZ') return { ...row, qty: 1, where: 'Start' };
                if (row.item === 'BirdDog Maki') return { ...row, qty: 1, where: 'Start close' };
                return row;
            });
        }
        const guideKey = kitMatches(raw, state.kit, 'small') ? 'small' : 'maadi';
        v.guide = ((v.guides && v.guides[guideKey]) || v.guide || []).filter(
            (row) => !textHidden(row.title, hidden),
        );
        const off = KIT_OPTIONS.filter((option) => venueHasOption(raw, option) && !state.kit[option.id]).map((option) => option.label);
        if (off.length) {
            v.guide = [
                { step: 0, title: 'Kit switched off', detail: 'Not required for this setup: ' + off.join(', ') + '.' },
                ...v.guide,
            ];
        }
        v.topology = (v.topology || []).map((zone) => ({
            ...zone,
            items: (zone.items || []).filter((item) => !textHidden(item, hidden)),
        })).filter((zone) => zone.items.length);
        if (v.graph) {
            v.graph.nodes = (v.graph.nodes || []).filter((node) => keepId(node.id, hidden));
            const ids = new Set(v.graph.nodes.map((node) => node.id));
            v.graph.edges = (v.graph.edges || []).filter((edge) => ids.has(edge.from) && ids.has(edge.to));
        }
        v.maps = (v.maps || []).map((map) => ({
            ...map,
            pins: (map.pins || []).filter((pin) => keepId(pin.id, hidden) && !textHidden(pin.label, hidden)),
        }));
        if (v.ioCheck?.profiles) {
            const base = kitMatches(raw, state.kit, 'small') ? v.ioCheck.profiles.small : v.ioCheck.profiles.maadi;
            v.ioCheck = filterIoCheck(base || v.ioCheck, hidden);
        }
        v.notes = (v.notes || []).filter((note) => !textHidden(note, hidden));
        v.notes = [
            off.length ? 'Switched off: ' + off.join(', ') + '.' : 'All listed optional kit is required for this setup.',
            ...v.notes,
        ];
        return v;
    }

    function venue() {
        return applyProfile(VENUES[state.venueId]);
    }

    function portStore() {
        try {
            return JSON.parse(localStorage.getItem(LS_PORTS) || '{}') || {};
        } catch {
            return {};
        }
    }

    function savePort(venueId, key, value) {
        const all = portStore();
        if (!all[venueId]) all[venueId] = {};
        all[venueId][key] = value;
        try {
            localStorage.setItem(LS_PORTS, JSON.stringify(all));
        } catch {
            /* ignore */
        }
    }

    function pinStore() {
        try {
            return JSON.parse(localStorage.getItem(LS_PINS) || '{}') || {};
        } catch {
            return {};
        }
    }

    function savePin(venueId, deviceId, lat, lng) {
        const all = pinStore();
        if (!all[venueId]) all[venueId] = {};
        all[venueId][deviceId] = { lat, lng };
        try {
            localStorage.setItem(LS_PINS, JSON.stringify(all));
        } catch {
            /* ignore */
        }
    }

    function resetPins(venueId) {
        const all = pinStore();
        delete all[venueId];
        try {
            localStorage.setItem(LS_PINS, JSON.stringify(all));
        } catch {
            /* ignore */
        }
    }

    function pinExport(v) {
        const lines = (v.devices || []).map((device) => {
            const [lat, lng] = deviceLatLng(v.id, device);
            return (
                "{ id: '" +
                device.id +
                "', label: '" +
                device.label +
                "', lat: " +
                Number(lat).toFixed(6) +
                ', lng: ' +
                Number(lng).toFixed(6) +
                ' }'
            );
        });
        return v.id + ' pin defaults\n' + lines.join('\n');
    }

    function refreshPinExport(v) {
        const box = document.getElementById('hubVenuePinExport');
        if (box) box.value = pinExport(v);
    }

    function pinIdForNode(v, nodeId) {
        if (!nodeId) return null;
        if (v.mapPins && Object.prototype.hasOwnProperty.call(v.mapPins, nodeId)) return v.mapPins[nodeId];
        return (v.devices || []).some((device) => device.id === nodeId) ? nodeId : null;
    }

    function cableRuns(v) {
        const devices = v.devices || [];
        const known = new Set(devices.map((device) => device.id));
        const runs = [];
        (v.graph?.edges || []).forEach((edge) => {
            const fromPin = pinIdForNode(v, edge.from);
            const toPin = pinIdForNode(v, edge.to);
            if (!fromPin || !toPin || fromPin === toPin || !known.has(fromPin) || !known.has(toPin)) return;
            runs.push({
                from: edge.from,
                to: edge.to,
                fromPin,
                toPin,
                medium: edge.medium,
                label: edge.label,
            });
        });
        return runs;
    }

    function drawCables(v) {
        if (!leafletMap) return;
        if (cableLayer) {
            cableLayer.remove();
            cableLayer = null;
        }
        if (!state.showCables) return;
        cableLayer = L.layerGroup().addTo(leafletMap);
        const devices = Object.fromEntries((v.devices || []).map((device) => [device.id, device]));
        cableRuns(v).forEach((run) => {
            const from = devices[run.fromPin];
            const to = devices[run.toPin];
            if (!from || !to) return;
            const style = CABLE_STYLE[run.medium] || CABLE_STYLE.lan;
            const line = L.polyline([deviceLatLng(v.id, from), deviceLatLng(v.id, to)], {
                color: style.color,
                weight: style.weight,
                opacity: 0.9,
                dashArray: style.dashArray || null,
            });
            line.bindTooltip((run.label || run.medium) + ' · ' + from.label + ' → ' + to.label, { sticky: true });
            line._cableFrom = run.fromPin;
            line._cableTo = run.toPin;
            line.addTo(cableLayer);
        });
    }

    function refreshCableEnds(v, deviceId, latlng) {
        if (!cableLayer) return;
        cableLayer.eachLayer((line) => {
            if (!line._cableFrom) return;
            const points = line.getLatLngs();
            if (line._cableFrom === deviceId) points[0] = latlng;
            if (line._cableTo === deviceId) points[1] = latlng;
            line.setLatLngs(points);
        });
    }

    function deviceLatLng(venueId, device) {
        const saved = pinStore()[venueId]?.[device.id];
        if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lng)) {
            return [saved.lat, saved.lng];
        }
        return [device.lat, device.lng];
    }

    function destroyMap() {
        if (leafletMap) {
            leafletMap.remove();
            leafletMap = null;
            leafletLayer = null;
            cableLayer = null;
        }
    }

    function isVenueViewActive() {
        const view = document.getElementById('hubViewVenue');
        if (!view) return false;
        if (view.hidden) return false;
        if (view.classList.contains('is-active')) return true;
        return document.body.dataset.hubCurrentView === 'venue';
    }

    function scheduleMapResize() {
        if (!leafletMap) return;
        const run = () => {
            if (!leafletMap) return;
            leafletMap.invalidateSize();
            const size = leafletMap.getSize();
            if (!size.x || !size.y) return;
        };
        requestAnimationFrame(() => {
            run();
            requestAnimationFrame(run);
        });
        setTimeout(run, 80);
        setTimeout(run, 250);
    }

    function ensureMap() {
        if (state.panel !== 'map' || typeof L === 'undefined') return;
        const v = venue();
        if (!v) return;

        const run = () => {
            if (state.panel !== 'map' || !isVenueViewActive()) return;
            const host = document.getElementById('hubVenueMap');
            if (!host || !host.clientWidth || !host.clientHeight) return;

            // Leaflet initialises to 0×0 inside a hidden hub tab. Remount once
            // the Venue view has a real size so tiles and pins lay out correctly.
            const size = leafletMap?.getSize?.();
            if (!leafletMap || !size?.x || !size?.y) {
                mountMap(v);
                return;
            }
            scheduleMapResize();
        };

        requestAnimationFrame(() => requestAnimationFrame(run));
        setTimeout(run, 80);
        setTimeout(run, 250);
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function renderToolbar() {
        const bar = el('div', 'hub-venue-toolbar');
        const left = el('div');
        const title = el('h2', 'hub-section-title', 'Venue design');
        title.id = 'hub-venue-title';
        left.appendChild(title);
        left.appendChild(
            el(
                'p',
                'hub-venue-lead',
                'Live map with draggable kit pins, UniFi-style topology, cameras, fibre, and bump-in guides. Pin moves and port notes stay in this browser.',
            ),
        );
        bar.appendChild(left);

        const venues = el('div', 'hub-venue-venues');
        venues.setAttribute('role', 'group');
        venues.setAttribute('aria-label', 'Location');
        Object.values(VENUES).forEach((item) => {
            const btn = el('button', 'hub-venue-chip' + (item.id === state.venueId ? ' is-active' : ''), item.name);
            btn.type = 'button';
            btn.setAttribute('aria-pressed', item.id === state.venueId ? 'true' : 'false');
            btn.addEventListener('click', () => {
                state.venueId = item.id;
                state.kit = readKit(item.id);
                state.mapId = item.maps[0]?.id || null;
                state.pinId = null;
                state.graphId = null;
                try {
                    localStorage.setItem(LS_VENUE, item.id);
                } catch {
                    /* ignore */
                }
                render();
            });
            venues.appendChild(btn);
        });
        const raw = VENUES[state.venueId];
        if (!state.kit) state.kit = readKit(state.venueId);
        const profiles = el('div', 'hub-venue-venues hub-venue-profiles');
        profiles.setAttribute('role', 'group');
        profiles.setAttribute('aria-label', 'Regatta size');
        let presetActive = false;
        PROFILES.forEach((item) => {
            const active = raw ? kitMatches(raw, state.kit, item.id) : item.id === state.profile;
            if (active) presetActive = true;
            const btn = el('button', 'hub-venue-chip' + (active ? ' is-active' : ''), item.name);
            btn.type = 'button';
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
            btn.addEventListener('click', () => {
                saveProfile(item.id);
                state.pinId = null;
                state.graphId = null;
                render();
            });
            profiles.appendChild(btn);
        });
        const kit = el('div', 'hub-venue-kit');
        kit.setAttribute('role', 'group');
        kit.setAttribute('aria-label', 'Required kit');
        KIT_OPTIONS.forEach((option) => {
            if (!venueHasOption(raw, option)) return;
            const label = el('label', 'hub-venue-kit-option');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = Boolean(state.kit[option.id]);
            box.addEventListener('change', () => {
                saveKit(state.venueId, { ...state.kit, [option.id]: box.checked });
                state.pinId = null;
                state.graphId = null;
                render();
            });
            label.appendChild(box);
            label.appendChild(document.createTextNode(option.label));
            kit.appendChild(label);
        });

        const setup = el('div', 'hub-venue-setup');
        setup.appendChild(setupRow('Location', venues));
        const sizeControls = el('div', 'hub-venue-setup-controls');
        sizeControls.appendChild(profiles);
        if (raw && !presetActive) sizeControls.appendChild(el('p', 'hub-venue-setup-note', 'Custom setup'));
        setup.appendChild(setupRow('Regatta size', sizeControls));
        setup.appendChild(setupRow('Required kit', kit));
        bar.appendChild(setup);
        return bar;
    }

    function setupRow(label, controls) {
        const row = el('div', 'hub-venue-setup-row');
        row.appendChild(el('p', 'hub-venue-setup-label', label));
        row.appendChild(controls);
        return row;
    }

    function renderMeta(v) {
        const list = el('ul', 'hub-venue-meta');
        [
            v.lake,
            'HQ · ' + v.hq,
            'Race · ' + v.raceDirection,
            'Fibre · ' + v.fibreOwner,
            'Internet · ' + v.internet,
            'Rollout · ' + (v.rollout || 'Full rollout (Maadi)'),
        ].forEach((text) => list.appendChild(el('li', '', text)));
        return list;
    }

    function renderTabs() {
        const tabs = el('div', 'hub-venue-tabs');
        const labels = {
            map: 'Map',
            topology: 'Topology',
            network: 'Network',
            cameras: 'Cameras',
            gear: 'Gear',
            crew: 'Crew',
            guide: 'Setup guide',
        };
        PANELS.forEach((id) => {
            const btn = el('button', 'hub-venue-tab' + (state.panel === id ? ' is-active' : ''), labels[id]);
            btn.type = 'button';
            btn.addEventListener('click', () => {
                state.panel = id;
                render();
            });
            tabs.appendChild(btn);
        });
        const printBtn = el('button', 'hub-venue-tab', 'Print guide');
        printBtn.type = 'button';
        printBtn.addEventListener('click', () => window.print());
        tabs.appendChild(printBtn);
        return tabs;
    }

    function markerIcon(device, active) {
        const color = KIND_COLOR[device.kind] || '#111';
        return L.divIcon({
            className: 'hub-venue-marker' + (active ? ' is-active' : ''),
            html: `<span style="background:${color}">${device.label}</span>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0],
        });
    }

    function mountMap(v) {
        const host = document.getElementById('hubVenueMap');
        if (!host || typeof L === 'undefined') return;
        destroyMap();
        const devices = v.devices || [];
        leafletMap = L.map(host, { scrollWheelZoom: true, zoomControl: true });
        const imagery = L.tileLayer(
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            {
                maxZoom: 19,
                attribution: 'Tiles &copy; Esri',
            },
        );
        const streets = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap',
        });
        imagery.addTo(leafletMap);
        L.control.layers({ Satellite: imagery, Streets: streets }).addTo(leafletMap);

        leafletLayer = L.layerGroup().addTo(leafletMap);
        const bounds = [];
        devices.forEach((device) => {
            const latlng = deviceLatLng(v.id, device);
            bounds.push(latlng);
            const marker = L.marker(latlng, {
                draggable: true,
                autoPan: true,
                icon: markerIcon(device, state.pinId === device.id),
                title: device.label,
            });
            marker.on('click', () => {
                state.pinId = device.id;
                const detail = document.getElementById('hubVenuePinDetail');
                if (detail) detail.textContent = device.label + ' — ' + device.purpose;
                leafletLayer.eachLayer((layer) => {
                    if (layer._venueId) {
                        layer.setIcon(markerIcon(
                            devices.find((d) => d.id === layer._venueId) || device,
                            layer._venueId === device.id,
                        ));
                    }
                });
            });
            marker.on('drag', () => {
                refreshCableEnds(v, device.id, marker.getLatLng());
            });
            marker.on('dragend', () => {
                const next = marker.getLatLng();
                savePin(v.id, device.id, next.lat, next.lng);
                refreshCableEnds(v, device.id, next);
                refreshPinExport(v);
                state.pinId = device.id;
                const detail = document.getElementById('hubVenuePinDetail');
                if (detail) {
                    detail.textContent =
                        device.label +
                        ' moved to ' +
                        next.lat.toFixed(6) +
                        ', ' +
                        next.lng.toFixed(6) +
                        ' — ' +
                        device.purpose;
                }
            });
            marker._venueId = device.id;
            marker.addTo(leafletLayer);
        });

        if (bounds.length) leafletMap.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
        else leafletMap.setView(v.map?.center || [-37.9335, 175.5464], v.map?.zoom || 15);

        drawCables(v);
        scheduleMapResize();
    }

    function renderMap(v) {
        const panel = el('section', 'hub-venue-panel hub-panel');
        const toolbar = el('div', 'hub-venue-map-switch');
        toolbar.appendChild(el('p', 'hub-venue-caption', 'Drag a pin to the real kit position. Satellite or streets.'));
        const cables = el('button', 'hub-venue-chip' + (state.showCables ? ' is-active' : ''), state.showCables ? 'Hide cable runs' : 'Show cable runs');
        cables.type = 'button';
        cables.setAttribute('aria-pressed', state.showCables ? 'true' : 'false');
        cables.addEventListener('click', () => {
            state.showCables = !state.showCables;
            render();
        });
        toolbar.appendChild(cables);
        const reset = el('button', 'hub-venue-chip', 'Reset pins');
        reset.type = 'button';
        reset.addEventListener('click', () => {
            resetPins(v.id);
            state.pinId = null;
            render();
        });
        toolbar.appendChild(reset);
        const copy = el('button', 'hub-venue-chip', 'Copy locations');
        copy.type = 'button';
        copy.addEventListener('click', async () => {
            const text = pinExport(v);
            const box = document.getElementById('hubVenuePinExport');
            if (box) box.value = text;
            try {
                await navigator.clipboard.writeText(text);
                copy.textContent = 'Locations copied';
            } catch {
                if (box) {
                    box.focus();
                    box.select();
                }
                copy.textContent = 'Select and copy';
            }
            setTimeout(() => {
                copy.textContent = 'Copy locations';
            }, 1600);
        });
        toolbar.appendChild(copy);
        panel.appendChild(toolbar);
        if (state.showCables) {
            const legend = el('div', 'hub-venue-legend hub-venue-map-legend');
            [
                ['fibre', 'Fibre'],
                ['lan', 'LAN / NDI'],
                ['poe', 'PoE camera'],
                ['rf', 'Radio / wireless'],
            ].forEach(([key, label]) => {
                const item = el('span', 'hub-venue-legend-item');
                item.appendChild(el('i', 'hub-venue-legend-swatch hub-venue-legend-swatch--' + key));
                item.appendChild(document.createTextNode(label));
                legend.appendChild(item);
            });
            panel.appendChild(legend);
            panel.appendChild(el('p', 'hub-venue-caption', cableRuns(v).length + ' cable runs from the topology. Rack links inside one pin stay on the topology view.'));
        }

        const stage = el('div', 'hub-venue-live-map');
        stage.id = 'hubVenueMap';
        panel.appendChild(stage);

        const pin = (v.devices || []).find((d) => d.id === state.pinId);
        const detail = el(
            'p',
            'hub-venue-detail',
            pin ? pin.label + ' — ' + pin.purpose : 'Select a pin to see what that device is for. Drag to correct the position.',
        );
        detail.id = 'hubVenuePinDetail';
        panel.appendChild(detail);
        panel.appendChild(
            el(
                'p',
                'hub-venue-caption',
                'These coordinates are the current pin positions. Copy them to set the default locations for this venue.',
            ),
        );
        const exportBox = el('textarea', 'hub-venue-pin-export');
        exportBox.id = 'hubVenuePinExport';
        exportBox.readOnly = true;
        exportBox.rows = 8;
        exportBox.setAttribute('aria-label', v.name + ' pin coordinates');
        exportBox.value = pinExport(v);
        panel.appendChild(exportBox);
        return panel;
    }

    function renderTopology(v) {
        const panel = el('section', 'hub-venue-panel hub-panel');
        panel.appendChild(el('h3', 'hub-section-title', 'System topology'));
        panel.appendChild(
            el(
                'p',
                'hub-venue-caption',
                'UniFi-style view: internet at the top, then gateway, switches, and clients. Click a device to highlight its links.',
            ),
        );

        const graph = v.graph || { nodes: [], edges: [] };
        const wrap = el('div', 'hub-venue-topo');
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'hub-venue-topo-svg');
        const cols = Math.max(...graph.nodes.map((n) => n.col), 0) + 1;
        const rows = Math.max(...graph.nodes.map((n) => n.row), 0) + 1;
        const cellW = 148;
        const cellH = 92;
        const padX = 24;
        const padY = 18;
        const width = padX * 2 + cols * cellW;
        const height = padY * 2 + rows * cellH;
        svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        svg.setAttribute('width', '100%');
        svg.setAttribute('height', String(height));

        const pos = {};
        graph.nodes.forEach((node) => {
            pos[node.id] = {
                x: padX + node.col * cellW + cellW / 2,
                y: padY + node.row * cellH + 28,
            };
        });

        const related = new Set();
        if (state.graphId) {
            related.add(state.graphId);
            graph.edges.forEach((edge) => {
                if (edge.from === state.graphId || edge.to === state.graphId) {
                    related.add(edge.from);
                    related.add(edge.to);
                }
            });
        }

        graph.edges.forEach((edge) => {
            const a = pos[edge.from];
            const b = pos[edge.to];
            if (!a || !b) return;
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            const midY = (a.y + b.y) / 2;
            path.setAttribute('d', `M ${a.x} ${a.y + 22} C ${a.x} ${midY}, ${b.x} ${midY}, ${b.x} ${b.y - 18}`);
            const hot = !state.graphId || (related.has(edge.from) && related.has(edge.to) && (edge.from === state.graphId || edge.to === state.graphId));
            path.setAttribute('class', 'hub-venue-topo-edge hub-venue-topo-edge--' + edge.medium + (hot ? ' is-hot' : ' is-dim'));
            svg.appendChild(path);
            const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            label.setAttribute('x', String((a.x + b.x) / 2));
            label.setAttribute('y', String(midY - 4));
            label.setAttribute('class', 'hub-venue-topo-label' + (hot ? '' : ' is-dim'));
            label.textContent = edge.label;
            svg.appendChild(label);
        });

        graph.nodes.forEach((node) => {
            const p = pos[node.id];
            const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            const hot = !state.graphId || related.has(node.id);
            g.setAttribute('class', 'hub-venue-topo-node hub-venue-topo-node--' + node.kind + (state.graphId === node.id ? ' is-active' : '') + (hot ? '' : ' is-dim'));
            g.setAttribute('transform', `translate(${p.x}, ${p.y})`);
            g.style.cursor = 'pointer';
            const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            rect.setAttribute('x', '-62');
            rect.setAttribute('y', '-22');
            rect.setAttribute('width', '124');
            rect.setAttribute('height', '48');
            rect.setAttribute('rx', '10');
            g.appendChild(rect);
            const title = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            title.setAttribute('text-anchor', 'middle');
            title.setAttribute('y', '-2');
            title.setAttribute('class', 'hub-venue-topo-name');
            title.textContent = node.label;
            g.appendChild(title);
            const sub = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            sub.setAttribute('text-anchor', 'middle');
            sub.setAttribute('y', '14');
            sub.setAttribute('class', 'hub-venue-topo-sub');
            sub.textContent = node.sub || '';
            g.appendChild(sub);
            g.addEventListener('click', () => {
                state.graphId = state.graphId === node.id ? null : node.id;
                render();
            });
            svg.appendChild(g);
        });

        wrap.appendChild(svg);
        panel.appendChild(wrap);

        const legend = el('div', 'hub-venue-legend');
        [
            ['wan', 'Internet / stream'],
            ['fibre', 'Fibre'],
            ['lan', 'LAN / NDI'],
            ['poe', 'PoE camera'],
            ['rf', 'Radio / wireless'],
        ].forEach(([key, label]) => {
            const item = el('span', 'hub-venue-legend-item');
            item.appendChild(el('i', 'hub-venue-legend-swatch hub-venue-legend-swatch--' + key));
            item.appendChild(document.createTextNode(label));
            legend.appendChild(item);
        });
        panel.appendChild(legend);

        const notes = el('ul', 'hub-venue-notes');
        (v.notes || []).forEach((note) => notes.appendChild(el('li', '', note)));
        panel.appendChild(notes);
        return panel;
    }

    function cameraRole(cam) {
        const id = cam.id || '';
        const name = cam.name || '';
        if (id === 'podium') return 'podium';
        if (/ptz/i.test(id) || /ptz/i.test(name)) return 'ptz';
        if (/maki/i.test(id) || /maki/i.test(name) || id === 'start-cam') return 'maki';
        if (id === 'barge' || id === 'slowmo' || id === 'roaming') return 'hx2000';
        if (id === 'follow') return 'canon';
        if (/^drone-/.test(id)) return 'drone';
        return null;
    }

    function assignCameraGear(cameras) {
        const pools = {};
        CAMERA_FLEET.forEach((group) => {
            pools[group.id] = group.units.slice();
        });
        const rows = (cameras || []).map((cam) => {
            const role = cameraRole(cam);
            if (role === 'podium') {
                return { cam, gear: 'BirdDog HDMI→NDI', short: false, role };
            }
            if (!role || !pools[role]) {
                return { cam, gear: 'Gear not listed', short: true, role };
            }
            const unit = pools[role].shift();
            if (!unit) {
                const label = CAMERA_FLEET.find((group) => group.id === role)?.label || 'camera';
                return { cam, gear: 'No spare ' + label, short: true, role };
            }
            return { cam, gear: unit, short: false, role };
        });
        const summary = CAMERA_FLEET.map((group) => {
            const needed = rows.filter((row) => row.role === group.id).length;
            const owned = group.units.length;
            return {
                label: group.label,
                owned,
                needed,
                spare: Math.max(0, owned - needed),
                short: needed > owned,
                units: group.units.join(', '),
            };
        });
        return { rows, summary, short: rows.some((row) => row.short) || summary.some((row) => row.short) };
    }

    function renderCameraGearCheck(v) {
        const check = assignCameraGear(v.cameras || []);
        const block = el('div', 'hub-venue-gear-check');
        block.appendChild(el('h3', 'hub-section-title', 'Camera and drone kit'));
        block.appendChild(
            el(
                'p',
                'hub-venue-caption',
                'Owned kit: 4 BirdDog PTZ (120p, X1, X1 Ultra, X4), 2 BirdDog Maki, 3 Panasonic HX2000 for barge, slow-mo, and roaming, 1 Canon on the follow boat, 2 DJI Mavic 4 and 2 DJI Mavic 3. ' +
                    CV_DRONE +
                    ' stays on drone telemetry CV and is not a race camera.',
            ),
        );
        if (check.short) {
            block.appendChild(
                el('p', 'hub-venue-gear-alert', 'A camera or drone on this setup has no spare unit. Those rows are marked in red.'),
            );
        } else {
            block.appendChild(el('p', 'hub-venue-caption', 'This setup has a camera or drone for every listed role.'));
        }
        block.appendChild(
            table(
                ['Kit', 'Owned', 'Needed now', 'Spare'],
                check.summary.map((row) => ({
                    className: row.short ? 'is-short' : '',
                    cells: [row.label, String(row.owned), String(row.needed), String(row.spare)],
                })),
            ),
        );
        return { check, block };
    }

    function table(headers, rows) {
        const wrap = el('div', 'hub-venue-table-wrap');
        const tbl = document.createElement('table');
        const thead = document.createElement('thead');
        const hr = document.createElement('tr');
        headers.forEach((h) => hr.appendChild(el('th', '', h)));
        thead.appendChild(hr);
        tbl.appendChild(thead);
        const tb = document.createElement('tbody');
        rows.forEach((row) => {
            const cells = Array.isArray(row) ? row : row.cells;
            const tr = document.createElement('tr');
            if (!Array.isArray(row) && row.className) tr.className = row.className;
            cells.forEach((cell) => {
                const td = document.createElement('td');
                if (cell instanceof Node) td.appendChild(cell);
                else td.textContent = cell == null ? '' : String(cell);
                tr.appendChild(td);
            });
            tb.appendChild(tr);
        });
        tbl.appendChild(tb);
        wrap.appendChild(tbl);
        return wrap;
    }

    function renderNetwork(v) {
        const panel = el('section', 'hub-venue-panel hub-panel');
        panel.appendChild(el('h3', 'hub-section-title', 'Network and fibre'));
        if (v.fibrePlan && v.fibrePlan.length) {
            panel.appendChild(el('h3', 'hub-section-title', 'Fibre allocation'));
            panel.appendChild(
                table(
                    ['Line', 'From', 'To', 'Use'],
                    v.fibrePlan.map((row) => [row.line, row.from, row.to, row.use]),
                ),
            );
        }
        panel.appendChild(
            table(
                ['Link', 'From', 'To', 'Medium', 'Carries'],
                (v.links || []).map((link, i) => [String(i + 1), link.from, link.to, link.medium, link.carries]),
            ),
        );

        panel.appendChild(el('h3', 'hub-section-title', 'Switches and port notes'));
        const saved = portStore()[v.id] || {};
        panel.appendChild(
            table(
                ['Device', 'Place', 'Role', 'Ports / notes'],
                (v.switches || []).map((sw, i) => {
                    const key = 'sw-' + i;
                    const input = document.createElement('input');
                    input.type = 'text';
                    input.placeholder = 'e.g. port 3 → Start PTZ';
                    input.value = saved[key] || sw.ports || '';
                    input.addEventListener('change', () => savePort(v.id, key, input.value.trim()));
                    return [sw.name, sw.place, sw.role, input];
                }),
            ),
        );
        return panel;
    }

    function renderCameras(v) {
        const panel = el('section', 'hub-venue-panel hub-panel');
        const gearCheck = renderCameraGearCheck(v);
        panel.appendChild(gearCheck.block);
        panel.appendChild(el('h3', 'hub-section-title', 'Cameras and encode path'));
        panel.appendChild(
            table(
                ['Camera', 'Gear', 'Zone', 'Path', 'Encoder', 'Power', 'Audio', 'When', 'Replay ISO'],
                gearCheck.check.rows.map((row) => ({
                    className: row.short ? 'is-short' : '',
                    cells: [
                        row.cam.name,
                        row.gear,
                        row.cam.zone,
                        row.cam.path,
                        row.cam.encode,
                        row.cam.power,
                        row.cam.audio,
                        row.cam.events,
                        row.cam.iso ? 'Yes' : '—',
                    ],
                })),
            ),
        );
        panel.appendChild(el('h3', 'hub-section-title', 'PCs'));
        panel.appendChild(
            table(
                ['Machine', 'Place', 'Monitors', 'Role'],
                (v.pcs || []).map((pc) => [pc.name, pc.place, pc.monitors == null ? '—' : String(pc.monitors), pc.role]),
            ),
        );
        if (v.audio && v.audio.length) {
            panel.appendChild(el('h3', 'hub-section-title', 'Commentary and audio'));
            panel.appendChild(
                table(
                    ['Item', 'Place', 'Role'],
                    v.audio.map((row) => [row.item, row.place, row.role]),
                ),
            );
        }
        return panel;
    }

    function renderGear(v) {
        const panel = el('section', 'hub-venue-panel hub-panel');
        panel.appendChild(renderCameraGearCheck(v).block);
        panel.appendChild(el('h3', 'hub-section-title', 'Gear list'));
        panel.appendChild(
            table(
                ['Item', 'Qty', 'Where', 'Kit'],
                (v.gear || []).map((row) => [row.item, row.qty, row.where, row.kit]),
            ),
        );
        const io = v.ioCheck;
        if (io) {
            panel.appendChild(el('h3', 'hub-section-title', 'Kiloview input / output check'));
            panel.appendChild(el('p', 'hub-venue-caption', io.summary));
            const always = io.alwaysInputs || [];
            const big = io.bigEventInputs || [];
            const maadi = io.maadiInputs || [];
            panel.appendChild(
                table(
                    ['Source', 'When', 'Assumed card'],
                    [
                        ...always.map((row) => [row.source, 'Always', row.card + (row.assumed ? ' (confirm)' : '')]),
                        ...big.map((row) => [row.source, 'Big events', row.card + (row.assumed ? ' (confirm)' : '')]),
                        ...maadi.map((row) => [row.source, 'Maadi', row.card + (row.assumed ? ' (confirm)' : '')]),
                    ],
                ),
            );
            const used = always.length + big.length;
            panel.appendChild(
                table(
                    ['Have', v.rollout || 'Full rollout (Maadi)'],
                    [
                        [
                            io.inputsHave.total + ' inputs (' + io.inputsHave.hdmi + ' HDMI + ' + io.inputsHave.sdi + ' SDI)',
                            used + ' used · ' + (io.inputsHave.total - used) + ' spare',
                        ],
                        [
                            io.outputsHave + ' output cards',
                            (io.outputs || []).map((row) => row.dest).join(' · '),
                        ],
                    ],
                ),
            );
            const notes = el('ul', 'hub-venue-notes');
            (io.notes || []).forEach((note) => notes.appendChild(el('li', '', note)));
            panel.appendChild(notes);
        }
        return panel;
    }

    function formatPeople(value) {
        return Number.isInteger(value) ? String(value) : value.toFixed(1);
    }

    function crewEstimate(v) {
        const cameras = v.cameras || [];
        const drones = cameras.filter((cam) => /^drone-/.test(cam.id) || /^Drone\b/.test(cam.name));
        const rows = [];
        if (drones.length) {
            rows.push({
                role: 'Drones',
                people: drones.length * 1.5,
                basis: drones.length + ' drone' + (drones.length === 1 ? '' : 's') + ' × 1.5',
            });
        }
        if ((v.pcs || []).some((pc) => /Main|Replay/.test(pc.name))) {
            rows.push({ role: 'Main PC and replay', people: 2.5, basis: 'Main PC + replay' });
        }
        if ((v.pcs || []).some((pc) => /Commentary/.test(pc.name)) || (v.audio || []).length) {
            rows.push({ role: 'Audio', people: 1, basis: 'Commentary / mix' });
        }
        if (cameras.some((cam) => cam.id === 'barge' || /barge/i.test(cam.name))) {
            rows.push({ role: v.id === 'coastal' ? 'Centre barge' : 'Barge', people: 1, basis: '1 person' });
        }
        if (cameras.some((cam) => cam.id === 'slowmo' || /slow-mo/i.test(cam.name))) {
            rows.push({ role: 'Slow-mo camera', people: 1, basis: '1 person' });
        }
        if (cameras.some((cam) => cam.id === 'roaming' || /roaming/i.test(cam.name))) {
            rows.push({ role: 'Roaming camera', people: 1, basis: '1 person' });
        }
        rows.push({ role: 'Logistics', people: 1, basis: '1 person' });
        const total = rows.reduce((sum, row) => sum + row.people, 0);
        return { rows, total };
    }

    function renderCrew(v) {
        const estimate = crewEstimate(v);
        const panel = el('section', 'hub-venue-panel hub-panel');
        panel.appendChild(el('h3', 'hub-section-title', 'Crew estimate for one day'));
        panel.appendChild(
            el(
                'p',
                'hub-venue-caption',
                'Based on the current location and rollout. Half people mean a shared role across the day.',
            ),
        );
        panel.appendChild(
            table(
                ['Role', 'People', 'Basis'],
                [
                    ...estimate.rows.map((row) => [row.role, formatPeople(row.people), row.basis]),
                    ['Total', formatPeople(estimate.total), v.name + ' · ' + (v.rollout || 'Full rollout (Maadi)')],
                ],
            ),
        );
        const notes = el('ul', 'hub-venue-notes');
        [
            'Follow boat, podium, start, and finish cameras are not in this estimate.',
            'Unticking slow-mo, roaming, barge, or extra drones lowers the day total.',
        ].forEach((note) => notes.appendChild(el('li', '', note)));
        panel.appendChild(notes);
        return panel;
    }

    function renderGuide(v) {
        const panel = el('section', 'hub-venue-panel hub-panel');
        panel.appendChild(el('h3', 'hub-section-title', v.name + ' bump-in guide'));
        const list = el('ol', 'hub-venue-guide');
        (v.guide || []).forEach((item) => {
            const li = document.createElement('li');
            li.appendChild(el('span', 'hub-venue-step', String(item.step)));
            const body = el('div');
            body.appendChild(el('b', '', item.title));
            body.appendChild(el('span', '', item.detail));
            li.appendChild(body);
            list.appendChild(li);
        });
        panel.appendChild(list);
        return panel;
    }

    function readToken() {
        try {
            return sessionStorage.getItem(SS_TOKEN) || '';
        } catch {
            return '';
        }
    }

    function saveToken(token) {
        try {
            if (token) sessionStorage.setItem(SS_TOKEN, token);
            else sessionStorage.removeItem(SS_TOKEN);
        } catch {
            /* ignore */
        }
    }

    function renderLock(message) {
        destroyMap();
        root.replaceChildren();
        const panel = el('section', 'hub-venue-lock hub-panel');
        panel.appendChild(el('h3', 'hub-section-title', 'Venue design'));
        panel.appendChild(el('p', 'hub-venue-lead', 'This page is locked. Enter the venue password to open the setup maps, topology, and gear lists.'));
        const form = document.createElement('form');
        form.className = 'hub-venue-lock-form';
        const label = document.createElement('label');
        label.appendChild(document.createTextNode('Password'));
        const input = document.createElement('input');
        input.type = 'password';
        input.name = 'password';
        input.autocomplete = 'current-password';
        input.required = true;
        label.appendChild(input);
        form.appendChild(label);
        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'hub-venue-chip is-active';
        submit.textContent = 'Unlock';
        form.appendChild(submit);
        const status = el('p', 'hub-venue-lock-status', message || '');
        form.appendChild(status);
        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            submit.disabled = true;
            status.textContent = 'Checking…';
            try {
                await unlock(input.value);
            } catch (err) {
                status.textContent = err.message || 'Could not unlock the venue page.';
                submit.disabled = false;
                input.select();
            }
        });
        panel.appendChild(form);
        root.appendChild(panel);
        input.focus();
    }

    async function fetchVenues(token) {
        const res = await fetch('/api/venue-data', {
            headers: { Authorization: 'Bearer ' + token },
            cache: 'no-store',
        });
        if (res.status === 401) throw new Error('Session expired. Enter the password again.');
        if (!res.ok) throw new Error('Venue data is unavailable right now.');
        const data = await res.json();
        if (!data || !data.venues || !data.venues.karapiro) throw new Error('Venue data is unavailable right now.');
        VENUES = data.venues;
        state.venueId = readVenue();
    }

    async function unlock(password) {
        const res = await fetch('/api/venue-auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password }),
            cache: 'no-store',
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 404 || res.status === 405) {
            throw new Error('Venue login needs the API server. Open this page from the local server that serves /api.');
        }
        if (res.status === 401) throw new Error(data.error || 'Wrong password');
        if (!res.ok || !data.token) throw new Error(data.error || 'Could not unlock the venue page.');
        saveToken(data.token);
        await fetchVenues(data.token);
        render();
    }

    async function restoreSession() {
        const token = readToken();
        if (!token) {
            renderLock();
            return;
        }
        try {
            await fetchVenues(token);
            render();
        } catch {
            saveToken('');
            renderLock('Session expired. Enter the password again.');
        }
    }

    function render() {
        const v = venue();
        if (!v) {
            renderLock();
            return;
        }
        destroyMap();
        root.replaceChildren();
        root.appendChild(renderToolbar());
        root.appendChild(renderMeta(v));
        root.appendChild(renderTabs());
        if (state.panel === 'map') {
            root.appendChild(renderMap(v));
            // Only create Leaflet when the Venue hub tab is visible. Mounting
            // while #hubViewVenue is display:none leaves a charcoal empty map.
            if (isVenueViewActive()) mountMap(v);
        } else if (state.panel === 'topology') root.appendChild(renderTopology(v));
        else if (state.panel === 'network') root.appendChild(renderNetwork(v));
        else if (state.panel === 'cameras') root.appendChild(renderCameras(v));
        else if (state.panel === 'gear') root.appendChild(renderGear(v));
        else if (state.panel === 'crew') root.appendChild(renderCrew(v));
        else root.appendChild(renderGuide(v));
    }

    function boot() {
        restoreSession();
        window.addEventListener('ahd-hub-view', (event) => {
            if (event.detail?.view === 'venue') ensureMap();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
