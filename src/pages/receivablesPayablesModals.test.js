/**
 * A window opened from one tab must be drawn on that tab.
 *
 * Staging UAT 2026-12-06: Kreditorlik's "Perechisleniyeni qaytarish" did nothing. Its window
 * was drawn inside the Debitorlik block (`activeTab === 'receivables' && ...`), so pressing the
 * button set the order and nothing appeared. The stock-purchase window beside it had the same
 * fault. Read from the source: the page needs a great deal of context to mount, and the question
 * is only where each window sits.
 */
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, 'ReceivablesPayables.js'), 'utf8').replace(/\r\n/g, '\n');

/** [start, end) of the JSX block `{activeTab === '<tab>' && (` ... its matching `)}`. */
function tabBlock(tab, fromMarker) {
  const start = src.indexOf(`{activeTab === '${tab}' && (`, src.indexOf(fromMarker));
  expect(start).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = start; i < src.length; i += 1) {
    if (src[i] === '(') depth += 1;
    if (src[i] === ')') {
      depth -= 1;
      if (depth === 0) return [start, i];
    }
  }
  throw new Error(`unclosed ${tab} block`);
}

const inside = ([a, b], idx) => idx > a && idx < b;

// Windows whose button lives in the Kreditorlik table.
const KREDITORLIK_WINDOWS = ['{bankRefundOrder ? (', '{stockDebtTarget && ('];

test.each(KREDITORLIK_WINDOWS)('%s is not hidden inside the Debitorlik table block', (marker) => {
  const at = src.indexOf(marker);
  expect(at).toBeGreaterThan(-1);
  expect(inside(tabBlock('receivables', '{/* Receivables Table */}'), at)).toBe(false);
});

test('their buttons are in the Kreditorlik table', () => {
  const payables = tabBlock('payables', '{/* Payables Table */}');
  expect(inside(payables, src.indexOf('setBankRefundOrder(payable.'))).toBe(true);
  expect(inside(payables, src.indexOf('openStockDebt(payable)'))).toBe(true);
});
