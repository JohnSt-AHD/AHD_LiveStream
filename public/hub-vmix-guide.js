/**
 * Hub — live vMix URL examples from regatta code.
 */
const VMIX_PAGES = {
    kri: 'vmix-kri.html',
    karapiro: 'vmix-karapiro.html',
    'rnz-milford': 'vmix-rnz-milford.html',
    'beachsprints-milford': 'vmix-beachsprints-milford.html',
};

const VMIX_KARAPIRO_EXTRA = [
    { key: 'drill', graphic: 'Drill-down' },
    { key: 'suits', graphic: 'Rowsuits' },
    { key: 'suitstrip', graphic: 'Suit strip' },
    { key: 'lowersuits', graphic: 'L3 + suits' },
    { key: 'brand', graphic: 'Brand' },
    { key: 'next', graphic: 'Next race bug' },
    { key: 'prev', graphic: 'Previous race bug' },
    { key: 'tracker', graphic: 'Tracker (CV)' },
    { key: 'cvcourse', graphic: 'CV drone course' },
    { key: 'cvsplits', graphic: 'CV splits' },
    { key: 'cvstart', graphic: 'CV start list' },
    { key: 'cvpositions', graphic: 'CV positions' },
    { key: 'cvfollow', graphic: 'CV follow' },
    { key: 'cvboattags', graphic: 'CV boat tags' },
];

const VMIX_TRIGGERS = [
    { key: 't', graphic: 'Title', desc: 'KRI — title graphic' },
    { key: 'l', graphic: 'Lower third', desc: 'Milford: video in, text at 1s, pause at 1.5s; o fades text and finishes video' },
    { key: 'd', graphic: 'Draw', desc: 'Milford: continuous video; text at 5s, fades out at 25s; n/p steps race number ±1; o fades text early' },
    { key: 'r', graphic: 'Results', desc: 'Milford: text at 6s, auto text out at 16s, video plays through' },
    { key: 'w', graphic: 'Leader', desc: 'Milford — race leader bar (club logo, crew name, Lane N); 1–8 switch lane; o to fade out. KRI — leader card top-right' },
    { key: 'x', graphic: 'CV follow', desc: 'Karāpiro — leader ticket on the lead boat with an arrow to the hull (X). KRI — leader box follows live CV position; crew from lane 1–8 · o to fade out' },
    { key: 'h', graphic: 'Hold', desc: 'KRI — holding screen (weather, regatta break, or technical). Edit reason, headline, detail, and next/until in the Browser source URL. Milford — orange leader-tip crew tags. Karāpiro — suit-strip boat tags · o to fade out' },
    { key: 'cvdraw', graphic: 'CV lane tags', desc: 'KRI — lane name tags on the CV boats. Cue with g=cvdraw (Stream Deck TAGS and the hub TAGS button). Keyboard C on the KRI page does the same. o to fade out' },
    { key: 'u', graphic: 'Course underlay', desc: 'KRI — procedural course underlay (sim / CrewSight). Karāpiro (Ged) — live drone CV course (same as vmix-ged-cv-course; crew tags + leader). o to fade out.' },
    { key: 's', graphic: 'Schedule', desc: 'KRI only — upcoming 10 races from hub live race (CSS gradient panel); fade in/out with o' },
    { key: 'o', graphic: 'Out', desc: 'Fade text and resume video to end (KRI: fade overlay out)' },
    { key: 'g', graphic: 'Tracker', desc: 'Milford only — race tracker: CrewSight barge GPS pace (/500m) and orange-dot progress 0–2000 m; o to fade out' },
    { key: 'v', graphic: 'Speed chart', desc: 'KRI — demo speed chart. Karāpiro — live CV boat speed vs distance (Q). o to fade out' },
    { key: 'k', graphic: 'Live tracking', desc: 'KRI — demo live track. Karāpiro — live CV chainage (W / k). o to fade out' },
    { key: 'y', graphic: 'CV splits', desc: 'Karāpiro (Ged) only — 500/1000/1500 m placing board from CV race marks; o to fade out' },
    { key: 'i', graphic: 'CV start list', desc: 'KRI and Karāpiro — crew cards on the CV start lanes. Karāpiro uses the Ged start list. KRI uses the leader tag starting at the lane point and turned up the course, with the club code and without the Leader tab. o to fade out' },
    { key: 'j', graphic: 'CV positions / leaderboard', desc: 'Karāpiro (Ged) — bottom-right placing table for stable CV crews. Milford — CV leaderboard (`cvboard`): placings, leader to-go, gaps, 500m split shift (Y or ?split=500); polls CV laptop /api/race · o to fade out' },
    { key: 'm', graphic: 'Weather map', desc: 'KRI and Karāpiro packs — full-screen Lake Karāpiro live weather (wind, temp, rain, 3 hr forecast); o to fade out' },
    { key: 'c', graphic: 'Clear', desc: 'Instant clear. The hub button and /api/vmix-cue?g=c clear every pack. On the KRI page itself, keyboard C still shows CV lane tags; the remote cue for those tags is g=cvdraw.' },
    { key: 'n', graphic: 'Next race', desc: 'Live race number +1 on daysheet (updates draw/LT/results on air)' },
    { key: 'p', graphic: 'Previous race', desc: 'Live race number −1 on daysheet (updates draw/LT/results on air)' },
];

