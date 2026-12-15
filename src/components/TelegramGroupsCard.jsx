import React, { useCallback, useEffect, useState } from 'react';
import TelegramLinkCode from './TelegramLinkCode';
import {
  createGroup, deleteGroup, errorText, fetchGroups, newGroupCode, testGroup, updateGroup,
  LINK_POLL_MS,
} from '../utils/telegramApi';

/**
 * Sozlamalar → Telegram guruhlar. The Admin names a shop group ("Sotuvlar", "Ombor"), chooses what
 * it receives, and links it: add the bot to the Telegram group and send `/link CODE` there.
 *
 * Self-contained (it loads its own rows) and takes `client` so a test can drive it with a stub.
 */
const TelegramGroupsCard = ({ client, t }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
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

  const run = async (fn, fallbackKey) => {
    setBusy(true);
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
  }, 'telegram.testFailed');

  return (
    <div className="form-card" data-testid="telegram-groups-card">
      <h2 style={{ fontSize: '1.05rem', margin: '0 0 0.25rem' }}>{t('telegram.groups.title')}</h2>
      <p className="form-hint" style={{ marginTop: 0 }}>{t('telegram.groups.intro')}</p>
      {/* A hint, not an error: a server without Telegram is a normal state, not a failure. */}
      {data && !data.configured ? <p className="form-hint" role="status">{t('telegram.notConfigured')}</p> : null}
      {data?.relay_error ? (
        <div className="error-message">{t('telegram.relayError', { message: data.relay_error })}</div>
      ) : null}
      {error ? <div className="error-message" role="alert">{error}</div> : null}

      {(data?.groups || []).length === 0 && data ? <p>{t('telegram.groups.empty')}</p> : null}
      {(data?.groups || []).map((group) => (
        <div key={group.id} className="telegram-group" style={{ borderTop: '1px solid #eee', padding: '10px 0' }}>
          <strong>{group.name}</strong>{' '}
          <span className="form-hint">
            {group.links.length
              ? t('telegram.groups.linked', { name: group.links.map((l) => l.chat_name || '—').join(', ') })
              : t('telegram.groups.notLinked')}
          </span>
          <div style={{ display: 'flex', gap: 14, margin: '6px 0', flexWrap: 'wrap' }}>
            {[['notify_sales', 'telegram.groups.sales'], ['notify_stock', 'telegram.groups.stock']].map(
              ([field, label]) => (
                <label key={field} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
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
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn-secondary" disabled={busy || !data?.configured}
                onClick={() => link(group)}>
                {group.links.length ? t('telegram.relink') : t('telegram.groups.link')}
              </button>
              {group.links.length ? (
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => test(group)}>
                  {t('telegram.groups.test')}
                </button>
              ) : null}
              <button type="button" className="btn-danger" disabled={busy} onClick={() => remove(group)}>
                {t('telegram.groups.delete')}
              </button>
            </div>
          )}
        </div>
      ))}

      {/* A row, not a <form>: on Sozlamalar every <form> is a settings card with its own Save. */}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <input
          type="text"
          value={name}
          maxLength={120}
          placeholder={t('telegram.groups.namePlaceholder')}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          aria-label={t('telegram.groups.namePlaceholder')}
        />
        <button type="button" className="btn-primary" disabled={busy || !name.trim()} onClick={add}>
          {t('telegram.groups.add')}
        </button>
      </div>
    </div>
  );
};

export default TelegramGroupsCard;
