import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import AccountSelect from './AccountSelect';
import AmountInput from './AmountInput';
import Modal from './Modal';
import api from '../utils/api';
import { formatPlainAmount } from '../utils/currencyFormat';
import { formatAppDate } from '../utils/localeFormat';
import {
  duplicateDecision,
  isoDate,
  newIdempotencyKey,
  num,
} from '../utils/transferPaymentsHelpers';
// The form and table classes these panels share with Billing, so Kreditorlik gets them too.
import '../pages/TransferPayments.css';

/**
 * An order's perechisleniye advance on the screens that handle money (spec
 * *ERP_Perechisleniye_Avansi*, 2026-12-06).
 *
 * * **Billing, incoming** -- orders whose wire is still expected; one receipt per real bank line,
 *   split by the server across the order's items. Partial receipts are ordinary.
 * * **Billing, outgoing** -- refunds sent from Kreditorlik "later"; the accountant confirms what
 *   was actually wired, possibly in parts, or withdraws the open part back to the order.
 * * **Kreditorlik** -- the refund window: how much may go back, and *Pul o'tkazilgan* (it has
 *   left; one bank debit now) or *Keyin o'tkaziladi* (a task for Billing).
 * * **Buyurtmalar** -- the short confirmation *Pul tushgan* opens on the order form.
 *
 * Every figure comes from the server; nothing is split or summed here. Each form keeps one
 * idempotency key per opening, so a double press or a retried request is the same act, and sends
 * what it was opened against so a change made meanwhile is refused as stale rather than applied
 * on top of numbers nobody saw.
 */

const som = (value) => formatPlainAmount(num(value), 0);
const BANK = 'uzs_transfer';

/** A server refusal as one line of text; the duplicate pair asked or refused by the caller. */
function refusalText(err, t, fallbackKey) {
  return err?.response?.data?.error || t(fallbackKey);
}

/** Amount, account, value date, bank document -- the four things a bank line is. */
export function BankLineFields({ idPrefix, form, setForm, incoming, showAccount = true }) {
  const { t } = useTranslation('sales');
  return (
    <div className="transfer-form">
      <div className="transfer-field">
        <label htmlFor={`${idPrefix}-amount`}>{t('transfers.fieldAmount')}</label>
        <AmountInput
          id={`${idPrefix}-amount`}
          wholeOnly
          currency="UZS"
          value={form.amount}
          onChange={(e) => setForm({ ...form, amount: e.target.value })}
        />
        <small>{t('transfers.hintWholeSom')}</small>
      </div>
      <div className="transfer-field">
        <label htmlFor={`${idPrefix}-date`}>{t('transfers.fieldValueDate')}</label>
        <input
          id={`${idPrefix}-date`}
          type="date"
          max={isoDate()}
          value={form.value_date}
          onChange={(e) => setForm({ ...form, value_date: e.target.value })}
        />
      </div>
      <div className="transfer-field">
        <label htmlFor={`${idPrefix}-doc`}>{t('transfers.fieldDocument')}</label>
        <input
          id={`${idPrefix}-doc`}
          value={form.bank_document_no}
          onChange={(e) => setForm({ ...form, bank_document_no: e.target.value })}
          placeholder="BD-77/2026"
        />
      </div>
      {showAccount ? (
        <div className="transfer-field">
          <AccountSelect
            id={`${idPrefix}-account`}
            currency="UZS"
            incoming={incoming}
            hint={null}
            value={form.account}
            onChange={(v) => setForm({ ...form, account: v || BANK })}
          />
        </div>
      ) : null}
    </div>
  );
}

const blankLine = (amount) => ({
  amount: amount ? String(Math.round(num(amount))) : '',
  value_date: isoDate(),
  bank_document_no: '',
  account: BANK,
  notes: '',
});

/**
 * Post, asking about a possible repeat once and refusing a certain one -- the Billing UAT rule.
 * Returns the response, or null when refused (the message already handed to `onError`).
 */
async function postWithDuplicateCheck(url, body, t, onError) {
  try {
    return await api.post(url, body);
  } catch (err) {
    const dup = duplicateDecision(err, t);
    if (dup?.kind === 'confirm' && window.confirm(dup.message)) {
      try {
        return await api.post(url, { ...body, confirm_duplicate: true });
      } catch (again) {
        onError(refusalText(again, t, 'orderAdvance.errSave'), again?.response?.data?.code);
        return null;
      }
    }
    onError(dup ? dup.message : refusalText(err, t, 'orderAdvance.errSave'), err?.response?.data?.code);
    return null;
  }
}

