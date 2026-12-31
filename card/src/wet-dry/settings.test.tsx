import commands from '../../../tests/fixtures/websocket/commands.json';
import asleep from '../../../tests/fixtures/websocket/wet_dry_asleep.json';
import cleaning from '../../../tests/fixtures/websocket/wet_dry_cleaning.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import drying from '../../../tests/fixtures/websocket/wet_dry_drying.json';
import fixedModes from '../../../tests/fixtures/websocket/wet_dry_fixed_modes.json';
import offline from '../../../tests/fixtures/websocket/wet_dry_offline.json';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { WetDryPeriod, WetDrySettingKey } from '../data/wet-dry';
import { createTranslator } from '../i18n';
import { button, fakeConnection, fakeHass, mount, pendingWS, settle, stubWidth, texts } from '../testing/fake-hass';
import { fire, key, move, wait } from '../testing/slider';
import { ICONS } from '../ui/icons';
import { QUICK } from '../ui/press';
import { KEY_WAIT_MS } from '../ui/step-slider';
import { WetDryShell } from './panel';

const DEVICE = commands.wet_dry.requests.wet_dry_control_setting.device_id;
const PHONE = 390;
const MEDIUM = 900;
const WIDE = 1440;

let debug: ReturnType<typeof vi.spyOn>;
const opened: HTMLElement[] = [];
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  opened.splice(0).forEach((root) => render(null, root));
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The tab of the card once the integration sent this. */
async function open(raw: object = docked, { language = 'en', width = PHONE, connected = true } = {}) {
  const size = stubWidth(width);
  const fake = fakeConnection();
  const { calls, callWS } = pendingWS();
  const hass = fakeHass({ connection: fake.connection, callWS, language, connected });
  const draw = (at = hass, root?: HTMLElement) =>
    mount(<WetDryShell hass={at} device={DEVICE} panel={false} controls t={createTranslator(language)} />, root);
  const root = await draw();
  opened.push(root);
  const push = (next: object) => settle(() => fake.subscriptions.at(-1)!.send(next));
  await push(raw);
  const tab = (at: number) => act(() => root.querySelectorAll<HTMLElement>('nav button')[at].click());
  await tab(1);
  const answer = (code: string, reason: string | null = null, call = calls.length - 1) => settle(() => calls[call].resolve({ code, reason }));
  const sent = () => calls.map(({ message }) => message);
  const press = (label: string) => act(() => button(root, label)!.click());
  /** Taps the row of a setting. */
  const tap = (setting: WetDrySettingKey) => act(() => rowOf(root, setting).click());
  return { root, push, answer, sent, press, tap, tab, size, hass, reconnect: () => draw({ ...hass, connected: true }, root) };
}

const itemOf = (root: ParentNode, setting: WetDrySettingKey) => root.querySelector<HTMLElement>(`[data-setting="${setting}"]`)!;
const rowOf = (root: ParentNode, setting: WetDrySettingKey) => itemOf(root, setting).querySelector<HTMLElement>('.setting-row')!;
const valueIn = (root: ParentNode, setting: WetDrySettingKey) => rowOf(root, setting).querySelector('.setting-value')!.textContent;
const hasRing = (root: ParentNode, setting: WetDrySettingKey) => rowOf(root, setting).querySelector('.setting-value .control-spinner') !== null;
const checked = (root: ParentNode, setting: WetDrySettingKey) => rowOf(root, setting).getAttribute('aria-checked');
const openRows = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.setting-item.open')].map((item) => item.dataset.setting);
const choices = (root: ParentNode) => texts(root, '.setting-list-option');
const chosen = (root: ParentNode) => texts(root, '.setting-list-option[aria-pressed="true"]');
const notices = (root: ParentNode) => texts(root, '.tab-notices li');
const lines = (root: ParentNode) => texts(root, '.settings-body > .control-note');
const slider = (root: ParentNode) => root.querySelector<HTMLInputElement>('input[type="range"]')!;
/** The sections, each with its settings. */
const sections = (root: ParentNode) =>
  Object.fromEntries(
    [...root.querySelectorAll('section:has(.setting-list)')].map((section) => [
      section.querySelector('.section-title')!.textContent,
      [...section.querySelectorAll<HTMLElement>('.setting-item')].map((item) => item.dataset.setting),
    ]),
  );

