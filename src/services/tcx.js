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
