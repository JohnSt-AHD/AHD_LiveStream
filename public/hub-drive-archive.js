/**
 * Hub race archive — pick a regatta, search race/athlete/club, toggle camera, preview Drive.
 * Sign in with a Google account that can open the Shared Drive.
 */
(function () {
    const DRIVE_ID = '0ALQpKTQVtiMBUk9PVA';
    const DRIVE_URL = `https://drive.google.com/drive/folders/${DRIVE_ID}`;
    const API_URL = '/api/drive-archive';
    const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
    const LS_CLIENT = 'altitudeHdDriveOauthClientId_v1';
    const SS_TOKEN = 'altitudeHdDriveAccessToken_v1';
    const SS_EXPIRY = 'altitudeHdDriveAccessExpiry_v1';
    const CATALOG_URL = 'data/archive-video-regattas.json';
    const DEFAULT_CAMERAS = ['Stream', 'Start cam', 'Barge', 'Drone', 'Finish'];

    let tokenClient = null;
    let oauthClientId = '';

    const state = {
        catalog: [],
        regattaCode: '',
        drivePrefix: 'KRIC',
        cameras: DEFAULT_CAMERAS.slice(),
        /** '' = All cameras; otherwise a catalog camera label. */
        filterCamera: '',
        filterClub: '',
        filterAge: '',
        filterBoat: '',
        q: '',
        sheet: null,
        selectedRace: null,
        cameraFiles: {},
        activeCamera: '',
        loading: false,
    };

    function $(id) {
        return document.getElementById(id);
    }

    function setStatus(text, isError) {
        const el = $('hubArchiveStatus');
        if (!el) return;
        el.textContent = text || '';
        el.classList.toggle('hub-archive-status--error', Boolean(isError));
    }

    function readStoredClientId() {
        try {
            return String(localStorage.getItem(LS_CLIENT) || '').trim();
        } catch {
            return '';
        }
    }

    function saveClientId(value) {
        const id = String(value || '').trim();
        oauthClientId = id;
        try {
            if (id) localStorage.setItem(LS_CLIENT, id);
            else localStorage.removeItem(LS_CLIENT);
        } catch {
            /* ignore */
        }
    }

    function readToken() {
        try {
            const token = sessionStorage.getItem(SS_TOKEN) || '';
            const expiry = Number(sessionStorage.getItem(SS_EXPIRY) || 0);
            if (!token || !expiry || Date.now() >= expiry - 15000) {
                clearToken();
                return '';
            }
            return token;
        } catch {
            return '';
        }
    }

    function saveToken(token, expiresIn) {
        const seconds = Number(expiresIn);
        const ttl = Number.isFinite(seconds) && seconds > 0 ? seconds : 3500;
        try {
            sessionStorage.setItem(SS_TOKEN, token);
            sessionStorage.setItem(SS_EXPIRY, String(Date.now() + ttl * 1000));
        } catch {
            /* ignore */
        }
    }

    function clearToken() {
        try {
            sessionStorage.removeItem(SS_TOKEN);
            sessionStorage.removeItem(SS_EXPIRY);
        } catch {
            /* ignore */
        }
    }

    function authHeaders() {
        const token = readToken();
        const headers = { Accept: 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        return headers;
    }

    function updateAuthUi(signedIn) {
        const signIn = $('hubArchiveSignIn');
        const signOut = $('hubArchiveSignOut');
        const setup = $('hubArchiveOauthSetup');
        const signed = $('hubArchiveSignedIn');
        if (signIn) signIn.hidden = signedIn || !oauthClientId;
        if (signOut) signOut.hidden = !signedIn;
        if (signed) signed.hidden = !signedIn;
        if (setup) setup.hidden = Boolean(oauthClientId);
        const clientInput = $('hubArchiveClientId');
        if (clientInput && oauthClientId && !clientInput.value) clientInput.value = oauthClientId;
        const fallback = $('hubArchiveFallback');
        if (fallback) fallback.hidden = signedIn || !oauthClientId;
    }

    function gisReady() {
        return Boolean(window.google?.accounts?.oauth2?.initTokenClient);
    }

    function waitForGis() {
        if (gisReady()) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const started = Date.now();
            const timer = setInterval(() => {
                if (gisReady()) {
                    clearInterval(timer);
                    resolve();
                } else if (Date.now() - started > 8000) {
                    clearInterval(timer);
                    reject(new Error('Google sign-in script did not load.'));
                }
            }, 50);
        });
    }

    function ensureTokenClient() {
        if (tokenClient || !oauthClientId || !gisReady()) return tokenClient;
        tokenClient = window.google.accounts.oauth2.initTokenClient({
            client_id: oauthClientId,
            scope: SCOPE,
            callback: (response) => {
                if (response?.error) {
                    setStatus(response.error_description || response.error || 'Google sign-in failed.', true);
                    return;
                }
                if (response?.access_token) {
                    saveToken(response.access_token, response.expires_in);
                    updateAuthUi(true);
                    if (state.selectedRace) loadRaceVideos(state.selectedRace);
                }
            },
        });
        return tokenClient;
    }

    async function signIn() {
        if (!oauthClientId) {
            setStatus('Save a Google OAuth Client ID first, then sign in.', true);
            $('hubArchiveOauthSetup')?.removeAttribute('hidden');
            $('hubArchiveClientId')?.focus();
            return;
        }
        try {
            await waitForGis();
            const client = ensureTokenClient();
            if (!client) throw new Error('Google sign-in is not available.');
            client.requestAccessToken({ prompt: readToken() ? '' : 'consent' });
        } catch (err) {
            setStatus(err instanceof Error ? err.message : 'Google sign-in failed.', true);
        }
    }

    function signOut() {
        const token = readToken();
        clearToken();
        updateAuthUi(false);
        clearCameraUi();
        if (token && window.google?.accounts?.oauth2?.revoke) {
            window.google.accounts.oauth2.revoke(token, () => {});
        }
        setStatus(state.sheet?.total
            ? `${state.sheet.total} race${state.sheet.total === 1 ? '' : 's'} found. Sign in to open videos.`
            : 'Signed out.');
    }

    function openPreview(file) {
        const dialog = $('hubArchivePreview');
        const frame = $('hubArchivePreviewFrame');
        const title = $('hubArchivePreviewTitle');
        const open = $('hubArchivePreviewOpen');
        if (!dialog || !frame) {
            window.open(file.webViewLink, '_blank', 'noopener,noreferrer');
            return;
        }
        if (title) title.textContent = file.name;
        if (open) open.href = file.webViewLink;
        frame.src = file.previewLink || `https://drive.google.com/file/d/${file.id}/preview`;
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.hidden = false;
    }

    function closePreview() {
        const dialog = $('hubArchivePreview');
        const frame = $('hubArchivePreviewFrame');
        if (frame) frame.src = 'about:blank';
        if (!dialog) return;
        if (typeof dialog.close === 'function' && dialog.open) dialog.close();
        else dialog.hidden = true;
    }

    function searchFold(value) {
        return String(value || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    }

    function cameraFromName(name) {
        const n = String(name || '');
        const lower = n.toLowerCase();
        // Longest label first so "Start cam" wins over bare matches.
        const cams = [...state.cameras].sort((a, b) => b.length - a.length);
        for (const cam of cams) {
            const c = cam.toLowerCase();
            if (
                lower.endsWith(` ${c}.mp4`)
                || lower.endsWith(` ${c}`)
                || lower.includes(` ${c}.mp4`)
            ) {
                return cam;
            }
        }
        if (/\bstart\s*cam\b/i.test(n)) return 'Start cam';
        if (/\bstream\b/i.test(n)) return 'Stream';
        if (/\bbarge\b/i.test(n)) return 'Barge';
        if (/\bdrone\b/i.test(n)) return 'Drone';
        if (/\bfinish\b/i.test(n)) return 'Finish';
        return '';
    }

    function raceNumInName(name, raceNum) {
        const n = Number(raceNum);
        if (!Number.isFinite(n)) return true;
        return new RegExp(`\\bRace\\s+${n}\\b`, 'i').test(String(name || ''));
    }

    const CAMERA_HINTS = {
        Stream: 'Program / graphics',
        'Start cam': 'Start',
        Barge: 'Follow boat',
        Drone: 'Aerial',
        Finish: 'Finish tower',
    };

    function currentRegatta() {
        return state.catalog.find((r) => r.code === state.regattaCode) || null;
    }

    function fillCameraFilter() {
        const sel = $('hubArchiveCameraFilter');
        if (!sel) return;
        const previous = state.filterCamera;
        sel.replaceChildren();
        const all = document.createElement('option');
        all.value = '';
        all.textContent = 'All cameras';
        sel.appendChild(all);
        for (const cam of state.cameras) {
            const opt = document.createElement('option');
            opt.value = cam;
            const hint = CAMERA_HINTS[cam] ? ` — ${CAMERA_HINTS[cam]}` : '';
            opt.textContent = `${cam}${hint}`;
            sel.appendChild(opt);
        }
        sel.disabled = !state.regattaCode || !state.cameras.length;
        if (previous && state.cameras.includes(previous)) {
            sel.value = previous;
            state.filterCamera = previous;
        } else {
            sel.value = '';
            state.filterCamera = '';
        }
    }

    function fillSelect(sel, values, allLabel, previous) {
        if (!sel) return '';
        sel.replaceChildren();
        const all = document.createElement('option');
        all.value = '';
        all.textContent = allLabel;
        sel.appendChild(all);
        for (const value of values) {
            const opt = document.createElement('option');
            opt.value = value;
            opt.textContent = value;
            sel.appendChild(opt);
        }
        sel.disabled = !state.regattaCode || !values.length;
        if (previous && values.includes(previous)) {
            sel.value = previous;
            return previous;
        }
        sel.value = '';
        return '';
    }

    async function fillFacetFilters() {
        const clubSel = $('hubArchiveClubFilter');
        const ageSel = $('hubArchiveAgeFilter');
        const boatSel = $('hubArchiveBoatFilter');
        if (!state.regattaCode || !globalThis.HubArchiveSheetSearch?.listFacets) {
            fillSelect(clubSel, [], 'All clubs', '');
            fillSelect(ageSel, [], 'All ages', '');
            fillSelect(boatSel, [], 'All boats', '');
            state.filterClub = '';
            state.filterAge = '';
            state.filterBoat = '';
            return;
        }
        try {
            const facets = await globalThis.HubArchiveSheetSearch.listFacets({
                code: state.regattaCode,
            });
            state.filterClub = fillSelect(clubSel, facets.clubs || [], 'All clubs', state.filterClub);
            state.filterAge = fillSelect(ageSel, facets.ages || [], 'All ages', state.filterAge);
            state.filterBoat = fillSelect(boatSel, facets.boats || [], 'All boats', state.filterBoat);
        } catch {
            fillSelect(clubSel, [], 'All clubs', '');
            fillSelect(ageSel, [], 'All ages', '');
            fillSelect(boatSel, [], 'All boats', '');
            state.filterClub = '';
            state.filterAge = '';
            state.filterBoat = '';
        }
    }

    function applyRegatta(code) {
        const entry = state.catalog.find((r) => r.code === code) || state.catalog[0];
        if (!entry) return;
        state.regattaCode = entry.code;
        state.drivePrefix = entry.drivePrefix || 'KRIC';
        state.cameras = Array.isArray(entry.cameras) && entry.cameras.length
            ? entry.cameras.slice()
            : DEFAULT_CAMERAS.slice();
        const sel = $('hubArchiveRegatta');
        if (sel) sel.value = entry.code;
        fillCameraFilter();
        fillFacetFilters();
    }

    async function loadCatalog() {
        const sel = $('hubArchiveRegatta');
        try {
            const res = await fetch(CATALOG_URL, { cache: 'no-store' });
            const json = res.ok ? await res.json() : { regattas: [] };
            state.catalog = Array.isArray(json.regattas) ? json.regattas : [];
        } catch {
            state.catalog = [];
        }
        if (!state.catalog.length) {
            state.catalog = [{
                code: 'kric2026r1',
                name: 'Karapiro Christmas Regatta 2026',
                drivePrefix: 'KRIC',
                cameras: DEFAULT_CAMERAS.slice(),
            }];
        }
        if (sel) {
            sel.replaceChildren();
            for (const row of state.catalog) {
                const opt = document.createElement('option');
                opt.value = row.code;
                opt.textContent = row.name || row.code;
                sel.appendChild(opt);
            }
        }
        applyRegatta(state.catalog[0].code);
    }

    function clearSelectedUi() {
        const el = $('hubArchiveSelected');
        if (!el) return;
        el.replaceChildren();
        el.hidden = true;
    }

    function renderSelectedRace(row) {
        const el = $('hubArchiveSelected');
        if (!el) return;
        el.replaceChildren();
        if (!row) {
            el.hidden = true;
            return;
        }
        const title = document.createElement('strong');
        title.textContent = `Race ${row.race || row.raceNum} · ${row.eventType || 'Event'}`;
        const sub = document.createElement('span');
        sub.textContent = [
            row.round,
            row.time,
            (row.clubs || []).slice(0, 6).join(' '),
            row.dateLabel,
        ].filter(Boolean).join(' · ');
        el.append(title, sub);
        el.hidden = false;
    }

    function revealRaceUi() {
        const target = $('hubArchiveSelected') || $('hubArchiveCameras') || $('hubArchiveStatus');
        if (target && typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }

    function clearCameraUi() {
        state.cameraFiles = {};
        state.activeCamera = '';
        clearSelectedUi();
        const wrap = $('hubArchiveCameras');
        const row = $('hubArchiveCameraRow');
        const results = $('hubArchiveResults');
        if (wrap) wrap.hidden = true;
        if (row) row.replaceChildren();
        if (results) {
            results.replaceChildren();
            results.hidden = true;
        }
    }

    function renderCameras(options = {}) {
        const wrap = $('hubArchiveCameras');
        const row = $('hubArchiveCameraRow');
        if (!wrap || !row) return;
        row.replaceChildren();
        const showEmpty = Boolean(options.showEmpty || state.selectedRace);
        if (!showEmpty && !Object.keys(state.cameraFiles).length) {
            wrap.hidden = true;
            return;
        }
        for (const cam of state.cameras) {
            const file = state.cameraFiles[cam];
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'hub-archive-camera';
            const hint = CAMERA_HINTS[cam] ? ` (${CAMERA_HINTS[cam]})` : '';
            btn.textContent = file ? cam : `${cam} — none`;
            btn.title = file ? `${cam}${hint}: ${file.name}` : `${cam}${hint}: no clip for this race`;
            btn.disabled = !file;
            btn.setAttribute('aria-pressed', state.activeCamera === cam ? 'true' : 'false');
            if (state.activeCamera === cam) btn.classList.add('is-active');
            btn.addEventListener('click', () => {
                if (!state.cameraFiles[cam]) return;
                state.activeCamera = cam;
                renderCameras({ showEmpty: true });
                renderActiveFile();
                openPreview(state.cameraFiles[cam]);
            });
            row.appendChild(btn);
        }
        wrap.hidden = false;
    }

    function renderActiveFile() {
        const list = $('hubArchiveResults');
        if (!list) return;
        list.replaceChildren();
        const file = state.cameraFiles[state.activeCamera];
        if (!file) {
            list.hidden = true;
            return;
        }
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'hub-archive-item hub-archive-item--video';
        const meta = document.createElement('span');
        meta.className = 'hub-archive-item-text';
        const title = document.createElement('strong');
        title.textContent = file.name;
        const sub = document.createElement('span');
        sub.textContent = `${state.activeCamera} · click to preview`;
        meta.append(title, sub);
        item.append(meta);
        item.addEventListener('click', () => openPreview(file));
        list.appendChild(item);
        list.hidden = false;
    }

    function renderSheetMatches(sheet) {
        const el = $('hubArchiveSheets');
        if (!el) return;
        el.replaceChildren();
        state.sheet = sheet || null;
        const matches = sheet?.matches || [];
        if (!matches.length) {
            el.hidden = true;
            return;
        }

        const heading = document.createElement('p');
        heading.className = 'hub-archive-sheets-label';
        const kind = sheet.mode === 'athlete'
            ? 'matching athletes'
            : sheet.mode === 'club'
                ? 'matching clubs'
                : sheet.mode === 'event'
                    ? 'matching events'
                    : 'from the daysheet';
        const extra = sheet.total > matches.length
            ? ` Showing ${matches.length} of ${sheet.total}.`
            : '';
        heading.textContent = `${sheet.total} race${sheet.total === 1 ? '' : 's'} ${kind}.${extra}`;
        el.appendChild(heading);

        const list = document.createElement('div');
        list.className = 'hub-archive-sheet-list';
        for (const row of matches) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'hub-archive-sheet';
            if (state.selectedRace?.raceNum === row.raceNum && state.selectedRace?.date === row.date) {
                btn.classList.add('is-active');
            }
            const title = document.createElement('strong');
            title.textContent = `Race ${row.race} · ${row.eventType || 'Event'}`;
            const sub = document.createElement('span');
            sub.textContent = [
                row.matchedName || row.matchedClub,
                row.round,
                row.time,
                (row.clubs || []).slice(0, 6).join(' '),
                row.dateLabel,
            ].filter(Boolean).join(' · ');
            btn.append(title, sub);
            btn.addEventListener('click', () => {
                selectRace(row);
            });
            list.appendChild(btn);
        }
        el.appendChild(list);
        el.hidden = false;
    }

    async function fetchDriveVideos(query) {
        const params = new URLSearchParams();
        params.set('q', searchFold(query));
        params.set('type', 'video');
        params.set('pageSize', '100');
        const res = await fetch(`${API_URL}?${params.toString()}`, {
            headers: authHeaders(),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
            clearToken();
            updateAuthUi(false);
        }
        if (!res.ok && data.configured !== false) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
    }

    async function loadRaceVideos(row) {
        clearCameraUi();
        state.selectedRace = row;
        renderSelectedRace(row);
        renderSheetMatches(state.sheet);
        // Show the camera choices immediately so the UI never looks empty.
        renderCameras({ showEmpty: true });
        revealRaceUi();

        const baseQuery = row.driveQuery || `${state.drivePrefix} Race ${row.raceNum}`;
        const query = state.filterCamera
            ? `${baseQuery} ${state.filterCamera}`
            : baseQuery;
        const openBtn = $('hubArchiveOpenDrive');
        if (openBtn) {
            openBtn.href = `https://drive.google.com/drive/search?q=${encodeURIComponent(`${query} type:video`)}`;
        }

        if (!readToken()) {
            setStatus(state.filterCamera
                ? `Race ${row.raceNum} selected (${state.filterCamera}). Sign in with Google to open that camera.`
                : `Race ${row.raceNum} selected. Sign in with Google to load cameras.`);
            updateAuthUi(false);
            const signIn = $('hubArchiveSignIn');
            if (signIn && !signIn.hidden) {
                signIn.classList.add('hub-archive-signin-pulse');
                signIn.focus();
                window.setTimeout(() => signIn.classList.remove('hub-archive-signin-pulse'), 2400);
            }
            return;
        }

        setStatus(state.filterCamera
            ? `Loading ${state.filterCamera} for Race ${row.raceNum}…`
            : `Loading cameras for Race ${row.raceNum}…`);
        try {
            const data = await fetchDriveVideos(query);
            if (data.oauthClientId && !oauthClientId) {
                oauthClientId = data.oauthClientId;
                tokenClient = null;
            }
            if (data.configured === false) {
                updateAuthUi(Boolean(readToken()));
                setStatus(data.error || 'Sign in with Google to load race videos.', true);
                renderCameras({ showEmpty: true });
                revealRaceUi();
                return;
            }
            if (!data.ok) throw new Error(data.error || 'Drive request failed');

            const files = Array.isArray(data.files) ? data.files : [];
            const byCam = {};
            const unmatched = [];
            for (const file of files) {
                if (file.kind && file.kind !== 'video') continue;
                if (!raceNumInName(file.name, row.raceNum)) continue;
                const cam = cameraFromName(file.name);
                if (!cam) {
                    unmatched.push(file);
                    continue;
                }
                if (state.filterCamera && cam !== state.filterCamera) continue;
                if (!byCam[cam] || String(file.name).includes(state.drivePrefix)) {
                    byCam[cam] = file;
                }
            }
            state.cameraFiles = byCam;
            const preferred = (state.filterCamera && byCam[state.filterCamera])
                ? state.filterCamera
                : (state.cameras.find((cam) => byCam[cam]) || '');
            state.activeCamera = preferred;
            renderCameras({ showEmpty: true });
            renderActiveFile();
            revealRaceUi();

            const count = Object.keys(byCam).length;
            if (!count) {
                if (state.filterCamera) {
                    setStatus(`No ${state.filterCamera} clip for Race ${row.raceNum}. Try All cameras or another angle.`);
                } else if (unmatched.length) {
                    const list = $('hubArchiveResults');
                    if (list) {
                        list.replaceChildren();
                        for (const file of unmatched.slice(0, 8)) {
                            const item = document.createElement('button');
                            item.type = 'button';
                            item.className = 'hub-archive-item hub-archive-item--video';
                            const meta = document.createElement('span');
                            meta.className = 'hub-archive-item-text';
                            const title = document.createElement('strong');
                            title.textContent = file.name;
                            const sub = document.createElement('span');
                            sub.textContent = 'Unlabelled camera · click to preview';
                            meta.append(title, sub);
                            item.append(meta);
                            item.addEventListener('click', () => openPreview(file));
                            list.appendChild(item);
                        }
                        list.hidden = false;
                    }
                    setStatus(`Race ${row.raceNum}: found ${unmatched.length} video(s) without a camera label.`);
                    if (unmatched[0]) openPreview(unmatched[0]);
                } else {
                    setStatus(`No Drive videos for Race ${row.raceNum} yet.`);
                }
            } else {
                const found = Object.keys(byCam).join(', ');
                if (state.filterCamera) {
                    setStatus(`Race ${row.raceNum} · ${state.filterCamera} ready.`);
                } else {
                    const missing = state.cameras.filter((cam) => !byCam[cam]);
                    const extra = missing.length ? ` Missing: ${missing.join(', ')}.` : '';
                    setStatus(`Race ${row.raceNum}: found ${found}.${extra}`);
                }
                if (preferred && byCam[preferred]) openPreview(byCam[preferred]);
            }
        } catch (err) {
            setStatus(err instanceof Error ? err.message : 'Could not load Drive videos.', true);
            renderCameras({ showEmpty: true });
            revealRaceUi();
        }
    }

    function selectRace(row) {
        loadRaceVideos(row);
    }

    function readFacetFilters() {
        state.filterClub = String($('hubArchiveClubFilter')?.value || '').trim();
        state.filterAge = String($('hubArchiveAgeFilter')?.value || '').trim();
        state.filterBoat = String($('hubArchiveBoatFilter')?.value || '').trim();
        state.filterCamera = String($('hubArchiveCameraFilter')?.value || '').trim();
    }

    function facetSummary() {
        return [
            state.filterClub,
            state.filterAge,
            state.filterBoat,
            state.filterCamera ? `cam ${state.filterCamera}` : '',
        ].filter(Boolean).join(' · ');
    }

    async function runSearch() {
        const input = $('hubArchiveQuery');
        state.q = String(input?.value || '').trim();
        readFacetFilters();
        state.selectedRace = null;
        clearCameraUi();

        if (!state.regattaCode) {
            setStatus('Choose a regatta first.', true);
            return;
        }
        const hasFacet = Boolean(state.filterClub || state.filterAge || state.filterBoat);
        if (!state.q && !hasFacet) {
            renderSheetMatches(null);
            setStatus('Choose club / age / boat, or type a race number or athlete.');
            return;
        }
        if (state.loading) return;
        state.loading = true;
        setStatus('Searching daysheet…');
        try {
            if (!globalThis.HubArchiveSheetSearch?.search) {
                throw new Error('Sheet search is not available.');
            }
            const sheet = await globalThis.HubArchiveSheetSearch.search(state.q, {
                code: state.regattaCode,
                club: state.filterClub,
                age: state.filterAge,
                boat: state.filterBoat,
            });
            renderSheetMatches(sheet);
            const label = state.q || facetSummary() || 'filters';
            if (!sheet.total) {
                setStatus(`No races matched “${label}” in this regatta.`);
            } else if (sheet.total === 1) {
                setStatus(`1 race matched “${label}”.`);
                selectRace(sheet.matches[0]);
            } else {
                const camNote = state.filterCamera ? ` Camera: ${state.filterCamera}.` : '';
                setStatus(`${sheet.total} races matched “${label}”. Pick a race.${camNote}`);
            }
        } catch (err) {
            renderSheetMatches(null);
            setStatus(err instanceof Error ? err.message : 'Search failed.', true);
        } finally {
            state.loading = false;
            updateAuthUi(Boolean(readToken()));
        }
    }

    async function loadConfig() {
        oauthClientId = readStoredClientId();
        try {
            const local = await fetch('data/google-drive-oauth.json', { cache: 'no-store' });
            if (local.ok) {
                const json = await local.json();
                if (!oauthClientId && json?.clientId) oauthClientId = String(json.clientId).trim();
            }
        } catch {
            /* optional */
        }
        try {
            const res = await fetch(`${API_URL}?config=1`, { headers: { Accept: 'application/json' } });
            const data = await res.json().catch(() => ({}));
            if (!oauthClientId && data?.oauthClientId) {
                oauthClientId = String(data.oauthClientId).trim();
            }
        } catch {
            /* ignore */
        }
        const originEl = $('hubArchiveOauthOrigin');
        if (originEl) originEl.textContent = location.origin;
        const input = $('hubArchiveClientId');
        if (input && oauthClientId) input.value = oauthClientId;
        updateAuthUi(Boolean(readToken()));
    }

    function init() {
        const root = $('hubDriveArchive');
        if (!root || root.dataset.bound === '1') return;
        root.dataset.bound = '1';

        $('hubArchiveForm')?.addEventListener('submit', (event) => {
            event.preventDefault();
            runSearch();
        });

        $('hubArchiveRegatta')?.addEventListener('change', () => {
            const code = String($('hubArchiveRegatta')?.value || '').trim();
            state.filterClub = '';
            state.filterAge = '';
            state.filterBoat = '';
            applyRegatta(code);
            state.selectedRace = null;
            clearCameraUi();
            renderSheetMatches(null);
            setStatus(`Loaded ${currentRegatta()?.name || code}. Use club / age / boat filters or search.`);
        });

        $('hubArchiveCameraFilter')?.addEventListener('change', () => {
            state.filterCamera = String($('hubArchiveCameraFilter')?.value || '').trim();
            if (state.selectedRace) {
                loadRaceVideos(state.selectedRace);
                return;
            }
            setStatus(state.filterCamera
                ? `Camera set to ${state.filterCamera}.`
                : 'Camera set to All.');
        });

        const onFacetChange = () => {
            readFacetFilters();
            if (state.q || state.filterClub || state.filterAge || state.filterBoat) {
                runSearch();
                return;
            }
            setStatus('Choose club / age / boat, or type a race number or athlete.');
        };
        $('hubArchiveClubFilter')?.addEventListener('change', onFacetChange);
        $('hubArchiveAgeFilter')?.addEventListener('change', onFacetChange);
        $('hubArchiveBoatFilter')?.addEventListener('change', onFacetChange);

        $('hubArchiveClear')?.addEventListener('click', () => {
            const input = $('hubArchiveQuery');
            if (input) input.value = '';
            state.q = '';
            state.filterClub = '';
            state.filterAge = '';
            state.filterBoat = '';
            if ($('hubArchiveClubFilter')) $('hubArchiveClubFilter').value = '';
            if ($('hubArchiveAgeFilter')) $('hubArchiveAgeFilter').value = '';
            if ($('hubArchiveBoatFilter')) $('hubArchiveBoatFilter').value = '';
            state.sheet = null;
            state.selectedRace = null;
            clearCameraUi();
            renderSheetMatches(null);
            setStatus('Choose club / age / boat, or type a race number or athlete.');
        });

        $('hubArchiveOpenDriveFallback')?.addEventListener('click', (event) => {
            event.preventDefault();
            window.open(DRIVE_URL, '_blank', 'noopener,noreferrer');
        });

        $('hubArchiveSignIn')?.addEventListener('click', () => signIn());
        $('hubArchiveSignOut')?.addEventListener('click', () => signOut());

        $('hubArchiveSaveClient')?.addEventListener('click', () => {
            const value = $('hubArchiveClientId')?.value || '';
            saveClientId(value);
            tokenClient = null;
            updateAuthUi(Boolean(readToken()));
            if (oauthClientId) {
                setStatus('Client ID saved. Sign in with Google to load videos.');
                signIn();
            } else {
                setStatus('Paste a Google OAuth Client ID to enable sign-in.', true);
            }
        });

        $('hubArchivePreviewClose')?.addEventListener('click', () => closePreview());
        $('hubArchivePreview')?.addEventListener('close', () => {
            const frame = $('hubArchivePreviewFrame');
            if (frame) frame.src = 'about:blank';
        });

        Promise.all([loadCatalog(), loadConfig()]).then(() => {
            setStatus(`Ready — ${currentRegatta()?.name || 'regatta'} loaded. Filter by club, age, or boat, or search.`);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
