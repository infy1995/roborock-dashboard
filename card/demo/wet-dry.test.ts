// The card of a wet-dry vacuum on every recorded state of the demo.
import '../src/main';
import { stubWidth, texts } from '../src/testing/fake-hass';
import { CARD_TYPE, type RoborockDashboardCard } from '../src/card/element';
import { createFakeWetDry, RECORDED_WET_DRY, WET_DRY_DEVICE, WET_DRY_SCENARIOS, type WetDryScenario } from './wet-dry';

const NOW = Date.parse('2027-03-04T19:30:00Z');

describe('the demo of the card of a wet-dry vacuum', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    stubWidth(1200);
  });
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function open(scenario: WetDryScenario) {
    const fake = createFakeWetDry(scenario, () => {});
    const card = document.createElement(CARD_TYPE) as RoborockDashboardCard;
    card.setConfig({ type: CARD_TYPE, device: WET_DRY_DEVICE });
    card.hass = fake.hass('en');
    document.body.append(card);
    await vi.advanceTimersByTimeAsync(100);
    return { fake, root: card.shadowRoot! };
  }

  it('has a state for each recording, and none without one', () => {
    expect(RECORDED_WET_DRY.sort()).toEqual(Object.keys(WET_DRY_SCENARIOS).sort());
  });

  it.each(Object.keys(WET_DRY_SCENARIOS) as WetDryScenario[])('"%s" shows the vacuum, today and yesterday, and only its tabs, its dock, its settings and its parts to tap', async (scenario) => {
    const { fake, root } = await open(scenario);
    expect(fake.coming()).toBe(0);
    expect(root.querySelector('.notice')).toBeNull();
    expect(root.querySelectorAll('section').length).toBeGreaterThan(1);
    const buttons = root.querySelectorAll('button, a, input');
    expect([...buttons].filter((one) => !one.matches('nav > button, .wet-dry-dock :is(.station-action, .wet-dry-program), .wet-dry-rows .setting-row, .wet-dry-parts .part'))).toEqual([]);
    const days = texts(root, '.last-clean-headline, .wet-dry-earlier time');
    expect(days.filter((day) => !/^(Today|Yesterday), /.test(day))).toEqual([]);
    // What the demo shows is of the day it is opened.
    const times = [...root.querySelectorAll('time')].map((time) => NOW - Date.parse(time.dateTime));
    expect(times.filter((ago) => ago < 0 || ago > 2 * 86_400_000)).toEqual([]);
  });

  it.each(Object.keys(WET_DRY_SCENARIOS) as WetDryScenario[])('"%s" has its recorded cleans up to today, and their figures', async (scenario) => {
    const { root } = await open(scenario);
    root.querySelectorAll<HTMLElement>('nav button')[1].click();
    await vi.advanceTimersByTimeAsync(100);
    expect(root.querySelector('.panel .notice')).toBeNull();
    if (scenario === 'wet-dry-no-clean') {
      expect(texts(root, '.wet-dry-unrecorded p')[0]).toBe('No cleans recorded yet.');
      return;
    }
    expect(texts(root, '.day-label')[0]).toMatch(/^(Today|Yesterday)$/);
    expect(root.querySelector('.recorded-since')!.textContent).toContain(' since ');
    root.querySelectorAll<HTMLElement>('.clean-tabs [role="radio"]')[1].click();
    await vi.advanceTimersByTimeAsync(100);
    expect(root.querySelectorAll('.bar').length).toBeGreaterThan(0);
    expect(texts(root, '.section-title')).toHaveLength(3);
  });

  it('moves the start of the record with its cleans', async () => {
    const { root } = await open('wet-dry-history');
    root.querySelectorAll<HTMLElement>('nav button')[1].click();
    await vi.advanceTimersByTimeAsync(100);
    const [first] = texts(root, '.day-label').slice(-1);
    const [, since] = /since (\d+ \w+( \d+)?)\./.exec(root.querySelector('.recorded-since')!.textContent!)!;
    expect(first).toContain(since);
  });

  it('moves the run of the schedule with the rest', async () => {
    const { root } = await open('wet-dry-schedule');
    expect(texts(root, '.wet-dry-last .wet-dry-line')).toEqual([expect.stringMatching(/^The dock may start (tomorrow )?at 14:00\.$/)]);
  });

  it('leaves the hours of the screen as they were recorded', async () => {
    const { root } = await open('wet-dry-timed');
    root.querySelectorAll<HTMLElement>('nav button')[2].click();
    await vi.advanceTimersByTimeAsync(100);
    root.querySelector<HTMLElement>('[data-setting="screen_off"] .setting-row')!.click();
    await vi.advanceTimersByTimeAsync(100);
    root.querySelectorAll<HTMLElement>('.setting-list-option')[1].click();
    await vi.advanceTimersByTimeAsync(100);
    expect([...root.querySelectorAll<HTMLInputElement>('input[type="time"]')].map(({ value }) => value)).toEqual(['22:00', '06:00']);
  });

  it('lets a press of a button wait and then go without a confirmation', async () => {
    const { root } = await open('wet-dry-docked');
    root.querySelector<HTMLElement>('.wet-dry-dock button')!.click();
    await vi.advanceTimersByTimeAsync(100);
    expect(texts(root, '[aria-busy="true"]')).toEqual(['Self-clean']);
    await vi.advanceTimersByTimeAsync(3000);
    expect(texts(root, '.wet-dry-notice')).toHaveLength(1);
  });

  it.each([
    { action: 'set_cleaning', setting: 'suction', value: 4, seen: 3, mode: 1 },
    { action: 'set_setting', setting: 'solution', value: 3, seen: 2 },
  ])('confirms no change of a setting either: %o', async (request) => {
    const report = vi.fn();
    const hass = createFakeWetDry('wet-dry-docked', report).hass('en');
    const answer = hass.callWS({ type: 'roborock_dashboard/wet_dry_control', device_id: WET_DRY_DEVICE, ...request });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await answer).toEqual({ code: 'timeout' });
    expect(report).toHaveBeenCalledOnce();
  });

  it('steps to the next frame, and stays at the last one', async () => {
    const { fake, root } = await open('wet-dry-cleaning');
    const battery = () => texts(root, '.header-end')[0];
    const first = battery();
    fake.next();
    await vi.advanceTimersByTimeAsync(100);
    const second = battery();
    fake.next();
    await vi.advanceTimersByTimeAsync(100);
    expect([first, second, battery()]).toEqual(['Battery 72%', 'Battery 71%', 'Battery 71%']);
  });

  it('comes back after a lost connection', async () => {
    const { fake, root } = await open('wet-dry-cleaning');
    const back = vi.fn();
    fake.loseConnection(back);
    await vi.advanceTimersByTimeAsync(6000);
    expect(back).toHaveBeenCalled();
    expect(texts(root, '.header-end')[0]).toBe('Battery 72%');
    fake.next();
    await vi.advanceTimersByTimeAsync(100);
    // A new frame, not the text from before.
    expect(texts(root, '.header-end')[0]).toBe('Battery 71%');
  });
});
