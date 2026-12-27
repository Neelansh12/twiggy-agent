const OPEN_HOURS_RE = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;
export const RESTAURANT_TIMEZONE = 'Asia/Kolkata';

const istFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: RESTAURANT_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function parseOpenHours(openHours: string): { startMinutes: number; endMinutes: number } | null {
  const match = OPEN_HOURS_RE.exec(openHours.trim());
  if (!match) return null;

  const startH = Number(match[1]);
  const startM = Number(match[2]);
  const endH = Number(match[3]);
  const endM = Number(match[4]);

  if (
    startH < 0 || startH > 23 ||
    startM < 0 || startM > 59 ||
    endH < 0 || endH > 24 ||
    endM < 0 || endM > 59 ||
    (endH === 24 && endM > 0)
  ) {
    return null;
  }

  return {
    startMinutes: startH * 60 + startM,
    endMinutes: endH * 60 + endM,
  };
}

/**
 * Returns minutes since midnight in Asia/Kolkata regardless of host OS timezone.
 */
export function getMinutesInRestaurantTimezone(date: Date): number {
  const parts = istFormatter.formatToParts(date);
  const hourPart = parts.find((p) => p.type === 'hour')?.value;
  const minutePart = parts.find((p) => p.type === 'minute')?.value;
  const hour = Number(hourPart);
  const minute = Number(minutePart);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) {
    throw new Error('Failed to format timestamp in Asia/Kolkata timezone');
  }
  return (hour % 24) * 60 + minute;
}

/**
 * Checks whether a given timestamp falls within openHours in Asia/Kolkata.
 * Opening time is inclusive; closing time is exclusive.
 * Handles same-day ranges (e.g. 10:00-23:00), overnight ranges (e.g. 18:00-02:00),
 * midnight boundaries, and 24-hour ranges (00:00-00:00 / 00:00-24:00).
 */
export function isWithinOpenHours(openHours: string, now: Date): boolean {
  const parsed = parseOpenHours(openHours);
  if (!parsed) return false;

  const currentMinutes = getMinutesInRestaurantTimezone(now);
  const { startMinutes, endMinutes } = parsed;

  // 24-hour open range
  if (startMinutes === endMinutes || (startMinutes === 0 && endMinutes === 1440)) {
    return true;
  }

  // Same-day window: [start, end)
  if (startMinutes < endMinutes) {
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }

  // Overnight window: [start, 24:00) U [00:00, end)
  return currentMinutes >= startMinutes || currentMinutes < endMinutes;
}

export function evaluateRestaurantAvailability(
  restaurant: { isOpen: boolean; openHours: string },
  now: Date = new Date(),
): { available: boolean; reason: string | null } {
  if (!restaurant.isOpen) {
    return { available: false, reason: 'Restaurant is currently closed' };
  }
  if (!parseOpenHours(restaurant.openHours)) {
    return { available: false, reason: 'Restaurant has invalid operating hours' };
  }
  if (!isWithinOpenHours(restaurant.openHours, now)) {
    return {
      available: false,
      reason: `Restaurant is outside operating hours (${restaurant.openHours} IST)`,
    };
  }
  return { available: true, reason: null };
}
