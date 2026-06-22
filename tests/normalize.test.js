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
