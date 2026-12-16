import React, { useCallback, useEffect, useState } from 'react';
import TelegramLinkCode from './TelegramLinkCode';
import {
  createGroup, deleteGroup, errorText, fetchGroups, newGroupCode, testGroup, updateGroup,
  LINK_POLL_MS,
} from '../utils/telegramApi';
import './Telegram.css';

/** How long a "sent" message stays up. Errors stay until the next action. */
const NOTICE_MS = 4000;

/**
 * Sozlamalar → Telegram guruhlar. The Admin names a shop group ("Sotuvlar", "Ombor"), chooses what
 * it receives, and links it: add the bot to the Telegram group and send `/link CODE` there.
 *
 * Self-contained (it loads its own rows) and takes `client` so a test can drive it with a stub.
 */
const TelegramGroupsCard = ({ client, t }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState({});

  const load = useCallback(async () => {
    try {
      setData(await fetchGroups(client));
      setError('');
    } catch (err) {
      setError(errorText(err, t('telegram.loadFailed')));
    }
  }, [client, t]);

  useEffect(() => { load(); }, [load]);

  // While any group shows a code, refresh so the link appears once it is used.
  const waiting = Object.keys(codes).length > 0;
  useEffect(() => {
    if (!waiting) return undefined;
    const id = setInterval(async () => {
      try {
        const fresh = await fetchGroups(client);
        setData(fresh);
        setCodes((prev) => {
          const next = { ...prev };
          (fresh.groups || []).forEach((g) => {
            if (next[g.id] && g.links.length > (next[g.id].linksBefore || 0)) delete next[g.id];
          });
          return next;
        });
      } catch (err) {
        // Missed poll; try again next tick.
      }
    }, LINK_POLL_MS);
    return () => clearInterval(id);
  }, [waiting, client]);

  useEffect(() => {
    if (!sent) return undefined;
    const id = setTimeout(() => setSent(''), NOTICE_MS);
    return () => clearTimeout(id);
  }, [sent]);

  const run = async (fn, fallbackKey) => {
    setBusy(true);
    setSent('');
    try {
      await fn();
      setError('');
    } catch (err) {
      setError(errorText(err, t(fallbackKey)));
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    if (!name.trim()) return;
    run(async () => {
      await createGroup(client, { name: name.trim() });
      setName('');
      await load();
    }, 'telegram.saveFailed');
  };

  const flip = (group, field) => run(async () => {
    await updateGroup(client, group.id, { [field]: !group[field] });
    await load();
  }, 'telegram.saveFailed');

  const link = (group) => run(async () => {
    const issued = await newGroupCode(client, group.id);
    setCodes((prev) => ({ ...prev, [group.id]: { ...issued, linksBefore: group.links.length } }));
  }, 'telegram.codeFailed');

  const remove = (group) => {
    if (!window.confirm(t('telegram.groups.confirmDelete', { name: group.name }))) return;
    run(async () => {
      await deleteGroup(client, group.id);
      await load();
    }, 'telegram.saveFailed');
  };

  const test = (group) => run(async () => {
    const res = await testGroup(client, group.id);
    if (res.result !== 'sent') throw new Error(t('telegram.groups.notLinked'));
    setSent(t('telegram.groups.testSent', { name: group.name }));
  }, 'telegram.testFailed');

  const groups = data?.groups || [];
  const configured = Boolean(data?.configured);

  return (
    <div className="form-card tg" data-testid="telegram-groups-card">
      <div className="tg-card__head">
        <h2>{t('telegram.groups.title')}</h2>
      </div>
      <p className="tg-hint">{t('telegram.groups.intro')}</p>

      {/* A hint, not an error: a server without Telegram is a normal state, not a failure. */}
      {data && !configured ? (
        <div className="tg-notice tg-notice--info" role="status">{t('telegram.notConfigured')}</div>
      ) : null}
      {data?.relay_error ? (
        <div className="tg-notice tg-notice--error">{t('telegram.relayError', { message: data.relay_error })}</div>
      ) : null}
      {error ? <div className="tg-notice tg-notice--error" role="alert">{error}</div> : null}
      {sent ? <div className="tg-notice tg-notice--ok" role="status">{sent}</div> : null}

      {data && groups.length === 0 ? <div className="tg-empty">{t('telegram.groups.empty')}</div> : null}
      {groups.map((group) => {
        const linked = group.links.length > 0;
        return (
          <div key={group.id} className="tg-group">
            <div className="tg-group__head">
              <div>
                <div className="tg-group__name">{group.name}</div>
                <div className="tg-group__chat">
                  {linked
                    ? t('telegram.groups.linked', { name: group.links.map((l) => l.chat_name || '—').join(', ') })
                    : t('telegram.groups.notLinkedHint')}
                </div>
              </div>
              <span className={`tg-pill ${linked ? 'tg-pill--on' : 'tg-pill--off'}`}>
                {linked ? t('telegram.statusLinked') : t('telegram.groups.notLinked')}
              </span>
            </div>

            <div className="tg-group__toggles">
              {[['notify_sales', 'telegram.groups.sales'], ['notify_stock', 'telegram.groups.stock']].map(
                ([field, label]) => (
                  <label key={field}>
                    <input type="checkbox" checked={!!group[field]} disabled={busy}
                      onChange={() => flip(group, field)} />
                    <span>{t(label)}</span>
                  </label>
                ),
              )}
            </div>

            {codes[group.id] ? (
              <TelegramLinkCode issued={codes[group.id]} kind="group" t={t} onRenew={() => link(group)} />
            ) : (
              <div className="tg-actions">
                <button type="button" className={linked ? 'btn-dialog tg-btn-quiet' : 'btn-primary btn-dialog'}
                  disabled={busy || !configured} onClick={() => link(group)}>
                  {linked ? t('telegram.groups.relink') : t('telegram.groups.link')}
                </button>
                {linked ? (
                  <button type="button" className="btn-dialog tg-btn-quiet" disabled={busy} onClick={() => test(group)}>
                    {t('telegram.groups.test')}
                  </button>
                ) : null}
                <button type="button" className="btn-dialog tg-btn-quiet tg-btn-quiet--danger tg-group__delete"
                  disabled={busy} onClick={() => remove(group)}>
                  {t('telegram.groups.delete')}
                </button>
              </div>
            )}
          </div>
        );
      })}

      {/* A row, not a <form>: on Sozlamalar every <form> is a settings card with its own Save. */}
      <div className="tg-add">
        <input
          type="text"
          value={name}
          maxLength={120}
          placeholder={t('telegram.groups.namePlaceholder')}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          aria-label={t('telegram.groups.namePlaceholder')}
        />
        <button type="button" className="btn-primary btn-dialog" disabled={busy || !name.trim()} onClick={add}>
          {t('telegram.groups.add')}
        </button>
      </div>
    </div>
  );
};

export default TelegramGroupsCard;
