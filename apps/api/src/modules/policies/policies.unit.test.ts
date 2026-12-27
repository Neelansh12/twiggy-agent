import { describe, expect, it } from 'vitest';
import { assertWithinBudget, resolveEffectiveBudget } from './budget.policy.js';
import {
  computeCartFingerprint,
  digestConfirmationId,
  generateConfirmationId,
} from './confirmation.policy.js';
import { evaluateDishCompatibility, findAllergenConflicts, isDietCompatible } from './dietary.policy.js';
import {
  calculateEtaMinutes,
  computeCityCentre,
  haversineDistanceKm,
} from './eta.policy.js';
import { evaluateRestaurantAvailability, isWithinOpenHours } from './hours.policy.js';

describe('eta.policy', () => {
  const etaConfig = { travelSpeedKmph: 24, routeDistanceMultiplier: 1.3 };

  it('returns zero distance for identical coordinates', () => {
    const point = { latitude: 12.9716, longitude: 77.5946 };
    expect(haversineDistanceKm(point, point)).toBe(0);
    const eta = calculateEtaMinutes(15, point, point, etaConfig);
    expect(eta.distanceKm).toBe(0);
    expect(eta.travelMinutes).toBe(0);
    expect(eta.etaMinutes).toBe(15);
  });

  it('calculates realistic inter-city distance between Bengaluru and Mumbai', () => {
    const bengaluru = { latitude: 12.9716, longitude: 77.5946 };
    const mumbai = { latitude: 19.076, longitude: 72.8777 };
    const km = haversineDistanceKm(bengaluru, mumbai);
    expect(km).toBeGreaterThan(800);
    expect(km).toBeLessThan(900);
  });

  it('computes deterministic city-centre fallback as arithmetic mean', () => {
    const centre = computeCityCentre([
      { latitude: 12.9, longitude: 77.5 },
      { latitude: 13.1, longitude: 77.7 },
    ]);
    expect(centre.latitude).toBeCloseTo(13.0, 6);
    expect(centre.longitude).toBeCloseTo(77.6, 6);
  });

  it('computes ETA = prepMinutes + ceil(travelMinutes) with route multiplier', () => {
    // 1.3x of ~2 km = 2.6 km; at 24 km/h -> 6.5 min -> ceil = 7 min
    const a = { latitude: 12.9716, longitude: 77.5946 };
    const b = { latitude: 12.9896, longitude: 77.5946 }; // ~2.00 km north
    const result = calculateEtaMinutes(12, a, b, etaConfig);
    expect(result.travelMinutes).toBe(7);
    expect(result.etaMinutes).toBe(19);
  });
});

describe('hours.policy', () => {
  it('handles normal daytime operating hours in Asia/Kolkata regardless of host timezone', () => {
    // 10:00 IST = 04:30 UTC; 23:00 IST = 17:30 UTC
    const beforeOpen = new Date('2026-12-23T04:29:00Z'); // 09:59 IST
    const atOpen = new Date('2026-12-23T04:30:00Z'); // 10:00 IST (inclusive)
    const noonIst = new Date('2026-12-23T06:30:00Z'); // 12:00 IST
    const beforeClose = new Date('2026-12-23T17:29:00Z'); // 22:59 IST
    const atClose = new Date('2026-12-23T17:30:00Z'); // 23:00 IST (exclusive)

    expect(isWithinOpenHours('10:00-23:00', beforeOpen)).toBe(false);
    expect(isWithinOpenHours('10:00-23:00', atOpen)).toBe(true);
    expect(isWithinOpenHours('10:00-23:00', noonIst)).toBe(true);
    expect(isWithinOpenHours('10:00-23:00', beforeClose)).toBe(true);
    expect(isWithinOpenHours('10:00-23:00', atClose)).toBe(false);
  });

  it('handles overnight operating hours 18:00-02:00 and midnight boundary in IST', () => {
    const beforeOpen = new Date('2026-12-23T12:29:00Z'); // 17:59 IST
    const atOpen = new Date('2026-12-23T12:30:00Z'); // 18:00 IST (inclusive)
    const lateNight = new Date('2026-12-23T17:45:00Z'); // 23:15 IST
    const midnight = new Date('2026-12-23T18:30:00Z'); // 00:00 IST next day
    const afterMidnight = new Date('2026-12-23T20:00:00Z'); // 01:30 IST next day
    const atClose = new Date('2026-12-23T20:30:00Z'); // 02:00 IST next day (exclusive)
    const midday = new Date('2026-12-23T06:30:00Z'); // 12:00 IST

    expect(isWithinOpenHours('18:00-02:00', beforeOpen)).toBe(false);
    expect(isWithinOpenHours('18:00-02:00', atOpen)).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', lateNight)).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', midnight)).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', afterMidnight)).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', atClose)).toBe(false);
    expect(isWithinOpenHours('18:00-02:00', midday)).toBe(false);
  });

  it('rejects malformed schedules safely', () => {
    const noonIst = new Date('2026-12-23T06:30:00Z');
    expect(isWithinOpenHours('invalid', noonIst)).toBe(false);
    expect(isWithinOpenHours('25:00-26:00', noonIst)).toBe(false);
    expect(evaluateRestaurantAvailability({ isOpen: true, openHours: 'bad-format' }, noonIst).available).toBe(false);
  });

  it('marks restaurant unavailable when isOpen is false even inside openHours', () => {
    const noonIst = new Date('2026-12-23T06:30:00Z');
    const result = evaluateRestaurantAvailability({ isOpen: false, openHours: '10:00-23:00' }, noonIst);
    expect(result.available).toBe(false);
  });
});