function hubSendVmixTrigger(action, graphic) {
    const payload = { action, graphic: graphic || null, t: Date.now() };
    document.dispatchEvent(
        new CustomEvent('altitudehd:vmixtrigger', { detail: payload }),
    );
    const params = new URLSearchParams();
    if (action === 'out') params.set('g', 'o');
    else if (action === 'clear') params.set('g', 'c');
    else if (graphic) params.set('g', graphic);
    else return;
    fetch(`/api/vmix-cue?${params}`, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
    }).catch(() => {});
}

function hubVmixBaseUrl(page) {
    const path = location.pathname.replace(/[^/]*$/, '');
    return `${location.origin}${path}${page}`;
}

function hubGetLiveRace() {
    return (
        window.AltitudeHdLiveRace?.getLiveRace?.() ||
        document.getElementById('hubLiveRaceInput')?.value ||
        '12'
    );
}

const LS_KP_FESTIVE = 'altitudeHdKpFestive_v1';
const KP_CHRISTMAS = { start: '2026-12-11', end: '2026-12-13' };

function hubTodayYmdNz() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Pacific/Auckland',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date());
}

function hubKpChristmasWindow() {
    const today = hubTodayYmdNz();
    return today >= KP_CHRISTMAS.start && today <= KP_CHRISTMAS.end;
}

function hubKpFestiveOn() {
    const el = document.getElementById('hubKpFestive');
    if (el) return el.checked;
    try {
        const ls = localStorage.getItem(LS_KP_FESTIVE);
        if (ls === '1') return true;
        if (ls === '0') return false;
    } catch {
        /* ignore */
    }
    return hubKpChristmasWindow();
}

function hubKpFestiveDefault() {
    try {
        const ls = localStorage.getItem(LS_KP_FESTIVE);
        if (ls === '1') return true;
        if (ls === '0') return false;
    } catch {
        /* ignore */
    }
    return hubKpChristmasWindow();
}

function hubSyncKpFestiveUi() {
    const on = hubKpFestiveOn();
    const hint = document.getElementById('hubKpFestiveHint');
    if (hint) {
        hint.textContent = on
            ? 'On — snow, candy bars, and Christmas copy. vMix URLs include festive=1.'
            : 'Off for general use. Turns on for the KRI Christmas Regatta (11–13 Dec), or tick to preview.';
    }
    const card = document.querySelector('.hub-link-card--karapiro .hub-link-icon');
    if (card) card.textContent = on ? '🎄' : '🚣';
}

function hubVmixUrl(page, graphic, race) {
    const code =
        window.AltitudeHdHub?.getRegattaCode?.() ||
        document.getElementById('hubRegattaCode')?.value ||
        'nzmm2026';
    const u = new URL(hubVmixBaseUrl(page));
    u.searchParams.set('g', graphic);
    u.searchParams.set('race', race || hubGetLiveRace());
    u.searchParams.set('regatta', code);
    if (page === 'vmix-karapiro.html') {
        let cv = 'http://127.0.0.1:8790';
        try {
            cv = (localStorage.getItem('altitudeHdCvServerUrl_v1') || cv).replace(/\/+$/, '');
        } catch {
            /* default */
        }
        const typed = document.getElementById('hubCvServerUrl')?.value?.trim();
        if (typed) cv = typed.replace(/\/+$/, '');
        u.searchParams.set('cvLaptop', cv);
        u.searchParams.set('festive', hubKpFestiveOn() ? '1' : '0');
    }
    return u.href;
}

