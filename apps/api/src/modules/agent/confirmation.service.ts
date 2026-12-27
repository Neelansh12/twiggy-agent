export type ConfirmationOutcome = 'positive' | 'negative' | 'ambiguous';

export class ConfirmationService {
  parse(message: string): ConfirmationOutcome {
    const normalized = message.trim().toLowerCase().replace(/[.!]+$/, '');
    const negativePattern =
      /^(no|nah|wait|cancel|stop|actually\b|change\b|remove\b|don'?t\b|neither\b)/;
    if (negativePattern.test(normalized)) return 'negative';

    const positivePhrase =
      /^(yes|confirm|confirmed|proceed|go ahead|place it|place the order|order it|yes[, ]+please|yes[, ]+(place it|place the order|order it)|go ahead and order( it)?|please place (it|the order)|place (it|the order)( now)?|order (it|now))$/;
    if (positivePhrase.test(normalized)) return 'positive';

    return 'ambiguous';
  }
}
