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
