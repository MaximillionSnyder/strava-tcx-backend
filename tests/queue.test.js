import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import db from '../src/db.js';

describe('Upload Queue', () => {
  before(() => {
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

    db.prepare('DELETE FROM upload_queue WHERE workout_id = ?').run(workoutId);
  });
});