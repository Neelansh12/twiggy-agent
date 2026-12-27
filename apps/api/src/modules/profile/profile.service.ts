import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../utils/errors.js';
import { toSafeProfile, type SafeProfile } from '../auth/auth.types.js';
import type { UpdateProfileInput } from './profile.schemas.js';

export class ProfileService {
  constructor(private readonly prisma: PrismaClient) {}

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<SafeProfile> {
    const existing = await this.prisma.userProfile.findUnique({ where: { userId } });
    if (!existing) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'User profile not found');
    }

    const updated = await this.prisma.userProfile.update({
      where: { userId },
      data: {
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.city !== undefined ? { city: input.city } : {}),
        ...(input.diet !== undefined ? { diet: input.diet } : {}),
        ...(input.allergens !== undefined ? { allergens: input.allergens } : {}),
        ...(input.defaultBudget !== undefined ? { defaultBudget: input.defaultBudget } : {}),
        ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
        ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
      },
    });

    return toSafeProfile(updated);
  }
}
