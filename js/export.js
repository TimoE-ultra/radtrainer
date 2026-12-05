// Export einer Fahrt als TCX (Import in Strava, Garmin Connect, TrainingPeaks, intervals.icu …)
export function rideToTcx(ride) {
  const start = ride.startedAt;
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  let dist = 0;
  const pts = (ride.samples || []).map((s, i) => {
    const [p, hr, cad, kmh] = s;
    dist += (kmh || 0) / 3.6;
    return `<Trackpoint><Time>${iso(start + i * 1000)}</Time>${kmh ? `<DistanceMeters>${dist.toFixed(1)}</DistanceMeters>` : ''}${hr ? `<HeartRateBpm><Value>${hr}</Value></HeartRateBpm>` : ''}${cad ? `<Cadence>${Math.min(254, cad)}</Cadence>` : ''}<Extensions><ns3:TPX>${kmh ? `<ns3:Speed>${(kmh / 3.6).toFixed(2)}</ns3:Speed>` : ''}<ns3:Watts>${p}</ns3:Watts></ns3:TPX></Extensions></Trackpoint>`;
  });
  const name = String(ride.name).replace(/[<>&]/g, '');
  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
<Activities><Activity Sport="Biking"><Id>${iso(start)}</Id>
<Lap StartTime="${iso(start)}"><TotalTimeSeconds>${ride.duration}</TotalTimeSeconds><DistanceMeters>${dist.toFixed(1)}</DistanceMeters><Calories>${Math.round(ride.kj || 0)}</Calories>${ride.avgHr ? `<AverageHeartRateBpm><Value>${ride.avgHr}</Value></AverageHeartRateBpm><MaximumHeartRateBpm><Value>${ride.maxHr}</Value></MaximumHeartRateBpm>` : ''}<Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod>
<Track>
${pts.join('\n')}
</Track></Lap>
<Notes>${name}</Notes>
</Activity></Activities>
</TrainingCenterDatabase>
`;
}
