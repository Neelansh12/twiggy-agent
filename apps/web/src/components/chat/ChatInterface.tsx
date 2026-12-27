import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, Square, ChevronDown, ChevronRight, Utensils } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { OrderPreviewCard } from '../orders/OrderPreviewCard';
import { parseOrderPreview, requiresHighValueAcknowledgement } from '../../utils/order-preview';

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: 'Searching restaurants',
  get_menu: 'Reading the menu',
  add_to_cart: 'Adding dish to cart',
  view_cart: 'Checking the cart',
  preview_order: 'Preparing order preview',
  place_order: 'Placing the order',
  track_order: 'Checking order status',
  cancel_order: 'Cancelling the order',
};

export function ChatInterface() {
  const {
    messages,
    streaming,
    toolTrace,
    error,
    confirmationEvents,
    sendMessage,
    cancelStream,
    clearError,
  } = useApp();
  const [draft, setDraft] = useState('');
  const [traceOpen, setTraceOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, streaming, toolTrace]);

  const send = (event: FormEvent) => {
    event.preventDefault();
    const content = draft.trim();
    if (!content || streaming) return;
    setDraft('');
    void sendMessage(content);
  };

  const confirmation = [...confirmationEvents]
    .reverse()
    .find((event) => event.type === 'confirmation_required');
  const preview = parseOrderPreview(confirmation?.data);
  const highValue = requiresHighValueAcknowledgement(confirmation?.data);
  const awaitingHighValueAcknowledgement =
    highValue && confirmation?.confirmationStep !== 'final_confirmation';

  return (
    <main className="chat-main">
      <header className="chat-header">
        <div><span className="status-dot" /> Genie is ready</div>
      </header>
      <div className="chat-scroll">
        {messages.length === 0 ? (
          <div className="chat-empty">
            <div className="empty-icon"><Utensils size={24} /></div>
            <h2>What would you like to eat?</h2>
            <p>Tell Genie your craving, budget or dietary preference.</p>
            <div className="prompt-grid">
              {['Find me a vegetarian dinner', 'Something under ₹300', 'Show Jain options nearby'].map((prompt) => (
                <button type="button" key={prompt} onClick={() => void sendMessage(prompt)} disabled={streaming}>{prompt}</button>
              ))}
            </div>
          </div>
        ) : (
          <div className="message-list" aria-live="polite">
            {messages.map((message) => (
              <article key={message.id} className={`message ${message.role}`}>
                {message.role === 'assistant' && <div className="genie-avatar">G</div>}
                <div className="message-body">
                  <p>{message.content}</p>
                  <time>{new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                </div>
              </article>
            ))}
            {streaming && <div className="typing"><span /><span /><span /></div>}
          </div>
        )}

        {toolTrace.length > 0 && (
          <button className="trace-toggle" type="button" onClick={() => setTraceOpen((open) => !open)}>
            <span>{traceOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />} Tool activity</span>
            <span>{toolTrace.filter((trace) => trace.state === 'running').length} active</span>
          </button>
        )}
        {traceOpen && toolTrace.map((trace, index) => (
          <div className={`trace-row ${trace.state}`} key={`${trace.name}-${index}`}>
            <span className="trace-indicator" />
            <div><strong>{TOOL_LABELS[trace.name] ?? trace.name}</strong><small>{trace.name}</small></div>
            <span>{trace.state === 'running' ? 'Running' : trace.state === 'error' ? 'Error' : 'Done'}</span>
          </div>
        ))}

        {confirmation && (
          <div className={highValue ? 'confirmation-card high-value' : 'confirmation-card'}>
            {preview ? (
              <OrderPreviewCard preview={preview} />
            ) : (
              <p className="preview-warning">
                The order preview is unavailable. Ask Genie to prepare a fresh preview before confirming.
              </p>
            )}
            {highValue && awaitingHighValueAcknowledgement && <strong>Additional approval required</strong>}
            <p>{confirmation.message}</p>
            <div className="confirmation-actions">
              <button
                type="button"
                className="primary-button"
                disabled={streaming || !preview}
                onClick={() => void sendMessage(
                  awaitingHighValueAcknowledgement ? 'Confirm high-value approval' : 'Confirm',
                )}
              >
                {awaitingHighValueAcknowledgement
                  ? 'Acknowledge ₹2,000+'
                  : 'Confirm and place order'}
              </button>
              <button type="button" className="secondary-button" disabled={streaming} onClick={() => void sendMessage('No, do not place it')}>Cancel</button>
            </div>
          </div>
        )}

        {error && (
          <div className="network-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={clearError}>Dismiss</button>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form className="composer" onSubmit={send}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Ask Genie what you want to eat…"
          aria-label="Message Genie"
          disabled={streaming}
        />
        {streaming ? (
          <button type="button" className="composer-action stop" aria-label="Stop response" onClick={cancelStream}><Square size={16} /></button>
        ) : (
          <button type="submit" className="composer-action" aria-label="Send message" disabled={!draft.trim()}><Send size={18} /></button>
        )}
      </form>
    </main>
  );
}
