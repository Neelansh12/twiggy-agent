import type { IntentState } from './types/agent.types.js';

const COUNT_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const COUNT_SOURCE = `(?:\\d+|${Object.keys(COUNT_WORDS).join('|')})`;

function countValue(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = COUNT_WORDS[value] ?? Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export class IntentService {
  parse(message: string, previous: IntentState): IntentState {
    const lower = message.toLowerCase();
    const next: IntentState = {
      ...previous,
      allergens: [...(previous?.allergens ?? [])],
    };

    const amountPattern =
      /(?:\b(?:under|below|budget(?:\s+(?:of|is))?|max(?:imum)?(?:\s+(?:cart|order|total))?)\s*(?:₹|rs\.?|inr)?\s*([\d,]+)|(?:₹|rs\.?|inr)\s*([\d,]+))/;
    const amountMatch = lower.match(amountPattern);
    const amount = Number((amountMatch?.[1] ?? amountMatch?.[2] ?? '').replaceAll(',', ''));
    if (Number.isSafeInteger(amount) && amount > 0) {
      if (/\bper\s+dish\b/.test(lower)) next.maxPerDishPrice = amount;
      else next.maxCartTotal = amount;
    }

    const etaMatch = lower.match(
      new RegExp(
        `\\b(?:delivery|deliver|arrive|reach)\\b(?:\\s+\\w+){0,3}\\s+(${COUNT_SOURCE})\\s+(?:minutes?|mins?)\\b`,
      ),
    );
    const maxEta = countValue(etaMatch?.[1]);
    if (maxEta) next.maxEta = maxEta;

    const peopleMatch = lower.match(
      new RegExp(`\\b(?:for\\s+)?(${COUNT_SOURCE})\\s+(?:people|persons|pax)\\b`),
    );
    const peopleCount = countValue(peopleMatch?.[1]);
    if (peopleCount) next.peopleCount = peopleCount;

    const distinctDishMatch = lower.match(
      new RegExp(
        `\\b(${COUNT_SOURCE})\\s+(?:(?:different|distinct)\\s+)?(?:(?:types?|varieties)\\s+of\\s+)?(?:[a-z][a-z-]*\\s+)?dishes?\\b`,
      ),
    );
    const distinctDishCount = countValue(distinctDishMatch?.[1]);
    if (distinctDishCount) next.distinctDishCount = distinctDishCount;

    const explicitQuantityPatterns = [
      new RegExp(`\\b(${COUNT_SOURCE})\\s*(?:x\\b|portions?\\b|servings?\\b|plates?\\b|items?\\b)`),
      new RegExp(
        `\\b(?:make it|set (?:the )?quantity(?: to)?|quantity(?: is|:)?|qty(?: is|:)?|add|order|get|give me)\\s+(?:to\\s+)?(${COUNT_SOURCE})(?=\\s+(?:[a-z][a-z-]*\\b)|\\s*[.!?]?$)`,
      ),
    ];
    if (!distinctDishCount) {
      for (const pattern of explicitQuantityPatterns) {
        const quantity = countValue(lower.match(pattern)?.[1]);
        if (quantity) {
          next.quantity = quantity;
          break;
        }
      }
    }

    const allergenMatch = lower.match(/(?:no|without)\s+(peanut|peanuts|tree nuts|dairy|gluten|soy|egg)/);
    if (allergenMatch?.[1]) {
      const allergen = allergenMatch[1].replace(/s$/, '');
      next.allergens = [...new Set([...next.allergens, allergen])];
    }

    if (/\bjain\b/.test(lower)) next.jainPreference = true;
    if (/\bveg(?:an|etarian)?\b/.test(lower)) next.diet = 'veg';
    if (/\bnon[- ]?veg\b/.test(lower)) next.diet = 'nonveg';

    const city = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'].find((v) =>
      lower.includes(v.toLowerCase()),
    );
    if (city) next.city = city;

    const dishId = lower.match(/\b(d\d{4})\b/i);
    if (dishId?.[1]) next.selectedDishId = dishId[1].toUpperCase();
    const restaurantId = lower.match(/\b(r\d{3})\b/i);
    if (restaurantId?.[1]) next.selectedRestaurantId = restaurantId[1].toUpperCase();

    return next;
  }
}
