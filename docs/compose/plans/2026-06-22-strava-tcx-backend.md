# Strava TCX Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use compose:subagent (recommended) or compose:execute to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Node.js backend that receives Huawei workout JSON, normalizes intervals, generates multi-lap TCX files, and uploads them to Strava with rate-limit-aware queueing.

**Architecture:** Express REST API with SQLite (better-sqlite3) for persistence. JWT for API auth, OAuth2 for Strava. In-memory upload queue with 100/15min rate limit and auto-retry on 429.

**Tech Stack:** Node.js, Express, better-sqlite3, jsonwebtoken, axios, uuid

---

## File Structure

```
/root/
├── package.json
├── .env.example
├── src/
│   ├── index.js              # Express app entry
│   ├── config.js             # Environment config
│   ├── db.js                 # SQLite setup + migrations
│   ├── middleware/
│   │   └── auth.js           # JWT verification
│   ├── routes/
│   │   ├── auth.js           # POST /api/auth/strava/callback
│   │   └── workouts.js       # POST/GET /api/workouts
│   ├── services/
│   │   ├── strava.js         # OAuth2 + upload API
│   │   ├── tcx.js            # TCX generation
│   │   └── queue.js          # Upload queue + rate limiter
│   └── utils/
│       └── normalize.js      # Huawei JSON normalization
└── tests/
    ├── tcx.test.js
    ├── normalize.test.js
    └── queue.test.js
```

---

### Task 1: Project Setup

**Covers:** S1 (project scaffolding)

**Files:**
- Create: `package.json`
- Create: `.env.example`
- Create: `src/config.js`

- [ ] **Step 1: Initialize package.json**

```json
{
  "name": "strava-tcx-backend",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "node src/index.js",
    "dev": "node --watch src/index.js",
    "test": "node --test tests/*.test.js"
  },
  "dependencies": {
    "express": "^4.18.2",
    "better-sqlite3": "^9.4.3",
    "jsonwebtoken": "^9.0.2",
    "axios": "^1.6.7",
    "uuid": "^9.0.0",
    "dotenv": "^16.4.1"
  }
}
```

- [ ] **Step 2: Create .env.example**

```
PORT=3000
JWT_SECRET=your-secret-here
STRAVA_CLIENT_ID=your-client-id
STRAVA_CLIENT_SECRET=your-client-secret
STRAVA_REDIRECT_URI=http://localhost:3000/api/auth/strava/callback
DATABASE_PATH=./data/app.db
```

- [ ] **Step 3: Create src/config.js**

```javascript
import 'dotenv/config';

export default {
  port: process.env.PORT || 3000,
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  strava: {
    clientId: process.env.STRAVA_CLIENT_ID,
    clientSecret: process.env.STRAVA_CLIENT_SECRET,
    redirectUri: process.env.STRAVA_REDIRECT_URI,
    tokenUrl: 'https://www.strava.com/oauth/token',
    uploadUrl: 'https://www.strava.com/api/v3/uploads',
    authUrl: 'https://www.strava.com/oauth/authorize'
  },
  database: process.env.DATABASE_PATH || './data/app.db',
  upload: {
    maxPer15Min: 100,
    retryDelayMs: 60000
  }
};
```

- [ ] **Step 4: Install dependencies**

```bash
cd /root && npm install
```

---

### Task 2: Database Schema

**Covers:** S2 (persistence)

**Files:**
- Create: `src/db.js`

- [ ] **Step 1: Create database module**

```javascript
import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import config from './config.js';

mkdirSync(dirname(config.database), { recursive: true });

const db = new Database(config.database);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS athletes (
    id INTEGER PRIMARY KEY,
    strava_id INTEGER UNIQUE NOT NULL,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    username TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS workouts (
    id TEXT PRIMARY KEY,
    athlete_id INTEGER NOT NULL,
    source_json TEXT NOT NULL,
    tcx_content TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    strava_activity_id INTEGER,
    error_message TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (athlete_id) REFERENCES athletes(id)
  );

  CREATE TABLE IF NOT EXISTS upload_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workout_id TEXT NOT NULL,
    status TEXT DEFAULT 'queued',
    attempts INTEGER DEFAULT 0,
    next_retry_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (workout_id) REFERENCES workouts(id)
  );
`);

