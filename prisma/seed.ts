import 'dotenv/config';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { loadJsonFile, RawDishSchema, RawRestaurantSchema } from '../scripts/validate-dataset.js';

const BATCH_SIZE = 50;

export interface SeedCounts {
  restaurants: {
    inserted: number;
    updated: number;
    rejected: number;
  };
  dishes: {
    inserted: number;
    updated: number;
    rejected: number;
  };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export async function seedDatabase(
  prisma: PrismaClient,
  seedDir = resolve(process.cwd(), 'data/seed'),
): Promise<SeedCounts> {
  const rawRestaurants = loadJsonFile(resolve(seedDir, 'restaurants.json'));
  const rawDishes = loadJsonFile(resolve(seedDir, 'dishes.json'));

  if (!Array.isArray(rawRestaurants)) {
    throw new Error('restaurants.json must contain an array');
  }
  if (!Array.isArray(rawDishes)) {
    throw new Error('dishes.json must contain an array');
  }

  const counts: SeedCounts = {
    restaurants: { inserted: 0, updated: 0, rejected: 0 },
    dishes: { inserted: 0, updated: 0, rejected: 0 },
  };

  const rejectedErrors: string[] = [];

  // Validate and batch-upsert restaurants first (dependency order).
  const validRestaurants = [];
  for (let i = 0; i < rawRestaurants.length; i++) {
    const parsed = RawRestaurantSchema.safeParse(rawRestaurants[i]);
    if (!parsed.success) {
      counts.restaurants.rejected += 1;
      rejectedErrors.push(`Restaurant[${i}]: ${parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
      continue;
    }
    validRestaurants.push(parsed.data);
  }

  const existingRestaurantIds = new Set(
    (await prisma.restaurant.findMany({ select: { id: true } })).map((r) => r.id),
  );

  for (const batch of chunk(validRestaurants, BATCH_SIZE)) {
    await prisma.$transaction(
      batch.map((r) =>
        prisma.restaurant.upsert({
          where: { id: r.id },
          create: {
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            latitude: r.lat,
            longitude: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          },
          update: {
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            latitude: r.lat,
            longitude: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          },
        }),
      ),
    );
    for (const r of batch) {
      if (existingRestaurantIds.has(r.id)) {
        counts.restaurants.updated += 1;
      } else {
        counts.restaurants.inserted += 1;
        existingRestaurantIds.add(r.id);
      }
    }
  }

  // Validate and batch-upsert dishes after restaurants exist.
  const validDishes = [];
  for (let i = 0; i < rawDishes.length; i++) {
    const parsed = RawDishSchema.safeParse(rawDishes[i]);
    if (!parsed.success) {
      counts.dishes.rejected += 1;
      rejectedErrors.push(`Dish[${i}]: ${parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
      continue;
    }
    if (!existingRestaurantIds.has(parsed.data.restaurant_id)) {
      counts.dishes.rejected += 1;
      rejectedErrors.push(`Dish[${i}] (${parsed.data.id}): missing parent restaurant ${parsed.data.restaurant_id}`);
      continue;
    }
    validDishes.push(parsed.data);
  }

  const existingDishIds = new Set(
    (await prisma.dish.findMany({ select: { id: true } })).map((d) => d.id),
  );

  for (const batch of chunk(validDishes, BATCH_SIZE)) {
    await prisma.$transaction(
      batch.map((d) =>
        prisma.dish.upsert({
          where: { id: d.id },
          create: {
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          },
          update: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          },
        }),
      ),
    );
    for (const d of batch) {
      if (existingDishIds.has(d.id)) {
        counts.dishes.updated += 1;
      } else {
        counts.dishes.inserted += 1;
        existingDishIds.add(d.id);
      }
    }
  }

  if (rejectedErrors.length > 0) {
    throw new Error(
      `Seed encountered ${rejectedErrors.length} rejected record(s):\n${rejectedErrors.slice(0, 20).join('\n')}`,
    );
  }

  return counts;
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const prisma = new PrismaClient();
  seedDatabase(prisma)
    .then((counts) => {
      console.log('Seed completed successfully:', JSON.stringify(counts, null, 2));
    })
    .catch((err) => {
      console.error('Seed failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
