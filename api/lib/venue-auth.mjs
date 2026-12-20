import crypto from 'node:crypto';

const DEFAULT_PASSWORD_HASH = '615ffdaa29576a9696af9773b3c4ec036c9307b82e865499906d7cf576edd1b3';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

function sha256(value) {
    return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

function passwordHash() {
    if (process.env.VENUE_PAGE_PASSWORD) return sha256(process.env.VENUE_PAGE_PASSWORD);
    return Buffer.from(DEFAULT_PASSWORD_HASH, 'hex');
}

function hmacKey() {
    return sha256('ahd-venue-token:' + passwordHash().toString('hex'));
}

function equalBuffers(a, b) {
    if (!Buffer.isBuffer(a) || !Buffer.isBuffer(b) || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

export function passwordMatches(input) {
    const given = sha256(String(input || ''));
    return equalBuffers(given, passwordHash());
}

export function issueToken() {
    const exp = Date.now() + TOKEN_TTL_MS;
    const sig = crypto.createHmac('sha256', hmacKey()).update('venue:' + exp).digest('hex');
    return exp + '.' + sig;
}

export function tokenValid(token) {
    const raw = String(token || '');
    const dot = raw.indexOf('.');
    if (dot <= 0) return false;
    const exp = Number(raw.slice(0, dot));
    const sig = raw.slice(dot + 1);
    if (!Number.isFinite(exp) || exp < Date.now()) return false;
    if (!/^[a-f0-9]{64}$/.test(sig)) return false;
    const expected = crypto.createHmac('sha256', hmacKey()).update('venue:' + exp).digest('hex');
    return equalBuffers(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
}

export function bearerToken(req) {
    const header = String(req.headers?.authorization || '');
    if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
    return String(req.query?.token || req.body?.token || '').trim();
}
