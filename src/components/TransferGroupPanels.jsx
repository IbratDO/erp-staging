import React, { useCallback, useEffect, useRef, useState } from 'react';

import AmountInput from './AmountInput';
import api from '../utils/api';
import { formatPlainAmount } from '../utils/currencyFormat';
import { formatAppDate } from '../utils/localeFormat';
import {
  canCancelSaleReceipt,
  duplicateDecision,
  groupReceiptRefusal,
  isoDate,
  newIdempotencyKey,
  num,
} from '../utils/transferPaymentsHelpers';

/**
 * Billing grouped by sale (owner's specification, 2026-12-03): the two panels a sale row opens.
 *
 * * **One receipt for the whole sale.** The bank sent one figure; the server books it once and
 *   splits it across the items in their order, each filled before the next. The split shown under
 *   the amount is the server's own (`group_preview`), never worked out here, so what is shown is
 *   what will be saved.
 * * **The sale's history.** Whole-sale receipts with their split, and receipts typed against one
 *   item. A whole-sale receipt is cancelled only whole (owner, 2026-12-03).
 */

const PREVIEW_DEBOUNCE_MS = 300;

export function GroupReceiptPanel({ group, t, onDone, onError }) {
  const [form, setForm] = useState(() => ({
    amount: String(Math.round(num(group.remaining_amount))),
    value_date: isoDate(),
    bank_document_no: '',
    notes: '',
  }));
  // Fixed for this opening of the form: a double press or a retry is the same receipt.
  const keyRef = useRef(newIdempotencyKey());
  // What the form was opened against. If somebody records money on the sale meanwhile, the
  // server refuses with `changed_since_opened` rather than splitting figures nobody saw.
  const openedAt = useRef(group.remaining_amount);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [closedReason, setClosedReason] = useState('');
  const [needsClosedReason, setNeedsClosedReason] = useState(false);

  useEffect(() => {
    const amount = String(form.amount || '').trim();
    if (!amount || !/^\d+$/.test(amount) || Number(amount) <= 0) {
      setPreview(null);
      return undefined;
    }
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.post('/transfer-sales/group_preview/', {
          sale_group: group.sale_group, amount,
        });
        if (live) setPreview(data);
      } catch (err) {
        if (live) setPreview(null);
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [form.amount, group.sale_group]);

  const lineOf = (transferId) => group.lines.find((l) => l.id === transferId);

  const submit = async (confirmDuplicate = false) => {
    const refusal = groupReceiptRefusal(group, { amount: form.amount, valueDate: form.value_date });
    if (refusal) {
      onError(t(refusal.key, refusal.values));
      return;
    }
    setBusy(true);
    try {
      const { data } = await api.post('/transfer-sales/record_group_payment/', {
        sale_group: group.sale_group,
        amount: form.amount,
        value_date: form.value_date || undefined,
        bank_document_no: form.bank_document_no || '',
        notes: form.notes || '',
        idempotency_key: keyRef.current,
        expected_remaining: openedAt.current,
        closed_period_reason: closedReason || undefined,
        confirm_duplicate: confirmDuplicate || undefined,
      });
      onDone(data?.message || t('transfers.recordedSale'));
    } catch (err) {
      // The same bank receipt again (UAT 2026-12-05): refused outright, or asked about.
      const dup = duplicateDecision(err, t);
      if (dup?.kind === 'confirm' && !confirmDuplicate && window.confirm(dup.message)) {
        setBusy(false);
        await submit(true);
        return;
      }
      if (dup) {
        onError(dup.message);
        return;
      }
      const code = err?.response?.data?.code;
      setNeedsClosedReason(code === 'period_closed_reason_required');
      onError(err?.response?.data?.error || t('transfers.errRecord'));
    } finally {
      setBusy(false);
    }
  };

  const id = group.key;
  return (
    <div className="transfer-panel">
      <h3 className="transfer-panel__title">
        {t('transfers.saleReceiptTitle', { sale: group.ids_label })}
      </h3>
      <p className="transfer-panel__hint">
        {t('transfers.saleSummary', {
          customer: group.customer_name || '—', count: group.item_count,
        })}
      </p>
      <dl className="transfer-sums">
        <div><dt>{t('transfers.sumExpected')}</dt><dd>{formatPlainAmount(num(group.expected_amount), 0)}</dd></div>
        <div><dt>{t('transfers.sumReceived')}</dt><dd>{formatPlainAmount(num(group.received_amount), 0)}</dd></div>
        <div><dt>{t('transfers.sumWaived')}</dt><dd>{formatPlainAmount(num(group.waived_amount), 0)}</dd></div>
        <div className="transfer-sums__lead"><dt>{t('transfers.sumRemaining')}</dt><dd>{formatPlainAmount(num(group.remaining_amount), 0)}</dd></div>
      </dl>
      <div className="transfer-form">
        <div className="transfer-field">
          <label htmlFor={`sale-amount-${id}`}>{t('transfers.fieldAmount')}</label>
          <AmountInput
            id={`sale-amount-${id}`}
            wholeOnly
            currency="UZS"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
          />
          <small>{t('transfers.hintWholeSom')}</small>
        </div>
        <div className="transfer-field">
          <label htmlFor={`sale-date-${id}`}>{t('transfers.fieldValueDate')}</label>
          <input
            id={`sale-date-${id}`}
            type="date"
            max={isoDate()}
            value={form.value_date}
            onChange={(e) => setForm({ ...form, value_date: e.target.value })}
          />
          <small>{t('transfers.hintValueDate')}</small>
        </div>
        <div className="transfer-field">
          <label htmlFor={`sale-doc-${id}`}>{t('transfers.fieldDocument')}</label>
          <input
            id={`sale-doc-${id}`}
            value={form.bank_document_no}
            onChange={(e) => setForm({ ...form, bank_document_no: e.target.value })}
            placeholder="BD-77/2026"
          />
        </div>
        <div className="transfer-field transfer-field--grow">
          <label htmlFor={`sale-notes-${id}`}>{t('transfers.fieldNotes')}</label>
          <input
            id={`sale-notes-${id}`}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </div>
        {needsClosedReason ? (
          <div className="transfer-field transfer-field--grow transfer-field--warn">
            <label htmlFor={`sale-closed-${id}`}>{t('transfers.fieldClosedReason')}</label>
            <input
              id={`sale-closed-${id}`}
              value={closedReason}
              onChange={(e) => setClosedReason(e.target.value)}
            />
            <small>{t('transfers.closedReasonHint')}</small>
          </div>
        ) : null}
      </div>

      {preview?.allocations?.length ? (
        <div className="transfer-split">
          <h4 className="transfer-panel__subtitle">{t('transfers.splitTitle')}</h4>
          <small className="transfer-panel__hint">{t('transfers.splitHint')}</small>
          <div className="data-table-scroll">
            <table className="data-table" data-testid="sale-split">
              <thead>
                <tr>
                  <th>{t('transfers.colItem')}</th>
                  <th className="transfer-num">{t('transfers.colRemainingBefore')}</th>
                  <th className="transfer-num">{t('transfers.colThisReceipt')}</th>
                  <th className="transfer-num">{t('transfers.colRemainingAfter')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.allocations.map((a) => (
                  <tr key={a.transfer_sale}>
                    <td>#{a.sale} {lineOf(a.transfer_sale)?.product_name || ''}</td>
                    <td className="transfer-num">{formatPlainAmount(num(a.remaining_before), 0)}</td>
                    <td className="transfer-num transfer-num--lead">{formatPlainAmount(num(a.amount), 0)}</td>
                    <td className="transfer-num">{formatPlainAmount(num(a.remaining_after), 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="transfer-panel__actions">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => submit()}>
          {t('transfers.actSave')}
        </button>
        <button type="button" className="btn-edit" disabled={busy} onClick={() => onDone(null)}>
          {t('actions.cancel', { ns: 'common' })}
        </button>
      </div>
    </div>
  );
}

export function GroupHistoryPanel({ group, t, canFix, onChanged, onError }) {
  const [data, setData] = useState(null);
  const [cancelling, setCancelling] = useState(0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/transfer-sales/group_history/', {
        params: { sale_group: group.sale_group },
      });
      setData(res.data);
    } catch (err) {
      setData({ receipts: [] });
      onError(err?.response?.data?.error || t('transfers.errHistory'));
    }
  }, [group.sale_group, onError, t]);

  // Reloaded whenever the sale's figures change, so a receipt recorded meanwhile appears here.
  useEffect(() => { load(); }, [load, group.remaining_amount]);

  const saleOf = (transferId) => group.lines.find((l) => l.id === transferId);

  const cancel = async (row) => {
    if (!String(reason).trim()) {
      onError(t('transfers.errReasonRequired'));
      return;
    }
    const ok = window.confirm(t('transfers.confirmCancelReceipt', {
      id: row.id, amount: formatPlainAmount(num(row.amount), 0),
    }));
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api.post('/transfer-sales/reverse_group_payment/', {
        receipt: row.id, reason,
      });
      setCancelling(0);
      setReason('');
      onChanged(res.data?.message || t('transfers.cancelledReceipt'));
    } catch (err) {
      onError(err?.response?.data?.error || t('transfers.errCancelReceipt'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="transfer-panel">
      <h3 className="transfer-panel__title">
        {t('transfers.saleHistoryTitle', { sale: group.ids_label })}
      </h3>
      {data === null ? (
        <p className="form-hint">{t('actions.loadingPage', { ns: 'common' })}</p>
      ) : data.receipts.length === 0 ? (
        <p className="form-hint">{t('transfers.noReceipts')}</p>
      ) : (
        <div className="data-table-scroll">
          <table className="data-table" data-testid="sale-history">
            <thead>
              <tr>
                <th>{t('transfers.colValueDate')}</th>
                <th>{t('transfers.colKind')}</th>
                <th className="transfer-num">{t('transfers.colAmount')}</th>
                <th>{t('transfers.colSplit')}</th>
                <th>{t('transfers.colDocument')}</th>
                <th>{t('transfers.colEnteredBy')}</th>
                <th>{t('transfers.colNote')}</th>
                <th>{t('transfers.colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {data.receipts.map((row) => (
                <React.Fragment key={`${row.kind}-${row.id}`}>
                  <tr className={row.is_correction ? 'transfer-line--correction' : undefined}>
                    <td className="transfer-nowrap">{formatAppDate(row.value_date)}</td>
                    <td>
                      {row.kind === 'sale' ? t('transfers.kindSale') : t('transfers.kindItem')}
                    </td>
                    <td className="transfer-num">{formatPlainAmount(num(row.amount), 0)}</td>
                    <td>
                      {row.allocations.map((a) => (
                        <div key={a.transfer_sale} className="transfer-nowrap">
                          #{a.sale ?? saleOf(a.transfer_sale)?.sale}: {formatPlainAmount(num(a.amount), 0)}
                        </div>
                      ))}
                    </td>
                    <td>{row.bank_document_no || '—'}</td>
                    <td>{row.created_by || '—'}</td>
                    <td>
                      {row.notes || '—'}
                      {row.reversed_by ? (
                        <span className="transfer-note-flag">{t('transfers.wasCorrected')}</span>
                      ) : null}
                    </td>
                    <td>
                      {canFix && canCancelSaleReceipt(row) ? (
                        <button
                          type="button"
                          className="btn-edit"
                          disabled={busy}
                          aria-expanded={cancelling === row.id}
                          onClick={() => { setCancelling(cancelling === row.id ? 0 : row.id); setReason(''); }}
                        >
                          {t('transfers.actCancelReceipt')}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                  {cancelling === row.id ? (
                    <tr className="transfer-expanded">
                      <td colSpan={8}>
                        <div className="transfer-form">
                          <div className="transfer-field transfer-field--grow">
                            <label htmlFor={`sale-cancel-${row.id}`}>{t('transfers.fieldReason')}</label>
                            <input
                              id={`sale-cancel-${row.id}`}
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                            />
                            <small>{t('transfers.hintCancelReceipt')}</small>
                          </div>
                          <div className="transfer-panel__actions">
                            <button
                              type="button"
                              className="btn-danger-action"
                              disabled={busy}
                              onClick={() => cancel(row)}
                            >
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
