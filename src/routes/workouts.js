import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import db from '../db.js';
import { authenticateToken } from '../middleware/auth.js';
import { normalizeHuaweiWorkout } from '../utils/normalize.js';
import { generateTCX } from '../services/tcx.js';
import { enqueueUpload, getUploadStatusFromDb } from '../services/queue.js';

const router = Router();

router.use(authenticateToken);

router.post('/', (req, res) => {
  const { huaweiJson, name } = req.body;

  if (!huaweiJson || typeof huaweiJson !== 'object') {
    return res.status(400).json({ error: 'huaweiJson is required' });
  }
  if (!huaweiJson.sportType || !huaweiJson.startTime || !Array.isArray(huaweiJson.laps)) {
    return res.status(400).json({ error: 'huaweiJson must include sportType, startTime, and laps (array)' });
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

  const status = getUploadStatusFromDb(workout.id);

  res.json({
    workoutId: workout.id,
    ...status
  });
});

export default router;
