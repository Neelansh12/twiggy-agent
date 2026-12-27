import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadJsonFile, validateDatasetData, validateDatasetFiles } from './validate-dataset.js';

const seedDir = resolve(process.cwd(), 'data/seed');

describe('validate-dataset', () => {
  it('passes on the canonical dataset in data/seed', () => {
    const result = validateDatasetFiles(seedDir);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.stats.restaurants).toBe(120);
    expect(result.stats.dishes).toBe(3000);
    expect(result.stats.cities).toHaveLength(6);
    expect(result.stats.closedRestaurants).toBe(9);
    expect(result.stats.minDishesPerRestaurant).toBe(25);
    expect(result.stats.maxDishesPerRestaurant).toBe(25);
    expect(result.stats.uniqueAllergens.length).toBeGreaterThan(0);

    const r001 = result.restaurants.find((r) => r.id === 'R001');
    const d0001 = result.dishes.find((d) => d.id === 'D0001');
    expect(r001).toBeDefined();
    expect(d0001).toBeDefined();
    expect(d0001?.restaurant_id).toBe('R001');
  });

  it('rejects duplicate restaurant IDs and broken dish references', () => {
    const rawRestaurants = loadJsonFile(resolve(seedDir, 'restaurants.json')) as Array<
      Record<string, unknown>
    >;
    const rawDishes = loadJsonFile(resolve(seedDir, 'dishes.json')) as Array<
      Record<string, unknown>
    >;

    const mutatedRestaurants = rawRestaurants.map((r, i) =>
      i === 1 ? { ...r, id: 'R001' } : r,
    );
    const mutatedDishes = rawDishes.map((d, i) =>
      i === 0 ? { ...d, restaurant_id: 'R999' } : d,
    );

    const result = validateDatasetData(mutatedRestaurants, mutatedDishes);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('Duplicate restaurant id: R001'))).toBe(true);
    expect(result.errors.some((e) => e.includes('unknown restaurant R999'))).toBe(true);
  });

  it('rejects invalid allergen field type and wrong restaurant count', () => {
    const result = validateDatasetData(
      [],
      [
        {
          id: 'D0001',
          restaurant_id: 'R001',
          name: 'Bad Dish',
          veg_type: 'veg',
          jain_friendly: true,
          spice_level: 1,
          allergens: 'peanut',
          price: 100,
          prep_minutes: 10,
          rating: 4,
        },
      ],
    );
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('allergens'))).toBe(true);
    expect(result.errors.some((e) => e.includes('Expected exactly 120 restaurants'))).toBe(true);
  });
});
