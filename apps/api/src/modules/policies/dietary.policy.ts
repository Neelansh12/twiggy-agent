import type { Diet, VegType } from '@prisma/client';

export interface DishCompatibilityInput {
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[];
}

export interface ProfileCompatibilityInput {
  diet: Diet;
  allergens: string[];
}

export function isDietCompatible(diet: Diet, dish: Pick<DishCompatibilityInput, 'vegType' | 'jainFriendly'>): boolean {
  switch (diet) {
    case 'veg':
      return dish.vegType === 'veg';
    case 'jain':
      return dish.vegType === 'veg' && dish.jainFriendly;
    case 'eggetarian':
      return dish.vegType === 'veg' || dish.vegType === 'egg';
    case 'nonveg':
      return true;
  }
}

export function findAllergenConflicts(userAllergens: string[], dishAllergens: string[]): string[] {
  const blocked = new Set(userAllergens.map((a) => a.trim().toLowerCase()).filter(Boolean));
  if (blocked.size === 0) return [];
  const conflicts: string[] = [];
  for (const allergen of dishAllergens) {
    const normalized = allergen.trim().toLowerCase();
    if (blocked.has(normalized)) {
      conflicts.push(normalized);
    }
  }
  return [...new Set(conflicts)].sort();
}

export function evaluateDishCompatibility(
  profile: ProfileCompatibilityInput,
  dish: DishCompatibilityInput,
): { eligible: boolean; reasons: string[]; allergenConflicts: string[] } {
  const reasons: string[] = [];

  if (!isDietCompatible(profile.diet, dish)) {
    if (profile.diet === 'jain') {
      reasons.push('Dish is not Jain-friendly');
    } else if (profile.diet === 'veg') {
      reasons.push(`Dish is ${dish.vegType} and incompatible with veg diet`);
    } else if (profile.diet === 'eggetarian') {
      reasons.push(`Dish is ${dish.vegType} and incompatible with eggetarian diet`);
    }
  }

  const allergenConflicts = findAllergenConflicts(profile.allergens, dish.allergens);
  if (allergenConflicts.length > 0) {
    reasons.push(`Contains restricted allergen(s): ${allergenConflicts.join(', ')}`);
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    allergenConflicts,
  };
}
