export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface EtaConfig {
  travelSpeedKmph: number;
  routeDistanceMultiplier: number;
}

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineDistanceKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);

  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_KM * c;
}

/**
 * Deterministic city-centre fallback: arithmetic mean of latitude and longitude
 * across all seeded restaurants in the requested city.
 */
export function computeCityCentre(locations: Coordinates[]): Coordinates {
  if (locations.length === 0) {
    throw new Error('Cannot compute city centre without restaurant coordinates');
  }
  let latSum = 0;
  let lonSum = 0;
  for (const loc of locations) {
    latSum += loc.latitude;
    lonSum += loc.longitude;
  }
  return {
    latitude: latSum / locations.length,
    longitude: lonSum / locations.length,
  };
}

export function calculateTravelMinutes(
  restaurant: Coordinates,
  destination: Coordinates,
  config: EtaConfig,
): { distanceKm: number; travelMinutes: number } {
  const straightLineKm = haversineDistanceKm(restaurant, destination);
  const routedKm = straightLineKm * config.routeDistanceMultiplier;
  const rawMinutes = (routedKm / config.travelSpeedKmph) * 60;
  return {
    distanceKm: Math.round(straightLineKm * 100) / 100,
    travelMinutes: Math.ceil(rawMinutes),
  };
}

export function calculateEtaMinutes(
  prepMinutes: number,
  restaurant: Coordinates,
  destination: Coordinates,
  config: EtaConfig,
): { distanceKm: number; travelMinutes: number; etaMinutes: number } {
  const { distanceKm, travelMinutes } = calculateTravelMinutes(restaurant, destination, config);
  return {
    distanceKm,
    travelMinutes,
    etaMinutes: Math.max(0, prepMinutes) + travelMinutes,
  };
}
