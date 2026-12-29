// The card for wet-dry vacuums on every recorded state of the demo.
import '../src/main';
import { stubWidth, texts } from '../src/testing/fake-hass';
import { WET_DRY_CARD_TYPE, type RoborockWetDryCard } from '../src/wet-dry/element';
import { createFakeWetDry, RECORDED_WET_DRY, WET_DRY_DEVICE, WET_DRY_SCENARIOS, type WetDryScenario } from './wet-dry';

const NOW = Date.parse('2027-03-04T19:30:00Z');

describe('the demo of the card for wet-dry vacuums', () => {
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
    const card = document.createElement(WET_DRY_CARD_TYPE) as RoborockWetDryCard;
    card.setConfig({ type: WET_DRY_CARD_TYPE, device: WET_DRY_DEVICE });
    card.hass = fake.hass('en');
    document.body.append(card);
    await vi.advanceTimersByTimeAsync(100);
    return { fake, root: card.shadowRoot! };
  }

  it('has a state for each recording, and none without one', () => {
    expect(RECORDED_WET_DRY.sort()).toEqual(Object.keys(WET_DRY_SCENARIOS).sort());
  });

  it.each(Object.keys(WET_DRY_SCENARIOS) as WetDryScenario[])('"%s" shows the vacuum, today and yesterday, and nothing to tap', async (scenario) => {
    const { fake, root } = await open(scenario);
    expect(fake.coming()).toBe(0);
    expect(root.querySelector('.notice')).toBeNull();
    expect(root.querySelectorAll('section').length).toBeGreaterThan(1);
    expect(root.querySelectorAll('button, a, input')).toHaveLength(0);
    const days = texts(root, '.last-clean-headline, .wet-dry-earlier time');
    expect(days.filter((day) => !/^(Today|Yesterday), /.test(day))).toEqual([]);
    // What the demo shows is of the day it is opened.
    const times = [...root.querySelectorAll('time')].map((time) => NOW - Date.parse(time.dateTime));
    expect(times.filter((ago) => ago < 0 || ago > 2 * 86_400_000)).toEqual([]);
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