// -- Buyurtmalar: the confirmation "Pul tushgan" opens -------------------------------------------

/**
 * The short window under "Keyin to'lanadi". Confirming does not save anything: the receipt is
 * booked with the order, in the same request, so a refused order books no money.
 */
export function BankReceiptConfirmModal({ total, initial, onConfirm, onClose }) {
  const { t } = useTranslation('sales');
  const [form, setForm] = useState(() => initial || blankLine(total));
  const [error, setError] = useState('');

  const confirm = () => {
    const amount = num(form.amount);
    if (!(amount > 0) || !/^\d+$/.test(String(form.amount).trim())) {
      setError(t('transfers.hintWholeSom'));
      return;
    }
    if (amount > num(total)) {
      setError(t('orderAdvance.errMoreThanAgreed', { total: som(total) }));
      return;
    }
    onConfirm({ ...form, idempotency_key: initial?.idempotency_key || newIdempotencyKey() });
  };

  return (
    <Modal
      open
      onClose={onClose}
      closeLabel={t('actions.close', { ns: 'common' })}
      closeOnBackdrop={false}
      title={t('orderAdvance.arrivedTitle')}
    >
      <p className="transfer-panel__hint">{t('orderAdvance.arrivedHint', { total: som(total) })}</p>
      <BankLineFields idPrefix="order-bank-receipt" form={form} setForm={setForm} incoming />
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="transfer-panel__actions">
        <button type="button" className="btn-primary" onClick={confirm}>
          {t('orderAdvance.actConfirmArrived')}
        </button>
        <button type="button" className="btn-edit" onClick={onClose}>
          {t('actions.cancel', { ns: 'common' })}
        </button>
      </div>
    </Modal>
  );
}

// -- Billing: incoming ---------------------------------------------------------------------------

function ReceiptPanel({ row, onDone, onError }) {
  const { t } = useTranslation('sales');
  const [form, setForm] = useState(() => blankLine(row.expected));
  const keyRef = useRef(newIdempotencyKey());
  const openedAt = useRef(row.expected);
  const [busy, setBusy] = useState(false);
  const [closedReason, setClosedReason] = useState('');
  const [needsClosedReason, setNeedsClosedReason] = useState(false);

  const submit = async () => {
    setBusy(true);
    const res = await postWithDuplicateCheck('/order-advances/record_receipt/', {
      order: row.anchor,
      amount: form.amount,
      value_date: form.value_date || undefined,
      bank_document_no: form.bank_document_no || '',
      account: form.account || BANK,
      notes: form.notes || '',
      idempotency_key: keyRef.current,
      expected_remaining: openedAt.current,
      closed_period_reason: closedReason || undefined,
    }, t, (msg, code) => {
      if (code === 'period_closed_reason_required') setNeedsClosedReason(true);
      onError(msg);
    });
    setBusy(false);
    if (res) onDone(t('orderAdvance.recorded'));
  };

  return (
    <div className="transfer-panel">
      <h3 className="transfer-panel__title">{t('orderAdvance.receiptTitle', { order: row.ids_label })}</h3>
      <dl className="transfer-sums">
        <div><dt>{t('orderAdvance.colPromised')}</dt><dd>{som(row.promised)}</dd></div>
        <div><dt>{t('orderAdvance.colReceived')}</dt><dd>{som(row.received)}</dd></div>
        <div className="transfer-sums__lead"><dt>{t('orderAdvance.colExpected')}</dt><dd>{som(row.expected)}</dd></div>
      </dl>
      <BankLineFields idPrefix={`adv-rec-${row.key}`} form={form} setForm={setForm} incoming />
      {needsClosedReason ? (
        <div className="transfer-field transfer-field--grow transfer-field--warn">
          <label htmlFor={`adv-closed-${row.key}`}>{t('transfers.fieldClosedReason')}</label>
          <input id={`adv-closed-${row.key}`} value={closedReason} onChange={(e) => setClosedReason(e.target.value)} />
        </div>
      ) : null}
      <p className="transfer-panel__hint">{t('orderAdvance.splitHint')}</p>
      <div className="transfer-panel__actions">
        <button type="button" className="btn-primary" disabled={busy} onClick={submit}>
          {t('transfers.actSave')}
        </button>
        <button type="button" className="btn-edit" disabled={busy} onClick={() => onDone(null)}>
          {t('actions.cancel', { ns: 'common' })}
        </button>
      </div>
    </div>
  );
}

