import { Router } from 'express';
import db from '../db.js';
import { exchangeCode } from '../services/strava.js';
import { generateToken } from '../middleware/auth.js';
import config from '../config.js';

const router = Router();

router.get('/strava', (req, res) => {
  const params = new URLSearchParams({
    client_id: config.strava.clientId,
    redirect_uri: config.strava.redirectUri,
    response_type: 'code',
    scope: 'activity:write',
    approval_prompt: 'auto'
  });
  res.redirect(`https://www.strava.com/oauth/authorize?${params}`);
});

router.get('/strava/callback', async (req, res) => {
  const { code, error } = req.query;
  if (error) {
    return res.status(400).json({ error });
  }

  try {
    const tokenData = await exchangeCode(code);
    const { athlete, access_token, refresh_token, expires_at } = tokenData;

    const existing = db.prepare('SELECT id FROM athletes WHERE strava_id = ?').get(athlete.id);

    let athleteId;
    if (existing) {
      db.prepare(`
        UPDATE athletes SET access_token = ?, refresh_token = ?, expires_at = ?, username = ?, updated_at = datetime('now')
        WHERE strava_id = ?
      `).run(access_token, refresh_token, expires_at, athlete.username, athlete.id);
      athleteId = existing.id;
    } else {
      const result = db.prepare(`
        INSERT INTO athletes (strava_id, access_token, refresh_token, expires_at, username)
        VALUES (?, ?, ?, ?, ?)
      `).run(athlete.id, access_token, refresh_token, expires_at, athlete.username);
      athleteId = result.lastInsertRowid;
    }

    const jwtToken = generateToken(athleteId);
    res.json({ token: jwtToken, athlete: { id: athleteId, username: athlete.username } });
  } catch (err) {
    res.status(500).json({ error: 'Failed to exchange code' });
  }
});

export default router;
