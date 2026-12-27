import { AppError } from '../../utils/errors.js';

/**
 * Resolves the effective budget limit for an active cart.
 * - Cannot exceed the user's configured defaultBudget.
 * - If a lower requestedMaxTotal is provided, that lower cap wins.
 */
export function resolveEffectiveBudget(
  profileDefaultBudget: number,
  currentEffectiveBudget: number | null,
  requestedMaxTotal?: number,
): number {
  const baseLimit =
    currentEffectiveBudget !== null
      ? Math.min(currentEffectiveBudget, profileDefaultBudget)
      : profileDefaultBudget;

  if (requestedMaxTotal === undefined) {
    return baseLimit;
  }

  if (requestedMaxTotal > profileDefaultBudget) {
    throw new AppError(
      422,
      'BUDGET_EXCEEDS_DEFAULT',
      `Requested maxTotal (₹${requestedMaxTotal}) cannot exceed profile default budget (₹${profileDefaultBudget})`,
    );
  }

  return Math.min(baseLimit, requestedMaxTotal);
}

export function assertWithinBudget(subtotal: number, effectiveBudgetLimit: number): void {
  if (subtotal > effectiveBudgetLimit) {
    throw new AppError(
      422,
      'BUDGET_EXCEEDED',
      `Cart total (₹${subtotal}) exceeds effective budget limit (₹${effectiveBudgetLimit})`,
      { subtotal, effectiveBudgetLimit },
    );
  }
}