type Row = { key: string; value: unknown; choices: number[] | null; known: boolean };
const rowsOf = (raw: { controls: { settings: { rows: object[] } } }) => raw.controls.settings.rows as Row[];
/** A payload with other settings: some rows changed, or a list of its own. */
const withSettings = (more: object, raw: { controls: object } = docked) => ({
  ...raw,
  controls: { ...raw.controls, settings: { rows: rowsOf(docked), editable: true, locked: false, ...more } },
});
const changed = (values: Partial<Record<WetDrySettingKey, Partial<Row>>>, raw: typeof docked | typeof fixedModes = docked, more: object = {}) =>
  withSettings({ rows: rowsOf(raw).map((row) => ({ ...row, ...values[row.key as WetDrySettingKey] })), ...more }, raw);
const row = (setting: WetDrySettingKey): Row => [...rowsOf(docked), ...rowsOf(fixedModes)].find((one) => one.key === setting)!;
const model = (...keys: WetDrySettingKey[]) => withSettings({ rows: keys.map(row) });

const BUSY = 'The last command is still running. Try again in a moment.';
const AWAY = 'It is not known what the vacuum is doing now. Nothing was sent. Try again in a moment.';
const unconfirmed = (name: string) => `The vacuum didn't confirm the change of "${name}". Check what is set now.`;
const ADMINS = 'Only a Home Assistant administrator can change these settings.';
const NO_CONNECTION = 'No connection to the vacuum. You can change the settings when it is back.';
const NOT_TOLD = 'It is not known what the vacuum is doing. You can change the settings once it tells.';
const SLEEPS = 'The vacuum is asleep. Dock it or turn it on to change the settings.';
const request = (setting: WetDrySettingKey, value: unknown, seen: unknown) => ({
  type: 'roborock_dashboard/wet_dry_control',
  device_id: DEVICE,
  action: 'set_setting',
  setting,
  value,
  seen,
});

describe('the sections', () => {
  it.each<[string, object, Record<string, string[]>]>([
    ['a194', docked, { Dock: ['self_clean_docked', 'auto_dry', 'solution'], Vacuum: ['wheel_assist', 'dirt_light'], Sound: ['volume'] }],
    ['a56', fixedModes, { Dock: ['self_clean_docked', 'auto_dry', 'solution'], Vacuum: ['start_unlocked'], 'Sound and screen': ['volume', 'screen_off'] }],
    [
      'a111, in whatever order the rows come',
      model('volume', 'start_unlocked', 'dirt_light', 'wheel_assist', 'auto_dry', 'self_clean_docked'),
      { Dock: ['self_clean_docked', 'auto_dry'], Vacuum: ['wheel_assist', 'dirt_light', 'start_unlocked'], Sound: ['volume'] },
    ],
    ['a150', model('self_clean_docked', 'solution', 'wheel_assist', 'volume'), { Dock: ['self_clean_docked', 'solution'], Vacuum: ['wheel_assist'], Sound: ['volume'] }],
    ['a model without a setting of the vacuum', model('auto_dry', 'volume'), { Dock: ['auto_dry'], Sound: ['volume'] }],
  ])('are those of %s', async (_, raw, expected) => {
    const { root } = await open(raw);
    expect(sections(root)).toEqual(expected);
    expect(Object.keys(sections(root))).toEqual(Object.keys(expected));
  });

  it('are named in Polish, each with its icon, and tell what a setting brings with it', async () => {
    const { root } = await open(fixedModes, { language: 'pl' });
    expect(Object.keys(sections(root))).toEqual(['Stacja', 'Odkurzacz', 'Dźwięk i ekran']);
    expect([...root.querySelectorAll('section .section-head path')].map((path) => path.getAttribute('d'))).toEqual([
      ICONS.station,
      ICONS.wetDryVacuum,
      ICONS.sound,
    ]);
    expect(texts(root, '.setting-option-note')).toEqual([
      'Harmonogram ustawiony w aplikacji Roborock zostaje bez zmian i nadal może uruchomić stację.',
      'Odkurzacz rusza, gdy odchylisz uchwyt.',
      'Minutę po rozpoczęciu ładowania ekran gaśnie.',
    ]);
  });

  it.each<[number, object, string[][]]>([
    [WIDE, docked, [['Dock'], ['Vacuum'], ['Sound']]],
    [MEDIUM, docked, [['Dock'], [], ['Vacuum', 'Sound']]],
    [PHONE, docked, [['Dock', 'Vacuum', 'Sound'], [], []]],
    [WIDE, model('auto_dry', 'volume'), [['Dock'], ['Sound'], []]],
    [MEDIUM, model('auto_dry', 'volume'), [['Dock'], ['Sound'], []]],
  ])('stand in their columns at %i', async (width, raw, columns) => {
    const { root } = await open(raw, { width });
    expect([...root.querySelectorAll('.zones > *')].map((zone) => texts(zone, '.section-title'))).toEqual(columns);
    // Those of Now have three columns on a wide card and leave Stage out on a medium one; those of a robot's settings have two.
    expect(root.querySelector(Object.keys(sections(root)).length === 3 ? '.zones-wet-dry' : '.zones-settings')).not.toBeNull();
  });
});

