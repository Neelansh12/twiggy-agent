import { ChevronDown, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../../context/AppContext';
import type { Order } from '../../types';

export function CartPanel() {
  const { cart, updateCartItem, removeCartItem, orders, activeOrderId, selectOrder, cancelOrder } = useApp();
  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const activeOrder = orders.find((order) => order.id === activeOrderId) ?? orders[0];
  const remaining = cart ? Math.max(0, cart.effectiveBudgetLimit - cart.subtotal) : 0;

  const changeQuantity = async (itemId: string, quantity: number) => {
    if (quantity < 1) return;
    setBusy(itemId);
    try { await updateCartItem(itemId, quantity); } finally { setBusy(null); }
  };

  const remove = async (itemId: string) => {
    setBusy(itemId);
    try { await removeCartItem(itemId); } finally { setBusy(null); }
  };

  return (
    <aside className={`cart-panel ${collapsed ? 'collapsed' : ''}`}>
      <button className="cart-mobile-toggle" type="button" onClick={() => setCollapsed((value) => !value)}>
        <span><ShoppingBag size={17} /> Cart · {cart?.itemCount ?? 0}</span>
        <ChevronDown size={17} />
      </button>
      <div className="cart-content">
        <header><div><span className="panel-kicker">Live cart</span><h2>{cart?.restaurantName ?? 'Your cart'}</h2></div><ShoppingBag size={20} /></header>
        {!cart || cart.items.length === 0 ? (
          <div className="cart-empty"><ShoppingBag size={24} /><strong>Your cart is empty</strong><span>Ask Genie to find and add a dish.</span></div>
        ) : (
          <>
            <div className="cart-items">
              {cart.items.map((item) => (
                <article className="cart-item" key={item.id}>
                  <div className="cart-item-main">
                    <div><strong>{item.dishName}</strong><span>₹{item.unitPrice} each</span></div>
                    <button type="button" aria-label={`Remove ${item.dishName}`} onClick={() => void remove(item.id)} disabled={busy === item.id}><Trash2 size={15} /></button>
                  </div>
                  <div className="cart-item-bottom">
                    <div className="quantity">
                      <button type="button" aria-label="Decrease quantity" onClick={() => void changeQuantity(item.id, item.quantity - 1)} disabled={busy === item.id}><Minus size={13} /></button>
                      <span>{item.quantity}</span>
                      <button type="button" aria-label="Increase quantity" onClick={() => void changeQuantity(item.id, item.quantity + 1)} disabled={busy === item.id}><Plus size={13} /></button>
                    </div>
                    <strong>₹{item.lineTotal}</strong>
                  </div>
                </article>
              ))}
            </div>
            <div className="cart-summary">
              <div><span>Subtotal</span><strong>₹{cart.subtotal}</strong></div>
              <div><span>Budget limit</span><strong>₹{cart.effectiveBudgetLimit}</strong></div>
              <div className="remaining"><span>Remaining</span><strong>₹{remaining}</strong></div>
            </div>
          </>
        )}

        {orders.length > 0 && (
          <section className="order-section">
            <div className="order-section-head"><h3>Orders</h3><select aria-label="Select order" value={activeOrder?.id ?? ''} onChange={(event) => selectOrder(event.target.value)}>
              {orders.map((order) => <option key={order.id} value={order.id}>{order.id.slice(0, 8)}</option>)}
            </select></div>
            {activeOrder && <OrderCard order={activeOrder} cancelOrder={cancelOrder} />}
          </section>
        )}
      </div>
    </aside>
  );
}

function OrderCard({ order, cancelOrder }: { order: Order; cancelOrder: (id: string) => Promise<void> }) {
  const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
  const index = stages.indexOf(order.status);
  const cancellable = order.status === 'PLACED' || order.status === 'ACCEPTED';
  return (
    <div className="order-card">
      <div className="order-card-head"><div><span>Order</span><strong>#{order.id.slice(0, 8)}</strong></div><span className={`status ${order.status.toLowerCase()}`}>{order.status.replaceAll('_', ' ')}</span></div>
      {order.status !== 'CANCELLED' && (
        <div className="progress" aria-label={`Order status: ${order.status}`}>
          {stages.map((stage, stageIndex) => <span key={stage} className={stageIndex <= index ? 'complete' : ''} />)}
        </div>
      )}
      <div className="order-meta"><span>{order.restaurant?.name ?? 'Restaurant'}</span><strong>₹{order.subtotal}</strong></div>
      {cancellable && <button type="button" className="cancel-order" onClick={() => void cancelOrder(order.id)}>Cancel order</button>}
    </div>
  );
}
