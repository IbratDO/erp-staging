/**
 * The whole price on credit, nothing paid (owner, 2026-12-13).
 *
 * The Nasiya box lived only inside the shortfall panel, and that panel appears only once some
 * money is typed and falls short. A cleared box (or 0) hid it, so a cashier selling 1 350 000
 * so'm wholly on credit had to type 1, tick Nasiya, then clear the box again.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ShortfallClassificationFields from './ShortfallClassificationFields';
import {
  computePaymentDifferenceMeta,
  creditOnlyVisible,
  emptyPaymentFormState,
  shortfallOptionsVisible,
} from '../utils/saleCompletePayHelpers';

jest.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));

const RATE = 12000;
const sale = {
  id: 1,
  quantity: 1,
  selling_price: 1350000,
  total_amount: 1350000,
  sale_currency: 'UZS',
  sale_type: 'bought_from_shop',
  customer: 5,
};
const form = (over) => ({ ...emptyPaymentFormState(), ...over });
const meta = (f) => computePaymentDifferenceMeta(sale, f, RATE);
const t = (key, opts) => (opts?.amount ? `${key} ${opts.amount}` : key);

describe('when Nasiya is offered on its own', () => {
  test.each([
    ['an empty box', {}],
    ['a box at 0', { uzs: '0' }],
  ])('%s, with credit allowed', (_, over) => {
    const f = form(over);
    expect(shortfallOptionsVisible(meta(f), f)).toBe(false);
    expect(creditOnlyVisible(meta(f), f, true)).toBe(true);
  });

  test('not when the role or the shop does not allow credit', () => {
    const f = form();
    expect(creditOnlyVisible(meta(f), f, false)).toBe(false);
  });

  test('not under Bepul', () => {
    const f = form({ apply_giveaway: true });
    expect(creditOnlyVisible(meta(f), f, true)).toBe(false);
  });

  test('not when some money was typed: the full panel shows instead', () => {
    const f = form({ uzs: '1000000' });
    expect(shortfallOptionsVisible(meta(f), f)).toBe(true);
    expect(creditOnlyVisible(meta(f), f, true)).toBe(false);
  });

  test('once ticked, the full panel takes over and the debt is the whole price', () => {
    const f = form({ apply_credit: true, credit_due_date: '2026-12-31' });
    const m = meta(f);
    expect(shortfallOptionsVisible(m, f)).toBe(true);
    expect(creditOnlyVisible(m, f, true)).toBe(false);
    expect(m.creditAmount).toBe(1350000);
    expect(m.differenceNeedsClassification).toBe(false);
  });
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let container;
let root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const render = (el) => act(() => { root.render(el); });
const shown = (text) => container.textContent.includes(text);

describe('the credit-only panel', () => {
  test('shows the Nasiya box and nothing else', () => {
    const f = form();
    render(
      <ShortfallClassificationFields
        form={f}
        setForm={() => {}}
        meta={meta(f)}
        t={t}
        allowCredit
        creditOnly
      />,
    );
    expect(shown('completePay.creditOption')).toBe(true);
    expect(shown('completePay.nothingPaidCreditHint')).toBe(true);
    expect(shown('completePay.discountOption')).toBe(false);
    expect(shown('completePay.conversionDifferenceOption')).toBe(false);
  });

  test('the full panel is unchanged', () => {
    const f = form({ uzs: '1000000' });
    render(
      <ShortfallClassificationFields form={f} setForm={() => {}} meta={meta(f)} t={t} allowCredit />,
    );
    expect(shown('completePay.creditOption')).toBe(true);
    expect(shown('completePay.discountOption')).toBe(true);
    expect(shown('completePay.conversionDifferenceOption')).toBe(true);
    expect(shown('completePay.nothingPaidCreditHint')).toBe(false);
  });
});
