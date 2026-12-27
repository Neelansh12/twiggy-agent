import type { PrismaClient } from '@prisma/client';
import { computeCityCentre, type Coordinates } from './eta.policy.js';

export class LocationService {
  private readonly cityCentreCache = new Map<string, Coordinates>();

  constructor(private readonly prisma: PrismaClient) {}

  async getCityCentre(city: string): Promise<Coordinates> {
    const cached = this.cityCentreCache.get(city);
    if (cached) return cached;

    const locations = await this.prisma.restaurant.findMany({
      where: { city },
      select: { latitude: true, longitude: true },
    });

    if (locations.length === 0) {
      throw new Error(`No restaurants found to compute city centre for ${city}`);
    }

    const centre = computeCityCentre(locations);
    this.cityCentreCache.set(city, centre);
    return centre;
  }

  async resolveUserCoordinates(profile: {
    city: string;
    latitude: number | null;
    longitude: number | null;
  }): Promise<{ coordinates: Coordinates; source: 'profile' | 'city_centre_fallback' }> {
    if (profile.latitude !== null && profile.longitude !== null) {
      return {
        coordinates: { latitude: profile.latitude, longitude: profile.longitude },
        source: 'profile',
      };
    }

    const centre = await this.getCityCentre(profile.city);
    return { coordinates: centre, source: 'city_centre_fallback' };
  }
}