describe('the values', () => {
  it('are switches where there are two, and words elsewhere', async () => {
    const { root } = await open();
    const switches = (['self_clean_docked', 'auto_dry', 'dirt_light'] as const).map((setting) => checked(root, setting));
    expect(switches).toEqual(['true', 'true', 'true']);
    expect((['solution', 'wheel_assist', 'volume'] as const).map((setting) => valueIn(root, setting))).toEqual(['Standard', 'Medium', '50%']);
  });

  it.each<[WetDrySettingKey, object, string[], string]>([
    ['solution', docked, ['Wyłączony', 'Mało', 'Standardowo', 'Dużo'], 'Standardowo'],
    ['wheel_assist', docked, ['Lekkie', 'Średnie', 'Mocne'], 'Średnie'],
    ['dirt_light', changed({ dirt_light: { choices: [0, 1, 2] } }), ['Wyłączone', 'Przy natrysku i na płasko', 'Zawsze'], 'Przy natrysku i na płasko'],
    ['screen_off', fixedModes, ['Wyłączone', 'W wybranych godzinach'], 'Wyłączone'],
  ])('of %s are chosen from a list', async (setting, raw, all, now) => {
    const { root, tap } = await open(raw, { language: 'pl' });
    await tap(setting);
    expect([choices(root), chosen(root), valueIn(root, setting)]).toEqual([all, [now], now]);
  });

  it.each<[WetDrySettingKey, number, string[]]>([
    ['solution', 7, ['Off', 'Low', 'Standard', 'High']],
    ['dirt_light', 2, ['Off', 'On']],
  ])('of %s outside the choices are the code, from which another can be chosen', async (setting, value, all) => {
    const { root, tap, press, sent } = await open(changed({ [setting]: { value } }));
    expect(valueIn(root, setting)).toBe(`code ${value}`);
    await tap(setting);
    expect([choices(root), chosen(root)]).toEqual([all, []]);
    await press(all[1]);
    expect(sent()).toEqual([request(setting, 1, value)]);
  });

  it('are the same while the dock works or a clean goes on', async () => {
    const { root, push } = await open();
    const before = root.querySelector('.settings-body')!.innerHTML;
    await push({ ...cleaning, controls: { ...cleaning.controls, settings: docked.controls.settings } });
    expect(root.querySelector('.settings-body')!.innerHTML).toBe(before);
    await push({ ...drying, controls: { ...drying.controls, settings: docked.controls.settings } });
    expect(root.querySelector('.settings-body')!.innerHTML).toBe(before);
  });
});

