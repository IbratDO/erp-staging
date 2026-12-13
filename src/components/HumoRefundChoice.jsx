import React from 'react';

import { formatPlainAmount } from '../utils/currencyFormat';
import './HumoRefund.css';
import {
  isRefundDone,
  isRefundFailed,
  isRefundPending,
  isRefundUnknown,
} from '../utils/terminalRefund';

/**
 * "Humo kartaga" or "Naqd" -- shown in the refund form only when the sale was paid by Humo.
 *
 * The owner's rule (2026-12-11): a return goes back wholly to the card or wholly in cash, and the
 * cashier picks. The card amount is the terminal's, taken from the sale's chek, so it is shown and
 * never typed. When the card cannot be used the choice still shows, with the card greyed and the
 * server's reason underneath, so nobody wonders where it went.
 *
 * Below the choice, the card refund in progress: waiting, done, refused (with the terminal's own
 * words, and "the day is closed: give it back in cash" when that is why), or unclear -- the one
 * state where nothing may be handed over until the terminal is asked again.
 */
const HumoRefundChoice = ({
  options, method, onMethod, refund, onResend, resending, t,
}) => {
  if (!options?.humo_paid) return null;
  const cardOk = Boolean(options.card_available);
  const amount = formatPlainAmount(options.card_amount_uzs, 0);
  const locked = Boolean(refund && (isRefundPending(refund) || isRefundUnknown(refund)));

  return (
    <div className="humo-refund">
      <div className="humo-refund__title">{t('humoRefund.title')}</div>
      <label className={`humo-refund__option${cardOk ? '' : ' humo-refund__option--off'}`}>
        <input
          type="radio"
          name="humo-refund-method"
          checked={method === 'card'}
          disabled={!cardOk || locked}
          onChange={() => onMethod('card')}
        />
        <span>
          {t('humoRefund.toCard')}
          {cardOk ? (
            <strong className="humo-refund__amount">
              {' '}{t('humoRefund.amount', { amount })}
            </strong>
          ) : null}
          {cardOk && options.card_pan ? (
            <span className="humo-refund__pan"> {options.card_pan}</span>
          ) : null}
        </span>
      </label>
      {!cardOk && options.reason ? (
        <div className="humo-refund__reason">{options.reason}</div>
      ) : null}
      <label className="humo-refund__option">
        <input
          type="radio"
          name="humo-refund-method"
          checked={method === 'cash'}
          disabled={locked}
          onChange={() => onMethod('cash')}
        />
        <span>{t('humoRefund.inCash')}</span>
      </label>
      {method === 'card' && cardOk && !refund ? (
        <div className="humo-refund__hint">{t('humoRefund.cardHint')}</div>
      ) : null}
      {method === 'cash' ? (
        <div className="humo-refund__hint">{t('humoRefund.cashHint')}</div>
      ) : null}

      {refund ? (
        <div className={`humo-refund__status humo-refund__status--${refund.status}`} role="status">
          {isRefundPending(refund) ? <span>⏳ {t('humoRefund.sending')}</span> : null}
          {isRefundDone(refund) ? (
            <span>✅ {t('humoRefund.done', { amount: formatPlainAmount(refund.amount_uzs, 0) })}</span>
          ) : null}
          {isRefundFailed(refund) ? (
            <>
              <span>❌ {refund.failure_message || t('humoRefund.failed')}</span>
              {refund.day_closed ? (
                <div className="humo-refund__next">{t('humoRefund.dayClosed')}</div>
              ) : (
                <div className="humo-refund__next">{t('humoRefund.failedNext')}</div>
              )}
            </>
          ) : null}
          {isRefundUnknown(refund) ? (
            <>
              <span>⚠️ {t('humoRefund.unknown')}</span>
              {refund.failure_message ? (
                <div className="humo-refund__note">{refund.failure_message}</div>
              ) : null}
              <button
                type="button"
                className="btn-edit btn-dialog"
                onClick={onResend}
                disabled={resending}
              >
                {resending ? t('humoRefund.asking') : t('humoRefund.askAgain')}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

export default HumoRefundChoice;
