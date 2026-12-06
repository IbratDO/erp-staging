/**
 * An order's deposit paid by perechisleniye, as the Buyurtmalar form asks for it.
 *
 * The owner's ask, 2026-11-28, then the spec *ERP_Perechisleniye_Avansi* (2026-12-06): the wire
 * has **its own box** beside the cash ones, "Keyin to'lanadi" by default, and a "Pul tushgan"
 * button under it that opens a short confirmation (amount, account, value date, bank document).
 * The confirmed receipt travels with the order and is booked in the same request.
 *
 * **The rules themselves are the server's** and are tested there, through the endpoints, in
 * `test_order_advance_bank.py` and `test_order_advance_transfer.py`. This module covers the half
 * that lives only on the screen: that the controls exist and that the server is told the same
 * thing the person saw.
 *
 * Read from the source rather than rendered. `Orders.js` needs a great deal of context to mount
 * and the questions here are about wiring, not behaviour.
 */
import fs from 'fs';
import path from 'path';

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const orders = () => read('pages/Orders.js');
const locale = (lang) => JSON.parse(read(`locales/${lang}/orders.json`));

const LANGS = ['uz', 'ru', 'en'];

describe('the deposit controls', () => {
  test('the cash boxes are paid in cash or by card only', () => {
    // A wire is not a way of paying the cash boxes any more; it has its own box.
    const src = orders();
    expect(src).toContain('<option value="cash">');
    expect(src).toContain('<option value="card">');
    expect(src).not.toContain('<option value="transfer"');
  });

  test('the wire has its own whole-som box', () => {
    const src = orders();
    expect(src).toContain("t('batch.advanceBankLabel'");
    expect(src).toMatch(/value=\{batchShared\.advance_bank_uzs\}/);
  });

  test('the two arrival options are a switch on its own line', () => {
    const src = orders();
    expect(src).toContain('className="orders-bank-switch"');
    expect(src).toContain('role="radiogroup"');
    // Choosing "Keyin to'lanadi" drops a confirmation already made.
    expect(src).toMatch(/is-expected'\}`\}\n\s+onClick=\{\(\) => setBatchShared\(\{ \.\.\.batchShared, bank_receipt: null \}\)\}/);
    const css = read('pages/TablePage.css');
    expect(css).toMatch(/\.orders-bank-status \{\n {2}grid-column: 1 \/ -1;/);
  });

  test('"Pul tushgan" opens the confirmation; a changed figure needs a new one', () => {
    const src = orders();
    expect(src).toContain('<BankReceiptConfirmModal');
    expect(src).toContain('setBankReceiptOpen(true)');
    // Typing a new amount clears an earlier confirmation, which was for a different figure.
    expect(src).toMatch(/advance_bank_uzs: e\.target\.value,\n\s+\/\/[^\n]*\n\s+bank_receipt: null,/);
  });
});

describe('what the server is told', () => {
  test('each line carries its share of the wire, split like the cash som', () => {
    const src = orders();
    expect(src).toContain("allocateOrderAdvance(withProduct, { usd: 0, uzs: batchShared.advance_bank_uzs })");
    expect(src).toContain('advance_bank_uzs: bankShares[idx]?.uzs || 0,');
  });

  test('the wire is expected unless the confirmation travels with the order', () => {
    const src = orders();
    expect(src).toContain('is_received: false,');
    expect(src).toContain('{ bank_receipt: batchShared.bank_receipt }');
  });

  test('a possible repeat is asked about once, and resent only on a yes', () => {
    const src = orders();
    expect(src).toContain("d?.code === 'possible_duplicate' && body.bank_receipt");
    expect(src).toContain('confirm_duplicate: true');
  });

  test('a new order does not inherit the last one deposit', () => {
    const src = orders();
    const reset = src.slice(src.indexOf('setBatchShared({\n        order_type: canManageStockOrders'));
    expect(reset).toContain("advance_payment_type: 'cash',");
    expect(reset).toContain("advance_bank_uzs: '',");
    expect(reset).toContain('bank_receipt: null,');
  });
});

describe('the orders table', () => {
  test('the wired part is shown apart, and what is expected is said in words', () => {
    const src = orders();
    expect(src).toContain("t('table.advanceBank'");
    expect(src).toContain("t('table.advanceBankExpected'");
  });

  test('receiving is offered only to whoever may record a receipt, once per order', () => {
    const src = orders();
    expect(src).toContain("hasPermission('transfer.record_payment')");
    expect(src).toContain('confirm_advance_received/');
    // One receipt reaches the whole order; the server splits it.
    expect(src).toContain('receiveAdvances(awaiting.slice(0, 1))');
  });
});

describe('the strings', () => {
  const KEYS = [
    ['batch', 'advanceMethod'],
    ['batch', 'advanceCash'],
    ['batch', 'advanceCard'],
    ['batch', 'advanceBankLabel'],
    ['batch', 'advanceBankShare'],
    ['batch', 'advanceBankArrived'],
    ['batch', 'advanceBankChange'],
    ['batch', 'advanceBankUndo'],
    ['batch', 'advanceBankDuplicate'],
    ['batch', 'advanceArrived'],
    ['batch', 'advanceExpected'],
    ['batch', 'advanceExpectedHint'],
    ['table', 'advanceBank'],
    ['table', 'advanceBankExpected'],
    ['table', 'advanceReceive'],
    ['notifications', 'advanceReceived'],
    ['notifications', 'advanceReceiveError'],
  ];

  test.each(LANGS)('%s carries every string', (lang) => {
    const d = locale(lang);
    for (const [section, key] of KEYS) {
      expect(typeof d[section]?.[key]).toBe('string');
      expect(d[section][key].length).toBeGreaterThan(0);
    }
  });

  test.each(LANGS)('%s tells the two arrival options apart', (lang) => {
    const b = locale(lang).batch;
    expect(b.advanceArrived).not.toBe(b.advanceExpected);
  });
});