function hubRenderVmixGuide() {
    const table = document.getElementById('hubVmixTriggerTable');
    const examples = document.getElementById('hubVmixExamples');
    if (!table && !examples) return;

    if (table) {
        const tbody = table.querySelector('tbody');
        if (tbody) {
            tbody.replaceChildren();
            for (const t of VMIX_TRIGGERS) {
                const tr = document.createElement('tr');
                const code =
                    t.key === 'o' || t.key === 'c' || t.key === 'g'
                        ? `<code>${t.key}</code>`
                        : `<code>${t.key}</code> / <code>g=${t.key}</code>`;
                tr.innerHTML = `<td>${code}</td><td>${t.graphic}</td><td>${t.desc}</td>`;
                tbody.appendChild(tr);
            }
        }
    }

    if (examples) {
        examples.replaceChildren();
        const race = hubGetLiveRace();
        for (const [theme, page] of Object.entries(VMIX_PAGES)) {
            const block = document.createElement('div');
            block.className = 'hub-vmix-theme-block';
            const title = document.createElement('h3');
            title.className = 'hub-vmix-theme-title';
            title.textContent = theme.replace(/-/g, ' ');
            block.appendChild(title);
            const ul = document.createElement('ul');
            ul.className = 'hub-vmix-url-list';
            for (const t of VMIX_TRIGGERS) {
                if (t.key === 'o') continue;
                const li = document.createElement('li');
                const a = document.createElement('a');
                a.href = `${hubVmixUrl(page, t.key, race)}&autoplay=1`;
                a.target = '_blank';
                a.rel = 'noopener';
                a.textContent = `${t.graphic} (preview)`;
                li.appendChild(a);
                ul.appendChild(li);
            }
            if (theme === 'karapiro') {
                for (const t of VMIX_KARAPIRO_EXTRA) {
                    const li = document.createElement('li');
                    const a = document.createElement('a');
                    a.href = `${hubVmixUrl(page, t.key, race)}&autoplay=1`;
                    a.target = '_blank';
                    a.rel = 'noopener';
                    a.textContent = `${t.graphic} (preview)`;
                    li.appendChild(a);
                    ul.appendChild(li);
                }
            }
            block.appendChild(ul);
            examples.appendChild(block);
        }

        const weatherNote = document.createElement('p');
        weatherNote.className = 'hub-vmix-map-note';
        weatherNote.innerHTML =
            '<strong>Weather map (<code>m</code>):</strong> shortcut on the <a href="' +
            hubVmixBaseUrl('vmix-kri.html') +
            '" target="_blank" rel="noopener">KRI</a> and <a href="' +
            hubVmixBaseUrl('vmix-karapiro.html') +
            '" target="_blank" rel="noopener">Karāpiro</a> graphic packs · Open-Meteo live data, wind arrows, temperature, rainfall, 3 hr forecast (10 min refresh). ~90% transparent for overlay on vision.';
        examples.appendChild(weatherNote);

        const mapNote = document.createElement('p');
        mapNote.className = 'hub-vmix-map-note';
        mapNote.innerHTML =
            '<strong>Tracker (<code>g</code>):</strong> Milford tracker WebM — route dots at 1s, live speed + pause at 3s using the same overlay as the <a href="live-map.html">fleet map</a> speed screen (device + start/finish pins). <code>o</code> clears overlay and finishes video.';
        examples.appendChild(mapNote);

        const leaderNote = document.createElement('p');
        leaderNote.className = 'hub-vmix-map-note';
        leaderNote.innerHTML =
            '<strong>Leader (<code>w</code>):</strong> Milford — runtime leader bar from Leader_3 (logo on orange, crew on navy, Lane N on the info bar); <code>1</code>–<code>8</code> switch lane; <code>o</code> out. Preview: <a href="vmix-rnz-milford-leader-preview.html">vmix-rnz-milford-leader-preview.html</a> (add <code>?dev=1</code> to edit layout). KRI — white panel top-right.';
        examples.appendChild(leaderNote);
        const crewTagNote = document.createElement('p');
        crewTagNote.className = 'hub-vmix-map-note';
        crewTagNote.innerHTML =
            '<strong>CV crew tags (<code>h</code>):</strong> Milford — orange leader-tip callouts with club logo + short name (e.g. AVON) at each CV/drone boat slot. Preview: <a href="vmix-rnz-milford-crew-tags-preview.html">vmix-rnz-milford-crew-tags-preview.html</a> (<code>?sample=1</code> fans demo positions; add <code>?streamId=</code> for live CV).';
        examples.appendChild(crewTagNote);

        const cvLeaderNote = document.createElement('p');
        cvLeaderNote.className = 'hub-vmix-map-note';
        const kriCvUrl = new URL(hubVmixBaseUrl('vmix-kri.html'));
        kriCvUrl.searchParams.set('streamId', 'YOUR_GPS_STREAM_ID');
        kriCvUrl.searchParams.set('g', 'x');
        cvLeaderNote.innerHTML =
            '<strong>CV leader (<code>x</code>):</strong> KRI only — same leader card as <code>w</code>, but positioned from live CV via a tapered 45° line (box sits up-right of the leader). On the CV laptop, stream ID loads from setup config automatically; on vMix add <code>?streamId=</code> to the browser URL. Example: <a href="' +
            kriCvUrl.href +
            '" target="_blank" rel="noopener">vmix-kri.html?streamId=…&amp;g=x</a> · <code>1</code>–<code>8</code> switch lane on air.';
        examples.appendChild(cvLeaderNote);

        const cvNote = document.createElement('p');
        cvNote.className = 'hub-vmix-map-note';
        const cvUrl = new URL(hubVmixBaseUrl('vmix-cv-leader.html'));
        cvUrl.searchParams.set('streamId', 'YOUR_GPS_STREAM_ID');
        const cvMonitorUrl = new URL(hubVmixBaseUrl('cv-position-monitor.html'));
        cvMonitorUrl.searchParams.set('streamId', 'YOUR_GPS_STREAM_ID');
        cvNote.innerHTML =
            '<strong>CV leader line:</strong> laptop YOLO → local <code>/api/cv-position</code> → transparent overlay. vMix browser: <a href="' +
            cvUrl.href +
            '" target="_blank" rel="noopener">vmix-cv-leader.html</a> · monitor: <a href="' +
            cvMonitorUrl.href +
            '" target="_blank" rel="noopener">cv-position-monitor.html</a> · same <code>streamId</code> as GPS. Start the hub with <code>start-race-day.bat</code> so Python posts to this origin.';
        examples.appendChild(cvNote);

        const devNote = document.createElement('p');
        devNote.className = 'hub-vmix-map-note';
        const devLinks = Object.entries(VMIX_PAGES)
            .map(([theme, page]) => {
                const u = new URL(hubVmixBaseUrl(page));
                u.searchParams.set('dev', '1');
                u.searchParams.set('g', 'd');
                u.searchParams.set('regatta', document.getElementById('hubRegattaCode')?.value || 'nzmm2026');
                u.searchParams.set('race', race);
                return `<a href="${u.href}" target="_blank" rel="noopener">${theme} layout editor</a>`;
            })
            .join(' · ');
        devNote.innerHTML = `<strong>Layout dev mode:</strong> drag text and logos into place, then save (${devLinks}). Uses this browser’s local storage — vMix on the same PC picks up saved positions.`;
        examples.appendChild(devNote);
    }
}