describe('a choice', () => {
  it('opens under its row, one in the whole tab', async () => {
    const { root, tap } = await open();
    await tap('solution');
    expect(openRows(root)).toEqual(['solution']);
    await tap('wheel_assist');
    expect(openRows(root)).toEqual(['wheel_assist']);
    await tap('volume');
    expect(openRows(root)).toEqual(['volume']);
  });

  it('sends one request with what the user saw, and shows the old value with the ring until the vacuum confirms', async () => {
    const { root, tap, press, sent, push, answer } = await open();
    await tap('solution');
    await press('High');
    expect(sent()).toEqual([request('solution', 3, 2)]);
    expect([valueIn(root, 'solution'), hasRing(root, 'solution'), openRows(root)]).toEqual(['Standard', true, []]);
    // The vacuum tells it before the integration answers, and then loses its connection.
    await push(changed({ solution: { value: 3 } }));
    expect([valueIn(root, 'solution'), hasRing(root, 'solution')]).toEqual(['Standard', true]);
    await push(changed({ solution: { value: null, known: false } }));
    expect(valueIn(root, 'solution')).toBe('Standard');
    await push(changed({ solution: { value: 3 } }));
    await answer('ok');
    expect([valueIn(root, 'solution'), hasRing(root, 'solution'), notices(root)]).toEqual(['High', false, []]);
  });

  it('of a switch goes at the tap, and the switch waits with the ring where the vacuum is', async () => {
    const { root, tap, sent, push, answer } = await open();
    await tap('auto_dry');
    expect(sent()).toEqual([request('auto_dry', 0, 1)]);
    expect([checked(root, 'auto_dry'), hasRing(root, 'auto_dry')]).toEqual(['true', true]);
    await push(changed({ auto_dry: { value: 0 } }));
    await answer('ok');
    expect([checked(root, 'auto_dry'), hasRing(root, 'auto_dry')]).toEqual(['false', false]);
    await tap('auto_dry');
    expect(sent()[1]).toEqual(request('auto_dry', 1, 0));
  });

  it('that is set already sends nothing', async () => {
    const { root, tap, press, sent } = await open();
    await tap('solution');
    await press('Standard');
    expect([sent(), openRows(root), notices(root)]).toEqual([[], [], []]);
  });

  it('of another row stays open while one is on its way, and says that it was not sent', async () => {
    const { root, tap, press, sent, answer } = await open();
    await tap('wheel_assist');
    await tap('auto_dry');
    expect(openRows(root)).toEqual(['wheel_assist']);
    expect(root.querySelector('[aria-disabled]')).toBeNull();
    await press('Strong');
    expect(sent()).toHaveLength(1);
    expect(notices(root)).toEqual([BUSY]);
    expect([valueIn(root, 'wheel_assist'), hasRing(root, 'wheel_assist'), hasRing(root, 'auto_dry')]).toEqual(['Medium', false, true]);
    // It goes with the answer to the one in the way, which has its own word.
    await answer('timeout');
    expect(notices(root)).toEqual([unconfirmed('Dry after a self-clean')]);
    expect(sent()).toHaveLength(1);
  });

  it('back to the old value while the change is on its way is not sent, and says so', async () => {
    const { root, tap, press, sent } = await open();
    await tap('solution');
    await press('High');
    await tap('solution');
    await press('Standard');
    expect([sent().length, notices(root)]).toEqual([1, [BUSY]]);
  });

  it('goes on through a change of the tab, and its notice is there on return, not on Now', async () => {
    const { root, tap, tab, answer } = await open();
    await tap('auto_dry');
    await tab(0);
    await answer('timeout');
    expect(root.textContent).not.toContain("didn't confirm");
    await tab(1);
    expect(notices(root)).toEqual([unconfirmed('Dry after a self-clean')]);
  });
});

