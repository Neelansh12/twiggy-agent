import pino from 'pino';

export function createLogger(level = process.env.LOG_LEVEL ?? 'info') {
  return pino({
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        'password',
        '*.password',
        'passwordHash',
        '*.passwordHash',
        'token',
        '*.token',
        'JWT_SECRET',
        '*.apiKey',
        'apiKey',
      ],
      censor: '[REDACTED]',
    },
    base: { service: 'twiggy-genie-api' },
  });
}

export const logger = createLogger();