export default db;
```

---

### Task 3: Auth Middleware + Strava OAuth

**Covers:** S3 (authentication)

**Files:**
- Create: `src/middleware/auth.js`
- Create: `src/services/strava.js`
- Create: `src/routes/auth.js`

- [ ] **Step 1: Create JWT middleware**

```javascript
import jwt from 'jsonwebtoken';
import config from '../config.js';

export function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  try {
    const decoded = jwt.verify(token, config.jwtSecret);
    req.athleteId = decoded.athleteId;
    next();
  } catch (err) {
    return res.status(403).json({ error: 'Invalid token' });
  }
}

export function generateToken(athleteId) {
  return jwt.sign({ athleteId }, config.jwtSecret, { expiresIn: '7d' });
}
```

- [ ] **Step 2: Create Strava service**

```javascript
import axios from 'axios';
import config from '../config.js';

export async function exchangeCode(code) {
  const response = await axios.post(config.strava.tokenUrl, {
    client_id: config.strava.clientId,
    client_secret: config.strava.clientSecret,
    code,
    grant_type: 'authorization_code'
  });
  return response.data;
}

export async function refreshAccessToken(refreshToken) {
  const response = await axios.post(config.strava.tokenUrl, {
    client_id: config.strava.clientId,
    client_secret: config.strava.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  });
  return response.data;
}

export async function uploadTCX(accessToken, tcxContent, name = 'Workout') {
  const formData = new FormData();
  formData.append('file', new Blob([tcxContent], { type: 'application/vnd.garmin.tcx+xml' }), 'workout.tcx');
  formData.append('data_type', 'tcx');
  formData.append('name', name);

  const response = await axios.post(config.strava.uploadUrl, formData, {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      ...formData.getHeaders?.() || {}
    }
  });
  return response.data;
}

export async function getUploadStatus(accessToken, uploadId) {
  const response = await axios.get(`${config.strava.uploadUrl}/${uploadId}`, {
    headers: { 'Authorization': `Bearer ${accessToken}` }
  });
  return response.data;
}
```

- [ ] **Step 3: Create auth routes**

```javascript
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
```

---

### Task 4: Huawei Normalizer + TCX Generator

**Covers:** S4 (normalization), S5 (TCX generation)

**Files:**
- Create: `src/utils/normalize.js`
- Create: `src/services/tcx.js`
- Create: `tests/normalize.test.js`
- Create: `tests/tcx.test.js`

- [ ] **Step 1: Create normalizer**

```javascript
export function normalizeHuaweiWorkout(huaweiJson) {
  const { sportType, startTime, duration, laps = [] } = huaweiJson;

  const normalizedLaps = laps.map((lap, index) => ({
    lapIndex: index + 1,
    startTime: lap.startTime || startTime,
    duration: lap.duration || duration,
    calories: lap.calories || 0,
    heartRate: normalizeSamples(lap.heartRateSamples || []),
    cadence: normalizeSamples(lap.cadenceSamples || []),
    power: normalizeSamples(lap.powerSamples || []),
    distance: lap.distance || 0,
    avgHeartRate: lap.avgHeartRate || 0,
    maxHeartRate: lap.maxHeartRate || 0
  }));

  return {
    sportType: mapSportType(sportType),
    startTime,
    duration,
    laps: normalizedLaps
  };
}

function normalizeSamples(samples) {
  if (!Array.isArray(samples)) return [];
  return samples.map(s => ({
    timeOffset: s.timeOffset || 0,
    value: s.value || 0
  }));
}

function mapSportType(huaweiType) {
  const map = {
    'Running': 'running',
    'Cycling': 'cycling',
    'Walking': 'walking',
    'Swimming': 'swimming',
    'Hiking': 'hiking'
  };
  return map[huaweiType] || 'other';
}
```

- [ ] **Step 2: Write normalizer tests**

```javascript
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { normalizeHuaweiWorkout } from '../src/utils/normalize.js';

