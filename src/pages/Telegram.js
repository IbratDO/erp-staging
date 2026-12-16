import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../utils/api';
import TelegramLinkCode from '../components/TelegramLinkCode';
import {
  LINK_POLL_MS, errorText, fetchMe, newLink, newMyCode, savePrefs, secondsLeft, testMe, unlinkMe,
} from '../utils/telegramApi';
import './TablePage.css';
import '../components/Telegram.css';

/** How long a "saved" / "sent" message stays up. Errors stay until the next action. */
const NOTICE_MS = 4000;

/**
 * Telegram — link your own Telegram and choose which messages come to it.
 *
 * Linking: press the button, get an 8-character code, send it to the bot (or tap "open in
 * Telegram"). The page asks every few seconds whether the code was used and shows who was linked,
 * with a "this was not me" button in case somebody else typed it first.
 *
 * Which messages a person may switch on comes from their role (`telegram.sale_alerts`,
 * `telegram.stock_alerts`); the server enforces it, and the boxes here only reflect it.
 *
 * `client` is a test seam; the app uses the shared `api`.
 */
const Telegram = ({ client = api }) => {
  const { t } = useTranslation(['settings', 'common']);
  const [me, setMe] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [issued, setIssued] = useState(null);
  const [justLinked, setJustLinked] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState({ text: '', tone: '' });
  const idsBefore = useRef(new Set());

  const load = useCallback(async () => {
    try {
      const data = await fetchMe(client);
      setMe(data);
      setLoadError('');
      return data;
    } catch (err) {
      setLoadError(errorText(err, t('telegram.loadFailed')));
      return null;
    }
  }, [client, t]);

  useEffect(() => { load(); }, [load]);

  // While a code is on screen, ask whether it has been used. Stops on success or expiry.
  useEffect(() => {
    if (!issued) return undefined;
    let cancelled = false;
    const id = setInterval(async () => {
      if (secondsLeft(issued.expires_at) <= 0) {
        clearInterval(id);
        return;
      }
      try {
        const data = await fetchMe(client);
        if (cancelled) return;
        setMe(data);
        const link = newLink(data.links, idsBefore.current);
        if (link) {
          setIssued(null);
          setJustLinked(link);
        }
      } catch (err) {
        // A missed poll is not worth a message; the next one will try again.
      }
    }, LINK_POLL_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [issued, client]);

  // A success message clears itself; an error stays until the next action replaces it.
  useEffect(() => {
    if (!notice.text || notice.tone === 'error') return undefined;
    const id = setTimeout(() => setNotice({ text: '', tone: '' }), NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);

  const say = (text, tone = 'success') => setNotice({ text, tone });

  const startLink = async () => {
    setBusy(true);
    setNotice({ text: '', tone: '' });
    try {
      idsBefore.current = new Set((me?.links || []).map((link) => link.id));
      setJustLinked(null);
      setIssued(await newMyCode(client));
    } catch (err) {
      say(errorText(err, t('telegram.codeFailed')), 'error');
    } finally {
      setBusy(false);
    }
  };

  const unlink = async ({ notMe = false } = {}) => {
    if (!notMe && !window.confirm(t('telegram.confirmUnlink'))) return;
    setBusy(true);
    try {
      await unlinkMe(client, { notMe });
      setJustLinked(null);
      await load();
      say(t(notMe ? 'telegram.unlinkedNotMe' : 'telegram.unlinked'));
    } catch (err) {
      say(errorText(err, t('telegram.unlinkFailed')), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (field, value) => {
    setBusy(true);
    try {
      setMe(await savePrefs(client, { [field]: value }));
      say(t('telegram.saved'));
    } catch (err) {
      say(errorText(err, t('telegram.saveFailed')), 'error');
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    try {
      const res = await testMe(client);
      if (res.result === 'sent') say(t('telegram.testSent'));
      else say(t('telegram.testNotLinked'), 'error');
    } catch (err) {
      say(errorText(err, t('telegram.testFailed')), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!me) {
    return (
      <div className="page-container tg">
        <h1>{t('telegram.title')}</h1>
        {loadError
          ? <div className="tg-notice tg-notice--error" role="alert">{loadError}</div>
          : <div className="tg-hint">{t('telegram.loading')}</div>}
      </div>
    );
  }

  const links = me.links || [];
  const linked = links.length > 0;
  const names = links.map((l) => l.chat_name || '—').join(', ');

  return (
    <div className="page-container tg">
      <h1>{t('telegram.title')}</h1>
      <p className="tg-intro">{t('telegram.intro')}</p>

      {!me.configured ? (
        <div className="tg-notice tg-notice--info" role="status">{t('telegram.notConfigured')}</div>
      ) : null}
      {me.relay_error ? (
        <div className="tg-notice tg-notice--error" role="alert">
          {t('telegram.relayError', { message: me.relay_error })}
        </div>
      ) : null}
      {notice.text ? (
        <div className={`tg-notice ${notice.tone === 'error' ? 'tg-notice--error' : 'tg-notice--ok'}`} role="status">
          {notice.text}
        </div>
      ) : null}

      {me.configured ? (
        <section className="form-card tg-card">
          <div className="tg-card__head">
            <h2>{t('telegram.connection')}</h2>
            <span className={`tg-pill ${linked ? 'tg-pill--on' : 'tg-pill--off'}`}>
              {linked ? t('telegram.statusLinked') : t('telegram.statusNotLinked')}
            </span>
          </div>

          {justLinked ? (
            <div className="tg-linked tg-linked--new" data-testid="telegram-just-linked">
              <span>{t('telegram.justLinked', { name: justLinked.chat_name || '—' })}</span>
              <button type="button" className="btn-dialog tg-btn-quiet" disabled={busy}
                onClick={() => unlink({ notMe: true })}>
                {t('telegram.notMe')}
              </button>
            </div>
          ) : null}
          {linked && !justLinked ? (
            <div className="tg-linked" data-testid="telegram-linked">
              {t('telegram.linkedAs', { name: names })}
            </div>
          ) : null}
          {!linked && !issued ? <p className="tg-hint">{t('telegram.notLinked')}</p> : null}

          {issued ? (
            <TelegramLinkCode issued={issued} kind="user" t={t} onRenew={startLink} />
          ) : (
            <div className="tg-actions">
              <button type="button" className={linked ? 'btn-dialog tg-btn-quiet' : 'btn-primary btn-dialog'}
                disabled={busy || Boolean(me.relay_error)} onClick={startLink}>
                {linked ? t('telegram.relink') : t('telegram.connect')}
              </button>
              {linked ? (
                <button type="button" className="btn-dialog tg-btn-quiet tg-btn-quiet--danger" disabled={busy}
                  onClick={() => unlink()}>
                  {t('telegram.unlink')}
                </button>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      <section className="form-card tg-card">
        <div className="tg-card__head">
          <h2>{t('telegram.whatToReceive')}</h2>
        </div>
        <p className="tg-hint">{t('telegram.whatToReceiveHint')}</p>
        {[
          ['sale_alerts', 'sale', 'telegram.saleAlerts', 'telegram.saleAlertsHint'],
          ['stock_alerts', 'stock', 'telegram.stockAlerts', 'telegram.stockAlertsHint'],
        ].map(([field, topic, label, hint]) => (
          <label key={field} className={`tg-option${me.can[topic] ? '' : ' is-disabled'}`}>
            <input
              type="checkbox"
              checked={!!me.prefs[field]}
              disabled={busy || !me.can[topic]}
              onChange={(e) => toggle(field, e.target.checked)}
            />
            <span>
              <span className="tg-option__title">{t(label)}</span>
              <span className="tg-option__desc" style={{ display: 'block' }}>{t(hint)}</span>
              {!me.can[topic]
                ? <span className="tg-option__denied" style={{ display: 'block' }}>{t('telegram.noPermission')}</span>
                : null}
            </span>
          </label>
        ))}
        {me.configured ? (
          <div className="tg-test tg-actions">
            <button type="button" className="btn-dialog tg-btn-quiet" disabled={busy || !linked} onClick={sendTest}>
              {t('telegram.sendTest')}
            </button>
            {!linked ? <span className="tg-hint" style={{ margin: 0 }}>{t('telegram.testNeedsLink')}</span> : null}
          </div>
        ) : null}
      </section>
    </div>
  );
};

export default Telegram;