describe('the volume', () => {
  const inVolume = async (raw: object = docked, options = {}) => {
    const card = await open(raw, options);
    await card.tap('volume');
    const input = slider(card.root);
    input.focus();
    /** Drags the slider to a step and lets go. */
    const release = async (to: number) => {
      await fire(input, 'pointerdown');
      await move(input, to);
      await fire(input, 'pointerup');
      await fire(input, 'change');
    };
    /** Where the slider and its row stand, whether the row is open with the focus on the slider. */
    const stands = () => [slider(card.root).value, valueIn(card.root, 'volume'), openRows(card.root), document.activeElement === input];
    return { ...card, input, release, stands };
  };
  const AT_50 = ['50', '50%', ['volume'], true];

  it('goes from 0 to 100 and is sent as the slider is let go, not while it is dragged', async () => {
    const { input, release, sent, answer } = await inVolume();
    expect([input.min, input.max, input.value]).toEqual(['0', '100', '50']);
    await fire(input, 'pointerdown');
    await move(input, 20);
    await move(input, 30);
    expect(sent()).toEqual([]);
    await fire(input, 'pointerup');
    expect(sent()).toEqual([request('volume', 30, 50)]);
    await answer('timeout');
    await release(0);
    await answer('timeout');
    await release(100);
    expect(sent().slice(1)).toEqual([request('volume', 0, 50), request('volume', 100, 50)]);
  });

  it('is sent once after the last arrow key', async () => {
    const { input, sent } = await inVolume();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    for (const to of [51, 52, 53]) {
      await key(input, 'ArrowRight');
      await move(input, to);
    }
    await wait(KEY_WAIT_MS - 1);
    expect(sent()).toEqual([]);
    await wait(1);
    expect(sent()).toEqual([request('volume', 53, 50)]);
  });

  it('sends nothing let go where the vacuum is', async () => {
    const { release, sent } = await inVolume();
    await release(50);
    expect(sent()).toEqual([]);
  });

  it('keeps the thumb with the ring until the vacuum confirms', async () => {
    const { root, release, push, answer, stands } = await inVolume();
    await release(30);
    expect(stands()).toEqual(['30', '50%', ['volume'], true]);
    expect(hasRing(root, 'volume')).toBe(true);
    await push(changed({ volume: { value: 30 } }));
    await answer('ok');
    expect([stands(), hasRing(root, 'volume')]).toEqual([['30', '30%', ['volume'], true], false]);
  });

  it.each<[string, string | null, string]>([
    ['timeout', null, unconfirmed('Volume')],
    ['refused', 'settings_changed', 'This setting has changed. Check it and choose again.'],
    ['unavailable', null, AWAY],
  ])('goes back to that of the vacuum after %s, and can be sent again', async (code, reason, text) => {
    const { root, release, sent, answer, stands } = await inVolume();
    await release(30);
    await answer(code, reason);
    expect([stands(), notices(root)]).toEqual([AT_50, [text]]);
    await release(30);
    expect([sent().length, notices(root)]).toEqual([2, []]);
  });

  it('goes back each time it is let go while another request waits, and is sent only once let go after it', async () => {
    const { root, tap, release, sent, answer, stands, input } = await inVolume();
    await tap('auto_dry');
    input.focus();
    for (let time = 0; time < 2; time += 1) {
      await release(30);
      expect([stands(), hasRing(root, 'volume'), notices(root), sent().length]).toEqual([AT_50, false, [BUSY], 1]);
      expect(hasRing(root, 'auto_dry')).toBe(true);
    }
    await answer('timeout');
    expect([sent().length, notices(root), hasRing(root, 'auto_dry')]).toEqual([1, [unconfirmed('Dry after a self-clean')], false]);
    await release(30);
    expect(sent()[1]).toEqual(request('volume', 30, 50));
  });

  it('goes back each time it is let go without a connection, and is sent once there is one', async () => {
    const { root, release, sent, stands, reconnect } = await inVolume(docked, { connected: false });
    for (let time = 0; time < 2; time += 1) {
      await release(30);
      expect([stands(), notices(root), sent()]).toEqual([AT_50, [AWAY], []]);
    }
    await reconnect();
    expect([notices(root), sent()]).toEqual([[], []]);
    await release(30);
    expect(sent()).toEqual([request('volume', 30, 50)]);
  });

  it('goes back to the change of its own that is on its way', async () => {
    const { root, release, sent, answer, stands } = await inVolume();
    await release(30);
    await release(70);
    expect([stands(), hasRing(root, 'volume'), notices(root), sent().length]).toEqual([['30', '50%', ['volume'], true], true, [BUSY], 1]);
    await answer('timeout');
    expect(stands()).toEqual(AT_50);
  });

  it('has no slider while it is not known, and gets it with the value', async () => {
    const { root, push, tap } = await open(changed({ volume: { value: null, known: false } }));
    expect([valueIn(root, 'volume'), rowOf(root, 'volume').tagName]).toEqual(['Unknown', 'DIV']);
    await push(docked);
    await tap('volume');
    expect(slider(root).value).toBe('50');
  });
});

