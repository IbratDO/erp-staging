import React from 'react';

import { refundLabelKey } from '../utils/terminalRefund';
import './HumoRefund.css';

/**
 * What the Humo terminal did for this return, on its row: the card refund, and the cash refund chek.
 *
 * The one that needs a hand is the chek that did not print (`failed`/`unknown`): the cash went back
 * and was booked, but the tax office has not been told. "Chekni chiqarish" sends it again with the
 * same id, which the terminal answers with its saved result rather than printing twice.
 */
const TerminalRefundBadge = ({ refunds, onAsk, onResend, busy, t, canAct }) => {
  if (!refunds || refunds.length === 0) return null;
  // Newest of each kind; an older failed card refund is history once cash was chosen instead.
  const seen = new Set();
  const shown = refunds.filter((r) => {
    if (seen.has(r.refund_type)) return false;
    seen.add(r.refund_type);
    return true;
  });
  return (
    <div className="terminal-refund-badges">
      {shown.map((r) => {
        const tone = {
          done: 'completed', sending: 'pending', failed: 'cancelled', unknown: 'cancelled',
        }[r.status] || 'pending';
        return (
          <div key={r.order_id} className="terminal-refund-badge">
            <span className={`status-badge ${tone}`} title={r.failure_message || ''}>
              {t(refundLabelKey(r))}
            </span>
            {r.booking_error ? (
              <span className="terminal-refund-badge__warn" title={r.booking_error}>
                {' '}{t('terminalRefund.needsPerson')}
              </span>
            ) : null}
            {canAct && r.status === 'sending' ? (
              <button type="button" className="btn-edit btn-dialog" disabled={busy}
                onClick={() => onAsk(r)}>
                {t('terminalRefund.ask')}
              </button>
            ) : null}
            {canAct && r.resendable ? (
              <button type="button" className="btn-edit btn-dialog" disabled={busy}
                onClick={() => onResend(r)}>
                {r.refund_type === 'cash' ? t('terminalRefund.printChek') : t('terminalRefund.askAgain')}
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
};

export default TerminalRefundBadge;
