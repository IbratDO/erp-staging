/**
 * Billing grouped by sale (owner's specification, 2026-12-03), through the page a person uses.
 *
 * The server owns the split and the money; these pin what the page must get right on its own:
 * a basket is one row that opens to its items, a one-item sale stays a plain row, the whole-sale
 * form shows the server's split and sends **one key per opening** (so a retried press is the same
 * receipt), and only a whole-sale receipt offers cancellation -- never one item's slice of it.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import TransferPayments from './TransferPayments';
import api from '../utils/api';
import { usePermissions } from '../hooks/usePermissions';

jest.mock('../utils/api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('../hooks/usePermissions', () => ({ usePermissions: jest.fn() }));
jest.mock('react-i18next', () => {
  const t = (key) => key;
  const i18n = { language: 'uz' };
  return {
    useTranslation: () => ({ t, i18n }),
    initReactI18next: { type: '3rdParty', init: () => {} },
  };
});

const line = (id, sale, remaining, extra = {}) => ({
  id, sale, sale_date: '2026-12-01T10:00:00Z', product_name: `Item ${sale}`,
  customer_name: 'ABC MChJ', payment_reference: `Sotuv ID ${sale}`,
  principal_amount: String(remaining), received_amount: '0', waived_amount: '0',
  remaining_amount: String(remaining), status: 'unpaid', payment_count: 0, ...extra,
});

const BASKET = {
  key: 'g9', sale_group: 9, sale_ids: [701, 702, 703], ids_label: '#701–703',
  sale_date: '2026-12-01T10:00:00Z', customer_name: 'ABC MChJ', item_count: 3,
  expected_amount: '1000000', received_amount: '0', waived_amount: '0',
  remaining_amount: '1000000', status: 'unpaid',
  lines: [line(1, 701, 300000), line(2, 702, 500000), line(3, 703, 200000)],
};
const SINGLE = {
  key: 't7', sale_group: null, sale_ids: [800], ids_label: '#800',
  sale_date: '2026-12-01T10:00:00Z', customer_name: 'Solo', item_count: 1,
  expected_amount: '50000', received_amount: '0', waived_amount: '0',
  remaining_amount: '50000', status: 'unpaid', lines: [line(7, 800, 50000)],
};

let container;
let root;

beforeAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = false; });

beforeEach(() => {
  usePermissions.mockReturnValue({ hasPermission: () => true });
  api.get.mockReset();
  api.post.mockReset();
  api.get.mockImplementation((url) => {
    if (url === '/transfer-sales/groups/') return Promise.resolve({ data: [BASKET, SINGLE] });
    if (url === '/transfer-sales/group_history/') {
      return Promise.resolve({
        data: {
          receipts: [
            {
              kind: 'sale', id: 41, value_date: '2026-12-02', created_at: '2026-12-02T09:00:00Z',
              amount: '600000', bank_document_no: 'BD-1', created_by: 'acc', notes: '',
              is_correction: false, reverses: null, reversed_by: null,
              allocations: [
                { transfer_sale: 1, sale: 701, amount: '300000' },
                { transfer_sale: 2, sale: 702, amount: '300000' },
              ],
            },
            {
              kind: 'item', id: 5, value_date: '2026-12-02', created_at: '2026-12-02T10:00:00Z',
              amount: '100000', bank_document_no: '', created_by: 'acc', notes: '',
              is_correction: false, reverses: null, reversed_by: null,
              allocations: [{ transfer_sale: 3, sale: 703, amount: '100000' }],
            },
          ],
        },
      });
    }
    return Promise.resolve({ data: [] });
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const settle = (ms = 0) => act(() => new Promise((r) => setTimeout(r, ms)));

async function mount() {
  await act(async () => { root.render(<TransferPayments />); });
  await settle(400);   // the filters' debounce, then the load
}

const buttons = (text) => [...container.querySelectorAll('button')].filter((b) => b.textContent === text);
const click = (el) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

it('a basket is one row that opens to its items, and a one-item sale stays plain', async () => {
  await mount();
  expect(container.textContent).toContain('#701–703');
  expect(container.textContent).not.toContain('↳ #702');
  expect(container.textContent).toContain('#800');
  // Only the basket has the open button.
  expect(container.querySelectorAll('.transfer-expand')).toHaveLength(1);
  await click(container.querySelector('.transfer-expand'));
  ['↳ #701', '↳ #702', '↳ #703'].forEach((label) => expect(container.textContent).toContain(label));
  // Each item keeps its own receipt button: individual closing is preserved (spec §2).
  expect(buttons('transfers.actRecord').length).toBe(4);
});

it("the whole-sale form shows the server's split and keeps one key across a retry", async () => {
  api.post.mockImplementation((url) => {
    if (url === '/transfer-sales/group_preview/') {
      return Promise.resolve({
        data: {
          allocations: [
            { transfer_sale: 1, sale: 701, remaining_before: '300000', amount: '300000', remaining_after: '0' },
            { transfer_sale: 2, sale: 702, remaining_before: '500000', amount: '500000', remaining_after: '0' },
            { transfer_sale: 3, sale: 703, remaining_before: '200000', amount: '200000', remaining_after: '0' },
          ],
        },
      });
    }
    return Promise.reject({ response: { data: { error: 'network' } } });
  });
  await mount();
  await click(buttons('transfers.actRecordSale')[0]);
  await settle(400);
  const preview = api.post.mock.calls.find(([url]) => url === '/transfer-sales/group_preview/');
  expect(preview[1]).toEqual({ sale_group: 9, amount: '1000000' });
  expect(container.querySelectorAll('[data-testid="sale-split"] tbody tr')).toHaveLength(3);

  await click(buttons('transfers.actSave')[0]);
  await click(buttons('transfers.actSave')[0]);
  const presses = api.post.mock.calls.filter(([url]) => url === '/transfer-sales/record_group_payment/');
  expect(presses).toHaveLength(2);
  expect(presses[0][1]).toMatchObject({
    sale_group: 9, amount: '1000000', expected_remaining: '1000000',
  });
  expect(presses[0][1].idempotency_key).toBeTruthy();
  expect(presses[1][1].idempotency_key).toBe(presses[0][1].idempotency_key);
});

it('only a whole-sale receipt offers cancellation in the sale history', async () => {
  await mount();
  const saleRow = container.querySelector('.transfer-row--group');
  const history = [...saleRow.querySelectorAll('button')].find((b) => b.textContent === 'transfers.actHistory');
  await click(history);
  await settle();
  const rows = container.querySelectorAll('[data-testid="sale-history"] tbody tr');
  expect(rows).toHaveLength(2);
  expect(buttons('transfers.actCancelReceipt')).toHaveLength(1);
  expect(rows[0].textContent).toContain('transfers.kindSale');
  expect(rows[0].textContent).toContain('#701: 300');
});

it('a possible repeat is asked about, and only a yes sends it again (UAT 2026-12-05)', async () => {
  const dup = {
    response: {
      status: 409,
      data: {
        code: 'possible_duplicate', error: 'x',
        duplicate_of: { kind: 'sale', id: 16, value_date: '2026-12-04', amount: '101', bank_document_no: '', created_by: 'acc' },
      },
    },
  };
  api.post.mockImplementation((url, body) => {
    if (url === '/transfer-sales/group_preview/') return Promise.resolve({ data: { allocations: [] } });
    if (url === '/transfer-sales/record_group_payment/' && !body.confirm_duplicate) return Promise.reject(dup);
    return Promise.resolve({ data: { message: 'ok' } });
  });
  const confirm = jest.spyOn(window, 'confirm');
  await mount();

  confirm.mockReturnValueOnce(false);
  await click(buttons('transfers.actRecordSale')[0]);
  await click(buttons('transfers.actSave')[0]);
  let presses = api.post.mock.calls.filter(([url]) => url === '/transfer-sales/record_group_payment/');
  expect(presses).toHaveLength(1);
  expect(confirm).toHaveBeenLastCalledWith('transfers.dupConfirm');

  confirm.mockReturnValueOnce(true);
  await click(buttons('transfers.actSave')[0]);
  presses = api.post.mock.calls.filter(([url]) => url === '/transfer-sales/record_group_payment/');
  expect(presses).toHaveLength(3);
  expect(presses[2][1].confirm_duplicate).toBe(true);
  confirm.mockRestore();
});

it('the same receipt again is refused with the earlier entry named, and not resent', async () => {
  api.post.mockImplementation((url) => {
    if (url === '/transfer-sales/group_preview/') return Promise.resolve({ data: { allocations: [] } });
    return Promise.reject({
      response: { status: 409, data: { code: 'duplicate_receipt', error: 'x', duplicate_of: { id: 16 } } },
    });
  });
  const confirm = jest.spyOn(window, 'confirm');
  await mount();
  await click(buttons('transfers.actRecordSale')[0]);
  await click(buttons('transfers.actSave')[0]);
  expect(confirm).not.toHaveBeenCalled();
  expect(container.textContent).toContain('transfers.dupRefused');
  expect(api.post.mock.calls.filter(([url]) => url === '/transfer-sales/record_group_payment/')).toHaveLength(1);
  confirm.mockRestore();
});
