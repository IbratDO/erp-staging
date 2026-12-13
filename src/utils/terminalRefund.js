/**
 * Refunds through the Humo terminal, as the Returns page and the needs-check page see them.
 *
 * **The terminal answers later, not in the call.** Starting a refund returns `sending`; the page
 * then asks every two seconds until the answer is in. Nothing is shown as refunded until the server
 * says `done` -- and the server says that only after the terminal did.
 *
 * Statuses, from the server (`TerminalRefund.STATUS_CHOICES`):
 *   sending  sent, waiting for the terminal
 *   done     the money went back (card) or the chek was printed (cash)
 *   failed   the terminal refused; nothing happened
 *   unknown  the terminal did not give a clear answer -- the money may have gone back
 */

export const POLL_EVERY_MS = 2000;
/** The server calls a collected-but-silent refund `unknown` after 7 minutes; stop asking then. */
export const POLL_FOR_MS = 7 * 60 * 1000;

export const isRefundPending = (refund) => refund?.status === 'sending';
export const isRefundDone = (refund) => refund?.status === 'done';
export const isRefundFailed = (refund) => refund?.status === 'failed';
export const isRefundUnknown = (refund) => refund?.status === 'unknown';

/** Card refunds and cash cheks read differently: "returned to the card" vs "chek printed". */
export const refundLabelKey = (refund) => {
  if (!refund) return '';
  const kind = refund.refund_type === 'cash' ? 'chek' : 'card';
  return `terminalRefund.${kind}_${refund.status}`;
};

/** The latest refund on a return of each type, newest first as the server sends them. */
export const latestRefund = (returnItem, refundType) =>
  (returnItem?.terminal_refunds || []).find((r) => r.refund_type === refundType) || null;

// -- the Returns endpoints --------------------------------------------------------------------

export const fetchCardOptions = (api, returnId) =>
  api.get(`/returns/${returnId}/humo_refund_options/`);

export const startCardRefund = (api, returnId, body) =>
  api.post(`/returns/${returnId}/refund_to_card/`, body);

export const askReturnRefund = (api, returnId, orderId) =>
  api.post(`/returns/${returnId}/terminal_refund/`, orderId ? { order_id: orderId } : {});

export const resendReturnRefund = (api, returnId, orderId) =>
  api.post(`/returns/${returnId}/resend_terminal_refund/`, orderId ? { order_id: orderId } : {});

/**
 * Ask until the refund is no longer `sending`, or until `POLL_FOR_MS`.
 *
 * `ask` returns the refund payload; `onUpdate` sees every answer; `isCancelled` lets an unmounting
 * page stop the loop. Resolves with the last answer. A failed question is not an answer: it is
 * retried on the next tick rather than reported as a refusal.
 */
export const pollRefund = async ({
  ask, onUpdate, isCancelled = () => false, sleep, now = () => Date.now(),
  everyMs = POLL_EVERY_MS, forMs = POLL_FOR_MS,
}) => {
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const started = now();
  let last = null;
  while (!isCancelled()) {
    try {
      last = await ask();
      if (onUpdate) onUpdate(last);
      if (!isRefundPending(last)) return last;
    } catch (err) {
      // A lost question says nothing about the refund. Asked again on the next tick.
    }
    if (now() - started >= forMs) return last;
    await wait(everyMs);
  }
  return last;
};
