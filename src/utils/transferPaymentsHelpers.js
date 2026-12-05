import { appZoneDateKey } from './appTimeZone';
/**
 * To'lovlar nazorati — Perechisleniye: the arithmetic and the refusals, kept out of the page.
 *
 * Everything here is pure, and it is here rather than inline in the component for one reason:
 * **these are the rules the server enforces, mirrored.** The server owns the final answer — every
 * one of these refusals exists there too, inside the transaction that does the writing — and this
 * copy exists so an accountant is told what is wrong before they press the button rather than
 * after. A mirror that drifts is worse than no mirror, so each rule below names the server
 * function that is the real gate.
 *
 * The rule the whole module turns on: **a transfer arrives in whole som.** The owner's rule for
 * the UZS ledger, and it lives in three layers on purpose — the input mask, this, and the ledger
 * write. A rule fixed in one layer usually lives in three more.
 */

/** Numbers come off the API as strings, because they are decimals with twelve places. */
export const num = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};

/** Closed rows turn green and offer nothing further. Mirrors `refresh_transfer_status`. */
export const isClosed = (row) => ['paid', 'waived'].includes(row?.status);

export const remainingOf = (row) => num(row?.remaining_amount);
export const receivedOf = (row) => num(row?.received_amount);

/**
 * The largest whole-som receipt the server will accept.
 *
 * **Rounded up, and that is the one place anything here rounds that way.** The principal is a
 * residual carried to twelve decimals, so an expectation can be 999,999.9966 som while a transfer
 * arrives in whole som. Refusing 1,000,000 against it would leave a row no payment anybody can
 * send will ever close. Mirrors `transfer_sale_utils._ceil_som`.
 */
export const receiptCeiling = (row) => Math.ceil(remainingOf(row));

/**
 * Why this receipt cannot be recorded, as a message key plus its values, or `null`.
 *
 * Returns a key rather than a sentence so the page stays translatable, and one refusal at a time
 * in the order somebody fills the form in — telling them the amount is too big before they have
 * finished typing it is how a form comes to feel like it is arguing.
 */
export function receiptRefusal(row, { amount, valueDate } = {}, today = new Date()) {
  if (isClosed(row)) return { key: 'transfers.errClosed' };

  const raw = String(amount ?? '').trim();
  if (!raw) return { key: 'transfers.errAmountRequired' };
  const value = Number(raw);
  if (!Number.isFinite(value)) return { key: 'transfers.errAmountNumber' };
  if (value <= 0) return { key: 'transfers.errAmountPositive' };
  // Whole som. Compared against the rounded value rather than with `% 1`, which is unreliable on
  // a float the size of a som figure.
  if (Math.abs(value - Math.round(value)) > 1e-9) return { key: 'transfers.errWholeSom' };

  const ceiling = receiptCeiling(row);
  if (value > ceiling) {
    return { key: 'transfers.errExceeds', values: { amount: ceiling } };
  }

  if (valueDate) {
    // Compared as text, so a browser in one timezone and a server in another cannot disagree
    // about which day it is — both sides are an ISO date, and the server's own check is the gate.
    const typed = String(valueDate).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(typed)) return { key: 'transfers.errDateUnreadable' };
    if (typed > isoDate(today)) return { key: 'transfers.errDateFuture' };
  }
  return null;
}

/**
 * Today as the server writes it, at **the shop's** clock.
 *
 * The docstring here used to read *"Local, not UTC: `toISOString` is a day out after 19:00 here"* --
 * correct about the fault and one step short of the fix. `toISOString` is UTC and a day out after
 * 19:00 Tashkent; the browser's local parts are a day out for anybody who is not in Tashkent. Only
 * the shop's own zone is right for both.
 */
export function isoDate(when = new Date()) {
  return appZoneDateKey(when);
}

/**
 * Whether this history line may be corrected.
 *
 * Mirrors `reverse_transfer_receipt`: a correction cannot itself be corrected, and a receipt
 * already cancelled cannot be cancelled twice. Both are refused by the server as well; this is
 * what decides whether the button is there to press.
 */
export const canCorrect = (line) =>
  !!line && !line.is_correction && !line.reversed_by && num(line.amount) > 0 && !line.receipt;

