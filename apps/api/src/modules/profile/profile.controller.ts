import type { Request, Response } from 'express';
import { AppError } from '../../utils/errors.js';
import { UpdateProfileSchema } from './profile.schemas.js';
import type { ProfileService } from './profile.service.js';

export class ProfileController {
  constructor(private readonly profileService: ProfileService) {}

  update = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    const input = UpdateProfileSchema.parse(req.body);
    const profile = await this.profileService.updateProfile(req.user.id, input);
    res.status(200).json({ profile });
  };
}
