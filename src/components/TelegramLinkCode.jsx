import React, { useEffect, useState } from 'react';
import { formatCountdown, secondsLeft } from '../utils/telegramApi';
import './Telegram.css';

/**
 * A link code on screen: big enough to read off and type on a phone, a copy button, the one-tap
 * link, numbered steps and a countdown to when it stops working.
 *
 * `kind` is 'user' (send the code to the bot privately) or 'group' (add the bot to the group and
 * send `/link CODE` there). The steps differ, so the words do.
 */
const TelegramLinkCode = ({ issued, kind = 'user', t, onRenew, now = () => Date.now() }) => {
  const [left, setLeft] = useState(() => secondsLeft(issued.expires_at, now()));
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setLeft(secondsLeft(issued.expires_at, now()));
    const id = setInterval(() => setLeft(secondsLeft(issued.expires_at, now())), 1000);
    return () => clearInterval(id);
    // `now` is a test seam and stable in practice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issued.expires_at]);

  useEffect(() => {
    if (!copied) return undefined;
    const id = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(id);
  }, [copied]);

  const bot = issued.bot_username || 'bot';
  const expired = left <= 0;
  const group = kind === 'group';
  // What to type by hand: the bare code to the bot, or the command in a group.
  const typed = group ? `/link ${issued.code}` : issued.code;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(typed);
      setCopied(true);
    } catch (err) {
      // No clipboard (old browser, http page): the code is selectable, which is enough.
    }
  };

  return (
    <div className="tg-code" data-testid="telegram-code">
      <div className="tg-code__label">{t('telegram.codeLabel')}</div>
      <div className="tg-code__row">
        <span className={`tg-code__value${expired ? ' is-expired' : ''}`}>{issued.code}</span>
        {!expired ? (
          <button type="button" className="btn-dialog tg-btn-quiet" onClick={copy}>
            {copied ? t('telegram.copied') : t('telegram.copy')}
          </button>
        ) : null}
      </div>

      {expired ? (
        <div className="tg-code__expired">
          <span>{t('telegram.codeExpired')}</span>
          {onRenew ? (
            <button type="button" className="btn-primary btn-dialog" onClick={onRenew}>
              {t('telegram.newCode')}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <div className={`tg-code__timer${left < 60 ? ' is-low' : ''}`}>
            {t('telegram.codeExpires', { time: formatCountdown(left) })}
          </div>
          <ol className="tg-steps">
            {group ? (
              <>
                <li>{t('telegram.stepGroup1')}</li>
                <li>
                  {t('telegram.stepGroupOr', { bot })} <code>{typed}</code>
                </li>
              </>
            ) : (
              <>
                <li>{t('telegram.stepUser1')}</li>
                <li>{t('telegram.stepUserOr', { bot })}</li>
              </>
            )}
          </ol>
          {issued.deep_link ? (
            <a className="btn-primary btn-dialog" href={issued.deep_link} target="_blank" rel="noopener noreferrer">
              {group ? t('telegram.addToGroup') : t('telegram.openInTelegram')}
            </a>
          ) : null}
          <div className="tg-waiting" role="status">
            <span className="tg-spinner" aria-hidden="true" />
            {t('telegram.waiting')}
          </div>
        </>
      )}
    </div>
  );
};

export default TelegramLinkCode;
