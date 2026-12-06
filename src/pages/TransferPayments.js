import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import AmountInput from '../components/AmountInput';
import BillingPayablesTable from '../components/BillingPayablesTable';
import FilterPanel from '../components/FilterPanel';
import SortableTh from '../components/SortableTh';
import { GroupHistoryPanel, GroupReceiptPanel } from '../components/TransferGroupPanels';
import { OrderAdvanceIncoming, OrderAdvanceRefunds } from '../components/OrderAdvancePanels';
import api from '../utils/api';
import { formatPlainAmount } from '../utils/currencyFormat';
import { formatAppDate } from '../utils/localeFormat';
import { useClientTableSort } from '../utils/tableSort';
import { usePermissions } from '../hooks/usePermissions';
import {
  canCorrect,
  correctionRefusal,
  duplicateDecision,
  groupTone,
  groupTotals,
  isClosed,
  isoDate,
  isSaleReceiptSlice,
  num,
  receiptRefusal,
  receivedOf,
  remainingOf,
  rowTone,
} from '../utils/transferPaymentsHelpers';
import './TablePage.css';
import './TransferPayments.css';

/**
 * The table's column count, so the expanded panels below a row span it.
 *
 * A literal `colSpan={9}` was repeated at four sites. Adding or removing a column left the
 * panels one cell narrow or one wide -- which does not fail, it just quietly breaks the layout
 * of the three things on this page somebody actually fills in.
 */
const COLUMNS = 10;

/**
 * How each column sorts. Module-level, so the sort hook's memo has a stable reference.
 *
 * **The money columns sort on the derived figure, not the stored one.** `remaining` is
 * `principal - received - waived`, computed in `transferPaymentsHelpers`; sorting on
 * `principal_amount` instead would order by what was promised rather than by what is still
 * owed, which is the opposite of what somebody chasing the money asked for.
 */
const SORT_ACCESSORS = {
  // Rows are sales now (Billing grouped by sale, 2026-12-03); a basket sorts by its newest line.
  sale: (g) => Math.max(0, ...(g.sale_ids || [])),
  sale_date: (g) => g.sale_date || '',
  customer: (g) => g.customer_name || '',
  items: (g) => Number(g.item_count) || 0,
  expected: (g) => num(g.expected_amount),
  received: (g) => num(g.received_amount),
  waived: (g) => num(g.waived_amount),
  remaining: (g) => num(g.remaining_amount),
  status: (g) => g.status || '',
};

/** The typed filters wait this long after the last keystroke before the server is asked. */
const FILTER_DEBOUNCE_MS = 350;

/**
 * Perechisleniye to'lovlari — bank transfers the shop is waiting for, and what has arrived.
 *
 * The till said "the bank will pay". This is where somebody reads the statement and says what
 * actually came. Two actions, and the difference between them is the whole point:
 *
 * * **Record a receipt** is the daily act. It books som into the bank account and takes the same
 *   figure off what the organisation owes — one asset becomes another, so nothing about the
 *   shop's worth changes and no profit is posted by hand.
 * * **Correct** is a reversing entry, **never an edit in place.** A figure somebody has acted on
 *   has to stay visible: the original receipt may already have released margin into a month that
 *   has been reported. So a mistake is cancelled and the right figure entered afresh, and both
 *   lines stay in the history.
 *
 * * **Write off the remainder** is the third, and the rarest: the shop stops expecting the money.
 *   No cash moves and no loss is posted by hand — the loss is the part of the cost the receipts
 *   never covered, and it falls out of the recognition rule. Its own permission, **withheld from
 *   the accountant**: recording money that arrived and deciding to stop expecting it are
 *   different acts, and the second is the owner's.
 *
 * Every refusal here is mirrored from the server rather than invented, so an accountant is told
 * what is wrong before pressing the button instead of after. The server is still the gate; see
 * `transferPaymentsHelpers`.
 */
