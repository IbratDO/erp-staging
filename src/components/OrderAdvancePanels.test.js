/**
 * An order's perechisleniye advance on Billing and Kreditorlik (spec 2026-12-06), through what a
 * person presses. The server owns every figure and every rule; these pin that the page sends what
 * it was opened against, keeps one key per opening (so a retry is the same act), and offers each
 * button only where it applies.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import api from '../utils/api';
import { BankAdvanceRefundModal, OrderAdvanceIncoming, OrderAdvanceRefunds } from './OrderAdvancePanels';

jest.mock('../utils/api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('react-i18next', () => {
  const t = (key) => key;
  return {
    useTranslation: () => ({ t, i18n: { language: 'uz' } }),
    initReactI18next: { type: '3rdParty', init: () => {} },
  };
});
jest.mock('../hooks/useAppTranslation', () => ({
  __esModule: true,
  default: () => ({ t: (key) => key }),
}));

const EXPECTED_ROW = {
  key: 'og4', anchor: 11, order_group: 4, order_ids: [11, 12], ids_label: '#11–12',
  created_at: '2026-12-06T09:00:00Z', customer_name: 'ABC', status: 'expected',
  promised: '300000', received: '0', expected: '300000', closed: '0', applied: '0',
  refund_open: '0', refunded: '0', free: '0',
  lines: [
    { order: 11, order_status: 'received', expected: '180000' },
    { order: 12, order_status: 'received', expected: '120000' },
  ],
};
const REFUND_ROW = {
  id: 7, order: 12, customer_name: 'ABC', mode: 'later', status: 'open',
  amount: '120000', cancelled: '0', paid: '0', open: '120000', payments: [],
};

let container;
let root;
beforeAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = false; });
beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const buttons = (text) => [...document.querySelectorAll('button')].filter((b) => b.textContent === text);
const click = (el) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const notify = jest.fn();

it('records one receipt for the order, sending what the form was opened against', async () => {
  api.get.mockResolvedValue({ data: [EXPECTED_ROW] });
  api.post.mockRejectedValueOnce({ response: { data: { error: 'net' } } });
  api.post.mockResolvedValue({ data: { message: 'ok' } });
  await act(async () => { root.render(<OrderAdvanceIncoming canRecord canFix notify={notify} />); });
  await settle();
  expect(container.textContent).toContain('#11–12');
  await click(buttons('orderAdvance.actReceive')[0]);
  await click(buttons('transfers.actSave')[0]);
  await click(buttons('transfers.actSave')[0]);
  const calls = api.post.mock.calls.filter(([url]) => url === '/order-advances/record_receipt/');
  expect(calls).toHaveLength(2);
  expect(calls[0][1]).toMatchObject({
    order: 11, amount: '300000', expected_remaining: '300000', account: 'uzs_transfer',
  });
  // A retry after a failed press is the same receipt.
  expect(calls[1][1].idempotency_key).toBe(calls[0][1].idempotency_key);
});

it('offers no receipt button to somebody who cannot record one', async () => {
  api.get.mockResolvedValue({ data: [EXPECTED_ROW] });
  await act(async () => { root.render(<OrderAdvanceIncoming canRecord={false} canFix={false} notify={notify} />); });
  await settle();
  expect(buttons('orderAdvance.actReceive')).toHaveLength(0);
  expect(buttons('transfers.actHistory')).toHaveLength(1);
});

it('the accountant confirms a wire against the open refund', async () => {
  api.get.mockResolvedValue({ data: [REFUND_ROW] });
  api.post.mockResolvedValue({ data: { message: 'ok' } });
  await act(async () => { root.render(<OrderAdvanceRefunds canRecord canFix notify={notify} />); });
  await settle();
  await click(buttons('orderAdvance.actWired')[0]);
  await click(buttons('orderAdvance.actConfirmWired')[0]);
  const [url, body] = api.post.mock.calls[0];
  expect(url).toBe('/order-advances/pay_refund/');
  expect(body).toMatchObject({ refund: 7, amount: '120000', expected_open: '120000' });
  expect(body.idempotency_key).toBeTruthy();
});

it('the Kreditorlik window sends "later" by default and "now" with the bank line', async () => {
  api.get.mockResolvedValue({
    data: {
      order: 12, customer_name: 'ABC', received: '120000', applied: '0', refund_open: '0',
      refunded: '0', free: '120000', refunds: [],
    },
  });
  api.post.mockResolvedValue({ data: { message: 'ok' } });
  const onDone = jest.fn();
  await act(async () => { root.render(<BankAdvanceRefundModal orderId={12} onClose={() => {}} onDone={onDone} />); });
  await settle();
  await click(buttons('orderAdvance.actRefundLater')[0]);
  expect(api.post.mock.calls[0][1]).toMatchObject({
    order: 12, amount: '120000', mode: 'later', expected_free: '120000',
  });
  expect(api.post.mock.calls[0][1].value_date).toBeUndefined();

  const now = document.querySelector('input[name="refund-mode"][value="now"]');
  await act(async () => { now.click(); });
  await click(buttons('orderAdvance.actRefundNow')[0]);
  expect(api.post.mock.calls[1][1]).toMatchObject({ mode: 'now', account: 'uzs_transfer' });
  expect(api.post.mock.calls[1][1].value_date).toBeTruthy();
  expect(onDone).toHaveBeenCalled();
});

it('a failed load says so inside the card, not on the page banner, and can be retried', async () => {
  // Staging 2026-12-06: a 404 here painted "Ma'lumotni yuklab bo'lmadi" across the whole Billing page.
  api.get.mockRejectedValueOnce({ response: { status: 404, data: { detail: 'Not found.' } } });
  api.get.mockResolvedValue({ data: [EXPECTED_ROW] });
  const pageBanner = jest.fn();
  await act(async () => { root.render(<OrderAdvanceIncoming canRecord canFix notify={pageBanner} />); });
  await settle();
  expect(container.querySelector('[role="alert"]').textContent).toContain('orderAdvance.errLoadIncoming');
  expect(pageBanner).not.toHaveBeenCalled();
  await click(buttons('orderAdvance.actRetry')[0]);
  await settle();
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain('#11–12');
});
