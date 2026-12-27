import type { User, UserProfile } from '@prisma/client';

export interface SafeProfile {
  id: string;
  address: string | null;
  city: string;
  diet: UserProfile['diet'];
  allergens: string[];
  defaultBudget: number;
  latitude: number | null;
  longitude: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SafeUser {
  id: string;
  email: string;
  createdAt: Date;
  updatedAt: Date;
  profile: SafeProfile | null;
}

export function toSafeProfile(profile: UserProfile): SafeProfile {
  return {
    id: profile.id,
    address: profile.address,
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens,
    defaultBudget: profile.defaultBudget,
    latitude: profile.latitude,
    longitude: profile.longitude,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

export function toSafeUser(user: User & { profile: UserProfile | null }): SafeUser {
  return {
    id: user.id,
    email: user.email,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    profile: user.profile ? toSafeProfile(user.profile) : null,
  };
}
