import { issueToken, passwordMatches } from './lib/venue-auth.mjs';

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }
    if (req.method !== 'POST') {
        res.status(405).json({ error: 'POST required' });
        return;
    }

    let body = req.body;
    if (typeof body === 'string') {
        try {
            body = JSON.parse(body);
        } catch {
            body = {};
        }
    }
    const password = body && typeof body === 'object' ? body.password : '';
    if (!passwordMatches(password)) {
        res.status(401).json({ error: 'Wrong password' });
        return;
    }
    res.status(200).json({ ok: true, token: issueToken() });
}
