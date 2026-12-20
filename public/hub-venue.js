/**
 * Venue design tab — maps, topology, cameras, network, gear, bump-in guide.
 */
(function () {
    const VENUES = window.AHD_VENUES || {};
    const LS_VENUE = 'altitudeHdVenueId_v1';
    const LS_PORTS = 'altitudeHdVenuePorts_v1';
    const PANELS = ['map', 'topology', 'network', 'cameras', 'gear', 'guide'];

    const root = document.getElementById('hubVenueRoot');
    if (!root) return;

    const state = {
        venueId: readVenue(),
        panel: 'map',
        mapId: null,
        pinId: null,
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

    function venue() {
        return VENUES[state.venueId];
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
                'Architecture, maps, cameras, fibre, and bump-in guides for Karāpiro and Twizel. Port numbers can be typed in and stay in this browser.',
            ),
        );
        bar.appendChild(left);

        const venues = el('div', 'hub-venue-venues');
        Object.values(VENUES).forEach((item) => {
            const btn = el('button', 'hub-venue-chip' + (item.id === state.venueId ? ' is-active' : ''), item.name);
            btn.type = 'button';
            btn.addEventListener('click', () => {
                state.venueId = item.id;
                state.mapId = item.maps[0]?.id || null;
                state.pinId = null;
                try {
                    localStorage.setItem(LS_VENUE, item.id);
                } catch {
                    /* ignore */
                }
                render();
            });
            venues.appendChild(btn);
        });
        bar.appendChild(venues);
        return bar;
    }

    function renderMeta(v) {
        const list = el('ul', 'hub-venue-meta');
        [
            v.lake,
            'HQ · ' + v.hq,
            'Race · ' + v.raceDirection,
            'Fibre · ' + v.fibreOwner,
            'Internet · ' + v.internet,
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

    function renderMap(v) {
        const panel = el('section', 'hub-venue-panel hub-panel');
        const maps = v.maps || [];
        if (!state.mapId) state.mapId = maps[0]?.id;
        const current = maps.find((m) => m.id === state.mapId) || maps[0];

        const switcher = el('div', 'hub-venue-map-switch');
        maps.forEach((map) => {
            const btn = el('button', 'hub-venue-chip' + (map.id === current.id ? ' is-active' : ''), map.title);
            btn.type = 'button';
            btn.addEventListener('click', () => {
                state.mapId = map.id;
                state.pinId = null;
                render();
            });
            switcher.appendChild(btn);
        });
        panel.appendChild(switcher);

        const stage = el('div', 'hub-venue-stage');
        const img = document.createElement('img');
        img.src = current.src;
        img.alt = current.title;
        stage.appendChild(img);
        (current.pins || []).forEach((pin) => {
            const btn = el('button', 'hub-venue-pin' + (state.pinId === pin.id ? ' is-active' : ''));
            btn.type = 'button';
            btn.style.left = pin.x + '%';
            btn.style.top = pin.y + '%';
            btn.appendChild(el('span', '', pin.label));
            btn.addEventListener('click', () => {
                state.pinId = pin.id;
                render();
            });
            stage.appendChild(btn);
        });
        panel.appendChild(stage);
        panel.appendChild(el('p', 'hub-venue-caption', current.caption));

        const pin = (current.pins || []).find((p) => p.id === state.pinId);
        panel.appendChild(
            el(
                'p',
                'hub-venue-detail',
                pin ? pin.label + ' — ' + pin.purpose : 'Select a pin to see what that position is for.',
            ),
        );
        return panel;
    }

    function renderTopology(v) {
        const panel = el('section', 'hub-venue-panel hub-panel');
        panel.appendChild(el('h3', 'hub-section-title', 'System topology'));
        const flow = el('div', 'hub-venue-flow');
        (v.topology || []).forEach((block) => {
            const card = el('article');
            card.appendChild(el('h3', '', block.title));
            const ul = document.createElement('ul');
            (block.items || []).forEach((item) => ul.appendChild(el('li', '', item)));
            card.appendChild(ul);
            flow.appendChild(card);
        });
        panel.appendChild(flow);
        const notes = el('ul', 'hub-venue-notes');
        (v.notes || []).forEach((note) => notes.appendChild(el('li', '', note)));
        panel.appendChild(notes);
        return panel;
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
            const tr = document.createElement('tr');
            row.forEach((cell) => {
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
        panel.appendChild(el('h3', 'hub-section-title', 'Cameras and encode path'));
        panel.appendChild(
            table(
                ['Camera', 'Zone', 'Path', 'Encoder', 'Power', 'Audio', 'When', 'Replay ISO'],
                (v.cameras || []).map((cam) => [
                    cam.name,
                    cam.zone,
                    cam.path,
                    cam.encode,
                    cam.power,
                    cam.audio,
                    cam.events,
                    cam.iso ? 'Yes' : '—',
                ]),
            ),
        );
        panel.appendChild(el('h3', 'hub-section-title', 'PCs'));
        panel.appendChild(
            table(
                ['Machine', 'Place', 'Role'],
                (v.pcs || []).map((pc) => [pc.name, pc.place, pc.role]),
            ),
        );
        return panel;
    }

    function renderGear(v) {
        const panel = el('section', 'hub-venue-panel hub-panel');
        panel.appendChild(el('h3', 'hub-section-title', 'Gear list'));
        panel.appendChild(
            table(
                ['Item', 'Qty', 'Where', 'Kit'],
                (v.gear || []).map((row) => [row.item, row.qty, row.where, row.kit]),
            ),
        );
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

    function render() {
        const v = venue();
        if (!v) return;
        root.replaceChildren();
        root.appendChild(renderToolbar());
        root.appendChild(renderMeta(v));
        root.appendChild(renderTabs());
        if (state.panel === 'map') root.appendChild(renderMap(v));
        else if (state.panel === 'topology') root.appendChild(renderTopology(v));
        else if (state.panel === 'network') root.appendChild(renderNetwork(v));
        else if (state.panel === 'cameras') root.appendChild(renderCameras(v));
        else if (state.panel === 'gear') root.appendChild(renderGear(v));
        else root.appendChild(renderGuide(v));
    }

    function boot() {
        render();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
