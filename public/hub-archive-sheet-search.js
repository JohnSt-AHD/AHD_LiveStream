/**
 * Archive search against local RowIT daysheets and competitor sheets.
 * Resolves an athlete or race number to the event/regatta terms Drive filenames use.
 */
(function (global) {
    const MAX_MATCHES = 80;
    const MAX_PICKER = 80;
    const REGATTA_ONLY = new Set([
        'maadi', 'nicc', 'niss', 'siss', 'nationals', 'masters', 'beach',
        'university', 'karapiro', 'christmas', 'club', 'champs', 'cup',
        'coastal', 'sprint', 'sprints',
    ]);
    const EVENT_HINT = /\b(?:u1[5-9]|u2[0-3]|open|club|masters?|novice|para|[1248]x|[1248]\+|2-|1x|4x\+|8\+|lx|mix)\b/i;

    const SHORT_NAME = [
        [/^mads/i, 'Maadi'],
        [/^nicc/i, 'NICC'],
        [/^nzcc/i, 'Nationals'],
        [/^niss/i, 'NISS'],
        [/^siss/i, 'SISS'],
        [/^nzuu/i, 'University'],
        [/^nzmm/i, 'Masters'],
        [/^cnzb/i, 'Beach'],
        [/^u19/i, 'U19'],
        [/^wrch/i, 'Worlds'],
        [/^nzsr/i, 'Schools'],
        [/^bsnz/i, 'Beach'],
        [/^kapi/i, 'Karāpiro'],
        [/^kric/i, 'Christmas'],
    ];

    const indexCache = new Map();
    const indexPromises = new Map();

    function parseCsvLine(line) {
        const out = [];
        let cur = '';
        let inQ = false;
        for (let i = 0; i < line.length; i++) {
            const c = line[i];
            if (inQ) {
                if (c === '"' && line[i + 1] === '"') {
                    cur += '"';
                    i++;
                } else if (c === '"') {
                    inQ = false;
                } else {
                    cur += c;
                }
            } else if (c === '"') {
                inQ = true;
            } else if (c === ',') {
                out.push(cur);
                cur = '';
            } else {
                cur += c;
            }
        }
        out.push(cur);
        return out;
    }

    function parseRaceLabel(raw) {
        const s = String(raw || '').trim();
        const withLetter = s.match(/^(\d+)\s*\(([A-Za-z])\)\s*$/);
        if (withLetter) {
            return {
                raceNum: parseInt(withLetter[1], 10),
                label: `${withLetter[1]} (${withLetter[2].toUpperCase()})`,
            };
        }
        const plain = s.match(/^(\d+)$/);
        if (plain) return { raceNum: parseInt(plain[1], 10), label: plain[1] };
        return { raceNum: null, label: s };
    }

    function parseDayHeader(line) {
        const m = String(line || '').match(
            /DAY\s+\d+:\s+(\w+)\s+(\d{1,2})(?:st|nd|rd|th)\s+(\w+)\s+(\d{4})/i,
        );
        if (!m) return null;
        const months = {
            january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2,
            april: 3, apr: 3, may: 4, june: 5, jun: 5, july: 6, jul: 6,
            august: 7, aug: 7, september: 8, sep: 8, sept: 8,
            october: 9, oct: 9, november: 10, nov: 10, december: 11, dec: 11,
        };
        const month = months[m[3].toLowerCase()];
        if (month === undefined) return null;
        const date = new Date(parseInt(m[4], 10), month, parseInt(m[2], 10));
        return {
            date,
            ymd: formatYmd(date),
            year: date.getFullYear(),
            label: `${m[1]} ${m[2]} ${m[3]} ${m[4]}`,
        };
    }

    function formatYmd(d) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function normalize(value) {
        return String(value || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/['’]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    function shortName(code, fullName) {
        const hit = SHORT_NAME.find(([re]) => re.test(code));
        if (hit) return hit[1];
        const first = String(fullName || '').split(/\s+/).filter(Boolean)[0];
        return first || code;
    }

    function yearFromCode(code) {
        const m = String(code || '').match(/(20\d{2})/);
        if (m) return parseInt(m[1], 10);
        const ct = String(code || '').match(/_ct_(\d{2})$/);
        if (ct) return 2000 + parseInt(ct[1], 10);
        return null;
    }

    function isKricCode(code) {
        return /^kric/i.test(String(code || ''));
    }

    const AGE_ORDER = ['U15', 'U16', 'U17', 'U18', 'U19', 'U20', 'U21', 'U22', 'U23', 'Nov', 'Int', 'Clb', 'Prm', 'Opn', 'Snr'];

    function ageFromEvent(eventType) {
        const m = String(eventType || '').match(/\b(U1[5-9]|U2[0-3]|Nov|Int|Clb|Prm|Opn|Snr)\b/i);
        if (!m) return '';
        const v = m[1];
        if (/^u/i.test(v)) return v.toUpperCase();
        return v[0].toUpperCase() + v.slice(1).toLowerCase();
    }

    function boatFromEvent(eventType) {
        // No trailing \b after + / - (those are non-word chars, so \b never matches).
        const m = String(eventType || '').match(/\b(\d[xX]\+|\d[xX]-|\d[xX]|\d\+|2-)(?=\s|$|\(|\))/i);
        return m ? m[1].toUpperCase() : '';
    }

    function sortAges(list) {
        return [...list].sort((a, b) => {
            const ia = AGE_ORDER.indexOf(a);
            const ib = AGE_ORDER.indexOf(b);
            if (ia >= 0 && ib >= 0) return ia - ib;
            if (ia >= 0) return -1;
            if (ib >= 0) return 1;
            return String(a).localeCompare(String(b));
        });
    }

    function sortBoats(list) {
        return [...list].sort((a, b) => {
            const na = parseInt(a, 10) || 99;
            const nb = parseInt(b, 10) || 99;
            if (na !== nb) return na - nb;
            return String(a).localeCompare(String(b));
        });
    }

    async function listFacets(options = {}) {
        const codeFilter = String(options.code || '').trim().toLowerCase();
        const { races } = await loadIndex(codeFilter ? { code: codeFilter } : {});
        const clubs = new Set();
        const ages = new Set();
        const boats = new Set();
        for (const row of races) {
            if (codeFilter && String(row.code || '').toLowerCase() !== codeFilter) continue;
            for (const club of row.clubs || []) {
                if (club) clubs.add(String(club).toUpperCase());
            }
            const age = ageFromEvent(row.eventType);
            if (age) ages.add(age);
            const boat = boatFromEvent(row.eventType);
            if (boat) boats.add(boat);
        }
        return {
            clubs: [...clubs].sort((a, b) => a.localeCompare(b)),
            ages: sortAges([...ages]),
            boats: sortBoats([...boats]),
        };
    }

    function splitNames(raw) {
        return String(raw || '')
            .split(',')
            .map((n) => n.trim())
            .filter((n) => n.length >= 2 && /[a-z]/i.test(n));
    }

    function clubCodes(cols) {
        const out = [];
        for (let i = 6; i <= 14; i++) {
            const cell = String(cols[i] || '').trim();
            const m = cell.match(/^([A-Za-z]{3,5})\b/);
            if (m && !out.includes(m[1].toUpperCase())) out.push(m[1].toUpperCase());
        }
        return out;
    }

    function eventTokens(eventType) {
        return String(eventType || '')
            .split(/\s+/)
            .filter((w) => w.length >= 2 && !/^[BG]$/i.test(w));
    }

    function parseSheetRows(code, name, daysheetText, competitorsText) {
        const byKey = new Map();
        const fallbackYear = yearFromCode(code);
        const short = shortName(code, name);
        let day = null;

        function ensureRow(cols, fromCompetitors) {
            const info = parseRaceLabel(cols[0]);
            if (!info.raceNum) return null;
            const division = String(cols[5] || '').trim();
            const key = `${info.label}|${division}|${day?.ymd || ''}`;
            let row = byKey.get(key);
            if (!row) {
                row = {
                    code,
                    name,
                    shortName: short,
                    year: day?.year || fallbackYear,
                    date: day?.ymd || '',
                    dateLabel: day?.label || '',
                    raceNum: info.raceNum,
                    race: info.label,
                    time: String(cols[1] || '').trim(),
                    eventNum: String(cols[2] || '').trim(),
                    eventType: String(cols[3] || '').trim(),
                    round: String(cols[4] || '').trim(),
                    division,
                    names: [],
                    clubs: [],
                };
                byKey.set(key, row);
            }
            if (!fromCompetitors) {
                if (!row.eventType && cols[3]) row.eventType = String(cols[3]).trim();
                if (!row.round && cols[4]) row.round = String(cols[4]).trim();
                if (!row.time && cols[1]) row.time = String(cols[1]).trim();
                const clubs = clubCodes(cols);
                if (clubs.length) row.clubs = clubs;
            } else {
                const names = splitNames(cols[6]);
                if (names.length) row.names = names;
                if (cols[3] && !row.eventType) row.eventType = String(cols[3]).trim();
                if (cols[4] && !row.round) row.round = String(cols[4]).trim();
            }
            return row;
        }

        function walk(text, fromCompetitors) {
            day = null;
            for (const line of String(text || '').split(/\r?\n/)) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                if (/^DAY\s+\d+:/i.test(trimmed)) {
                    day = parseDayHeader(trimmed);
                    continue;
                }
                if (/^Race,/i.test(trimmed) || /as at/i.test(trimmed)) continue;
                if (!day) continue;
                const cols = parseCsvLine(trimmed);
                if (cols.length < 5) continue;
                ensureRow(cols, fromCompetitors);
            }
        }

        walk(daysheetText, false);
        walk(competitorsText, true);
        return [...byKey.values()];
    }

    async function fetchCsv(code, fileId) {
        if (global.RegattaCsvArchive?.fetchArchiveCsv) {
            try {
                const result = await global.RegattaCsvArchive.fetchArchiveCsv(code, fileId);
                return result?.text || '';
            } catch {
                return '';
            }
        }
        try {
            const res = await fetch(`data/archives/${code}/latest/${fileId}.csv`, { cache: 'force-cache' });
            if (!res.ok) return '';
            return res.text();
        } catch {
            return '';
        }
    }

    function hasArchivedSheet(reg) {
        const files = reg?.files || {};
        return Boolean(files.daysheet?.bytes || files.competitors?.bytes);
    }

    async function listRegattas() {
        const byCode = new Map();
        if (global.RegattaCsvArchive?.loadRegattaConfig) {
            const config = await global.RegattaCsvArchive.loadRegattaConfig();
            for (const row of config.regattas || []) {
                const code = String(row.code || '').trim();
                if (code) byCode.set(code, row.name || code);
            }
        }
        byCode.set('u19_ct_26', byCode.get('u19_ct_26') || 'U19 Coastal Selection Trial 2026');

        let manifest = { regattas: {} };
        if (global.RegattaCsvArchive?.loadManifest) {
            manifest = await global.RegattaCsvArchive.loadManifest();
        } else {
            try {
                const res = await fetch('data/regatta-archives.json', { cache: 'force-cache' });
                if (res.ok) manifest = await res.json();
            } catch {
                /* empty */
            }
        }
        for (const [code, reg] of Object.entries(manifest.regattas || {})) {
            if (byCode.has(code) && reg?.name) byCode.set(code, reg.name);
        }
        return byCode;
    }

    async function loadIndex(options = {}) {
        const codeFilter = String(options.code || '').trim().toLowerCase();
        const cacheKey = codeFilter || '*';
        if (indexCache.has(cacheKey)) return indexCache.get(cacheKey);
        if (indexPromises.has(cacheKey)) return indexPromises.get(cacheKey);

        const promise = (async () => {
            const races = [];
            const byCode = await listRegattas();
            const entries = codeFilter
                ? [[codeFilter, byCode.get(codeFilter) || codeFilter]]
                : [...byCode.entries()];
            await Promise.all(entries.map(async ([code, name]) => {
                const [daysheet, competitors] = await Promise.all([
                    fetchCsv(code, 'daysheet'),
                    fetchCsv(code, 'competitors'),
                ]);
                if (!daysheet && !competitors) return;
                races.push(...parseSheetRows(code, name || code, daysheet, competitors));
            }));
            const payload = { races };
            indexCache.set(cacheKey, payload);
            return payload;
        })().catch((err) => {
            indexPromises.delete(cacheKey);
            throw err;
        });

        indexPromises.set(cacheKey, promise);
        return promise;
    }

    function parseQuery(raw) {
        const years = [];
        let rest = String(raw || '')
            .replace(/\b((?:19|20)\d{2})\b/g, (_, year) => {
                if (!years.includes(year)) years.push(year);
                return ' ';
            });
        let raceNum = null;
        rest = rest.replace(/\b(?:race|r|#)\s*(\d{1,3})\b/gi, (_, n) => {
            raceNum = parseInt(n, 10);
            return ' ';
        });
        rest = rest.replace(/\s+/g, ' ').trim();
        if (raceNum == null && /^\d{1,3}$/.test(rest)) {
            const n = parseInt(rest, 10);
            if (n >= 1 && n <= 399) {
                raceNum = n;
                rest = '';
            }
        }
        return { years, raceNum, rest, restNorm: normalize(rest) };
    }

    function nameMatches(athlete, queryNorm) {
        const n = normalize(athlete);
        if (!n || !queryNorm) return 0;
        if (n === queryNorm) return 100;
        if (n.includes(queryNorm) && queryNorm.includes(' ')) return 92;
        const qParts = queryNorm.split(' ').filter(Boolean);
        const nParts = n.split(' ').filter(Boolean);
        if (!qParts.length || !nParts.length) return 0;
        if (qParts.length >= 2) {
            const all = qParts.every((p) => nParts.some((np) => np === p || (p.length >= 3 && np.startsWith(p))));
            if (all) return 88;
            return 0;
        }
        const q = qParts[0];
        if (q.length < 4) return 0;
        const last = nParts[nParts.length - 1];
        if (last === q) return 60;
        if (nParts.some((np) => np === q)) return 45;
        return 0;
    }

    function eventMatches(eventType, queryNorm) {
        const e = normalize(eventType);
        if (!e || !queryNorm) return 0;
        if (e === queryNorm) return 80;
        const qParts = queryNorm.split(' ').filter((w) => w.length >= 2);
        if (!qParts.length) return 0;
        if (qParts.every((p) => e.includes(p))) return 70;
        return 0;
    }

    function isRegattaOnly(queryNorm) {
        if (!queryNorm) return true;
        const parts = queryNorm.split(' ').filter(Boolean);
        return parts.length > 0 && parts.every((p) => REGATTA_ONLY.has(p) || p.length <= 2);
    }

    function hubRegattaLabel(code) {
        const raw = String(code || '').trim();
        // kric2026r1 → KRIC, nzmm2026 → NZMM, wktc2026r2 → WKTC
        const stripped = raw
            .replace(/(20\d{2})(?:r\d+)?$/i, '')
            .replace(/_?\d{2}$/i, '')
            .replace(/[_-]+$/g, '');
        return (stripped || raw).toUpperCase();
    }

    function hubEventSlug(eventType) {
        return String(eventType || '')
            .trim()
            .replace(/\s+/g, '_')
            .replace(/_+/g, '_');
    }

    function hubDateLabel(ymd) {
        const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return '';
        return `${m[3]}-${m[2]}-${m[1]}`;
    }

    function isNamedFinal(round) {
        return /^(?:a\s*)?final\b/i.test(String(round || '').trim());
    }

    function hubTitle(row) {
        const parts = [
            hubRegattaLabel(row.code),
            hubEventSlug(row.eventType),
            hubDateLabel(row.date),
        ].filter(Boolean);
        let title = parts.join(' ');
        const alwaysRace = isKricCode(row.code);
        if (row.raceNum && (alwaysRace || !isNamedFinal(row.round))) {
            title = `${title} Race ${row.raceNum}`.trim();
        }
        return title.replace(/\s+/g, ' ').trim();
    }

    function clubMatches(clubs, queryNorm) {
        if (!queryNorm || !Array.isArray(clubs) || !clubs.length) return 0;
        const qParts = queryNorm.split(' ').filter(Boolean);
        let best = 0;
        for (const club of clubs) {
            const c = normalize(club).replace(/\s+/g, '');
            if (!c) continue;
            const q = queryNorm.replace(/\s+/g, '');
            if (c === q) best = Math.max(best, 90);
            else if (qParts.length === 1 && qParts[0].length >= 3 && c === qParts[0]) best = Math.max(best, 85);
            else if (qParts.length === 1 && qParts[0].length >= 3 && c.startsWith(qParts[0])) best = Math.max(best, 70);
        }
        return best;
    }

    function decorate(row, extra) {
        const eventBits = eventTokens(row.eventType);
        const title = hubTitle(row);
        const prefix = hubRegattaLabel(row.code);
        const driveQuery = (isKricCode(row.code) && row.raceNum)
            ? `${prefix} Race ${row.raceNum}`
            : (title || [row.shortName, row.year, 'Race', row.raceNum].filter(Boolean).join(' '));
        const driveEventQuery = isKricCode(row.code)
            ? [prefix, hubEventSlug(row.eventType)].filter(Boolean).join(' ')
            : [row.shortName, row.year, ...eventBits].filter(Boolean).join(' ');
        return {
            ...row,
            ...extra,
            hubTitle: title,
            driveQuery,
            driveEventQuery,
        };
    }

    async function search(rawQuery, options = {}) {
        const q = String(rawQuery || '').trim();
        const codeFilter = String(options.code || '').trim().toLowerCase();
        const clubFilter = String(options.club || '').trim().toUpperCase();
        const ageFilter = String(options.age || '').trim();
        const boatFilter = String(options.boat || '').trim().toUpperCase();
        const hasFacet = Boolean(clubFilter || ageFilter || boatFilter);
        if (q.length < 1 && !hasFacet) {
            return { matches: [], picker: [], mode: '', also: [], total: 0 };
        }
        const parsed = parseQuery(q);
        const wantsSheets = Boolean(
            parsed.raceNum
            || parsed.years.length
            || parsed.restNorm
            || hasFacet,
        );
        if (!wantsSheets) {
            return { matches: [], picker: [], mode: '', also: [], total: 0 };
        }

        const { races } = await loadIndex(codeFilter ? { code: codeFilter } : {});
        const scored = [];
        const restLooksLikeEvent = EVENT_HINT.test(parsed.rest);
        const restLooksLikeRegatta = Boolean(parsed.restNorm) && isRegattaOnly(parsed.restNorm);
        const restLooksLikeClub = Boolean(parsed.restNorm)
            && /^[a-z]{3,5}$/i.test(parsed.rest.trim());
        const restLooksLikeName = Boolean(parsed.restNorm)
            && !restLooksLikeEvent
            && !restLooksLikeRegatta
            && !restLooksLikeClub
            && /[a-z]/i.test(parsed.rest);

        for (const row of races) {
            if (codeFilter && String(row.code || '').toLowerCase() !== codeFilter) continue;
            if (clubFilter) {
                const clubs = (row.clubs || []).map((c) => String(c).toUpperCase());
                if (!clubs.includes(clubFilter)) continue;
            }
            if (ageFilter) {
                if (ageFromEvent(row.eventType).toLowerCase() !== ageFilter.toLowerCase()) continue;
            }
            if (boatFilter) {
                if (boatFromEvent(row.eventType).toUpperCase() !== boatFilter) continue;
            }
            if (parsed.years.length && !parsed.years.includes(String(row.year || ''))) continue;
            if (parsed.raceNum != null && row.raceNum !== parsed.raceNum) continue;

            let score = 0;
            let matchedName = '';
            let matchedClub = '';
            let mode = 'race';

            if (parsed.restNorm && restLooksLikeClub) {
                const clubScore = clubMatches(row.clubs, parsed.restNorm);
                if (clubScore === 0) continue;
                score = clubScore;
                mode = 'club';
                matchedClub = (row.clubs || []).find((c) => normalize(c).replace(/\s+/g, '') === parsed.restNorm.replace(/\s+/g, ''))
                    || (row.clubs || [])[0]
                    || '';
            } else if (parsed.restNorm && restLooksLikeName) {
                let best = 0;
                for (const name of row.names) {
                    const s = nameMatches(name, parsed.restNorm);
                    if (s > best) {
                        best = s;
                        matchedName = name;
                    }
                }
                const clubScore = clubMatches(row.clubs, parsed.restNorm);
                if (best === 0 && clubScore === 0) continue;
                if (clubScore > best) {
                    score = clubScore;
                    mode = 'club';
                    matchedClub = (row.clubs || [])[0] || '';
                } else {
                    score = best;
                    mode = 'athlete';
                }
            } else if (parsed.restNorm && restLooksLikeEvent) {
                score = eventMatches(row.eventType, parsed.restNorm);
                if (score === 0) continue;
                mode = 'event';
            } else if (parsed.restNorm && restLooksLikeRegatta) {
                const blob = normalize(`${row.shortName} ${row.name} ${row.code}`);
                if (!parsed.restNorm.split(' ').every((p) => blob.includes(p))) continue;
                score = 25;
                mode = 'race';
            } else if (parsed.restNorm) {
                const eventScore = eventMatches(row.eventType, parsed.restNorm);
                let nameScore = 0;
                let name = '';
                for (const athlete of row.names) {
                    const s = nameMatches(athlete, parsed.restNorm);
                    if (s > nameScore) {
                        nameScore = s;
                        name = athlete;
                    }
                }
                const clubScore = clubMatches(row.clubs, parsed.restNorm);
                const regattaHit = normalize(`${row.shortName} ${row.name}`).includes(parsed.restNorm);
                score = Math.max(eventScore, nameScore, clubScore, regattaHit ? 20 : 0);
                if (score === 0) continue;
                if (clubScore >= nameScore && clubScore >= eventScore && clubScore > 0) {
                    mode = 'club';
                    matchedClub = (row.clubs || []).find((c) => normalize(c).includes(parsed.restNorm.split(' ')[0]))
                        || (row.clubs || [])[0]
                        || '';
                } else if (nameScore >= eventScore) {
                    mode = 'athlete';
                    matchedName = name;
                } else {
                    mode = eventScore ? 'event' : 'race';
                }
            } else if (parsed.raceNum != null) {
                score = 75;
                mode = 'race';
            } else if (parsed.years.length) {
                score = 15;
                mode = 'race';
            } else if (hasFacet) {
                score = 40;
                mode = clubFilter ? 'club' : (ageFilter || boatFilter ? 'event' : 'race');
                if (clubFilter) matchedClub = clubFilter;
            } else {
                continue;
            }

            if (parsed.raceNum != null) score += 8;
            if (clubFilter) score += 6;
            if (ageFilter) score += 4;
            if (boatFilter) score += 4;
            scored.push(decorate(row, { score, matchedName, matchedClub, matchKind: mode }));
        }

        scored.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
            if (dateCmp) return dateCmp;
            if ((b.year || 0) !== (a.year || 0)) return (b.year || 0) - (a.year || 0);
            return (a.raceNum || 0) - (b.raceNum || 0);
        });

        const total = scored.length;
        const matches = scored.slice(0, MAX_MATCHES);
        const mode = matches[0]?.matchKind || '';
        const picker = [];
        const pickerSeen = new Set();
        for (const row of scored) {
            const title = row.hubTitle;
            if (!title || pickerSeen.has(title)) continue;
            pickerSeen.add(title);
            picker.push({
                title,
                race: row.race,
                eventType: row.eventType,
                round: row.round,
                dateLabel: row.dateLabel,
            });
            if (picker.length >= MAX_PICKER) break;
        }
        const also = [];
        const seen = new Set();
        for (const row of matches) {
            for (const term of [row.driveQuery, row.hubTitle, row.driveEventQuery]) {
                if (!term || seen.has(term)) continue;
                seen.add(term);
                also.push(term);
                if (also.length >= 3) break;
            }
            if (also.length >= 3) break;
        }

        return { matches, picker, mode, also, total };
    }

    global.HubArchiveSheetSearch = {
        search,
        loadIndex,
        listFacets,
        parseQuery,
        hubRegattaLabel,
        ageFromEvent,
        boatFromEvent,
    };
})(typeof window !== 'undefined' ? window : globalThis);
