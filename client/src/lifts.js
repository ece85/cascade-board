export const LIFT_STATIONS = new Set([
  'nwac:43',
  'nwac:21',
  'nwac:1',
  'nwac:5',
  'snotel:815:OR:SNTL',
  'nwac:44',
  'nwac:46',
  'nwac:37',
  'nwac:24',
])

export function hasLiftStatus(stationId) {
  return LIFT_STATIONS.has(stationId)
}
