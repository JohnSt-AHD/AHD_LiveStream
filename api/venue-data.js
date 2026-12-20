import venues from './lib/venue-inventory.js';
import { bearerToken, tokenValid } from './lib/venue-auth.mjs';

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization');
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }
    if (req.method !== 'GET') {
        res.status(405).json({ error: 'GET required' });
        return;
    }
    if (!tokenValid(bearerToken(req))) {
        res.status(401).json({ error: 'Venue page locked' });
        return;
    }
    res.status(200).json({ venues });
}