describe('dietary.policy', () => {
  it('enforces all four diet types accurately', () => {
    expect(isDietCompatible('veg', { vegType: 'veg', jainFriendly: false })).toBe(true);
    expect(isDietCompatible('veg', { vegType: 'egg', jainFriendly: false })).toBe(false);
    expect(isDietCompatible('veg', { vegType: 'nonveg', jainFriendly: false })).toBe(false);

    expect(isDietCompatible('jain', { vegType: 'veg', jainFriendly: true })).toBe(true);
    expect(isDietCompatible('jain', { vegType: 'veg', jainFriendly: false })).toBe(false);

    expect(isDietCompatible('eggetarian', { vegType: 'egg', jainFriendly: false })).toBe(true);
    expect(isDietCompatible('eggetarian', { vegType: 'nonveg', jainFriendly: false })).toBe(false);

    expect(isDietCompatible('nonveg', { vegType: 'nonveg', jainFriendly: false })).toBe(true);
  });

  it('detects allergen intersections case-insensitively', () => {
    expect(findAllergenConflicts(['Peanut', 'Dairy'], ['gluten', 'PEANUT'])).toEqual(['peanut']);
    const compat = evaluateDishCompatibility(
      { diet: 'veg', allergens: ['peanut'] },
      { vegType: 'veg', jainFriendly: true, allergens: ['peanut', 'soy'] },
    );
    expect(compat.eligible).toBe(false);
    expect(compat.allergenConflicts).toEqual(['peanut']);
  });
});

describe('budget.policy', () => {
  it('allows lowering effective budget but forbids raising above profile default', () => {
    expect(resolveEffectiveBudget(500, null, 350)).toBe(350);
    expect(resolveEffectiveBudget(500, 350, undefined)).toBe(350);
    expect(() => resolveEffectiveBudget(500, 350, 800)).toThrow();
    expect(() => assertWithinBudget(501, 500)).toThrow();
    expect(() => assertWithinBudget(500, 500)).not.toThrow();
  });
});

describe('confirmation.policy', () => {
  it('generates high-entropy confirmation IDs and deterministic digests/fingerprints', () => {
    const id1 = generateConfirmationId();
    const id2 = generateConfirmationId();
    expect(id1).not.toBe(id2);
    expect(id1.length).toBeGreaterThanOrEqual(40);
    expect(digestConfirmationId(id1)).toBe(digestConfirmationId(id1));
    expect(digestConfirmationId(id1)).not.toBe(id1);

    const fpA = computeCartFingerprint({
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      effectiveBudgetLimit: 500,
      diet: 'veg',
      allergens: ['peanut'],
      items: [
        { dishId: 'D0002', quantity: 1, unitPrice: 100 },
        { dishId: 'D0001', quantity: 2, unitPrice: 200 },
      ],
    });
    const fpB = computeCartFingerprint({
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      effectiveBudgetLimit: 500,
      diet: 'veg',
      allergens: ['peanut'],
      items: [
        { dishId: 'D0001', quantity: 2, unitPrice: 200 },
        { dishId: 'D0002', quantity: 1, unitPrice: 100 },
      ],
    });
    expect(fpA).toBe(fpB);

    const withAddress = computeCartFingerprint({
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      effectiveBudgetLimit: 500,
      diet: 'veg',
      allergens: ['peanut'],
      deliveryAddress: 'First address',
      deliveryLatitude: 12.9,
      deliveryLongitude: 77.6,
      items: [{ dishId: 'D0001', quantity: 2, unitPrice: 200 }],
    });
    const changedAddress = computeCartFingerprint({
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      effectiveBudgetLimit: 500,
      diet: 'veg',
      allergens: ['peanut'],
      deliveryAddress: 'Second address',
      deliveryLatitude: 12.9,
      deliveryLongitude: 77.6,
      items: [{ dishId: 'D0001', quantity: 2, unitPrice: 200 }],
    });
    expect(withAddress).not.toBe(changedAddress);

    const changedDiet = computeCartFingerprint({
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      effectiveBudgetLimit: 500,
      diet: 'vegan',
      allergens: ['peanut'],
      items: [{ dishId: 'D0001', quantity: 2, unitPrice: 200 }],
    });
    const changedAllergen = computeCartFingerprint({
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      effectiveBudgetLimit: 500,
      diet: 'veg',
      allergens: ['peanut', 'dairy'],
      items: [{ dishId: 'D0001', quantity: 2, unitPrice: 200 }],
    });
    const originalPolicy = computeCartFingerprint({
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      effectiveBudgetLimit: 500,
      diet: 'veg',
      allergens: ['peanut'],
      items: [{ dishId: 'D0001', quantity: 2, unitPrice: 200 }],
    });
    expect(changedDiet).not.toBe(originalPolicy);
    expect(changedAllergen).not.toBe(originalPolicy);

    const normalizedAllergens = computeCartFingerprint({
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      effectiveBudgetLimit: 500,
      diet: 'veg',
      allergens: ['Peanut', 'dairy', 'peanut'],
      items: [{ dishId: 'D0001', quantity: 2, unitPrice: 200 }],
    });
    const sameAllergens = computeCartFingerprint({
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      effectiveBudgetLimit: 500,
      diet: 'veg',
      allergens: ['dairy', 'peanut'],
      items: [{ dishId: 'D0001', quantity: 2, unitPrice: 200 }],
    });
    expect(normalizedAllergens).toBe(sameAllergens);
  });
});
