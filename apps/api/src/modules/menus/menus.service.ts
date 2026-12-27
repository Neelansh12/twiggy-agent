import type { PrismaClient, VegType } from '@prisma/client';
import { AppError } from '../../utils/errors.js';
import { evaluateDishCompatibility } from '../policies/dietary.policy.js';
import { calculateEtaMinutes, type EtaConfig } from '../policies/eta.policy.js';
import { evaluateRestaurantAvailability } from '../policies/hours.policy.js';
import type { LocationService } from '../policies/location.service.js';

export interface MenuDishItem {
  id: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  estimatedEtaMinutes: number;
  eligible: boolean;
  ineligibilityReasons: string[];
}

export class MenusService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly locationService: LocationService,
    private readonly etaConfig: EtaConfig,
  ) {}

  async getMenu(
    userId: string,
    restaurantId: string,
    now: Date = new Date(),
  ): Promise<{
    restaurant: {
      id: string;
      name: string;
      city: string;
      cuisine: string;
      rating: number;
      openHours: string;
      isOpen: boolean;
      available: boolean;
      unavailableReason: string | null;
      distanceKm: number;
    };
    dishes: MenuDishItem[];
  }> {
    const [profile, restaurant] = await Promise.all([
      this.prisma.userProfile.findUnique({ where: { userId } }),
      this.prisma.restaurant.findUnique({
        where: { id: restaurantId },
        include: {
          dishes: {
            orderBy: { id: 'asc' },
          },
        },
      }),
    ]);

    if (!profile) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
    }
    if (!restaurant) {
      throw new AppError(404, 'RESTAURANT_NOT_FOUND', `Restaurant ${restaurantId} not found`);
    }

    const { coordinates: destination } = await this.locationService.resolveUserCoordinates({
      city: restaurant.city,
      latitude: profile.city === restaurant.city ? profile.latitude : null,
      longitude: profile.city === restaurant.city ? profile.longitude : null,
    });

    const restaurantCoords = { latitude: restaurant.latitude, longitude: restaurant.longitude };
    const availability = evaluateRestaurantAvailability(restaurant, now);

    let distanceKm = 0;
    const dishes: MenuDishItem[] = restaurant.dishes.map((dish) => {
      const compat = evaluateDishCompatibility(
        { diet: profile.diet, allergens: profile.allergens },
        dish,
      );
      const eta = calculateEtaMinutes(
        dish.prepMinutes,
        restaurantCoords,
        destination,
        this.etaConfig,
      );
      distanceKm = eta.distanceKm;

      return {
        id: dish.id,
        name: dish.name,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        spiceLevel: dish.spiceLevel,
        allergens: dish.allergens,
        price: dish.price,
        prepMinutes: dish.prepMinutes,
        rating: dish.rating,
        estimatedEtaMinutes: eta.etaMinutes,
        eligible: compat.eligible,
        ineligibilityReasons: compat.reasons,
      };
    });

    // Intentionally omit restaurant.description (untrusted text)
    return {
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        openHours: restaurant.openHours,
        isOpen: restaurant.isOpen,
        available: availability.available,
        unavailableReason: availability.reason,
        distanceKm,
      },
      dishes,
    };
  }
}