/**
 * A line's slice of a whole-sale bank receipt. Cancelled only with the whole receipt, from the
 * sale's history (owner, 2026-12-03) -- the bank sent one figure, and half of it undone could no
 * longer be matched to the statement. The server refuses it too (`part_of_group_receipt`).
 */
export const isSaleReceiptSlice = (line) => !!line?.receipt;

/** Why a correction cannot be submitted, or `null`. The reason is mandatory, as on the server. */
export function correctionRefusal(line, reason) {
  if (!canCorrect(line)) return { key: 'transfers.errNotCorrectable' };
  if (!String(reason ?? '').trim()) return { key: 'transfers.errReasonRequired' };
  return null;
}

/**
 * The row's colour band. A fully received record turns green and offers nothing further — the
 * owner asked for that outright, and it is the page's only use of colour as information.
 */
export function rowTone(row) {
  if (row?.status === 'paid') return 'paid';
  if (row?.status === 'waived') return 'waived';
  if (receivedOf(row) > 0) return 'partial';
  return 'awaiting';
}

/**
 * What the table's foot says: the three figures somebody came to this page to see.
 *
 * Summed over the rows on screen rather than fetched, so the total always agrees with what is
 * visible — a filtered table whose total described the unfiltered set would be read as a bug.
 */
export function totals(rows = []) {
  return rows.reduce(
    (acc, row) => ({
      expected: acc.expected + num(row.principal_amount),
      received: acc.received + receivedOf(row),
      remaining: acc.remaining + remainingOf(row),
    }),
    { expected: 0, received: 0, remaining: 0 },
  );
}

// ------------------------------------------------------------------ Billing grouped by sale

/** The row band for a sale group: the same four tones a line has. */
export function groupTone(group) {
  switch (group?.status) {
    case 'paid': return 'paid';
    case 'waived': return 'waived';
    case 'partial':
    case 'partly_waived': return 'partial';
    default: return 'awaiting';
  }
}

/** Footer totals over sale groups. Every line is inside exactly one group, so nothing doubles. */
export function groupTotals(groups = []) {
  return groups.reduce(
    (acc, g) => ({
      expected: acc.expected + num(g.expected_amount),
      received: acc.received + num(g.received_amount),
      remaining: acc.remaining + num(g.remaining_amount),
    }),
    { expected: 0, received: 0, remaining: 0 },
  );
}

/**
 * The whole-sale receipt's own pre-check: the line rule, against the sale's total remainder.
 * The server is the gate and splits the money; this only says what is wrong before the press.
 */
export function groupReceiptRefusal(group, form, today = new Date()) {
  return receiptRefusal(
    { status: group?.status, remaining_amount: group?.remaining_amount }, form, today,
  );
}

/** Whether a row of the sale's history is a whole-sale receipt that may still be cancelled. */
export const canCancelSaleReceipt = (row) =>
  !!row && row.kind === 'sale' && !row.is_correction && !row.reversed_by && num(row.amount) > 0;

/**
 * One key per opening of the whole-sale form. A double click or a retry sends the same key, and
 * the server answers with the first receipt instead of booking a second (spec §10).
 */
export function newIdempotencyKey() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (e) { /* fall through */ }
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * What to do with a 409 about an already-recorded receipt (UAT 2026-12-05, P1).
 *
 * * `duplicate_receipt` -- the same document, date and amount: refused, and the earlier entry is
 *   named so the accountant can see it was already booked.
 * * `possible_duplicate` -- it looks the same but cannot be proved: ask, and resend with
 *   `confirm_duplicate` only if the person says the bank really sent it twice.
 *
 * Returns `{ kind: 'refuse' | 'confirm', message }`, or `null` for any other error.
 */
export function duplicateDecision(err, t) {
  const data = err?.response?.data || {};
  if (data.code !== 'duplicate_receipt' && data.code !== 'possible_duplicate') return null;
  const of = data.duplicate_of || {};
  const values = {
    date: of.value_date || '—',
    amount: of.amount || '—',
    doc: of.bank_document_no || '—',
    who: of.created_by || '—',
  };
  return data.code === 'duplicate_receipt'
    ? { kind: 'refuse', message: t('transfers.dupRefused', values) }
    : { kind: 'confirm', message: t('transfers.dupConfirm', values) };
}
