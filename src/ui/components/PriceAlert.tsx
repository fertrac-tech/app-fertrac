import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { PriceAlert } from '@/domain/priceAlert';
import type { Product } from '@/domain/product';
import { formatPrice } from '@/domain/text';
import './PriceAlert.css';

function WarningGlyph({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3 2 21h20L12 3z" />
      <path d="M12 10v4" />
      <path d="M12 18h.01" />
    </svg>
  );
}

function LockGlyph({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

/** Pastilla roja "ALERTA" que reemplaza el precio bruto cuando K no es un número. */
export function PriceAlertPill({ alert, large = false }: { alert: PriceAlert; large?: boolean }) {
  const label = alert.requiresAuthorization ? 'Alerta de precio: requiere autorización' : 'Alerta de precio';
  return (
    <span className={`price-alert${large ? ' price-alert--large' : ''}`} role="img" aria-label={label} title={alert.description ?? alert.code}>
      <WarningGlyph size={large ? 16 : 13} />
      ALERTA
    </span>
  );
}

/** Precio bruto para listas y detalle: "$ 412.000" o la pastilla ALERTA. */
export function GrossPrice({ product, large = false }: { product: Product; large?: boolean }) {
  return product.priceAlert ? <PriceAlertPill alert={product.priceAlert} large={large} /> : <>{formatPrice(product.prices.gross)}</>;
}

/**
 * Pop-up de la alerta (opción A del lienzo de prototipos): diálogo centrado.
 * Con AUTORIZACION = SI usa una franja roja con candado y rol `alertdialog`.
 */
export function PriceAlertDialog({ product, alert, onClose }: { product: Product; alert: PriceAlert; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [onClose]);

  const auth = alert.requiresAuthorization;
  const titleId = 'price-alert-title';
  const subtitle = [product.ref, product.name].filter(Boolean).join(' · ');
  const condition = (
    <div className="palert__condition">
      <span className="palert__code">Condición · {alert.code}</span>
      <span className="palert__desc">{alert.description ?? 'Sin descripción en la hoja CONDICIONES.'}</span>
    </div>
  );

  return createPortal(
    <div className={`palert-backdrop${auth ? ' palert-backdrop--auth' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className={`palert${auth ? ' palert--auth' : ''}`}
        role={auth ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={titleId}
      >
        {auth ? (
          <>
            <div className="palert__band">
              <span className="palert__badge palert__badge--pulse">
                <LockGlyph size={30} />
              </span>
              <h2 id={titleId} className="palert__title">REQUIERE AUTORIZACIÓN</h2>
              <span className="palert__sub">{subtitle}</span>
            </div>
            <div className="palert__body">
              {condition}
              <p className="palert__warn">Antes de ofrecer este producto, solicita la autorización correspondiente.</p>
              <button type="button" className="palert__btn" onClick={onClose}>
                Entendido, pediré autorización
              </button>
            </div>
          </>
        ) : (
          <div className="palert__body">
            <span className="palert__badge">
              <WarningGlyph size={30} />
            </span>
            <div className="palert__head">
              <h2 id={titleId} className="palert__title">Precio con condición</h2>
              <span className="palert__sub">{subtitle}</span>
            </div>
            {condition}
            <button type="button" className="palert__btn" onClick={onClose}>
              Entendido
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
