import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../utils/errors.js';
import { evaluateDishCompatibility } from '../policies/dietary.policy.js';
import { calculateEtaMinutes, type EtaConfig } from '../policies/eta.policy.js';
import { evaluateRestaurantAvailability } from '../policies/hours.policy.js';
import type { LocationService } from '../policies/location.service.js';
import type { RestaurantSearchQuery } from './restaurants.schemas.js';

export interface RestaurantSearchResultItem {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  openHours: string;
  isOpen: boolean;
  available: boolean;
  unavailableReason: string | null;
  eligibleDishCount: number;
  minMatchingPrice: number | null;
  estimatedEtaMinutes: number | null;
  distanceKm: number;
}

export class RestaurantsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly locationService: LocationService,
    private readonly etaConfig: EtaConfig,
  ) {}

  async searchRestaurants(
    userId: string,
    query: RestaurantSearchQuery,
    now: Date = new Date(),
  ): Promise<{
    city: string;
    coordinateSource: 'profile' | 'city_centre_fallback';
    restaurants: RestaurantSearchResultItem[];
  }> {
    const profile = await this.prisma.userProfile.findUnique({ where: { userId } });
    if (!profile) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
    }

    const effectiveCity = query.city ?? profile.city;
    const { coordinates: destination, source: coordinateSource } =
      await this.locationService.resolveUserCoordinates({
        city: effectiveCity,
        latitude: profile.city === effectiveCity ? profile.latitude : null,
        longitude: profile.city === effectiveCity ? profile.longitude : null,
      });

    const restaurants = await this.prisma.restaurant.findMany({
      where: {
        city: effectiveCity,
        ...(query.cuisine
          ? { cuisine: { contains: query.cuisine, mode: 'insensitive' } }
          : {}),
        ...(query.minRating !== undefined ? { rating: { gte: query.minRating } } : {}),
      },
      include: {
        dishes: {
          select: {
            id: true,
            vegType: true,
            jainFriendly: true,
            spiceLevel: true,
            allergens: true,
            price: true,
            prepMinutes: true,
          },
        },
      },
      orderBy: [{ rating: 'desc' }, { id: 'asc' }],
    });

    const results: RestaurantSearchResultItem[] = [];

    for (const restaurant of restaurants) {
      const availability = evaluateRestaurantAvailability(restaurant, now);
      const restaurantCoords = { latitude: restaurant.latitude, longitude: restaurant.longitude };

      let eligibleDishCount = 0;
      let minMatchingPrice: number | null = null;
      let bestEtaMinutes: number | null = null;
      let distanceKm = 0;

      for (const dish of restaurant.dishes) {
        if (query.veg === true && dish.vegType !== 'veg') {
          continue;
        }
        if (query.jainOnly === true && (dish.vegType !== 'veg' || !dish.jainFriendly)) {
          continue;
        }
        if (query.maxPrice !== undefined && dish.price > query.maxPrice) {
          continue;
        }
        if (query.spiceLevel !== undefined && dish.spiceLevel > query.spiceLevel) {
          continue;
        }

        const compat = evaluateDishCompatibility(
          { diet: profile.diet, allergens: profile.allergens },
          dish,
        );
        if (!compat.eligible) {
          continue;
        }

        const eta = calculateEtaMinutes(
          dish.prepMinutes,
          restaurantCoords,
          destination,
          this.etaConfig,
        );
        distanceKm = eta.distanceKm;

        if (query.maxEta !== undefined && eta.etaMinutes > query.maxEta) {
          continue;
        }

        eligibleDishCount += 1;
        if (minMatchingPrice === null || dish.price < minMatchingPrice) {
          minMatchingPrice = dish.price;
        }
        if (bestEtaMinutes === null || eta.etaMinutes < bestEtaMinutes) {
          bestEtaMinutes = eta.etaMinutes;
        }
      }

      if (eligibleDishCount === 0) {
        continue;
      }

      // Intentionally omit restaurant.description (untrusted text)
      results.push({
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        openHours: restaurant.openHours,
        isOpen: restaurant.isOpen,
        available: availability.available,
        unavailableReason: availability.reason,
        eligibleDishCount,
        minMatchingPrice,
        estimatedEtaMinutes: bestEtaMinutes,
        distanceKm,
      });
    }

    return {
      city: effectiveCity,
      coordinateSource,
      restaurants: results,
    };
  }
}
