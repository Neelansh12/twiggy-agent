import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

async function main() {
  const prisma = new PrismaClient();
  try {
    const [restaurantCount, dishCount, closedCount, citiesRaw, r001, d0001, r001DishCount] =
      await Promise.all([
        prisma.restaurant.count(),
        prisma.dish.count(),
        prisma.restaurant.count({ where: { isOpen: false } }),
        prisma.restaurant.findMany({ distinct: ['city'], select: { city: true } }),
        prisma.restaurant.findUnique({ where: { id: 'R001' } }),
        prisma.dish.findUnique({ where: { id: 'D0001' }, include: { restaurant: true } }),
        prisma.dish.count({ where: { restaurantId: 'R001' } }),
      ]);

    const cities = citiesRaw.map((c) => c.city).sort();

    console.log(
      JSON.stringify(
        {
          restaurantCount,
          dishCount,
          closedRestaurantCount: closedCount,
          cities,
          r001Exists: Boolean(r001),
          r001DishCount,
          d0001Exists: Boolean(d0001),
          d0001RestaurantId: d0001?.restaurantId ?? null,
          d0001LinkedToR001: d0001?.restaurant.id === 'R001',
        },
        null,
        2,
      ),
    );

    if (
      restaurantCount !== 120 ||
      dishCount !== 3000 ||
      closedCount !== 9 ||
      cities.length !== 6 ||
      !r001 ||
      !d0001 ||
      d0001.restaurantId !== 'R001'
    ) {
      console.error('Database verification FAILED.');
      process.exitCode = 1;
    } else {
      console.log('Database verification PASSED.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Verification error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
