/**
 * Humo refunds on the Returns page: the card-or-cash choice, and the row badges.
 *
 * What matters, from the owner's decisions of 2026-12-11:
 *
 * 1. **The choice appears only for a sale paid by Humo**, and the card is greyed with the server's
 *    reason when the terminal cannot take this return back.
 * 2. **The card amount is the chek's** -- shown, never an input.
 * 3. **While a card refund is waiting or unclear, the cashier cannot switch to cash**: the money
 *    may already be on its way back, and paying cash too would pay twice.
 * 4. **An unclear answer offers "ask again"**, a refused one does not (nothing happened).
 * 5. **A chek that did not print offers "print the chek"** on the row.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import HumoRefundChoice from './HumoRefundChoice';
import TerminalRefundBadge from './TerminalRefundBadge';

beforeAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = false; });

// Echoes the key and its values, so an assertion can see both which sentence and what went in it.
const t = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key);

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
const radios = () => [...container.querySelectorAll('input[type="radio"]')];
const buttons = () => [...container.querySelectorAll('button')];

const OPTIONS = {
  humo_paid: true,
  card_available: true,
  reason: '',
  card_amount_uzs: '300000.00',
  card_account: 'uzs_card',
  card_pan: '986060******4233',
};

describe('HumoRefundChoice', () => {
  test('nothing for a sale not paid by Humo', () => {
    render(<HumoRefundChoice options={{ humo_paid: false }} method="cash" onMethod={() => {}} t={t} />);
    expect(container.innerHTML).toBe('');
  });

  test('nothing before the server has answered', () => {
    render(<HumoRefundChoice options={null} method="cash" onMethod={() => {}} t={t} />);
    expect(container.innerHTML).toBe('');
  });

  test('the card shows the chek amount and the card, and can be chosen', () => {
    const onMethod = jest.fn();
    render(<HumoRefundChoice options={OPTIONS} method="cash" onMethod={onMethod} t={t} />);
    expect(container.textContent).toContain('300 000');
    expect(container.textContent).toContain('986060******4233');
    // No amount box anywhere: the terminal prices the refund.
    expect(container.querySelector('input[type="text"], input[type="number"]')).toBeNull();
    act(() => radios()[0].click());
    expect(onMethod).toHaveBeenCalledWith('card');
  });

  test('a card the terminal cannot take is greyed, with the reason', () => {
    render(
      <HumoRefundChoice
        options={{ ...OPTIONS, card_available: false, reason: 'Refund this one in cash.' }}
        method="cash" onMethod={() => {}} t={t}
      />,
    );
    expect(radios()[0].disabled).toBe(true);
    expect(radios()[1].disabled).toBe(false);
    expect(container.textContent).toContain('Refund this one in cash.');
  });

  test('while the card refund waits, cash cannot be chosen', () => {
    render(
      <HumoRefundChoice options={OPTIONS} method="card" onMethod={() => {}} t={t}
        refund={{ status: 'sending', amount_uzs: '300000' }} />,
    );
    expect(radios().every((r) => r.disabled)).toBe(true);
    expect(container.textContent).toContain('humoRefund.sending');
  });

  test('an unclear answer offers to ask again and locks the choice', () => {
    const onResend = jest.fn();
    render(
      <HumoRefundChoice options={OPTIONS} method="card" onMethod={() => {}} t={t}
        refund={{ status: 'unknown', failure_message: 'No chek.' }} onResend={onResend} />,
    );
    expect(radios().every((r) => r.disabled)).toBe(true);
    const ask = buttons().find((b) => b.textContent === 'humoRefund.askAgain');
    expect(ask).toBeTruthy();
    act(() => ask.click());
    expect(onResend).toHaveBeenCalled();
  });

  test('a refusal says why, frees the choice, and offers no ask-again', () => {
    render(
      <HumoRefundChoice options={OPTIONS} method="card" onMethod={() => {}} t={t}
        refund={{ status: 'failed', failure_message: 'Rad etildi', day_closed: true }} />,
    );
    expect(container.textContent).toContain('Rad etildi');
    expect(container.textContent).toContain('humoRefund.dayClosed');
    expect(radios()[1].disabled).toBe(false);
    expect(buttons()).toHaveLength(0);
  });
});

describe('TerminalRefundBadge', () => {
  const cashFailed = {
    order_id: 'a1', refund_type: 'cash', status: 'failed', resendable: true,
    failure_message: 'Sotuv topilmadi',
  };

  test('nothing without refunds', () => {
    render(<TerminalRefundBadge refunds={[]} t={t} canAct />);
    expect(container.innerHTML).toBe('');
  });

  test('a chek that did not print offers to print it', () => {
    const onResend = jest.fn();
    render(<TerminalRefundBadge refunds={[cashFailed]} onResend={onResend} onAsk={() => {}} t={t}
      canAct />);
    expect(container.textContent).toContain('terminalRefund.chek_failed');
    const print = buttons().find((b) => b.textContent === 'terminalRefund.printChek');
    act(() => print.click());
    expect(onResend).toHaveBeenCalledWith(cashFailed);
  });

  test('somebody who may not refund sees the state but no buttons', () => {
    render(<TerminalRefundBadge refunds={[cashFailed]} t={t} canAct={false} />);
    expect(container.textContent).toContain('terminalRefund.chek_failed');
    expect(buttons()).toHaveLength(0);
  });

  test('only the newest of each kind is shown', () => {
    render(
      <TerminalRefundBadge
        refunds={[
          { order_id: 'c', refund_type: 'cash', status: 'done' },
          { order_id: 'b', refund_type: 'card', status: 'failed' },
          { order_id: 'a', refund_type: 'card', status: 'failed' },
        ]}
        t={t} canAct
      />,
    );
    expect(container.querySelectorAll('.terminal-refund-badge')).toHaveLength(2);
  });

  test('a confirmed refund the books could not follow is flagged', () => {
    render(
      <TerminalRefundBadge
        refunds={[{ order_id: 'x', refund_type: 'card', status: 'done', booking_error: 'boom' }]}
        t={t} canAct
      />,
    );
    expect(container.textContent).toContain('terminalRefund.needsPerson');
  });
});
