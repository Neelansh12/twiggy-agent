import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createAppWithServices } from './app.js';
import { loadEnv } from './config/env.js';
import { disconnectPrisma, getPrisma } from './config/prisma.js';
import { logger } from './utils/logger.js';

dotenv.config({
  path: fileURLToPath(new URL('../../../.env', import.meta.url)),
});

const env = loadEnv();
const prisma = getPrisma();
const { app, services } = createAppWithServices({ prisma, env });

if (env.SIMULATOR_ENABLED) {
  services.simulatorService.start(env.SIMULATOR_POLL_INTERVAL_MS);
  logger.info(
    {
      stepSeconds: env.SIMULATOR_STEP_SECONDS,
      pollIntervalMs: env.SIMULATOR_POLL_INTERVAL_MS,
    },
    'Order lifecycle simulator started',
  );
}

const server = app.listen(env.PORT, () => {
  let databaseHost = 'unknown';
  try {
    databaseHost = new URL(env.DATABASE_URL).hostname;
  } catch {
    databaseHost = 'invalid';
  }
  logger.info(
    { port: env.PORT, env: env.NODE_ENV, databaseHost },
    'Twiggy Genie API started',
  );
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'Shutting down gracefully');
  services.simulatorService.stop();
  server.close(async () => {
    await disconnectPrisma();
    process.exit(0);
  });
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
