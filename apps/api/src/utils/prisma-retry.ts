import { Prisma } from '@prisma/client';

export function isPrismaErrorCode(err: unknown, code: string): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === code;
}

export interface RetryOptions {
  maxAttempts?: number;
  retryableCodes?: ReadonlyArray<string>;
}

/**
 * Executes a transactional operation with bounded retries on transient
 * PostgreSQL serialization conflicts (P2034) or specified constraint races.
 */
export async function withPrismaRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 4;
  const retryableCodes = options.retryableCodes ?? ['P2034'];

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const shouldRetry =
        attempt < maxAttempts && retryableCodes.some((code) => isPrismaErrorCode(err, code));
      if (!shouldRetry) {
        throw err;
      }
    }
  }
  throw lastError;
}