describe('normalizeHuaweiWorkout', () => {
  it('normalizes basic workout with laps', () => {
    const input = {
      sportType: 'Running',
      startTime: '2024-01-15T10:00:00Z',
      duration: 3600,
      laps: [
        {
          startTime: '2024-01-15T10:00:00Z',
          duration: 1800,
          calories: 200,
          distance: 5000,
          heartRateSamples: [{ timeOffset: 0, value: 120 }, { timeOffset: 60, value: 130 }],
          avgHeartRate: 125,
          maxHeartRate: 145
        },
        {
          startTime: '2024-01-15T10:30:00Z',
          duration: 1800,
          calories: 220,
          distance: 5200,
          heartRateSamples: [{ timeOffset: 0, value: 135 }],
          avgHeartRate: 140,
          maxHeartRate: 155
        }
      ]
    };

    const result = normalizeHuaweiWorkout(input);

    assert.strictEqual(result.sportType, 'running');
    assert.strictEqual(result.laps.length, 2);
    assert.strictEqual(result.laps[0].lapIndex, 1);
    assert.strictEqual(result.laps[0].heartRate.length, 2);
    assert.strictEqual(result.laps[1].lapIndex, 2);
  });

  it('handles missing optional fields', () => {
    const input = {
      sportType: 'Cycling',
      startTime: '2024-01-15T10:00:00Z',
      duration: 1800,
      laps: [{ duration: 1800 }]
    };

    const result = normalizeHuaweiWorkout(input);

    assert.strictEqual(result.sportType, 'cycling');
    assert.strictEqual(result.laps[0].heartRate.length, 0);
    assert.strictEqual(result.laps[0].calories, 0);
  });
});
```

- [ ] **Step 3: Create TCX generator**

```javascript
function formatTCXDate(isoString) {
  return new Date(isoString).toISOString().replace(/\.\d{3}Z$/, '');
}

