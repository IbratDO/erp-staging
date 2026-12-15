import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../utils/api';
import TelegramLinkCode from '../components/TelegramLinkCode';
import {
  LINK_POLL_MS, errorText, fetchMe, newLink, newMyCode, savePrefs, secondsLeft, testMe, unlinkMe,
} from '../utils/telegramApi';
import './TablePage.css';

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
      <div className="page-container">
        <h1>{t('telegram.title')}</h1>
        {loadError ? <div className="error-message">{loadError}</div> : <div className="loading-screen">…</div>}
      </div>
    );
  }

  const links = me.links || [];
  const linked = links.length > 0;

  return (
    <div className="page-container">
      <h1>{t('telegram.title')}</h1>
      <p className="form-hint" style={{ maxWidth: 640 }}>{t('telegram.intro')}</p>

      {!me.configured ? (
        <p className="form-hint" role="status">{t('telegram.notConfigured')}</p>
      ) : null}
      {me.relay_error ? (
        <div className="error-message" role="alert">
          {t('telegram.relayError', { message: me.relay_error })}
        </div>
      ) : null}
      {notice.text ? (
        <div className={notice.tone === 'error' ? 'error-message' : 'success-message'} role="status">
          {notice.text}
        </div>
      ) : null}

      {me.configured ? (
        <section className="form-card" style={{ maxWidth: 640, marginBottom: 16 }}>
          <h2 style={{ fontSize: '1.05rem', marginTop: 0 }}>{t('telegram.connection')}</h2>
          {justLinked ? (
            <p data-testid="telegram-just-linked">
              {t('telegram.justLinked', { name: justLinked.chat_name || '—' })}{' '}
              <button type="button" className="btn-secondary" disabled={busy}
                onClick={() => unlink({ notMe: true })}>
                {t('telegram.notMe')}
              </button>
            </p>
          ) : null}
          {linked && !justLinked ? (
            <p data-testid="telegram-linked">
              {t('telegram.linkedAs', { name: links.map((l) => l.chat_name || '—').join(', ') })}
            </p>
          ) : null}
          {!linked && !issued ? <p>{t('telegram.notLinked')}</p> : null}

          {issued ? (
            <TelegramLinkCode issued={issued} kind="user" t={t} onRenew={startLink} />
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn-primary" disabled={busy || Boolean(me.relay_error)}
                onClick={startLink}>
                {linked ? t('telegram.relink') : t('telegram.connect')}
              </button>
              {linked ? (
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => unlink()}>
                  {t('telegram.unlink')}
                </button>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      <section className="form-card" style={{ maxWidth: 640 }}>
        <h2 style={{ fontSize: '1.05rem', marginTop: 0 }}>{t('telegram.whatToReceive')}</h2>
        {[
          ['sale_alerts', 'sale', 'telegram.saleAlerts'],
          ['stock_alerts', 'stock', 'telegram.stockAlerts'],
        ].map(([field, topic, label]) => (
          <div className="form-group" key={field}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 10, cursor: me.can[topic] ? 'pointer' : 'default' }}>
              <input
                type="checkbox"
                checked={!!me.prefs[field]}
                disabled={busy || !me.can[topic]}
                onChange={(e) => toggle(field, e.target.checked)}
              />
              <span>{t(label)}</span>
            </label>
            {!me.can[topic] ? <small className="form-hint">{t('telegram.noPermission')}</small> : null}
          </div>
        ))}
        {me.configured ? (
          <button type="button" className="btn-secondary" disabled={busy || !linked} onClick={sendTest}>
            {t('telegram.sendTest')}
          </button>
        ) : null}
      </section>
    </div>
  );
};

export default Telegram;
