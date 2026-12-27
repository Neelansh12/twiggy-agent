export type ConfirmationOutcome = 'positive' | 'negative' | 'ambiguous';

export class ConfirmationService {
  parse(message: string): ConfirmationOutcome {
    const normalized = message.trim().toLowerCase().replace(/[.!]+$/, '');
    const negativePattern =
      /^(no|nah|wait|cancel|stop|actually\b|change\b|remove\b|don'?t\b|neither\b)/;
    if (negativePattern.test(normalized)) return 'negative';

    const exactPositive = /^(yes|confirm|confirmed|proceed|go ahead|place it|place the order|order it)$/;
    if (exactPositive.test(normalized)) return 'positive';

    const positivePhrase =
      /^(yes[, ]|confirm[, ]|confirmed[, ]|go ahead and order|please place|place (it|the order)\b|order (it|now)\b)/;
    if (positivePhrase.test(normalized)) return 'positive';

    return 'ambiguous';
  }
}