describe('the hours of the screen', () => {
  // Not the hours that the row starts from without any.
  const NIGHT = { on: true, from: 1395, to: 390 };
  const withHours = (value: WetDryPeriod | null) => changed({ screen_off: { value, known: value !== null } }, fixedModes);
  const fields = (root: ParentNode) => [...root.querySelectorAll<HTMLInputElement>('input[type="time"]')];
  const type = async (root: ParentNode, index: number, value: string) => {
    fields(root)[index].value = value;
    await act(() => void fields(root)[index].dispatchEvent(new Event('input', { bubbles: true })));
  };
  const set = (root: ParentNode) =>
    act(() => void root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));

  it('are read as a period, and turned off with both ends kept', async () => {
    const { root, tap, press, sent } = await open(withHours(NIGHT));
    expect(valueIn(root, 'screen_off')).toBe('23:15–06:30');
    await tap('screen_off');
    expect(chosen(root)).toEqual(['At set hours']);
    await press('Off');
    expect(sent()).toEqual([request('screen_off', { ...NIGHT, on: false }, NIGHT)]);
  });

  it('are set with both ends, also over midnight, from those that the vacuum holds', async () => {
    const held = { on: false, from: 1325, to: 360 };
    const { root, tap, press, sent } = await open(withHours(held));
    await tap('screen_off');
    await press('At set hours');
    expect([fields(root).map(({ value }) => value), sent()]).toEqual([['22:05', '06:00'], []]);
    await type(root, 1, '07:00');
    expect(texts(root, '.setting-time p')).toEqual(['Ends the next day.']);
    await set(root);
    expect(sent()).toEqual([request('screen_off', { on: true, from: 1325, to: 420 }, held)]);
    expect([valueIn(root, 'screen_off'), hasRing(root, 'screen_off')]).toEqual(['Off', true]);
  });

  it('are not sent while the ends are the same, also where the vacuum holds such', async () => {
    const { root, tap, press, sent } = await open(withHours({ on: false, from: 60, to: 60 }));
    await tap('screen_off');
    await press('At set hours');
    expect(texts(root, '.setting-time p')).toEqual(['The start and the end must differ.']);
    await set(root);
    expect(sent()).toEqual([]);
    await type(root, 1, '02:00');
    await set(root);
    expect(sent()).toHaveLength(1);
  });

  it('that are set already are not sent', async () => {
    const { root, tap, press, sent } = await open(withHours(NIGHT));
    await tap('screen_off');
    await press('At set hours');
    await set(root);
    expect(sent()).toEqual([]);
  });

  it.each<[string, (root: ParentNode, press: (label: string) => unknown) => Promise<unknown>, boolean]>([
    ['off', async (_, press) => press('Off'), false],
    ['on', async (root, press) => {
      await press('At set hours');
      await set(root);
    }, true],
  ])('that are not known start from 22:00-07:00, turned %s', async (_, choose, on) => {
    const { root, tap, press, sent } = await open(withHours(null));
    expect(valueIn(root, 'screen_off')).toBe('Unknown');
    await tap('screen_off');
    expect(chosen(root)).toEqual([]);
    await choose(root, press);
    expect(sent()).toEqual([request('screen_off', { on, from: 1320, to: 420 }, null)]);
  });
});

describe('a value that is not known', () => {
  const NOT_KNOWN = 'The vacuum has to be asked for its current settings first. Nothing was changed, try again in a moment.';

  it.each<[WetDrySettingKey, string, number]>([['solution', 'High', 3], ['auto_dry', 'On', 1]])('can be tried, %s, for which the vacuum is asked', async (setting, label, value) => {
    // Also with a value from before, which counts no more.
    const { root, tap, press, sent, answer, push } = await open(changed({ [setting]: { known: false } }));
    expect(valueIn(root, setting)).toBe('Unknown');
    await tap(setting);
    expect(chosen(root)).toEqual([]);
    await press(label);
    expect(sent()).toEqual([request(setting, value, null)]);
    expect([valueIn(root, setting), hasRing(root, setting)]).toEqual(['Unknown', true]);
    await answer('refused', 'not_known');
    expect(notices(root)).toEqual([NOT_KNOWN]);
    // The vacuum tells it: the row is as ever, without a reload, and there is nothing left to say.
    await push(docked);
    expect([valueIn(root, setting) === 'Unknown', notices(root)]).toEqual([false, []]);
  });
});

