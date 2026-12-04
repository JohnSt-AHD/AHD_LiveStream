const KV_PREFIX = 'cv:position:';
const STALE_MS = 2500;

function normalizeStreamId(raw) {
    const id = String(raw || '').trim();
    if (!id || id.length > 128) return null;
    if (!/^[a-zA-Z0-9._-]+$/.test(id)) return null;
    return id;
}

async function kvStore() {
    if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
        return null;
    }
    try {
        const { kv } = await import('@vercel/kv');
        return kv;
    } catch {
        return null;
    }
}

const memoryStore = new Map();

function detectionBox(boat) {
    const x1 = Number(boat?.x1);
    const y1 = Number(boat?.y1);
    const x2 = Number(boat?.x2);
    const y2 = Number(boat?.y2);
    if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
    return {
        x1: Math.round(x1),
        y1: Math.round(y1),
        x2: Math.round(x2),
        y2: Math.round(y2),
    };
}

function venueOffset(venue) {
    const v = String(venue || 'karapiro').toLowerCase();
    if (v === 'twizel') return { x: -140, y: -50 };
    return { x: 140, y: -50 };
}

function normalizePositionPayload(body) {
    const streamId = normalizeStreamId(body?.streamId);
    if (!streamId) {
        throw new Error('streamId is required (alphanumeric, max 128 chars).');
    }

    const x = Number(body?.x);
    const y = Number(body?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new Error('x and y must be numbers.');
    }

    const frame = Number.isFinite(Number(body?.frame)) ? Number(body.frame) : 0;
    const auto = Number(body?.auto) ? 1 : 0;
    const venue = String(body?.venue || 'karapiro').toLowerCase();
    const boatDirection = String(body?.boat_direction || body?.boatDirection || '').trim();
    const refW = Number(body?.refW) > 0 ? Number(body.refW) : 1280;
    const refH = Number(body?.refH) > 0 ? Number(body.refH) : 720;

    const boats = Array.isArray(body?.boats)
        ? body.boats
              .map((boat) => {
                  const slot = Number(boat?.slot);
                  const bx = Number(boat?.x);
                  const by = Number(boat?.y);
                  if (!Number.isFinite(slot) || !Number.isFinite(bx) || !Number.isFinite(by)) {
                      return null;
                  }
                  const row = {
                      slot: Math.round(slot),
                      x: Math.round(bx),
                      y: Math.round(by),
                      laneCoord: Math.round(
                          Number.isFinite(Number(boat?.laneCoord))
                              ? Number(boat.laneCoord)
                              : by,
                      ),
                  };
                  if (Number.isFinite(Number(boat?.conf))) {
                      row.conf = Number(boat.conf);
                  }
                  const box = detectionBox(boat);
                  if (box) Object.assign(row, box);
                  const lane = Number(boat?.lane);
                  if (Number.isFinite(lane) && lane >= 1) row.lane = Math.round(lane);
                  if (boat?.locked === true) row.locked = true;
                  return row;
              })
              .filter(Boolean)
        : [];
    const raceBoatCount = Number(body?.race_boat_count ?? body?.raceBoatCount);
    const leaderSlot = Number(body?.leader_slot);
    const leaderLane = Number(body?.leader_lane);
    const leaderTrack = Number(body?.leader_track);

    return {
        streamId,
        x: Math.round(x),
        y: Math.round(y),
        frame: Math.round(frame),
        auto,
        venue: venue === 'twizel' ? 'twizel' : 'karapiro',
        boat_direction: boatDirection || undefined,
        refW,
        refH,
        boats,
        race_boat_count:
            Number.isFinite(raceBoatCount) && raceBoatCount >= 1
                ? Math.round(raceBoatCount)
                : undefined,
        leader_slot:
            Number.isFinite(leaderSlot) && leaderSlot >= 1 ? Math.round(leaderSlot) : undefined,
        leader_lane:
            Number.isFinite(leaderLane) && leaderLane >= 1 ? Math.round(leaderLane) : undefined,
        leader_track:
            Number.isFinite(leaderTrack) && leaderTrack >= 0 ? Math.round(leaderTrack) : undefined,
        updatedAt: Date.now(),
    };
}

async function saveCvPosition(payload) {
    const store = await kvStore();
    const key = `${KV_PREFIX}${payload.streamId}`;
    if (store) {
        await store.set(key, payload, { ex: 120 });
        return { storage: 'kv' };
    }
    memoryStore.set(key, payload);
    return { storage: 'memory' };
}

async function loadCvPosition(streamId) {
    const id = normalizeStreamId(streamId);
    if (!id) return null;

    const key = `${KV_PREFIX}${id}`;
    const store = await kvStore();
    let payload = null;

    if (store) {
        payload = await store.get(key);
    } else {
        payload = memoryStore.get(key) || null;
    }

    if (!payload || typeof payload !== 'object') return null;

    const ageMs = Date.now() - Number(payload.updatedAt || 0);
    const offset = venueOffset(payload.venue);
    return {
        ...payload,
        offset,
        stale: ageMs > STALE_MS,
        ageMs,
    };
}

function checkIngestAuth(req) {
    const expected = String(process.env.CV_INGEST_TOKEN || '').trim();
    if (!expected) return true;

    const header = String(req.headers.authorization || '');
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const query = String(req.query?.token || '').trim();
    return bearer === expected || query === expected;
}

function corsHeaders(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
    res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With',
    );
}

export default async function handler(req, res) {
    corsHeaders(res);

    if (req.method === 'OPTIONS') {
        res.status(200).end();
        return;
    }

    try {
        if (req.method === 'GET') {
            const streamId = req.query?.streamId;
            let data = await loadCvPosition(streamId);
            const wantSim =
                String(streamId || '') === 'ged-sim' ||
                req.query?.sim === '1' ||
                req.query?.sim === true;
            if (wantSim && (!data || data.stale)) {
                const { simCvPosition } = await import('./lib/ged-cv-sim.mjs');
                const payload = simCvPosition();
                const offset = venueOffset(payload.venue);
                data = { ...payload, offset, stale: false, ageMs: 40, sim: true };
            }
            if (!data) {
                res.status(404).json({
                    error: 'No CV position for this streamId yet.',
                    streamId: String(streamId || ''),
                });
                return;
            }
            res.status(200).json(data);
            return;
        }

        if (req.method === 'POST') {
            if (!checkIngestAuth(req)) {
                res.status(401).json({ error: 'Unauthorized CV ingest.' });
                return;
            }

            const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
            const payload = normalizePositionPayload(body);
            const meta = await saveCvPosition(payload);
            res.status(200).json({ ok: true, ...payload, ...meta });
            return;
        }

        res.status(405).json({ error: 'Method not allowed. Use GET or POST.' });
    } catch (error) {
        console.error('cv-position API error:', error);
        res.status(400).json({
            error: error instanceof Error ? error.message : 'Bad request',
        });
    }
}
