import React, { useEffect, useState } from 'react';
import { formatCountdown, secondsLeft } from '../utils/telegramApi';

/**
 * A link code on screen: big enough to read off and type on a phone, with the one-tap link beside
 * it and a countdown to when it stops working.
 *
 * `kind` is 'user' (send the code to the bot privately) or 'group' (add the bot to the group and
 * send `/link CODE` there). The steps differ, so the words do.
 */
const TelegramLinkCode = ({ issued, kind = 'user', t, onRenew, now = () => Date.now() }) => {
  const [left, setLeft] = useState(() => secondsLeft(issued.expires_at, now()));

  useEffect(() => {
    setLeft(secondsLeft(issued.expires_at, now()));
    const id = setInterval(() => setLeft(secondsLeft(issued.expires_at, now())), 1000);
    return () => clearInterval(id);
    // `now` is a test seam and stable in practice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issued.expires_at]);

  const bot = issued.bot_username || 'bot';
  const expired = left <= 0;

  return (
    <div className="telegram-code" data-testid="telegram-code">
      <div className="telegram-code__label">{t('telegram.codeLabel')}</div>
      <div
        className={`telegram-code__value${expired ? ' is-expired' : ''}`}
        style={{ fontFamily: 'monospace', fontSize: '1.8rem', letterSpacing: '0.15em', fontWeight: 700 }}
      >
        {issued.code}
      </div>
      {expired ? (
        <p className="form-hint" style={{ color: '#c53030' }}>
          {t('telegram.codeExpired')}{' '}
          {onRenew ? (
            <button type="button" className="btn-secondary" onClick={onRenew}>
              {t('telegram.newCode')}
            </button>
          ) : null}
        </p>
      ) : (
        <>
          <p className="form-hint" style={{ margin: '4px 0 10px' }}>
            {t('telegram.codeExpires', { time: formatCountdown(left) })}
          </p>
          <p style={{ margin: '0 0 10px', lineHeight: 1.5 }}>
            {kind === 'group'
              ? t('telegram.stepsGroup', { bot, code: issued.code })
              : t('telegram.stepsUser', { bot })}
          </p>
          {issued.deep_link ? (
            <a className="btn-primary" href={issued.deep_link} target="_blank" rel="noopener noreferrer">
              {kind === 'group' ? t('telegram.addToGroup') : t('telegram.openInTelegram')}
            </a>
          ) : null}
          <p className="form-hint" style={{ marginTop: 10 }}>{t('telegram.waiting')}</p>
        </>
      )}
    </div>
  );
};

export default TelegramLinkCode;