describe('settings that cannot be changed now', () => {
  const waiting = (raw: object, more: object = {}) => withSettings({ editable: false, ...more }, raw as typeof docked);

  it.each<[string, object, string]>([
    ['asleep off its dock', asleep, SLEEPS],
    ['offline at work', offline, NO_CONNECTION],
    ['offline on its dock', { ...offline, phase: 'docked', code: 3 }, NO_CONNECTION],
    ['off its dock without a connection of Home Assistant', { ...asleep, connection: 'unknown' }, NO_CONNECTION],
    ['waking up, before it tells what it does', { ...asleep, connection: 'online' }, NOT_TOLD],
    ['online in a state that the card does not know', { ...docked, phase: 'unknown', code: 99 }, NOT_TOLD],
  ])('are grey under one sentence, %s', async (_, raw, sentence) => {
    const { root, tap, sent } = await open(waiting(raw));
    expect(lines(root)).toEqual([sentence]);
    const rows = [...root.querySelectorAll('.setting-row')];
    expect(rows.every((one) => one.classList.contains('dim') && one.getAttribute('aria-disabled') === 'true')).toBe(true);
    await tap('solution');
    await tap('auto_dry');
    expect([openRows(root), sent()]).toEqual([[], []]);
  });

  it('close the open row and keep the focus on it', async () => {
    const { root, tap, push } = await open();
    await tap('volume');
    slider(root).focus();
    await push(waiting(asleep));
    expect(openRows(root)).toEqual([]);
    expect(document.activeElement).toBe(rowOf(root, 'volume'));
    await push(docked);
    expect([openRows(root), lines(root)]).toEqual([[], []]);
  });

  it.each<[string, object]>([['awake', withSettings({ locked: true })], ['asleep', waiting(asleep, { locked: true })]])(
    'are plain under the sentence for administrators alone, %s',
    async (_, raw) => {
      const { root } = await open(raw);
      expect(lines(root)).toEqual([ADMINS]);
      expect(root.textContent!.split(ADMINS)).toHaveLength(2);
      expect(root.querySelector('.settings-body :is(button, input, .dim)')).toBeNull();
      expect((['self_clean_docked', 'solution'] as const).map((setting) => valueIn(root, setting))).toEqual(['On', 'Standard']);
    },
  );
});

describe('the notice', () => {
  it('stands over the sentence and the sections, one at a time, until the next request or a change of its value', async () => {
    const { root, tap, answer, push } = await open();
    await tap('auto_dry');
    await answer('timeout');
    await push(withSettings({ editable: false }, asleep));
    const panel = root.querySelector('.panel')!;
    expect([...panel.children].map((child) => child.classList[0])).toEqual(['section', 'settings-body']);
    expect(panel.firstElementChild!.classList.contains('tab-notices')).toBe(true);
    expect(root.querySelector('.settings-body')!.firstElementChild!.textContent).toBe(SLEEPS);
    await push(docked);
    await tap('dirt_light');
    expect(notices(root)).toEqual([]);
    await answer('timeout');
    expect(notices(root)).toEqual([unconfirmed('Dirt light')]);
    await push(changed({ solution: { value: 1 } }));
    expect(notices(root)).toHaveLength(1);
    await push(changed({ dirt_light: { value: 0 } }));
    expect(notices(root)).toEqual([]);
  });

  it('holds back a quick press on what it moved', async () => {
    const { root, tap, answer, sent } = await open();
    await tap('auto_dry');
    let now = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    await answer('timeout');
    const click = () => act(() => void rowOf(root, 'dirt_light').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })));
    await click();
    expect(sent()).toHaveLength(1);
    now += QUICK;
    await click();
    expect(sent()).toHaveLength(2);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: controls: a tap ignored (%s)', 'what it was for was just replaced');
  });
});
