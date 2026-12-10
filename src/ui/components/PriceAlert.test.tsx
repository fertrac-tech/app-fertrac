import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { makeProduct } from '@/domain/testing';
import { GrossPrice, PriceAlertDialog } from './PriceAlert';

const plain = { code: 'CONSULTAR', description: 'Precio sujeto a cotización', requiresAuthorization: false };
const auth = { code: 'GERENCIA', description: 'Requiere visto bueno', requiresAuthorization: true };

describe('GrossPrice', () => {
  it('muestra el precio formateado cuando K es número', () => {
    render(<GrossPrice product={makeProduct({ ref: 'A', prices: { gross: 412000, net5: null, net8: null, promo: null } })} />);
    expect(screen.getByText('$ 412.000')).toBeInTheDocument();
  });

  it('muestra ALERTA en lugar del precio cuando K no es número', () => {
    render(<GrossPrice product={makeProduct({ ref: 'A', priceAlert: auth })} />);
    expect(screen.getByRole('img', { name: 'Alerta de precio: requiere autorización' })).toHaveTextContent('ALERTA');
  });
});

describe('PriceAlertDialog', () => {
  it('sin autorización: diálogo con la descripción de CONDICIONES', async () => {
    const onClose = vi.fn();
    render(<PriceAlertDialog product={makeProduct({ ref: 'REF-1', name: 'Compresor' })} alert={plain} onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Precio con condición' });
    expect(dialog).toHaveTextContent('Precio sujeto a cotización');
    expect(dialog).toHaveTextContent('REF-1 · Compresor');
    expect(screen.getByRole('button', { name: 'Entendido' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Entendido' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('con AUTORIZACION = SI: alertdialog llamativo; Escape cierra', async () => {
    const onClose = vi.fn();
    render(<PriceAlertDialog product={makeProduct({ ref: 'REF-2' })} alert={auth} onClose={onClose} />);
    expect(screen.getByRole('alertdialog', { name: 'REQUIERE AUTORIZACIÓN' })).toHaveTextContent('Requiere visto bueno');
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('código sin descripción en la hoja', () => {
    render(<PriceAlertDialog product={makeProduct({ ref: 'REF-3' })} alert={{ code: 'XYZ', description: null, requiresAuthorization: false }} onClose={() => {}} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('Sin descripción en la hoja CONDICIONES.');
  });
});
