import { useState } from 'preact/hooks';
import { createTranslator } from '../i18n';
import { button, mount, settle, texts } from '../testing/fake-hass';
import { PeriodChart, type Picked } from './period-chart';

const week = (start: string, end: string, seconds: number | null) => ({ start, end, seconds });
const weeks = [week('2026-12-07', '2026-12-13', 300), week('2026-12-14', '2026-12-20', null), week('2026-12-21', '2026-12-27', 600)];

function Chart({ months = [], since = '2026-12-07' }: { months?: typeof weeks; since?: string }) {
  const [picked, setPicked] = useState<Picked>({ unit: 'week', start: null });
  return (
    <PeriodChart
      weeks={weeks}
      months={months}
      today="2026-12-22"
      since={since}
      picked={picked}
      onPick={setPicked}
      valueOf={({ seconds }) => seconds}
      textOf={({ seconds }) => (seconds === null ? 'not heard' : `${seconds} s`)}
      t={createTranslator('en')}
      language="en"
    >
      {({ start }) => <p class="own">{start}</p>}
    </PeriodChart>
  );
}

afterEach(() => document.body.replaceChildren());

// The weeks and months of a robot are tested with its statistics (panels/history).
describe('PeriodChart', () => {
  it('draws the values and says the words of its caller, and shows the figures of the chosen period', async () => {
    const root = await mount(<Chart />);
    const bars = [...root.querySelectorAll<HTMLButtonElement>('.bar')];
    expect(bars.map((bar) => bar.querySelector<HTMLElement>('.bar-fill')!.style.getPropertyValue('--share'))).toEqual(['0.5', '', '1']);
    expect(bars.map((bar) => bar.getAttribute('aria-label')!.split(': ')[1])).toEqual(['300 s', 'not heard', '600 s']);
    expect(texts(root, '.own')).toEqual(['2026-12-21']);
    await settle(() => bars[0].click());
    expect(texts(root, '.own')).toEqual(['2026-12-07']);
    // Only the period of the first day says since when.
    expect(texts(root, '.period-days').at(-1)).toContain('Data since');
  });

  it('says since when only in the period of the first day, not in one before or after it', async () => {
    const root = await mount(<Chart since="2026-12-16" />);
    const said: boolean[] = [];
    for (const bar of root.querySelectorAll<HTMLButtonElement>('.bar')) {
      await settle(() => bar.click());
      said.push(texts(root, '.period-days').some((line) => line.includes('Data since')));
    }
    expect(said).toEqual([false, true, false]);
  });

  it('shows nothing of a unit without a period', async () => {
    const root = await mount(<Chart />);
    await settle(() => button(root, 'Month')!.click());
    expect(root.childElementCount).toBe(0);
  });
});
