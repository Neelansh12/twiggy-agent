import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const ALLOWED_CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune',
] as const;

export const ALLOWED_VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;

export const RawRestaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/, 'Restaurant id must match R###'),
  name: z.string().min(1),
  city: z.enum(ALLOWED_CITIES),
  cuisine: z.string().min(1),
  description: z.string().min(1),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/, 'open_hours must be HH:MM-HH:MM'),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const RawDishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/, 'Dish id must match D####'),
  restaurant_id: z.string().regex(/^R\d{3}$/, 'restaurant_id must match R###'),
  name: z.string().min(1),
  veg_type: z.enum(ALLOWED_VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string().min(1)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive().max(180),
  rating: z.number().finite().min(0).max(5),
});

export type RawRestaurant = z.infer<typeof RawRestaurantSchema>;
export type RawDish = z.infer<typeof RawDishSchema>;

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  stats: {
    restaurants: number;
    dishes: number;
    cities: string[];
    closedRestaurants: number;
    minDishesPerRestaurant: number;
    maxDishesPerRestaurant: number;
    uniqueAllergens: string[];
  };
  restaurants: RawRestaurant[];
  dishes: RawDish[];
}

export function loadJsonFile(filePath: string): unknown {
  const raw = readFileSync(filePath, 'utf8');
  return JSON.parse(raw) as unknown;
}

export function validateDatasetData(rawRestaurants: unknown, rawDishes: unknown): ValidationResult {
  const errors: string[] = [];

  if (!Array.isArray(rawRestaurants)) {
    errors.push('restaurants.json must contain an array');
  }
  if (!Array.isArray(rawDishes)) {
    errors.push('dishes.json must contain an array');
  }

  const restaurants: RawRestaurant[] = [];
  const dishes: RawDish[] = [];

  if (Array.isArray(rawRestaurants)) {
    rawRestaurants.forEach((item, index) => {
      const parsed = RawRestaurantSchema.safeParse(item);
      if (!parsed.success) {
        errors.push(`Restaurant[${index}] invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      } else {
        restaurants.push(parsed.data);
      }
    });
  }

  if (Array.isArray(rawDishes)) {
    rawDishes.forEach((item, index) => {
      const parsed = RawDishSchema.safeParse(item);
      if (!parsed.success) {
        errors.push(`Dish[${index}] invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      } else {
        dishes.push(parsed.data);
      }
    });
  }

  // 1. Exactly 120 restaurants
  if (restaurants.length !== 120) {
    errors.push(`Expected exactly 120 restaurants, got ${restaurants.length}`);
  }

  // 2. Exactly 3,000 dishes
  if (dishes.length !== 3000) {
    errors.push(`Expected exactly 3,000 dishes, got ${dishes.length}`);
  }

  // 6. Unique restaurant IDs
  const restaurantMap = new Map<string, RawRestaurant>();
  for (const r of restaurants) {
    if (restaurantMap.has(r.id)) {
      errors.push(`Duplicate restaurant id: ${r.id}`);
    } else {
      restaurantMap.set(r.id, r);
    }
  }

  // 3. Exactly 6 cities
  const cities = [...new Set(restaurants.map((r) => r.city))].sort();
  if (cities.length !== 6) {
    errors.push(`Expected exactly 6 cities, got ${cities.length} (${cities.join(', ')})`);
  }

  // 5. Exactly 9 closed restaurants
  const closedRestaurants = restaurants.filter((r) => !r.is_open).length;
  if (closedRestaurants !== 9) {
    errors.push(`Expected exactly 9 closed restaurants (is_open = false), got ${closedRestaurants}`);
  }

  // 6. Unique dish IDs & 7. Every dish references existing restaurant
  const dishMap = new Map<string, RawDish>();
  const dishesPerRestaurant = new Map<string, number>();
  for (const r of restaurants) {
    dishesPerRestaurant.set(r.id, 0);
  }

  const allergenSet = new Set<string>();
  for (const d of dishes) {
    if (dishMap.has(d.id)) {
      errors.push(`Duplicate dish id: ${d.id}`);
    } else {
      dishMap.set(d.id, d);
    }

    if (!restaurantMap.has(d.restaurant_id)) {
      errors.push(`Dish ${d.id} references unknown restaurant ${d.restaurant_id}`);
    } else {
      dishesPerRestaurant.set(d.restaurant_id, (dishesPerRestaurant.get(d.restaurant_id) ?? 0) + 1);
    }

    for (const allergen of d.allergens) {
      allergenSet.add(allergen);
    }
  }

  // 4. Exactly 25 dishes per restaurant
  const counts = [...dishesPerRestaurant.values()];
  const minDishes = counts.length > 0 ? Math.min(...counts) : 0;
  const maxDishes = counts.length > 0 ? Math.max(...counts) : 0;
  for (const [restaurantId, count] of dishesPerRestaurant.entries()) {
    if (count !== 25) {
      errors.push(`Restaurant ${restaurantId} has ${count} dishes (expected 25)`);
    }
  }

  // Known ID checks
  if (!restaurantMap.has('R001')) {
    errors.push('Known restaurant R001 is missing');
  }
  const d0001 = dishMap.get('D0001');
  if (!d0001) {
    errors.push('Known dish D0001 is missing');
  } else if (d0001.restaurant_id !== 'R001') {
    errors.push(`Known dish D0001 belongs to ${d0001.restaurant_id}, expected R001`);
  }

  return {
    valid: errors.length === 0,
    errors,
    stats: {
      restaurants: restaurants.length,
      dishes: dishes.length,
      cities,
      closedRestaurants,
      minDishesPerRestaurant: minDishes,
      maxDishesPerRestaurant: maxDishes,
      uniqueAllergens: [...allergenSet].sort(),
    },
    restaurants,
    dishes,
  };
}

export function validateDatasetFiles(seedDir = resolve(process.cwd(), 'data/seed')): ValidationResult {
  const restaurantsPath = resolve(seedDir, 'restaurants.json');
  const dishesPath = resolve(seedDir, 'dishes.json');
  return validateDatasetData(loadJsonFile(restaurantsPath), loadJsonFile(dishesPath));
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const seedDirArg = process.argv[2] ? resolve(process.argv[2]) : resolve(process.cwd(), 'data/seed');
  const result = validateDatasetFiles(seedDirArg);
  console.log('Dataset validation stats:', JSON.stringify(result.stats, null, 2));
  if (!result.valid) {
    console.error(`Dataset validation FAILED with ${result.errors.length} error(s):`);
    for (const err of result.errors.slice(0, 25)) {
      console.error(`  - ${err}`);
    }
    if (result.errors.length > 25) {
      console.error(`  ... and ${result.errors.length - 25} more.`);
    }
    process.exit(1);
  }
  console.log('Dataset validation PASSED (R001 and D0001 verified).');
}
