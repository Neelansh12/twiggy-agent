import type { OrderPreview } from '../../types';

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

function formatExpiry(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function OrderPreviewCard({
  preview,
}: {
  preview: OrderPreview;
}) {
  return (
    <section className="order-preview" aria-label="Order preview">
      <header className="order-preview-header">
        <div>
          <span className="panel-kicker">Review before confirming</span>
          <h3>{preview.restaurant.name}</h3>
          <p>{preview.restaurant.cuisine} · {preview.restaurant.city}</p>
        </div>
        <span className="preview-expiry">Valid until {formatExpiry(preview.expires_at)}</span>
      </header>

      <div className="preview-delivery">
        <div><span>Estimated delivery</span><strong>{preview.delivery_eta_minutes} min</strong></div>
        <div><span>Deliver to</span><strong>{preview.delivery_address || 'No saved delivery address'}</strong></div>
      </div>

      {!preview.delivery_address && (
        <p className="preview-warning">No delivery address is saved in your profile.</p>
      )}

      <ul className="preview-items">
        {preview.items.map((item) => (
          <li key={item.dishId}>
            <div>
              <strong>{item.dishName}</strong>
              <span>{item.quantity} × {formatInr(item.unitPrice)}</span>
            </div>
            <strong>{formatInr(item.lineTotal)}</strong>
          </li>
        ))}
      </ul>

      <dl className="preview-totals">
        <div><dt>Subtotal</dt><dd>{formatInr(preview.subtotal)}</dd></div>
        <div><dt>Delivery fee</dt><dd>{formatInr(preview.delivery_fee)}</dd></div>
        <div><dt>Taxes</dt><dd>{formatInr(preview.taxes)}</dd></div>
        <div className="preview-total"><dt>Total payable</dt><dd>{formatInr(preview.total)}</dd></div>
        <div><dt>Effective budget</dt><dd>{formatInr(preview.effective_budget_limit)}</dd></div>
      </dl>

      {preview.high_value_acknowledgement_required && (
        <p className="preview-warning high-value-warning">
          This order exceeds ₹2,000 and requires a separate acknowledgement, followed by final confirmation.
        </p>
      )}
    </section>
  );
}
