/**
 * The Telegram page, the Sozlamalar group card and the code panel, rendered against a stub `api`.
 *
 * What these hold in place: a code is shown with its countdown and one-tap link; the page notices
 * when the code was used and offers "this was not me"; a role without a Telegram code cannot tick
 * a box; and the menu shows the page to any role holding a code, whitelist or not.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import Telegram from '../pages/Telegram';
import TelegramGroupsCard from './TelegramGroupsCard';
import TelegramLinkCode from './TelegramLinkCode';
import {
  formatCountdown, newLink, secondsLeft,
} from '../utils/telegramApi';
import { filterMenuItems } from '../utils/permissions';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key) }),
}));
jest.mock('../utils/api', () => ({ __esModule: true, default: {} }));

const t = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key);

let container;
let root;
beforeAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = false; });
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

const render = async (el) => { await act(async () => { root.render(el); }); };
const text = () => container.textContent;
const button = (label) => [...container.querySelectorAll('button')].find((b) => b.textContent.includes(label));
const click = async (el) => { await act(async () => { el.click(); }); };
const flush = async () => { await act(async () => { await Promise.resolve(); }); };

const later = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();

function stubApi(state) {
  return {
    calls: [],
    get: jest.fn(async (url) => ({ data: url === '/telegram/me/' ? state.me() : state.groups() })),
    post: jest.fn(async (url, body) => {
      state.posts.push([url, body]);
      return { data: state.reply(url, body) };
    }),
    patch: jest.fn(async (url, body) => ({ data: state.patch(url, body) })),
    delete: jest.fn(async () => ({})),
  };
}

function meState(over = {}) {
  const me = {
    configured: true,
    can: { sale: true, stock: true },
    prefs: { sale_alerts: false, stock_alerts: false },
    links: [],
    relay_error: '',
    ...over,
  };
  const state = {
    current: me,
    posts: [],
    me: () => state.current,
    groups: () => ({ configured: true, relay_error: '', groups: [] }),
    reply: (url) => {
      if (url === '/telegram/me/link-code/') {
        return { code: 'K7M4-QXPA', expires_at: later(10), bot_username: 'erp_bot', deep_link: 'https://t.me/erp_bot?start=K7M4QXPA' };
      }
      if (url === '/telegram/me/test/') return { result: 'sent' };
      return { ended: 1 };
    },
    patch: (url, body) => {
      state.current = { ...state.current, prefs: { ...state.current.prefs, ...body } };
      return state.current;
    },
  };
  return state;
}

describe('the helpers', () => {
  test('countdown and seconds left', () => {
    expect(formatCountdown(545)).toBe('9:05');
    expect(secondsLeft('2026-01-01T00:00:10Z', Date.parse('2026-01-01T00:00:00Z'))).toBe(10);
    expect(secondsLeft('2026-01-01T00:00:00Z', Date.parse('2026-01-01T00:01:00Z'))).toBe(0);
    expect(secondsLeft('nonsense')).toBe(0);
  });

  test('the new link is the one that was not there before', () => {
    expect(newLink([{ id: 1 }, { id: 7 }], new Set([1]))).toEqual({ id: 7 });
    expect(newLink([{ id: 1 }], new Set([1]))).toBeNull();
  });
});

describe('the code panel', () => {
  test('shows the code, the steps, the one-tap link and the time left', async () => {
    await render(
      <TelegramLinkCode
        issued={{ code: 'K7M4-QXPA', expires_at: later(10), bot_username: 'erp_bot', deep_link: 'https://t.me/erp_bot?start=K7M4QXPA' }}
        t={t}
      />,
    );
    expect(text()).toContain('K7M4-QXPA');
    expect(text()).toContain('telegram.stepUser1');
    expect(text()).toContain('telegram.stepUserOr {"bot":"erp_bot"}');
    expect(button('telegram.copy')).toBeDefined();
    expect(container.querySelector('a').getAttribute('href')).toBe('https://t.me/erp_bot?start=K7M4QXPA');
    expect(text()).toMatch(/telegram\.codeExpires \{"time":"(10:00|9:5\d)"\}/);
  });

  test('a group code tells you to add the bot and send /link', async () => {
    await render(
      <TelegramLinkCode issued={{ code: 'AB23-CD45', expires_at: later(10), bot_username: 'erp_bot', deep_link: 'x' }}
        kind="group" t={t} />,
    );
    expect(text()).toContain('telegram.stepGroupOr {"bot":"erp_bot"}');
    expect(container.querySelector('code').textContent).toBe('/link AB23-CD45');
    expect(text()).toContain('telegram.addToGroup');
  });

  test('the copy button copies what is typed by hand: the command, for a group', async () => {
    const writeText = jest.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await render(
      <TelegramLinkCode issued={{ code: 'AB23-CD45', expires_at: later(10), deep_link: 'x' }} kind="group" t={t} />,
    );
    await click(button('telegram.copy'));
    expect(writeText).toHaveBeenCalledWith('/link AB23-CD45');
    expect(text()).toContain('telegram.copied');
  });

  test('an expired code says so and offers a new one', async () => {
    const renew = jest.fn();
    await render(
      <TelegramLinkCode issued={{ code: 'AB23-CD45', expires_at: later(-1), deep_link: 'x' }} t={t} onRenew={renew} />,
    );
    expect(text()).toContain('telegram.codeExpired');
    expect(container.querySelector('a')).toBeNull();
    await click(button('telegram.newCode'));
    expect(renew).toHaveBeenCalled();
  });
});

describe('the Telegram page', () => {
  test('not set up on the server: says so, offers no link button', async () => {
    const state = meState({ configured: false, links: null });
    await render(<Telegram client={stubApi(state)} />);
    expect(text()).toContain('telegram.notConfigured');
    expect(button('telegram.connect')).toBeUndefined();
  });

  test('linking: the code appears, then the page notices the link and offers "not me"', async () => {
    jest.useFakeTimers();
    const state = meState();
    const client = stubApi(state);
    await render(<Telegram client={client} />);
    await click(button('telegram.connect'));
    expect(text()).toContain('K7M4-QXPA');

    state.current = { ...state.current, links: [{ id: 9, chat_name: '@ali' }] };
    await act(async () => { jest.advanceTimersByTime(3100); });
    await flush();
    expect(text()).toContain('telegram.justLinked {"name":"@ali"}');
    expect(text()).not.toContain('K7M4-QXPA');

    await click(button('telegram.notMe'));
    expect(state.posts.at(-1)).toEqual(['/telegram/me/unlink/', { not_me: true }]);
  });

  test('a box the role may not tick is disabled and explained', async () => {
    const state = meState({ can: { sale: false, stock: true } });
    await render(<Telegram client={stubApi(state)} />);
    const boxes = container.querySelectorAll('input[type="checkbox"]');
    expect(boxes[0].disabled).toBe(true);
    expect(boxes[1].disabled).toBe(false);
    expect(text()).toContain('telegram.noPermission');
  });

  test('ticking a box saves it', async () => {
    const state = meState({ links: [{ id: 1, chat_name: '@ali' }] });
    const client = stubApi(state);
    await render(<Telegram client={client} />);
    const stock = container.querySelectorAll('input[type="checkbox"]')[1];
    await click(stock);
    expect(client.patch).toHaveBeenCalledWith('/telegram/me/', { stock_alerts: true });
    expect(text()).toContain('telegram.saved');
  });

  test('the test message is offered once linked', async () => {
    const state = meState({ links: [{ id: 1, chat_name: '@ali' }] });
    await render(<Telegram client={stubApi(state)} />);
    expect(text()).toContain('telegram.linkedAs {"name":"@ali"}');
    await click(button('telegram.sendTest'));
    expect(text()).toContain('telegram.testSent');
  });
});

describe('the groups card', () => {
  test('lists groups with their link and switches, and links a new one with a group code', async () => {
    const state = meState();
    state.groups = () => ({
      configured: true,
      relay_error: '',
      groups: [
        { id: 1, name: 'Sotuvlar', notify_sales: true, notify_stock: false, links: [{ id: 3, chat_name: 'Sotuvlar chat' }] },
        { id: 2, name: 'Ombor', notify_sales: false, notify_stock: true, links: [] },
      ],
    });
    state.reply = () => ({ code: 'GR23-OUPX', expires_at: later(10), bot_username: 'erp_bot', deep_link: 'https://t.me/erp_bot?startgroup=GR23OUPX' });
    const client = stubApi(state);
    await render(<TelegramGroupsCard client={client} t={t} />);
    expect(text()).toContain('telegram.groups.linked {"name":"Sotuvlar chat"}');
    expect(text()).toContain('telegram.groups.notLinked');
    await click(button('telegram.groups.link'));
    expect(client.post).toHaveBeenCalledWith('/telegram/groups/2/link-code/', {});
    expect(text()).toContain('GR23-OUPX');
  });

  test('a group test message says where it went', async () => {
    const state = meState();
    state.groups = () => ({
      configured: true,
      relay_error: '',
      groups: [{ id: 1, name: 'Sotuvlar', notify_sales: true, notify_stock: false, links: [{ id: 3, chat_name: 'chat' }] }],
    });
    state.reply = () => ({ result: 'sent' });
    await render(<TelegramGroupsCard client={stubApi(state)} t={t} />);
    expect(button('telegram.groups.relink')).toBeDefined();
    await click(button('telegram.groups.test'));
    expect(text()).toContain('telegram.groups.testSent {"name":"Sotuvlar"}');
  });
});

describe('the menu', () => {
  const menuPaths = (user) => filterMenuItems(user).map((i) => i.path);

  test('a whitelisted role granted a Telegram code sees the page', () => {
    const clerk = { role_code: 'sales_manager', permissions: ['telegram.stock_alerts', 'sales.view'] };
    expect(menuPaths(clerk)).toContain('/telegram');
  });

  test('without a code it stays hidden', () => {
    const clerk = { role_code: 'sales_manager', permissions: ['sales.view'] };
    expect(menuPaths(clerk)).not.toContain('/telegram');
  });

  test('the founder sees it', () => {
    const founder = { role_code: 'founder', permissions: ['telegram.sale_alerts', 'telegram.stock_alerts'] };
    expect(menuPaths(founder)).toContain('/telegram');
  });
});
