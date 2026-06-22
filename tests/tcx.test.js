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