function ReceiptHistoryPanel({ row, canFix, onChanged, onError }) {
  const { t } = useTranslation('sales');
  const [receipts, setReceipts] = useState(null);
  const [cancelling, setCancelling] = useState(0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/order-advances/history/', { params: { order: row.anchor } });
      setReceipts(res.data?.receipts || []);
    } catch (err) {
      setReceipts([]);
      onError(refusalText(err, t, 'transfers.errHistory'));
    }
  }, [row.anchor, onError, t]);

  useEffect(() => { load(); }, [load, row.received]);

  const cancel = async (receipt) => {
    if (!String(reason).trim()) {
      onError(t('transfers.errReasonRequired'));
      return;
    }
    if (!window.confirm(t('transfers.confirmCancelReceipt', { id: receipt.id, amount: som(receipt.amount) }))) return;
    setBusy(true);
    try {
      await api.post('/order-advances/reverse_receipt/', { receipt: receipt.id, reason });
      setCancelling(0);
      setReason('');
      onChanged(t('transfers.cancelledReceipt'));
    } catch (err) {
      onError(refusalText(err, t, 'transfers.errCancelReceipt'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="transfer-panel">
      <h3 className="transfer-panel__title">{t('orderAdvance.historyTitle', { order: row.ids_label })}</h3>
      {receipts === null ? (
        <p className="form-hint">{t('actions.loadingPage', { ns: 'common' })}</p>
      ) : receipts.length === 0 ? (
        <p className="form-hint">{t('transfers.noReceipts')}</p>
      ) : (
        <div className="data-table-scroll">
          <table className="data-table" data-testid="advance-history">
            <thead>
              <tr>
                <th>{t('transfers.colValueDate')}</th>
                <th className="transfer-num">{t('transfers.colAmount')}</th>
                <th>{t('transfers.colSplit')}</th>
                <th>{t('transfers.colDocument')}</th>
                <th>{t('transfers.colEnteredBy')}</th>
                <th>{t('transfers.colNote')}</th>
                <th>{t('transfers.colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {receipts.map((r) => (
                <React.Fragment key={r.id}>
                  <tr className={r.is_correction ? 'transfer-line--correction' : undefined}>
                    <td className="transfer-nowrap">{formatAppDate(r.value_date)}</td>
                    <td className="transfer-num">{som(r.amount)}</td>
                    <td>
                      {r.allocations.map((a) => (
                        <div key={a.order} className="transfer-nowrap">#{a.order}: {som(a.amount)}</div>
                      ))}
                    </td>
                    <td>{r.bank_document_no || '—'}</td>
                    <td>{r.created_by || '—'}</td>
                    <td>
                      {r.notes || '—'}
                      {r.reversed_by ? <span className="transfer-note-flag">{t('transfers.wasCorrected')}</span> : null}
                    </td>
                    <td>
                      {canFix && !r.is_correction && !r.reversed_by ? (
                        <button
                          type="button"
                          className="btn-edit"
                          disabled={busy}
                          onClick={() => { setCancelling(cancelling === r.id ? 0 : r.id); setReason(''); }}
                        >
                          {t('transfers.actCancelReceipt')}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                  {cancelling === r.id ? (
                    <tr className="transfer-expanded">
                      <td colSpan={7}>
                        <div className="transfer-form">
                          <div className="transfer-field transfer-field--grow">
                            <label htmlFor={`adv-cancel-${r.id}`}>{t('transfers.fieldReason')}</label>
                            <input id={`adv-cancel-${r.id}`} value={reason} onChange={(e) => setReason(e.target.value)} />
                          </div>
                          <div className="transfer-panel__actions">
                            <button type="button" className="btn-danger-action" disabled={busy} onClick={() => cancel(r)}>
                              {t('transfers.actCancelReceiptConfirm')}
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// -- Billing's two order-advance cards share their head and their load failure ------------------

/** Title with a row count, and the scope picker -- the same toolbar as Billing's own tables. */
function SectionHead({ id, title, count, scope, setScope }) {
  const { t } = useTranslation('sales');
  return (
    <div className="table-card__toolbar table-card__toolbar--with-title order-advance-card__toolbar">
      <h2 id={id}>
        {title}
        {typeof count === 'number' ? (
          <span className="transfer-count">{t('transfers.rowCount', { count })}</span>
        ) : null}
      </h2>
      <div className="order-advance-card__scope">
        <label htmlFor={`${id}-scope`}>{t('transfers.filterScope')}</label>
        <select id={`${id}-scope`} value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="open">{t('orderAdvance.scopeOpen')}</option>
          <option value="closed">{t('orderAdvance.scopeClosed')}</option>
          <option value="all">{t('orderAdvance.scopeAll')}</option>
        </select>
      </div>
    </div>
  );
}

function LoadFailed({ text, onRetry }) {
  const { t } = useTranslation('sales');
  return (
    <div className="order-advance-card__error" role="alert">
      <span>{text}</span>
      <button type="button" className="btn-edit" onClick={onRetry}>{t('orderAdvance.actRetry')}</button>
    </div>
  );
}

/** Billing's incoming tab: orders whose bank advance is expected (or, by filter, done). */
export function OrderAdvanceIncoming({ canRecord, canFix, notify }) {
  const { t } = useTranslation('sales');
  const [scope, setScope] = useState('open');
  const [rows, setRows] = useState(null);
  const [panel, setPanel] = useState({ key: '', kind: '' });
  // A failed load is this section's own problem: it says so here, beside the section, instead
  // of the page's banner -- which made the whole Billing page look broken.
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/order-advances/expected/', { params: { scope } });
      setRows(res.data || []);
      setLoadError('');
    } catch (err) {
      setRows([]);
      setLoadError(t('orderAdvance.errLoadIncoming'));
    }
  }, [scope, t]);

  useEffect(() => { load(); }, [load]);

  const onError = useCallback((msg) => notify(msg, 'error'), [notify]);
  const done = (msg) => {
    setPanel({ key: '', kind: '' });
    if (msg) {
      notify(msg, 'success');
      load();
    }
  };

  return (
    <section className="table-card order-advance-card" aria-labelledby="order-advance-in-title">
      <SectionHead
        id="order-advance-in-title"
        title={t('orderAdvance.incomingTitle')}
        count={loadError ? null : rows?.length}
        scope={scope}
        setScope={setScope}
      />
      <p className="order-advance-card__intro">{t('orderAdvance.incomingIntro')}</p>
      {loadError ? (
        <LoadFailed text={loadError} onRetry={load} />
      ) : rows === null ? (
        <p className="form-hint">{t('actions.loadingPage', { ns: 'common' })}</p>
      ) : rows.length === 0 ? (
        <p className="form-hint">{t('orderAdvance.noneIncoming')}</p>
      ) : (
        <div className="data-table-scroll">
          <table className="data-table" data-testid="order-advance-incoming">
            <thead>
              <tr>
                <th>{t('orderAdvance.colOrder')}</th>
                <th>{t('transfers.colCustomer')}</th>
                <th className="transfer-num">{t('orderAdvance.colPromised')}</th>
                <th className="transfer-num">{t('orderAdvance.colReceived')}</th>
                <th className="transfer-num">{t('orderAdvance.colExpected')}</th>
                <th>{t('orderAdvance.colStatus')}</th>
                <th>{t('transfers.colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <React.Fragment key={row.key}>
                  <tr>
                    <td className="transfer-nowrap">
                      {row.ids_label}
                      <div className="transfer-panel__hint">{formatAppDate(row.created_at)}</div>
                    </td>
                    <td>{row.customer_name || '—'}</td>
                    <td className="transfer-num">{som(row.promised)}</td>
                    <td className="transfer-num">{som(row.received)}</td>
                    <td className="transfer-num transfer-num--lead">{som(row.expected)}</td>
                    <td>
                      <span className={`transfer-pill transfer-pill--${row.status}`}>
                        {t(`orderAdvance.status_${row.status}`)}
                      </span>
                    </td>
                    <td className="transfer-actions">
                      {canRecord && (num(row.expected) > 0 || row.lines.some((l) => l.order_status === 'cancelled')) ? (
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={() => setPanel(panel.key === row.key && panel.kind === 'receive' ? { key: '', kind: '' } : { key: row.key, kind: 'receive' })}
                        >
                          {t('orderAdvance.actReceive')}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn-edit"
                        onClick={() => setPanel(panel.key === row.key && panel.kind === 'history' ? { key: '', kind: '' } : { key: row.key, kind: 'history' })}
                      >
                        {t('transfers.actHistory')}
                      </button>
                    </td>
                  </tr>
                  {panel.key === row.key ? (
                    <tr className="transfer-expanded">
                      <td colSpan={7}>
                        {panel.kind === 'receive'
                          ? <ReceiptPanel row={row} onDone={done} onError={onError} />
                          : <ReceiptHistoryPanel row={row} canFix={canFix} onChanged={done} onError={onError} />}
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// -- Billing: outgoing ---------------------------------------------------------------------------

function RefundPayPanel({ refund, onDone, onError }) {
  const { t } = useTranslation('sales');
  const [form, setForm] = useState(() => blankLine(refund.open));
  const keyRef = useRef(newIdempotencyKey());
  const openedAt = useRef(refund.open);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    const res = await postWithDuplicateCheck('/order-advances/pay_refund/', {
      refund: refund.id,
      amount: form.amount,
      value_date: form.value_date || undefined,
      bank_document_no: form.bank_document_no || '',
      account: form.account || BANK,
      idempotency_key: keyRef.current,
      expected_open: openedAt.current,
    }, t, onError);
    setBusy(false);
    if (res) onDone(t('orderAdvance.refundPaid'));
  };

  return (
    <div className="transfer-panel">
      <h3 className="transfer-panel__title">{t('orderAdvance.payTitle', { order: refund.order })}</h3>
      <BankLineFields idPrefix={`refund-pay-${refund.id}`} form={form} setForm={setForm} />
      <div className="transfer-panel__actions">
        <button type="button" className="btn-primary" disabled={busy} onClick={submit}>
          {t('orderAdvance.actConfirmWired')}
        </button>
        <button type="button" className="btn-edit" disabled={busy} onClick={() => onDone(null)}>
          {t('actions.cancel', { ns: 'common' })}
        </button>
      </div>
    </div>
  );
}

function RefundHistory({ refund, canFix, onChanged, onError }) {
  const { t } = useTranslation('sales');
  const [busy, setBusy] = useState(false);

  const undo = async (payment) => {
    const reason = window.prompt(t('transfers.fieldReason'));
    if (!reason || !reason.trim()) return;
    setBusy(true);
    try {
      await api.post('/order-advances/reverse_refund_payment/', { payment: payment.id, reason });
      onChanged(t('transfers.cancelledReceipt'));
    } catch (err) {
      onError(refusalText(err, t, 'transfers.errCancelReceipt'));
    } finally {
      setBusy(false);
    }
  };

  if (!refund.payments.length) return <p className="form-hint">{t('orderAdvance.noPayments')}</p>;
  return (
    <div className="data-table-scroll">
      <table className="data-table" data-testid="refund-history">
        <thead>
          <tr>
            <th>{t('transfers.colValueDate')}</th>
            <th className="transfer-num">{t('transfers.colAmount')}</th>
            <th>{t('transfers.colDocument')}</th>
            <th>{t('transfers.colEnteredBy')}</th>
            <th>{t('transfers.colActions')}</th>
          </tr>
        </thead>
        <tbody>
          {refund.payments.map((p) => (
            <tr key={p.id} className={p.is_correction ? 'transfer-line--correction' : undefined}>
              <td className="transfer-nowrap">{formatAppDate(p.value_date)}</td>
              <td className="transfer-num">{som(p.amount)}</td>
              <td>{p.bank_document_no || '—'}</td>
              <td>{p.created_by || '—'}</td>
              <td>
                {canFix && !p.is_correction && !p.reversed_by ? (
                  <button type="button" className="btn-edit" disabled={busy} onClick={() => undo(p)}>
                    {t('transfers.actCancelReceipt')}
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Billing's outgoing tab: bank advances being sent back to customers. */
export function OrderAdvanceRefunds({ canRecord, canFix, notify }) {
  const { t } = useTranslation('sales');
  const [scope, setScope] = useState('open');
  const [rows, setRows] = useState(null);
  const [panel, setPanel] = useState({ id: 0, kind: '' });
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/order-advances/refunds/', { params: { scope } });
      setRows(res.data || []);
      setLoadError('');
    } catch (err) {
      setRows([]);
      setLoadError(t('orderAdvance.errLoadRefunds'));
    }
  }, [scope, t]);

  useEffect(() => { load(); }, [load]);

  const onError = useCallback((msg) => notify(msg, 'error'), [notify]);
  const done = (msg) => {
    setPanel({ id: 0, kind: '' });
    if (msg) {
      notify(msg, 'success');
      load();
    }
  };

  const withdraw = async (refund) => {
    const reason = window.prompt(t('orderAdvance.withdrawReason'));
    if (!reason || !reason.trim()) return;
    try {
      await api.post('/order-advances/cancel_refund/', { refund: refund.id, reason });
      done(t('orderAdvance.withdrawn'));
    } catch (err) {
      onError(refusalText(err, t, 'orderAdvance.errSave'));
    }
  };

  const toggle = (id, kind) => setPanel(panel.id === id && panel.kind === kind ? { id: 0, kind: '' } : { id, kind });

  return (
    <section className="table-card order-advance-card" aria-labelledby="order-advance-out-title">
      <SectionHead
        id="order-advance-out-title"
        title={t('orderAdvance.refundsTitle')}
        count={loadError ? null : rows?.length}
        scope={scope}
        setScope={setScope}
      />
      <p className="order-advance-card__intro">{t('orderAdvance.refundsIntro')}</p>
      {loadError ? (
        <LoadFailed text={loadError} onRetry={load} />
      ) : rows === null ? (
        <p className="form-hint">{t('actions.loadingPage', { ns: 'common' })}</p>
      ) : rows.length === 0 ? (
        <p className="form-hint">{t('orderAdvance.noneRefunds')}</p>
      ) : (
        <div className="data-table-scroll">
          <table className="data-table" data-testid="order-advance-refunds">
            <thead>
              <tr>
                <th>{t('orderAdvance.colOrder')}</th>
                <th>{t('transfers.colCustomer')}</th>
                <th className="transfer-num">{t('orderAdvance.colToReturn')}</th>
                <th className="transfer-num">{t('orderAdvance.colWired')}</th>
                <th className="transfer-num">{t('orderAdvance.colOpen')}</th>
                <th>{t('orderAdvance.colStatus')}</th>
                <th>{t('transfers.colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <React.Fragment key={r.id}>
                  <tr>
                    <td className="transfer-nowrap">#{r.order}</td>
                    <td>{r.customer_name || '—'}</td>
                    <td className="transfer-num">{som(num(r.amount) - num(r.cancelled))}</td>
                    <td className="transfer-num">{som(r.paid)}</td>
                    <td className="transfer-num transfer-num--lead">{som(r.open)}</td>
                    <td>
                      <span className={`transfer-pill transfer-pill--${r.status}`}>
                        {t(`orderAdvance.refund_${r.status}`)}
                      </span>
                    </td>
                    <td className="transfer-actions">
                      {canRecord && num(r.open) > 0 ? (
                        <button type="button" className="btn-primary" onClick={() => toggle(r.id, 'pay')}>
                          {t('orderAdvance.actWired')}
                        </button>
                      ) : null}
                      {canFix && num(r.open) > 0 ? (
                        <button type="button" className="btn-edit" onClick={() => withdraw(r)}>
                          {t('orderAdvance.actWithdraw')}
                        </button>
                      ) : null}
                      <button type="button" className="btn-edit" onClick={() => toggle(r.id, 'history')}>
                        {t('transfers.actHistory')}
                      </button>
                    </td>
                  </tr>
                  {panel.id === r.id ? (
                    <tr className="transfer-expanded">
                      <td colSpan={7}>
                        {panel.kind === 'pay'
                          ? <RefundPayPanel refund={r} onDone={done} onError={onError} />
                          : <RefundHistory refund={r} canFix={canFix} onChanged={done} onError={onError} />}
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// -- Kreditorlik: the refund window --------------------------------------------------------------

/**
 * What can go back for one order line, and how: *Pul o'tkazilgan* (it has left -- one bank debit
 * now, with the real date, account and document) or *Keyin o'tkaziladi* (a task on Billing for the
 * accountant). Shows the refunds already sent and their state, so reopening the page tells the
 * same story Billing does.
 */
export function BankAdvanceRefundModal({ orderId, onClose, onDone }) {
  const { t } = useTranslation('sales');
  const [info, setInfo] = useState(null);
  const [mode, setMode] = useState('later');
  const [form, setForm] = useState(() => blankLine(''));
  const keyRef = useRef(newIdempotencyKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    api.get('/order-advances/refund_window/', { params: { order: orderId } })
      .then((res) => {
        if (!live) return;
        setInfo(res.data);
        setForm((f) => ({ ...f, amount: String(Math.round(num(res.data.free))) }));
      })
      .catch((err) => { if (live) setError(refusalText(err, t, 'orderAdvance.errLoad')); });
    return () => { live = false; };
  }, [orderId, t]);

  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      await api.post('/order-advances/create_refund/', {
        order: orderId,
        amount: form.amount,
        mode,
        idempotency_key: keyRef.current,
        expected_free: info?.free,
        ...(mode === 'now' ? {
          value_date: form.value_date || undefined,
          bank_document_no: form.bank_document_no || '',
          account: form.account || BANK,
        } : {}),
      });
      onDone(mode === 'now' ? t('orderAdvance.refundPaid') : t('orderAdvance.refundSent'));
    } catch (err) {
      setError(refusalText(err, t, 'orderAdvance.errSave'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      closeLabel={t('actions.close', { ns: 'common' })}
      closeOnBackdrop={false}
      title={t('orderAdvance.refundWindowTitle', { order: orderId })}
    >
      {info === null ? (
        <p className="form-hint">{error || t('actions.loadingPage', { ns: 'common' })}</p>
      ) : (
        <>
          <dl className="transfer-sums">
            <div><dt>{t('transfers.colCustomer')}</dt><dd>{info.customer_name || '—'}</dd></div>
            <div><dt>{t('orderAdvance.colReceived')}</dt><dd>{som(info.received)}</dd></div>
            <div><dt>{t('orderAdvance.colApplied')}</dt><dd>{som(info.applied)}</dd></div>
            <div><dt>{t('orderAdvance.colOpen')}</dt><dd>{som(info.refund_open)}</dd></div>
            <div><dt>{t('orderAdvance.colWired')}</dt><dd>{som(info.refunded)}</dd></div>
            <div className="transfer-sums__lead"><dt>{t('orderAdvance.colReturnable')}</dt><dd>{som(info.free)}</dd></div>
          </dl>
          {info.refunds?.length ? (
            <ul className="order-advance-refund-list" data-testid="refund-window-tasks">
              {info.refunds.map((r) => (
                <li key={r.id}>
                  {t('orderAdvance.taskLine', {
                    id: r.id,
                    amount: som(num(r.amount) - num(r.cancelled)),
                    paid: som(r.paid),
                    status: t(`orderAdvance.refund_${r.status}`),
                  })}
                </li>
              ))}
            </ul>
          ) : null}
          {num(info.free) > 0 ? (
            <>
              <div className="order-advance-modes" role="radiogroup" aria-label={t('orderAdvance.howReturned')}>
                <label>
                  <input type="radio" name="refund-mode" value="now" checked={mode === 'now'} onChange={() => setMode('now')} />
                  {' '}{t('orderAdvance.modeNow')}
                </label>
                <label>
                  <input type="radio" name="refund-mode" value="later" checked={mode === 'later'} onChange={() => setMode('later')} />
                  {' '}{t('orderAdvance.modeLater')}
                </label>
              </div>
              {mode === 'now' ? (
                <BankLineFields idPrefix="refund-now" form={form} setForm={setForm} />
              ) : (
                <div className="transfer-form">
                  <div className="transfer-field">
                    <label htmlFor="refund-later-amount">{t('transfers.fieldAmount')}</label>
                    <AmountInput
                      id="refund-later-amount"
                      wholeOnly
                      currency="UZS"
                      value={form.amount}
                      onChange={(e) => setForm({ ...form, amount: e.target.value })}
                    />
                  </div>
                </div>
              )}
              <p className="transfer-panel__hint">
                {mode === 'now' ? t('orderAdvance.modeNowHint') : t('orderAdvance.modeLaterHint')}
              </p>
              {error ? <p className="form-error" role="alert">{error}</p> : null}
              <div className="transfer-panel__actions">
                <button type="button" className="btn-primary" disabled={busy} onClick={submit}>
                  {mode === 'now' ? t('orderAdvance.actRefundNow') : t('orderAdvance.actRefundLater')}
                </button>
                <button type="button" className="btn-edit" disabled={busy} onClick={onClose}>
                  {t('actions.cancel', { ns: 'common' })}
                </button>
              </div>
            </>
          ) : (
            <p className="form-hint">{t('orderAdvance.nothingFree')}</p>
          )}
        </>
      )}
    </Modal>
  );
}