export function generateTCX(workout) {
  const { sportType, startTime, laps } = workout;

  const lapXml = laps.map(lap => {
    const trackpoints = generateTrackpoints(lap);
    return `
    <Lap StartTime="${formatTCXDate(lap.startTime)}">
      <TotalTimeSeconds>${lap.duration}</TotalTimeSeconds>
      <DistanceMeters>${lap.distance}</DistanceMeters>
      <Calories>${lap.calories}</Calories>
      <Intensity>Active</Intensity>
      <TriggerMethod>Manual</TriggerMethod>
      <Track>
        ${trackpoints}
      </Track>
    </Lap>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Activities>
    <Activity Sport="${sportType}">
      <Id>${formatTCXDate(startTime)}</Id>
      ${lapXml}
    </Activity>
  </Activities>
</TrainingCenterDatabase>`;
}

function generateTrackpoints(lap) {
  const maxSamples = Math.max(
    lap.heartRate.length,
    lap.cadence.length,
    lap.power.length,
    1
  );

  const points = [];
  for (let i = 0; i < maxSamples; i++) {
    const timeOffset = lap.heartRate[i]?.timeOffset || lap.cadence[i]?.timeOffset || lap.power[i]?.timeOffset || i;
    const pointTime = new Date(new Date(lap.startTime).getTime() + timeOffset * 1000);

    let hrXml = '';
    if (lap.heartRate[i]) {
      hrXml = `<HeartRateBpm><Value>${lap.heartRate[i].value}</Value></HeartRateBpm>`;
    }

    let cadenceXml = '';
    if (lap.cadence[i]) {
      cadenceXml = `<Cadence>${lap.cadence[i].value}</Cadence>`;
    }

    let extensionsXml = '';
    if (lap.power[i]) {
      extensionsXml = `
            <Extensions>
              <TPX>
                <Watts>${lap.power[i].value}</Watts>
              </TPX>
            </Extensions>`;
    }

    points.push(`
        <Trackpoint>
          <Time>${formatTCXDate(pointTime.toISOString())}</Time>
          ${hrXml}
          ${cadenceXml}${extensionsXml}
        </Trackpoint>`);
  }

  return points.join('');
}
```

- [ ] **Step 4: Write TCX tests**

```javascript
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { generateTCX } from '../src/services/tcx.js';

describe('generateTCX', () => {
  it('generates valid TCX with laps and heart rate', () => {
    const workout = {
      sportType: 'running',
      startTime: '2024-01-15T10:00:00Z',
      laps: [
        {
          startTime: '2024-01-15T10:00:00Z',
          duration: 1800,
          distance: 5000,
          calories: 200,
          heartRate: [{ timeOffset: 0, value: 120 }, { timeOffset: 60, value: 135 }],
          cadence: [],
          power: []
        }
      ]
    };

    const tcx = generateTCX(workout);

    assert.ok(tcx.includes('<?xml version="1.0"'));
    assert.ok(tcx.includes('Sport="running"'));
    assert.ok(tcx.includes('<Lap StartTime="2024-01-15T10:00:00">'));
    assert.ok(tcx.includes('<HeartRateBpm><Value>120</Value></HeartRateBpm>'));
    assert.ok(tcx.includes('<Trackpoint>'));
  });

  it('handles multi-lap workout', () => {
    const workout = {
      sportType: 'cycling',
      startTime: '2024-01-15T10:00:00Z',
      laps: [
        { startTime: '2024-01-15T10:00:00Z', duration: 900, distance: 5000, calories: 100, heartRate: [], cadence: [], power: [] },
        { startTime: '2024-01-15T10:15:00Z', duration: 900, distance: 5000, calories: 100, heartRate: [], cadence: [], power: [] }
      ]
    };

    const tcx = generateTCX(workout);

    const lapCount = (tcx.match(/<Lap/g) || []).length;
    assert.strictEqual(lapCount, 2);
  });
});
```

- [ ] **Step 5: Run tests**

```bash
cd /root && node --test tests/normalize.test.js tests/tcx.test.js
```

Expected: All tests pass

---

### Task 5: Workout Routes

**Covers:** S6 (workout CRUD)

**Files:**
- Create: `src/routes/workouts.js`

- [ ] **Step 1: Create workout routes**

```javascript
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import db from '../db.js';
import { authenticateToken } from '../middleware/auth.js';
import { normalizeHuaweiWorkout } from '../utils/normalize.js';
import { generateTCX } from '../services/tcx.js';

const router = Router();

router.use(authenticateToken);

router.post('/', (req, res) => {
  const { huaweiJson, name } = req.body;

  if (!huaweiJson) {
    return res.status(400).json({ error: 'huaweiJson is required' });
  }

  try {
    const normalized = normalizeHuaweiWorkout(huaweiJson);
    const tcxContent = generateTCX(normalized);
    const workoutId = uuidv4();

    db.prepare(`
      INSERT INTO workouts (id, athlete_id, source_json, tcx_content)
      VALUES (?, ?, ?, ?)
    `).run(workoutId, req.athleteId, JSON.stringify(huaweiJson), tcxContent);

    res.status(201).json({
      id: workoutId,
      status: 'pending',
      message: 'Workout created. POST /api/workouts/:id/upload to upload to Strava.'
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to process workout', details: err.message });
  }
});

router.get('/:id', (req, res) => {
  const workout = db.prepare(
    'SELECT id, status, strava_activity_id, error_message, created_at FROM workouts WHERE id = ? AND athlete_id = ?'
  ).get(req.params.id, req.athleteId);

  if (!workout) {
    return res.status(404).json({ error: 'Workout not found' });
  }

  res.json(workout);
});

router.get('/:id/tcx', (req, res) => {
  const workout = db.prepare(
    'SELECT tcx_content FROM workouts WHERE id = ? AND athlete_id = ?'
  ).get(req.params.id, req.athleteId);

  if (!workout) {
    return res.status(404).json({ error: 'Workout not found' });
  }

  res.set('Content-Type', 'application/vnd.garmin.tcx+xml');
  res.send(workout.tcx_content);
});

export default router;
```

---

### Task 6: Upload Queue + Strava Integration

**Covers:** S7 (upload), S8 (rate limiting)

**Files:**
- Create: `src/services/queue.js`
- Modify: `src/routes/workouts.js` (add upload endpoint)
- Create: `tests/queue.test.js`

- [ ] **Step 1: Create upload queue service**

```javascript
import db from '../db.js';
import { refreshAccessToken, uploadTCX, getUploadStatus } from './strava.js';
import config from '../config.js';

const uploadTimestamps = [];
let processing = false;

export function enqueueUpload(workoutId) {
  const existing = db.prepare(
    'SELECT id FROM upload_queue WHERE workout_id = ? AND status = ?'
  ).get(workoutId, 'queued');

  if (existing) {
    return { queued: false, message: 'Already in queue' };
  }

  db.prepare(`
    INSERT INTO upload_queue (workout_id, status)
    VALUES (?, 'queued')
  `).run(workoutId);

  processQueue();

  return { queued: true, message: 'Upload queued' };
}

export function getUploadStatusFromDb(workoutId) {
  const workout = db.prepare(
    'SELECT status, strava_activity_id, error_message FROM workouts WHERE id = ?'
  ).get(workoutId);

  const queueEntry = db.prepare(
    'SELECT status, attempts FROM upload_queue WHERE workout_id = ? ORDER BY id DESC LIMIT 1'
  ).get(workoutId);

  return {
    workoutStatus: workout?.status,
    stravaActivityId: workout?.strava_activity_id,
    error: workout?.error_message,
    queueStatus: queueEntry?.status,
    attempts: queueEntry?.attempts || 0
  };
}

function canUpload() {
  const now = Date.now();
  const fifteenMinAgo = now - 15 * 60 * 1000;

  while (uploadTimestamps.length > 0 && uploadTimestamps[0] < fifteenMinAgo) {
    uploadTimestamps.shift();
  }

  return uploadTimestamps.length < config.upload.maxPer15Min;
}

async function processQueue() {
  if (processing) return;
  processing = true;

  try {
    while (true) {
      if (!canUpload()) {
        const waitTime = 60000;
        await new Promise(resolve => setTimeout(resolve, waitTime));
        continue;
      }

      const item = db.prepare(
        'SELECT id, workout_id FROM upload_queue WHERE status = ? ORDER BY id ASC LIMIT 1'
      ).get('queued');

      if (!item) break;

      db.prepare("UPDATE upload_queue SET status = 'processing' WHERE id = ?").run(item.id);

      try {
        await processUpload(item.workout_id);
        db.prepare("UPDATE upload_queue SET status = 'completed' WHERE id = ?").run(item.id);
      } catch (err) {
        const workout = db.prepare('SELECT athlete_id FROM workouts WHERE id = ?').get(item.workout_id);
        const athlete = db.prepare('SELECT * FROM athletes WHERE id = ?').get(workout.athlete_id);

        const isRateLimit = err.response?.status === 429;
        const maxAttempts = 5;

        if (isRateLimit && item.attempts < maxAttempts) {
          db.prepare(`
            UPDATE upload_queue
            SET status = 'queued', attempts = attempts + 1, next_retry_at = datetime('now', '+1 minute')
            WHERE id = ?
          `).run(item.id);
        } else {
          db.prepare("UPDATE upload_queue SET status = 'failed' WHERE id = ?").run(item.id);
          db.prepare(`
            UPDATE workouts SET status = 'failed', error_message = ? WHERE id = ?
          `).run(err.message, item.workout_id);
        }
      }

      uploadTimestamps.push(Date.now());
    }
  } finally {
    processing = false;
  }
}

async function processUpload(workoutId) {
  const workout = db.prepare('SELECT * FROM workouts WHERE id = ?').get(workoutId);
  const athlete = db.prepare('SELECT * FROM athletes WHERE id = ?').get(workout.athlete_id);

  let accessToken = athlete.access_token;
  if (Date.now() / 1000 > athlete.expires_at - 300) {
    const tokenData = await refreshAccessToken(athlete.refresh_token);
    accessToken = tokenData.access_token;

    db.prepare(`
      UPDATE athletes
      SET access_token = ?, refresh_token = ?, expires_at = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(tokenData.access_token, tokenData.refresh_token, tokenData.expires_at, athlete.id);
  }

  const result = await uploadTCX(accessToken, workout.tcx_content, `Workout ${workoutId.slice(0, 8)}`);

  db.prepare(`
    UPDATE workouts SET status = 'uploaded', strava_activity_id = ? WHERE id = ?
  `).run(result.id, workoutId);

  return result;
}
```

- [ ] **Step 2: Add upload endpoint to workout routes**

```javascript
// Add to src/routes/workouts.js after existing routes

router.post('/:id/upload', (req, res) => {
  const workout = db.prepare(
    'SELECT id, status FROM workouts WHERE id = ? AND athlete_id = ?'
  ).get(req.params.id, req.athleteId);

  if (!workout) {
    return res.status(404).json({ error: 'Workout not found' });
  }

  if (workout.status === 'uploaded') {
    return res.status(409).json({ error: 'Workout already uploaded' });
  }

  const { enqueueUpload } = require('../services/queue.js');
  const result = enqueueUpload(workout.id);

  res.status(202).json({
    workoutId: workout.id,
    status: 'queued',
    message: 'Upload queued. Poll GET /api/workouts/:id/status for status.'
  });
});

router.get('/:id/status', (req, res) => {
  const workout = db.prepare(
    'SELECT id FROM workouts WHERE id = ? AND athlete_id = ?'
  ).get(req.params.id, req.athleteId);

  if (!workout) {
    return res.status(404).json({ error: 'Workout not found' });
  }

  const { getUploadStatusFromDb } = require('../services/queue.js');
  const status = getUploadStatusFromDb(workout.id);

  res.json({
    workoutId: workout.id,
    ...status
  });
});
```

- [ ] **Step 3: Write queue tests**

```javascript
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import db from '../src/db.js';

// Mock strava service
let mockUpload = null;
let mockRefresh = null;

describe('Upload Queue', () => {
  before(() => {
    // Setup test athlete
    db.prepare(`
      INSERT OR IGNORE INTO athletes (id, strava_id, access_token, refresh_token, expires_at, username)
      VALUES (1, 99999, 'test-token', 'test-refresh', 9999999999, 'testuser')
    `).run();
  });

  after(() => {
    db.prepare('DELETE FROM upload_queue').run();
    db.prepare('DELETE FROM workouts').run();
    db.prepare('DELETE FROM athletes WHERE id = 1').run();
  });

  it('enqueues upload', async () => {
    const { v4: uuidv4 } = await import('uuid');
    const workoutId = uuidv4();

    db.prepare(`
      INSERT INTO workouts (id, athlete_id, source_json, tcx_content)
      VALUES (?, 1, '{}', '<tcx/>')
    `).run(workoutId);

    const { enqueueUpload } = await import('../src/services/queue.js');
    const result = enqueueUpload(workoutId);

    assert.strictEqual(result.queued, true);
  });
});
```

---

### Task 7: Express App Entry

**Covers:** S1 (application setup)

**Files:**
- Create: `src/index.js`

- [ ] **Step 1: Create Express app**

```javascript
import express from 'express';
import config from './config.js';
import authRoutes from './routes/auth.js';
import workoutRoutes from './routes/workouts.js';

const app = express();

app.use(express.json({ limit: '10mb' }));

app.use('/api/auth', authRoutes);
app.use('/api/workouts', workoutRoutes);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.listen(config.port, () => {
  console.log(`Server running on port ${config.port}`);
});
```

- [ ] **Step 2: Update workout routes to use dynamic imports for queue**

```javascript
// Fix the require() calls in workout routes to use dynamic import
// Replace the require lines with:

router.post('/:id/upload', async (req, res) => {
  // ... existing validation ...

  const { enqueueUpload } = await import('../services/queue.js');
  const result = enqueueUpload(workout.id);

  res.status(202).json({
    workoutId: workout.id,
    status: 'queued',
    message: 'Upload queued. Poll GET /api/workouts/:id/status for status.'
  });
});

router.get('/:id/status', async (req, res) => {
  // ... existing validation ...

  const { getUploadStatusFromDb } = await import('../services/queue.js');
  const status = getUploadStatusFromDb(workout.id);

  res.json({
    workoutId: workout.id,
    ...status
  });
});
```

---

### Task 8: Verification

**Covers:** S9 (integration testing)

- [ ] **Step 1: Run all tests**

```bash
cd /root && node --test tests/*.test.js
```

Expected: All tests pass

- [ ] **Step 2: Start server and test health endpoint**

```bash
cd /root && node src/index.js &
sleep 2
curl http://localhost:3000/health
```

Expected: `{"status":"ok"}`

- [ ] **Step 3: Test workout creation flow**

```bash
# Generate a test JWT (for development)
TOKEN=$(node -e "const jwt = require('jsonwebtoken'); console.log(jwt.sign({athleteId: 1}, 'dev-secret', {expiresIn: '1h'}))")

# Create a workout
curl -X POST http://localhost:3000/api/workouts \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "huaweiJson": {
      "sportType": "Running",
      "startTime": "2024-01-15T10:00:00Z",
      "duration": 3600,
      "laps": [
        {
          "startTime": "2024-01-15T10:00:00Z",
          "duration": 1800,
          "distance": 5000,
          "calories": 200,
          "heartRateSamples": [{"timeOffset": 0, "value": 120}],
          "avgHeartRate": 125,
          "maxHeartRate": 145
        }
      ]
    }
  }'
```

Expected: `{"id":"...","status":"pending","message":"Workout created..."}`

- [ ] **Step 4: Clean up**

```bash
pkill -f "node src/index.js" || true
```
