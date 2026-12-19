'use client';
import { useEffect, useRef, useState } from 'react';

type Props = {
  prices: Record<string, number>; // kobo per 1000, markup included
  limits: Record<string, [number, number]>;
  balance: number; // kobo
};

const money = (kobo: number) =>
  new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(kobo / 100);

export default function PriceBox({ prices, limits, balance }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<{ kind: string; text: string; total?: number }>({
    kind: 'idle',
    text: 'Choose a service and enter a quantity to see the price.',
  });

  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const update = () => {
      const data = new FormData(form);
      const id = String(data.get('service') ?? '');
      const qty = Number(data.get('quantity'));
      if (!id || !qty) {
        setView({ kind: 'idle', text: 'Choose a service and enter a quantity to see the price.' });
        return;
      }
      const [min, max] = limits[id] ?? [0, 0];
      if (qty < min || qty > max) {
        setView({ kind: 'range', text: `Quantity for this service must be between ${min.toLocaleString()} and ${max.toLocaleString()}.` });
        return;
      }
      const total = Math.ceil((prices[id] * qty) / 1000);
      setView({ kind: total > balance ? 'short' : 'ok', text: '', total });
    };
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    update();
    return () => {
      form.removeEventListener('input', update);
      form.removeEventListener('change', update);
    };
  }, [prices, limits, balance]);

  return (
    <div ref={ref} className="total" aria-live="polite">
      {view.total === undefined ? (
        <span className="muted small" style={view.kind === 'range' ? { color: 'var(--gold)' } : undefined}>{view.text}</span>
      ) : (
        <>
          <span className="muted small">You will pay</span>
          <b>{money(view.total)}</b>
          {view.kind === 'short' ? (
            <span className="small" style={{ color: 'var(--coral)' }}>
              Your wallet is short by {money(view.total - balance)}. Add money first.
            </span>
          ) : (
            <span className="muted small">Wallet after this order: {money(balance - view.total)}</span>
          )}
        </>
      )}
    </div>
  );
}
