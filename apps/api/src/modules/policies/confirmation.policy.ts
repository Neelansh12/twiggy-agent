import { createHash, randomBytes } from 'node:crypto';

export function generateConfirmationId(): string {
  return randomBytes(32).toString('base64url');
}

export function digestConfirmationId(confirmationId: string): string {
  return createHash('sha256').update(confirmationId, 'utf8').digest('hex');
}

export interface CartFingerprintItem {
  dishId: string;
  quantity: number;
  unitPrice: number;
}

export function computeCartFingerprint(input: {
  userId: string;
  cartId: string;
  restaurantId: string;
  effectiveBudgetLimit: number;
  diet: string;
  allergens: string[];
  deliveryAddress?: string | null;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  items: CartFingerprintItem[];
}): string {
  const normalizedItems = [...input.items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    }));
  const normalizedAllergens = [...new Set(input.allergens.map((allergen) => allergen.toLowerCase()))]
    .sort();

  const canonical = JSON.stringify({
    userId: input.userId,
    cartId: input.cartId,
    restaurantId: input.restaurantId,
    effectiveBudgetLimit: input.effectiveBudgetLimit,
    diet: input.diet,
    allergens: normalizedAllergens,
    deliveryAddress: input.deliveryAddress ?? null,
    deliveryLatitude: input.deliveryLatitude ?? null,
    deliveryLongitude: input.deliveryLongitude ?? null,
    items: normalizedItems,
  });

  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
