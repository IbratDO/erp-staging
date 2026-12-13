/**
 * The "ask the terminal until it answers" loop, and the wiring of the Humo refund texts.
 */
import fs from 'fs';
import path from 'path';

import {
  latestRefund,
  pollRefund,
  refundLabelKey,
} from './terminalRefund';

const noSleep = () => Promise.resolve();

describe('pollRefund', () => {
  test('stops at the first answer that is not "sending"', async () => {
    const answers = [{ status: 'sending' }, { status: 'sending' }, { status: 'done' }];
    const ask = jest.fn(async () => answers.shift());
    const seen = [];
    const final = await pollRefund({ ask, onUpdate: (r) => seen.push(r.status), sleep: noSleep });
    expect(final.status).toBe('done');
    expect(ask).toHaveBeenCalledTimes(3);
    expect(seen).toEqual(['sending', 'sending', 'done']);
  });

  test('a failed question is asked again, not taken as a refusal', async () => {
    const ask = jest.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ status: 'failed' });
    const final = await pollRefund({ ask, sleep: noSleep });
    expect(final.status).toBe('failed');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  test('gives up after the time limit with the last answer', async () => {
    let clock = 0;
    const ask = jest.fn(async () => ({ status: 'sending' }));
    const final = await pollRefund({
      ask, sleep: async () => { clock += 1000; }, now: () => clock, forMs: 3000,
    });
    expect(final.status).toBe('sending');
    expect(ask.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(ask.mock.calls.length).toBeLessThan(10);
  });

  test('stops when the page says so', async () => {
    let stop = false;
    const ask = jest.fn(async () => { stop = true; return { status: 'sending' }; });
    await pollRefund({ ask, isCancelled: () => stop, sleep: noSleep });
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('labels', () => {
  test('a card refund and a cash chek read differently', () => {
    expect(refundLabelKey({ refund_type: 'card', status: 'done' })).toBe('terminalRefund.card_done');
    expect(refundLabelKey({ refund_type: 'cash', status: 'failed' }))
      .toBe('terminalRefund.chek_failed');
    expect(refundLabelKey(null)).toBe('');
  });

  test('latestRefund picks the newest of a kind', () => {
    const item = { terminal_refunds: [
      { order_id: '2', refund_type: 'cash' }, { order_id: '1', refund_type: 'card' },
    ] };
    expect(latestRefund(item, 'card').order_id).toBe('1');
    expect(latestRefund(item, 'cash').order_id).toBe('2');
    expect(latestRefund({}, 'card')).toBeNull();
  });
});

describe('every text the refund screens use exists in all three languages', () => {
  const read = (lang, ns) => JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'locales', lang, `${ns}.json`), 'utf8'),
  );
  const STATUSES = ['sending', 'done', 'failed', 'unknown'];
  const RETURN_KEYS = [
    ...STATUSES.flatMap((s) => [`terminalRefund.card_${s}`, `terminalRefund.chek_${s}`]),
    'terminalRefund.ask', 'terminalRefund.askAgain', 'terminalRefund.printChek',
    'terminalRefund.needsPerson', 'terminalRefund.chekNotPrinted',
    'humoRefund.title', 'humoRefund.toCard', 'humoRefund.amount', 'humoRefund.inCash',
    'humoRefund.cardHint', 'humoRefund.cashHint', 'humoRefund.send', 'humoRefund.sending',
    'humoRefund.done', 'humoRefund.doneNotice', 'humoRefund.failed', 'humoRefund.failedNext',
    'humoRefund.dayClosed', 'humoRefund.unknown', 'humoRefund.askAgain', 'humoRefund.asking',
  ];
  const SALES_KEYS = [
    'gatewayPage.refundSent', 'gatewayPage.refundRefused', 'gatewayPage.refundUnclear',
    'gatewayPage.stateReversing', 'gatewayPage.askRefundAgain',
  ];
  const get = (obj, key) => key.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);

  test.each(['uz', 'ru', 'en'])('%s', (lang) => {
    const returns = read(lang, 'returns');
    const sales = read(lang, 'sales');
    RETURN_KEYS.forEach((k) => expect([k, typeof get(returns, k)]).toEqual([k, 'string']));
    SALES_KEYS.forEach((k) => expect([k, typeof get(sales, k)]).toEqual([k, 'string']));
  });

  test('the pages ask for keys that exist', () => {
    const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    const used = new Set();
    ['components/HumoRefundChoice.jsx', 'components/TerminalRefundBadge.jsx', 'pages/Returns.js']
      .forEach((f) => {
        for (const m of src(f).matchAll(/t\('((?:humoRefund|terminalRefund)\.[A-Za-z_]+)'/g)) {
          used.add(m[1]);
        }
      });
    expect(used.size).toBeGreaterThan(10);
    const en = read('en', 'returns');
    [...used].forEach((k) => expect([k, typeof get(en, k)]).toEqual([k, 'string']));
  });
});
