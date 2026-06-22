import db from '../db.js';
import { refreshAccessToken, uploadTCX } from './strava.js';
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
        const oldestTimestamp = uploadTimestamps[0];
        const waitUntil = oldestTimestamp + 15 * 60 * 1000;
        const waitTime = Math.min(waitUntil - Date.now(), 60000);
        if (waitTime > 0) {
          await new Promise(resolve => setTimeout(resolve, waitTime));
        }
        continue;
      }

      const item = db.prepare(
        `SELECT id, workout_id, attempts FROM upload_queue
         WHERE status = ? AND (next_retry_at IS NULL OR next_retry_at <= datetime('now'))
         ORDER BY id ASC LIMIT 1`
      ).get('queued');

      if (!item) break;

      db.prepare("UPDATE upload_queue SET status = 'processing' WHERE id = ?").run(item.id);

      try {
        await processUpload(item.workout_id);
        db.prepare("UPDATE upload_queue SET status = 'completed' WHERE id = ?").run(item.id);
      } catch (err) {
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
  if (!workout) {
    throw new Error('Workout not found');
  }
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