const TransferPayments = () => {
  const { t, i18n } = useTranslation(['sales', 'common']);
  const { hasPermission } = usePermissions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busyId, setBusyId] = useState(0);

  /**
   * Which side of the bank the page is showing.
   *
   * **`receive` is the default, because it is what this page has always been.** The owner's split
   * of 2026-11-22 added the money-out side beside it; opening on the new tab would move the page
   * out from under everybody who uses it daily to read the statement.
   *
   * Local state and not a route: both tabs are the same permission (`transfer.view`) and the same
   * question asked in two directions. The Online/Billing split above is a route precisely because
   * those two are *different* permissions, and a tab strip cannot be a gate -- the note on the
   * To'lovlar nazorati shell says so.
   */
  const [activeTab, setActiveTab] = useState('receive');

  // What the list is showing. `open` is the default, because a fully received record turns green
  // and offers nothing further, so it is only ever in the way.
  const [scope, setScope] = useState('open');
  const [saleQuery, setSaleQuery] = useState('');
  const [documentQuery, setDocumentQuery] = useState('');
  const [customerQuery, setCustomerQuery] = useState('');
  // The owner's toggle (2026-12-03): the range reads the sale's date or the bank's value date.
  const [dateField, setDateField] = useState('sale');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // Which sales are opened to show their items, and which sale-level panel is open (one at a time).
  const [expanded, setExpanded] = useState(() => new Set());
  const [groupPanel, setGroupPanel] = useState({ key: '', kind: '' });

  /**
   * **What the server has actually been asked for, which lags what is typed.**
   *
   * `load` is a request, and it was wired straight to the text boxes: typing `BD-77/2026` sent
   * ten GETs, any of which could answer out of order and leave the table showing the rows for a
   * prefix of what is in the box. The dropdown is deliberately *not* debounced -- a choice from
   * a list is finished the moment it is made, and waiting on it would only feel slow.
   */
  const [applied, setApplied] = useState({ sale: '', document: '', customer: '' });
  useEffect(() => {
    const timer = setTimeout(() => {
      // **Returns the same object when nothing actually changed**, which is load-bearing: `load`
      // depends on this value by identity, so handing back a fresh object with identical fields
      // would refetch -- once on arrival, and again every time somebody types a character and
      // deletes it.
      setApplied((prev) => {
        const sale = saleQuery.trim();
        const document = documentQuery.trim();
        const customer = customerQuery.trim();
        if (prev.sale === sale && prev.document === document && prev.customer === customer) {
          return prev;
        }
        return { sale, document, customer };
      });
    }, FILTER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [saleQuery, documentQuery, customerQuery]);

  // Client-side, and honest about it: the endpoint is unpaginated, so every row the filters left
  // is already here and ordering them cannot produce a confidently wrong answer.
  const sort = useClientTableSort(SORT_ACCESSORS, { col: 'sale', dir: 'desc' });
  // The rendered table, so the download gives what is on the screen -- current filters, current
  // sort. See `utils/tableCsv`.
  const tableRef = useRef(null);
  const [exporting, setExporting] = useState(false);

  // One row's receipt form open at a time, so there is no chance of pressing the button on one
  // row with another row's figures in the boxes. The same reasoning the Click page's id box uses.
  const [receiptFor, setReceiptFor] = useState(0);
  const [form, setForm] = useState({ amount: '', value_date: '', bank_document_no: '', notes: '' });
  // **The month lock's reason, asked for only once the server has said the period is closed.**
  // Not a field on the form from the start: a cashier recording this morning's money must never
  // see it, or the exception becomes the shape of the ordinary case.
  const [closedReason, setClosedReason] = useState('');
  const [needsClosedReason, setNeedsClosedReason] = useState(false);

  // The expanded history, and the correction box inside it — again one at a time.
  const [historyFor, setHistoryFor] = useState(0);
  const [history, setHistory] = useState(null);
  const [correctingId, setCorrectingId] = useState(0);
  const [correctionReason, setCorrectionReason] = useState('');

  const canRecord = hasPermission('transfer.record_payment');
  const canFix = hasPermission('transfer.correct');
  const canWaive = hasPermission('transfer.forgive');

  /**
   * Whether the money-out tab is offered at all.
   *
   * **The tab is only shown to somebody who can read its rows.** The page is reached on
   * `transfer.view`; the rows come from `/payables/`, whose list falls through to the CRUD
   * fallback and so to `payables.view`. Offered unconditionally, a reader holding the first and
   * not the second presses the tab and is refused by it -- which is worse than not seeing it: an
   * error says the shop's system is broken where a missing tab says this is not your job.
   *
   * It is a courtesy and not a gate -- the server refuses either way, and the note on the
   * To'lovlar nazorati shell says a tab strip cannot be a gate. Same arrangement as that shell,
   * which renders only the subtabs the reader may open.
   *
   * **The Buxgalter role was the case this was written for, and on 2026-11-22 the owner granted
   * her `payables.view`** (migration **0176**), so she now sees both tabs. The check stays all the
   * same: it is the general rule rather than a workaround for one role, and the next narrow role
   * added without that code would otherwise get a tab that only errors. Note the grant needs its
   * seeding migration to have run -- a code nothing has a row for is refused for everybody.
   */
  const canSeePayables = hasPermission('payables.view');

  // The write-off box, kept separate from the receipt form so neither can be submitted with the
  // other's text in it -- the same reasoning the Click page uses for its two boxes.
  const [waivingFor, setWaivingFor] = useState(0);
  const [waiveReason, setWaiveReason] = useState('');

  /** The filters as the server reads them -- shared by the list and the Excel download. */
  const filterParams = useCallback(() => {
    const params = { scope };
    if (applied.sale) params.sale = applied.sale;
    if (applied.document) params.bank_document_no = applied.document;
    if (applied.customer) params.customer_name = applied.customer;
    if (dateFrom || dateTo) {
      params.date_field = dateField;
      if (dateFrom) params.date_from = dateFrom;
      if (dateTo) params.date_to = dateTo;
    }
    return params;
  }, [scope, applied, dateField, dateFrom, dateTo]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // One row per sale, its items nested (spec §1-2). A filter on any item brings its whole
      // basket, so a total is never one item's figure printed as the sale's.
      const { data } = await api.get('/transfer-sales/groups/', { params: filterParams() });
      // The endpoint is unpaginated, like Qarzdorlik's: these are rows somebody is chasing, and
      // there are never many open at once. `results` is read anyway so turning pagination on
      // later needs no change here.
      setRows(Array.isArray(data) ? data : (data?.results || []));
      setError('');
    } catch (err) {
      setError(err?.response?.data?.error || t('transfers.errLoad'));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [filterParams, t]);

  useEffect(() => { load(); }, [load]);

  const toggleExpanded = (key) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleGroupPanel = (key, kind) => {
    setGroupPanel((prev) => (prev.key === key && prev.kind === kind ? { key: '', kind: '' } : { key, kind }));
    setReceiptFor(0);
    setWaivingFor(0);
  };

  /** Spec §13: the server's Excel, with the receipt IDs and dates the screen has no room for. */
  const downloadExcel = async () => {
    setExporting(true);
    try {
      const res = await api.get('/transfer-sales/export/', {
        params: { ...filterParams(), lang: (i18n.language || 'uz').slice(0, 2) },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `billing-${isoDate()}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      refuse(t('transfers.errExport'));
    } finally {
      setExporting(false);
    }
  };

  const say = (text) => { setMessage(text); setError(''); };
  const refuse = (text) => { setError(text); setMessage(''); };
  // Stable, because the order-advance sections load in an effect that depends on it -- a fresh
  // function every render would refetch on every render.
  const notify = useCallback((text, kind) => {
    if (kind === 'error') { setError(text); setMessage(''); } else { setMessage(text); setError(''); }
  }, []);

  const openReceipt = (row) => {
    setReceiptFor(row.id === receiptFor ? 0 : row.id);
    setCorrectingId(0);
    // A reason belongs to the attempt that asked for it, not to the page.
    setClosedReason('');
    setNeedsClosedReason(false);
    // Pre-filled with today and with what is still expected, because that is what the statement
    // usually says. Pre-filling is safe here precisely because both are refused when wrong: the
    // amount against the remainder, the date against today.
    setForm({
      amount: String(Math.round(remainingOf(row))),
      value_date: isoDate(),
      bank_document_no: '',
      notes: '',
    });
  };

  const submitReceipt = async (row, confirmDuplicate = false) => {
    const refusal = receiptRefusal(row, form);
    if (refusal) {
      refuse(t(refusal.key, refusal.values));
      return;
    }
    setBusyId(row.id);
    try {
      const { data } = await api.post(`/transfer-sales/${row.id}/record_payment/`, {
        amount: form.amount,
        value_date: form.value_date || undefined,
        bank_document_no: form.bank_document_no || '',
        notes: form.notes || '',
        closed_period_reason: closedReason || undefined,
        confirm_duplicate: confirmDuplicate || undefined,
      });
      say(data?.message || t('transfers.recorded'));
      setReceiptFor(0);
      setClosedReason('');
      setNeedsClosedReason(false);
      if (historyFor === row.id) await loadHistory(row.id);
      await load();
    } catch (err) {
      // The same bank receipt again (UAT 2026-12-05): refused outright, or asked about.
      const dup = duplicateDecision(err, t);
      if (dup?.kind === 'confirm' && !confirmDuplicate && window.confirm(dup.message)) {
        setBusyId(0);
        await submitReceipt(row, true);
        return;
      }
      if (dup) {
        refuse(dup.message);
        return;
      }
      const code = err?.response?.data?.code;
      // `period_closed_reason_required` means the owner may post it but has to say why, so the
      // field appears rather than the attempt simply failing. `period_closed` means they may
      // not, and no field is offered — see `period_lock.ClosedPeriodError`.
      setNeedsClosedReason(code === 'period_closed_reason_required');
      refuse(err?.response?.data?.error || t('transfers.errRecord'));
    } finally {
      setBusyId(0);
    }
  };

  const submitWaiver = async (row) => {
    if (!waiveReason.trim()) {
      refuse(t('transfers.errReasonRequired'));
      return;
    }
    // **Asks once, and names the amount being given up.** This turns an asset into a loss and
    // there is no undoing it from this page; a confirm that only asks is one people learn to
    // dismiss.
    const ok = window.confirm(t('transfers.confirmWaive', {
      amount: formatPlainAmount(remainingOf(row), 0),
      customer: row.customer_name || '',
    }));
    if (!ok) return;

    setBusyId(row.id);
    try {
      const { data } = await api.post(`/transfer-sales/${row.id}/waive/`, {
        reason: waiveReason,
      });
      say(data?.message || t('transfers.waived'));
      setWaivingFor(0);
      setWaiveReason('');
      await load();
    } catch (err) {
      refuse(err?.response?.data?.error || t('transfers.errWaive'));
    } finally {
      setBusyId(0);
    }
  };

  const loadHistory = useCallback(async (id) => {
    try {
      const { data } = await api.get(`/transfer-sales/${id}/payment_history/`);
      setHistory(data);
    } catch (err) {
      setHistory(null);
      refuse(err?.response?.data?.error || t('transfers.errHistory'));
    }
  }, [t]);

  const toggleHistory = async (row) => {
    if (historyFor === row.id) {
      setHistoryFor(0);
      setHistory(null);
      return;
    }
    setHistoryFor(row.id);
    setHistory(null);
    setCorrectingId(0);
    await loadHistory(row.id);
  };

  const submitCorrection = async (row, line) => {
    const refusal = correctionRefusal(line, correctionReason);
    if (refusal) {
      refuse(t(refusal.key));
      return;
    }
    // **Asks once, and names what is about to be undone rather than saying "are you sure".** This
    // takes money back out of the bank account; a confirm that only asks is one people learn to
    // dismiss.
    const ok = window.confirm(t('transfers.confirmCorrect', {
      amount: formatPlainAmount(num(line.amount), 0),
      id: line.id,
    }));
    if (!ok) return;

    setBusyId(row.id);
    try {
      const { data } = await api.post(`/transfer-sales/${row.id}/correct_payment/`, {
        payment: line.id,
        reason: correctionReason,
      });
      say(data?.message || t('transfers.corrected'));
      setCorrectingId(0);
      setCorrectionReason('');
      await loadHistory(row.id);
      await load();
    } catch (err) {
      refuse(err?.response?.data?.error || t('transfers.errCorrect'));
    } finally {
      setBusyId(0);
    }
  };

  /** One item's row and its own panels -- unchanged acts, now also nested under its sale. */
  const renderLine = (row, nested = false) => {
              const tone = rowTone(row);
              const busy = busyId === row.id;
              const closed = isClosed(row);
              const recording = receiptFor === row.id;
              const waiving = waivingFor === row.id;
              const showing = historyFor === row.id;
              return (
                <React.Fragment key={row.id}>
                  <tr className={`transfer-row transfer-row--${tone}`}>
                    <td className={nested ? 'transfer-line-id--nested' : undefined}>
                      {nested ? '↳ ' : ''}#{row.sale}
                    </td>
                    <td className="transfer-nowrap">
                      {row.sale_date ? formatAppDate(row.sale_date) : '—'}
                    </td>
                    <td>{nested ? '' : (row.customer_name || '—')}</td>
                    <td>{row.product_name || '—'}</td>
                    <td className="transfer-num">{formatPlainAmount(num(row.principal_amount), 0)}</td>
                    <td className="transfer-num">{formatPlainAmount(receivedOf(row), 0)}</td>
                    <td className="transfer-num">{formatPlainAmount(num(row.waived_amount), 0)}</td>
                    {/* Emphasised, because it is the figure the page exists to show. */}
                    <td className="transfer-num transfer-num--lead">
                      {formatPlainAmount(remainingOf(row), 0)}
                    </td>
                    <td>
                      {/* A pill, not bare text. The state used to live only in a 3px band on
                          the first cell, which is all but invisible on a wide table scrolled
                          sideways — so the one thing the owner asked to be obvious was the
                          one thing that was not. The band stays; this is what carries it. */}
                      <span className={`transfer-pill transfer-pill--${row.status}`}>
                        {t(`transfers.status_${row.status}`)}
                      </span>
                    </td>
                    <td>
                      <div className="transfer-actions">
                        {/* A fully received record offers nothing further — the owner's rule.
                            The history stays reachable, because that is reading, not acting. */}
                        {canRecord && !closed ? (
                          <button
                            type="button"
                            className="btn-primary"
                            disabled={busy}
                            aria-expanded={recording}
                            onClick={() => openReceipt(row)}
                          >
                            {t('transfers.actRecord')}
                          </button>
                        ) : null}
                        {/* Offered only to whoever holds `transfer.forgive`, and only while
                            something is still expected: there is nothing to give up on a row
                            that is already settled. The server refuses both cases anyway. */}
                        {canWaive && !closed ? (
                          <button
                            type="button"
                            className="btn-danger-action"
                            disabled={busy}
                            aria-expanded={waiving}
                            onClick={() => {
                              setWaivingFor(waiving ? 0 : row.id);
                              setWaiveReason('');
                              setReceiptFor(0);
                            }}
                          >
                            {t('transfers.actWaive')}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="btn-edit"
                          aria-expanded={showing}
                          onClick={() => toggleHistory(row)}
                        >
                          {showing ? t('transfers.actHide') : t('transfers.actHistory')}
                        </button>
                      </div>
                    </td>
                  </tr>

                  {recording ? (
                    <tr className="transfer-expanded">
                      <td colSpan={COLUMNS}>
                        <div className="transfer-panel">
                          <h3 className="transfer-panel__title">{t('transfers.actRecord')}</h3>
                          <p className="transfer-panel__hint">
                            {t('transfers.reference', { reference: row.payment_reference })}
                          </p>
                          <div className="transfer-form">
                            <div className="transfer-field">
                              <label htmlFor={`transfer-amount-${row.id}`}>
                                {t('transfers.fieldAmount')}
                              </label>
                              {/* `wholeOnly`: the som ledger takes no tiyin, so the field
                                  refuses the decimal point outright rather than letting one
                                  be typed and then refused by the server. */}
                              <AmountInput
                                id={`transfer-amount-${row.id}`}
                                wholeOnly
                                currency="UZS"
                                value={form.amount}
                                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                              />
                              <small>{t('transfers.hintWholeSom')}</small>
                            </div>
                            <div className="transfer-field">
                              {/* The day the money reached the bank, off the statement — not
                                  the day it is being typed. The profit belongs to the month
                                  the money arrived, and reading the typing date instead would
                                  move profit between closed months. */}
                              <label htmlFor={`transfer-date-${row.id}`}>
                                {t('transfers.fieldValueDate')}
                              </label>
                              <input
                                id={`transfer-date-${row.id}`}
                                type="date"
                                max={isoDate()}
                                value={form.value_date}
                                onChange={(e) => setForm({ ...form, value_date: e.target.value })}
                              />
                              <small>{t('transfers.hintValueDate')}</small>
                            </div>
                            <div className="transfer-field">
                              <label htmlFor={`transfer-doc-${row.id}`}>
                                {t('transfers.fieldDocument')}
                              </label>
                              <input
                                id={`transfer-doc-${row.id}`}
                                value={form.bank_document_no}
                                onChange={(e) => setForm({ ...form, bank_document_no: e.target.value })}
                                placeholder="BD-77/2026"
                              />
                            </div>
                            <div className="transfer-field transfer-field--grow">
                              <label htmlFor={`transfer-notes-${row.id}`}>
                                {t('transfers.fieldNotes')}
                              </label>
                              <input
                                id={`transfer-notes-${row.id}`}
                                value={form.notes}
                                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                              />
                            </div>
                            {needsClosedReason ? (
                              <div className="transfer-field transfer-field--grow transfer-field--warn">
                                <label htmlFor={`transfer-closed-${row.id}`}>
                                  {t('transfers.fieldClosedReason')}
                                </label>
                                <input
                                  id={`transfer-closed-${row.id}`}
                                  value={closedReason}
                                  onChange={(e) => setClosedReason(e.target.value)}
                                />
                                <small>{t('transfers.closedReasonHint')}</small>
                              </div>
                            ) : null}
                          </div>
                          <div className="transfer-panel__actions">
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={busy}
                              onClick={() => submitReceipt(row)}
                            >
                              {t('transfers.actSave')}
                            </button>
                            <button
                              type="button"
                              className="btn-edit"
                              disabled={busy}
                              onClick={() => setReceiptFor(0)}
                            >
                              {t('actions.cancel', { ns: 'common' })}
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}

                  {waiving ? (
                    <tr className="transfer-expanded">
                      <td colSpan={COLUMNS}>
                        <div className="transfer-panel transfer-panel--danger">
                          <h3 className="transfer-panel__title">{t('transfers.actWaive')}</h3>
                          <p className="transfer-panel__hint">
                            {t('transfers.waiveHint', {
                              amount: formatPlainAmount(remainingOf(row), 0),
                            })}
                          </p>
                          <div className="transfer-form">
                            <div className="transfer-field transfer-field--grow">
                              <label htmlFor={`transfer-waive-${row.id}`}>
                                {t('transfers.fieldWaiveReason')}
                              </label>
                              <input
                                id={`transfer-waive-${row.id}`}
                                value={waiveReason}
                                onChange={(e) => setWaiveReason(e.target.value)}
                              />
                            </div>
                          </div>
                          <div className="transfer-panel__actions">
                            <button
                              type="button"
                              className="btn-danger-action"
                              disabled={busy}
                              onClick={() => submitWaiver(row)}
                            >
                              {t('transfers.actWaiveConfirm')}
                            </button>
                            <button
                              type="button"
                              className="btn-edit"
                              disabled={busy}
                              onClick={() => setWaivingFor(0)}
                            >
                              {t('actions.cancel', { ns: 'common' })}
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}

                  {showing ? (
                    <tr className="transfer-expanded">
                      <td colSpan={COLUMNS}>
                        <div className="transfer-panel">
                          {/*
                            The owner's three-row table from the specification. Shown above the
                            receipt history because it answers the question somebody opens the
                            row to ask -- where is this sale's money, and what has it earned --
                            where the history answers how it got there.

                            **The profit column is cost recovery, not the pro-rata split the
                            specification drew.** The owner was shown both and chose this:
                            nothing is profit until the goods cost is back, so "Olingan pul"
                            reads zero until then and rises quickly after. That is the number
                            people will query, which is why the hint under the table says so.
                          */}
                          {history?.breakdown ? (
                            <div className="transfer-breakdown">
                              <table className="data-table transfer-breakdown__table">
                                <thead>
                                  <tr>
                                    <th>{t('transfers.colPaymentState')}</th>
                                    <th className="transfer-num">{t('transfers.colSumma')}</th>
                                    <th className="transfer-num">{t('transfers.colGrossProfit')}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {history.breakdown.rows.map((line) => (
                                    <tr key={line.kind}>
                                      <td>{t(`transfers.row_${line.kind}`)}</td>
                                      <td className="transfer-num">
                                        {formatPlainAmount(num(line.amount_uzs), 0)}
                                      </td>
                                      <td className="transfer-num">
                                        ${formatPlainAmount(line.profit_usd)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                                <tfoot>
                                  <tr>
                                    <th>{t('transfers.rowTotal')}</th>
                                    <th className="transfer-num">
                                      {formatPlainAmount(num(history.breakdown.total.amount_uzs), 0)}
                                    </th>
                                    <th className="transfer-num">
                                      ${formatPlainAmount(history.breakdown.total.profit_usd)}
                                    </th>
                                  </tr>
                                </tfoot>
                              </table>
                              <small className="transfer-panel__hint">
                                {t('transfers.breakdownHint', {
                                  cost: formatPlainAmount(
                                    history.breakdown.goods_cost_usd * history.breakdown.rate, 0,
                                  ),
                                })}
                              </small>
                            </div>
                          ) : null}

                          <h3 className="transfer-panel__title">{t('transfers.actHistory')}</h3>
                          {history === null ? (
                            <p className="form-hint">{t('actions.loadingPage', { ns: 'common' })}</p>
                          ) : history.payments.length === 0 ? (
                            <p className="form-hint">{t('transfers.noReceipts')}</p>
                          ) : (
                            <div className="data-table-scroll">
                              <table className="data-table">
                                <thead>
                                  <tr>
                                    <th>{t('transfers.colValueDate')}</th>
                                    <th className="transfer-num">{t('transfers.colAmount')}</th>
                                    <th className="transfer-num">{t('transfers.colRemainingAfter')}</th>
                                    <th>{t('transfers.colDocument')}</th>
                                    <th>{t('transfers.colEnteredBy')}</th>
                                    <th>{t('transfers.colNote')}</th>
                                    <th>{t('transfers.colActions')}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {history.payments.map((line) => (
                                    <React.Fragment key={line.id}>
                                      <tr className={line.is_correction ? 'transfer-line--correction' : undefined}>
                                        <td className="transfer-nowrap">{formatAppDate(line.value_date)}</td>
                                        <td className="transfer-num">{formatPlainAmount(num(line.amount), 0)}</td>
                                        <td className="transfer-num">{formatPlainAmount(num(line.remaining_after), 0)}</td>
                                        <td>{line.bank_document_no || '—'}</td>
                                        <td>{line.created_by || '—'}</td>
                                        <td>
                                          {line.notes || '—'}
                                          {line.reversed_by ? (
                                            <span className="transfer-note-flag">
                                              {t('transfers.wasCorrected')}
                                            </span>
                                          ) : null}
                                        </td>
                                        <td>
                                          {canFix && canCorrect(line) ? (
                                            <button
                                              type="button"
                                              className="btn-edit"
                                              disabled={busy}
                                              aria-expanded={correctingId === line.id}
                                              onClick={() => {
                                                setCorrectingId(
                                                  correctingId === line.id ? 0 : line.id,
                                                );
                                                setCorrectionReason('');
                                              }}
                                            >
                                              {t('transfers.actCorrect')}
                                            </button>
                                          ) : isSaleReceiptSlice(line) ? (
                                            <small className="transfer-panel__hint">
                                              {t('transfers.partOfSaleReceipt', { id: line.receipt })}
                                            </small>
                                          ) : null}
                                        </td>
                                      </tr>
                                      {correctingId === line.id ? (
                                        <tr className="transfer-expanded">
                                          <td colSpan={7}>
                                            <div className="transfer-form">
                                              <div className="transfer-field transfer-field--grow">
                                                <label htmlFor={`transfer-fix-${line.id}`}>
                                                  {t('transfers.fieldReason')}
                                                </label>
                                                <input
                                                  id={`transfer-fix-${line.id}`}
                                                  value={correctionReason}
                                                  onChange={(e) => setCorrectionReason(e.target.value)}
                                                />
                                                <small>{t('transfers.hintCorrect')}</small>
                                              </div>
                                              <div className="transfer-panel__actions">
                                                <button
                                                  type="button"
                                                  className="btn-danger-action"
                                                  disabled={busy}
                                                  onClick={() => submitCorrection(row, line)}
                                                >
                                                  {t('transfers.actCorrectConfirm')}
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
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              );
  };

  const totals = groupTotals(rows);
  const visible = sort.sortRows(rows);

  return (
    <div className="page-container transfer-page">
      <div className="page-header">
        <h1>{t('paymentsControl.tabTransfer')}</h1>
      </div>
      {/*
        The two sides of the bank, as subtabs -- the arrangement Debitor/Kreditor uses, which is
        what the owner asked for. Classed rather than styled inline: this page was brought onto the
        house patterns on 2026-11-09 and the Debitor/Kreditor strip it copies is the last hand-
        rolled one left, so copying its inline styles would have reintroduced what that pass
        removed. The two tones match it all the same -- green for money coming in, red for money
        going out -- because somebody who knows that page should not have to learn this one.
      */}
      <div className="billing-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'receive'}
          className={`billing-tab billing-tab--receive${activeTab === 'receive' ? ' billing-tab--active' : ''}`}
          onClick={() => setActiveTab('receive')}
        >
          {t('transfers.tabReceive')}
        </button>
        {canSeePayables ? (
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pay'}
          className={`billing-tab billing-tab--pay${activeTab === 'pay' ? ' billing-tab--active' : ''}`}
          onClick={() => setActiveTab('pay')}
        >
          {t('transfers.tabPay')}
        </button>
        ) : null}
      </div>

      {activeTab === 'pay' && canSeePayables ? (
        <>
          {error ? <div className="notification-banner error">{error}</div> : null}
          {message ? <div className="notification-banner success">{message}</div> : null}
          {/* Bank advances being sent back (spec 2026-12-06): opened from Kreditorlik, paid here. */}
          <OrderAdvanceRefunds canRecord={canRecord} canFix={canFix} notify={notify} />
          <BillingPayablesTable />
        </>
      ) : null}

      {activeTab === 'receive' || !canSeePayables ? (
      <>
      <p className="page-intro">{t('transfers.intro')}</p>

      {/*
        The house filter panel, which this page was not using. It starts closed, reflows on a
        phone instead of sitting in a fixed-width row, and — the part that matters — carries a
        count of how many filters differ from how the page loaded. Filters that sat open and
        scrolled out of sight are how somebody concludes there is nothing to chase while a sale
        id is still in the box.
      */}
      <FilterPanel
        title={t('filters.title', { ns: 'common' })}
        filters={{
          scope, sale: saleQuery, document: documentQuery, customer: customerQuery,
          dateFrom, dateTo,
        }}
      >
        <div className="filter-toolbar">
          <div className="filter-field">
            <label htmlFor="transfer-scope">{t('transfers.filterScope')}</label>
            <select
              id="transfer-scope"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="open">{t('transfers.scopeOpen')}</option>
              {/* Yopilgan — the owner's request of 2026-11-22. Fully received and written off
                  together: the shop has stopped waiting for the money either way, which is the
                  question this filter asks. Between them these three cover every row, so
                  nothing is reachable under "Barchasi" and under nothing else. */}
              <option value="closed">{t('transfers.scopeClosed')}</option>
              <option value="all">{t('transfers.scopeAll')}</option>
            </select>
          </div>
          <div className="filter-field">
            <label htmlFor="transfer-sale">{t('transfers.filterSale')}</label>
            <input
              id="transfer-sale"
              type="text"
              inputMode="numeric"
              value={saleQuery}
              onChange={(e) => setSaleQuery(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="12547"
            />
          </div>
          {/* The one cross-sale query. One statement line settling several sales quotes the same
              document number on each receipt — the split is made by hand, by sale, on purpose —
              so this is what answers "what did that bank line pay for?". */}
          <div className="filter-field filter-field--grow">
            <label htmlFor="transfer-document">{t('transfers.filterDocument')}</label>
            <input
              id="transfer-document"
              type="text"
              value={documentQuery}
              onChange={(e) => setDocumentQuery(e.target.value)}
              placeholder="BD-77/2026"
            />
          </div>
          <div className="filter-field">
            <label htmlFor="transfer-customer">{t('transfers.filterCustomer')}</label>
            <input
              id="transfer-customer"
              type="text"
              value={customerQuery}
              onChange={(e) => setCustomerQuery(e.target.value)}
            />
          </div>
          <div className="filter-field">
            <label htmlFor="transfer-date-field">{t('transfers.filterDateField')}</label>
            <select
              id="transfer-date-field"
              value={dateField}
              onChange={(e) => setDateField(e.target.value)}
            >
              <option value="sale">{t('transfers.dateFieldSale')}</option>
              <option value="receipt">{t('transfers.dateFieldReceipt')}</option>
            </select>
          </div>
          <div className="filter-field">
            <label htmlFor="transfer-date-from">{t('transfers.filterDateFrom')}</label>
            <input
              id="transfer-date-from"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>
          <div className="filter-field">
            <label htmlFor="transfer-date-to">{t('transfers.filterDateTo')}</label>
            <input
              id="transfer-date-to"
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>
        </div>
      </FilterPanel>

      {/* The house banners. The success line used to be a `success-message` class that has no
          stylesheet anywhere, so it rendered as bare green text while every other page in the
          app showed a filled banner. */}
      {error ? <div className="notification-banner error">{error}</div> : null}
      {message ? <div className="notification-banner success">{message}</div> : null}

      {/* Orders whose advance was agreed by bank transfer (spec 2026-12-06): their own card,
          because an order is not a sale -- nothing is owed for goods yet. Above the sales table,
          which is long; at the foot of the page nobody found it. */}
      <OrderAdvanceIncoming canRecord={canRecord} canFix={canFix} notify={notify} />

      <div className="table-card">
        <div className="table-card__toolbar table-card__toolbar--with-title">
          <h2>
            {t('transfers.tableTitle')}
            {loading ? null : (
              <span className="transfer-count">
                {t('transfers.rowCount', { count: rows.length })}
              </span>
            )}
          </h2>
          {visible.length ? (
            <button
              type="button"
              className="btn-edit table-download-btn"
              disabled={exporting}
              onClick={downloadExcel}
            >
              {t('transfers.actExport')}
            </button>
          ) : null}
        </div>

        {loading ? (
          <div className="loading-screen">{t('actions.loadingPage', { ns: 'common' })}</div>
        ) : rows.length === 0 ? (
          <p className="form-hint">{t('transfers.empty')}</p>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table data-table--wide" ref={tableRef}>
              <thead>
                <tr>
                  <SortableTh columnId="sale" sortCol={sort.sortCol} sortDir={sort.sortDir} onSort={sort.onHeaderClick}>
                    {t('transfers.colSale')}
                  </SortableTh>
                  <SortableTh columnId="sale_date" sortCol={sort.sortCol} sortDir={sort.sortDir} onSort={sort.onHeaderClick}>
                    {t('transfers.colDate')}
                  </SortableTh>
                  <SortableTh columnId="customer" sortCol={sort.sortCol} sortDir={sort.sortDir} onSort={sort.onHeaderClick}>
                    {t('transfers.colCustomer')}
                  </SortableTh>
                  <SortableTh columnId="items" sortCol={sort.sortCol} sortDir={sort.sortDir} onSort={sort.onHeaderClick}>
                    {t('transfers.colItems')}
                  </SortableTh>
                  <SortableTh className="transfer-num" columnId="expected" sortCol={sort.sortCol} sortDir={sort.sortDir} onSort={sort.onHeaderClick}>
                    {t('transfers.colExpected')}
                  </SortableTh>
                  <SortableTh className="transfer-num" columnId="received" sortCol={sort.sortCol} sortDir={sort.sortDir} onSort={sort.onHeaderClick}>
                    {t('transfers.colReceived')}
                  </SortableTh>
                  <SortableTh className="transfer-num" columnId="waived" sortCol={sort.sortCol} sortDir={sort.sortDir} onSort={sort.onHeaderClick}>
                    {t('transfers.colWaived')}
                  </SortableTh>
                  {/* The column somebody came here to sort by: what is still owed. */}
                  <SortableTh className="transfer-num" columnId="remaining" sortCol={sort.sortCol} sortDir={sort.sortDir} onSort={sort.onHeaderClick}>
                    {t('transfers.colRemaining')}
                  </SortableTh>
                  <SortableTh columnId="status" sortCol={sort.sortCol} sortDir={sort.sortDir} onSort={sort.onHeaderClick}>
                    {t('transfers.colStatus')}
                  </SortableTh>
                  <th>{t('transfers.colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((group) => {
                  // A sale with one item stays a plain row (spec §2): nothing to expand.
                  if (group.item_count === 1) return renderLine(group.lines[0]);
                  const open = expanded.has(group.key);
                  const closed = isClosed(group);
                  const panel = groupPanel.key === group.key ? groupPanel.kind : '';
                  return (
                    <React.Fragment key={group.key}>
                      <tr className={`transfer-row transfer-row--${groupTone(group)} transfer-row--group`}>
                        <td>
                          <button
                            type="button"
                            className="transfer-expand"
                            aria-expanded={open}
                            aria-label={open ? t('transfers.collapseGroup') : t('transfers.expandGroup')}
                            onClick={() => toggleExpanded(group.key)}
                          >
                            {open ? '▾' : '▸'}
                          </button>
                          {' '}{group.ids_label}
                        </td>
                        <td className="transfer-nowrap">
                          {group.sale_date ? formatAppDate(group.sale_date) : '—'}
                        </td>
                        <td>{group.customer_name || '—'}</td>
                        <td>{t('transfers.itemCount', { count: group.item_count })}</td>
                        <td className="transfer-num">{formatPlainAmount(num(group.expected_amount), 0)}</td>
                        <td className="transfer-num">{formatPlainAmount(num(group.received_amount), 0)}</td>
                        <td className="transfer-num">{formatPlainAmount(num(group.waived_amount), 0)}</td>
                        <td className="transfer-num transfer-num--lead">
                          {formatPlainAmount(num(group.remaining_amount), 0)}
                        </td>
                        <td>
                          <span className={`transfer-pill transfer-pill--${group.status}`}>
                            {t(`transfers.groupStatus_${group.status}`)}
                          </span>
                        </td>
                        <td>
                          <div className="transfer-actions">
                            {canRecord && !closed ? (
                              <button
                                type="button"
                                className="btn-primary"
                                aria-expanded={panel === 'receipt'}
                                onClick={() => toggleGroupPanel(group.key, 'receipt')}
                              >
                                {t('transfers.actRecordSale')}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn-edit"
                              aria-expanded={panel === 'history'}
                              onClick={() => toggleGroupPanel(group.key, 'history')}
                            >
                              {panel === 'history' ? t('transfers.actHide') : t('transfers.actHistory')}
                            </button>
                          </div>
                        </td>
                      </tr>
                      {panel === 'receipt' ? (
                        <tr className="transfer-expanded">
                          <td colSpan={COLUMNS}>
                            <GroupReceiptPanel
                              group={group}
                              t={t}
                              onError={refuse}
                              onDone={async (text) => {
                                setGroupPanel({ key: '', kind: '' });
                                if (text) {
                                  say(text);
                                  await load();
                                }
                              }}
                            />
                          </td>
                        </tr>
                      ) : null}
                      {panel === 'history' ? (
                        <tr className="transfer-expanded">
                          <td colSpan={COLUMNS}>
                            <GroupHistoryPanel
                              group={group}
                              t={t}
                              canFix={canFix}
                              onError={refuse}
                              onChanged={async (text) => { say(text); await load(); }}
                            />
                          </td>
                        </tr>
                      ) : null}
                      {open ? group.lines.map((line) => renderLine(line, true)) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={4}>{t('transfers.totalsLabel')}</th>
                  <th className="transfer-num">{formatPlainAmount(totals.expected, 0)}</th>
                  <th className="transfer-num">{formatPlainAmount(totals.received, 0)}</th>
                  <th />
                  <th className="transfer-num">{formatPlainAmount(totals.remaining, 0)}</th>
                  <th colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
      </>
      ) : null}
    </div>
  );
};

export default TransferPayments;
