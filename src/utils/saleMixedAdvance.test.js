/**
 * A dollar cash advance beside a som bank advance, on one order.
 *
 * Order #548 / sale #715 (staging, 2026-12-09): $10.25 cash advance and a confirmed 150 000 som
 * bank advance against a $100 sale. The server stores that as a MIXED advance -- the dollars in
 * `advance_payment_received`, the som in `advance_payment_received_uzs`. The till read only the
 * first column, asked the cashier for $89.75, and called the correct $77.34 a $12.41 shortfall.
 */
import {
  ADVANCE_MIXED,
  advanceAmountInSaleCurrency,
  buildPaymentFormDataFromSale,
  computeAdvanceRemainingDue,
  computePaymentShortfallMeta,
  formatSaleAdvance,
  getAdvanceCurrency,
  saleAdvanceLegs,
  saleHasOrderAdvance,
  validateAdvanceCompletionPayment,
} from './saleCompletePayHelpers';

const RATE = 12084.47;

const sale715 = {
  id: 715,
  order: 548,
  sale_type: 'from_order',
  quantity: 1,
  selling_price: 100,
  total_amount: 100,
  sale_currency: 'USD',
  advance_payment_received: '10.25',
  advance_payment_received_uzs: '150000.00',
  advance_payment_currency: 'MIXED',
  advance_bank_applied_uzs: '150000.00',
};

describe('sale #715: $10.25 cash + 150 000 som bank advance on a $100 sale', () => {
  test('both parts are read', () => {
    expect(getAdvanceCurrency(sale715)).toBe(ADVANCE_MIXED);
    expect(saleAdvanceLegs(sale715)).toEqual({ usd: 10.25, uzs: 150000 });
  });

  test('the advance is worth $22.66 at the shown rate', () => {
    expect(advanceAmountInSaleCurrency(sale715, RATE)).toBeCloseTo(22.66, 2);
  });

  test('the remaining due is $77.34, not $89.75', () => {
    expect(computeAdvanceRemainingDue(sale715, null, RATE)).toBeCloseTo(77.34, 2);
  });

  test('the form pre-fills $77.34', () => {
    const fd = buildPaymentFormDataFromSale(sale715, RATE);
    expect(fd.usd).toBe('77.34');
    expect(fd.uzs).toBe('');
  });

  test('the cashier sees both parts of the advance', () => {
    const shown = buildPaymentFormDataFromSale(sale715, RATE).prepayment_display;
    expect(shown).toContain('10.25');
    expect(shown).toMatch(/150[\s ,]?000/);
    expect(shown).toContain('UZS');
    expect(formatSaleAdvance(sale715)).toBe(shown);
  });

  test('$77.34 is no shortfall', () => {
    const fd = { ...buildPaymentFormDataFromSale(sale715, RATE), usd: '77.34' };
    const meta = computePaymentShortfallMeta(sale715, fd, RATE);
    expect(meta.needs).toBe(false);
  });

  test('$77.34 passes the advance cap, and $89.75 does not', () => {
    expect(validateAdvanceCompletionPayment(sale715, '', '77.34', null, RATE).ok).toBe(true);
    expect(validateAdvanceCompletionPayment(sale715, '', '89.75', null, RATE).ok).toBe(false);
  });

  test('with no rate yet the due is unknown rather than guessed', () => {
    expect(computeAdvanceRemainingDue(sale715, null, null)).toBeNull();
    expect(buildPaymentFormDataFromSale(sale715, null).usd).toBe('');
  });
});

describe('the other shapes of a mixed advance', () => {
  test('a som-priced sale converts the dollar part', () => {
    const sale = { ...sale715, sale_currency: 'UZS', selling_price: 1200000, total_amount: 1200000 };
    // 150 000 + round(10.25 x 12 084.47) = 150 000 + 123 866
    expect(computeAdvanceRemainingDue(sale, null, RATE)).toBe(1200000 - 273866);
  });

  test('a mixed advance whose dollar part is used up still counts its som', () => {
    // Another sale of the same order took the dollars; this one got only som.
    const sale = { ...sale715, advance_payment_received: '0.00' };
    expect(saleHasOrderAdvance(sale)).toBe(true);
    expect(computeAdvanceRemainingDue(sale, null, RATE)).toBeCloseTo(100 - 12.41, 2);
    expect(buildPaymentFormDataFromSale(sale, RATE).prepayment_display).not.toContain('$');
  });

  test('a group sums each line\'s two parts', () => {
    const other = { ...sale715, id: 716, advance_payment_received_uzs: '0', advance_payment_received: '5' };
    const group = { ...sale715, isSaleGroup: true, groupSales: [sale715, other], total_amount: 200 };
    expect(computeAdvanceRemainingDue(group, null, RATE)).toBeCloseTo(200 - 22.66 - 5, 2);
  });
});

describe('single-currency advances read as before', () => {
  test('a som advance on a dollar sale', () => {
    const sale = { ...sale715, advance_payment_received: '150000', advance_payment_received_uzs: '0',
      advance_payment_currency: 'UZS' };
    expect(computeAdvanceRemainingDue(sale, null, RATE)).toBeCloseTo(100 - 12.41, 2);
  });

  test('a dollar advance on a dollar sale', () => {
    const sale = { ...sale715, advance_payment_received_uzs: '0', advance_payment_currency: 'USD' };
    expect(computeAdvanceRemainingDue(sale, null, null)).toBeCloseTo(89.75, 2);
    expect(formatSaleAdvance(sale)).toBe('$10.25');
  });

  test('no advance', () => {
    const sale = { ...sale715, advance_payment_received: '0', advance_payment_received_uzs: '0',
      advance_payment_currency: 'USD' };
    expect(saleHasOrderAdvance(sale)).toBe(false);
    expect(buildPaymentFormDataFromSale(sale, RATE).prepayment_display).toBe('');
  });
});