function hubUpdateVmixLinkCards() {
    const race = hubGetLiveRace();
    document.querySelectorAll('.hub-link-card--vmix').forEach((card) => {
        const graphic = card.dataset.vmixGraphic || 'l';
        const page = card.dataset.vmixPage;
        if (page) card.href = hubVmixUrl(page, graphic, race);
    });
}

function hubBindVmixTriggerButtons() {
    const row = document.getElementById('hubVmixTriggerButtons');
    if (!row || row.dataset.bound === '1') return;
    row.dataset.bound = '1';

    row.querySelectorAll('[data-vmix-trigger]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const action = btn.dataset.vmixTrigger;
            const graphic = btn.dataset.vmixGraphic || null;
            if (action === 'out') hubSendVmixTrigger('out');
            else if (action === 'clear') hubSendVmixTrigger('clear');
            else if (graphic) hubSendVmixTrigger('in', graphic);
        });
    });
}

function hubBindKpFestiveToggle() {
    const toggle = document.getElementById('hubKpFestive');
    if (!toggle || toggle.dataset.bound === '1') return;
    toggle.dataset.bound = '1';
    toggle.checked = hubKpFestiveDefault();
    toggle.addEventListener('change', () => {
        try {
            localStorage.setItem(LS_KP_FESTIVE, toggle.checked ? '1' : '0');
        } catch {
            /* ignore */
        }
        hubSyncKpFestiveUi();
        hubRenderVmixGuide();
        hubUpdateVmixLinkCards();
    });
    hubSyncKpFestiveUi();
}

function hubFillVmixCueHint() {
    const hint = document.getElementById('hubVmixTriggerHint');
    if (!hint) return;
    const base = `${location.origin}/api/vmix-cue`;
    hint.replaceChildren();
    hint.append(
        'Open the overlay once in a vMix Web Browser input. These URLs play it without that input being selected: ',
    );
    const link = document.createElement('a');
    link.href = `${base}?g=l`;
    link.textContent = `${base}?g=l`;
    hint.append(link);
    hint.append(' — same keys as the buttons, plus o out, c clear, n / p next race, and &lane=4.');
}

function initHubVmixGuide() {
    hubFillVmixCueHint();
    hubBindKpFestiveToggle();
    hubRenderVmixGuide();
    hubUpdateVmixLinkCards();
    hubBindVmixTriggerButtons();
    document.addEventListener('altitudehd:urls', hubRenderVmixGuide);
    document.addEventListener('altitudehd:liverace', () => {
        hubRenderVmixGuide();
        hubUpdateVmixLinkCards();
    });
    const codeInput = document.getElementById('hubRegattaCode');
    if (codeInput) {
        codeInput.addEventListener('input', hubRenderVmixGuide);
        codeInput.addEventListener('change', hubRenderVmixGuide);
    }
}

window.hubSendVmixTrigger = hubSendVmixTrigger;

document.addEventListener('DOMContentLoaded', initHubVmixGuide);
