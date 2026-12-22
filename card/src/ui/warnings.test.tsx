import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { Warning } from '../data/facts';
import { createTranslator } from '../i18n';
import { warningName, WarningList } from './warnings';

const t = createTranslator('en');

describe('warning list', () => {
  it('warnings and notices keep their order and icons', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const warnings = [
      { key: 'water_shortage' },
      { error: 'vacuum', code: 'a_new_error', text: 'Low battery', low: true },
      { error: 'dock', code: 'a_new_error', text: 'Stuck' },
    ] satisfies Warning[];
    await act(() => render(<WarningList warnings={warnings} notices={['It may have changed.']} t={t} />, host));
    const items = [...host.querySelectorAll('li')];
    expect(items.map((item) => item.querySelector('span')!.firstChild!.textContent)).toEqual([
      t('warning.water_shortage'),
      t('warning.vacuum_error', { error: 'Low battery' }),
      t('warning.dock_error', { error: 'Stuck' }),
      'It may have changed.',
    ]);
    expect(items.map((item) => item.getAttribute('role'))).toEqual([null, null, null, 'status']);
    const icons = items.map((item) => item.querySelector('svg')?.innerHTML);
    expect(icons[1]).not.toBe(icons[0]);
    expect(icons[0]).toBe(icons[2]);
    expect(icons[0]).toBe(icons[3]);
    await act(() => render(null, host));
  });

  it('says the advice once under its warning, and nothing under the others or a notice', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const warnings: Warning[] = [
      { error: 'vacuum', code: 'side_brush_jammed', text: 'Side brush jammed' },
      { error: 'dock', code: 'waste_water_tank_full', text: 'Check the dirty water tank' },
      { error: 'dock', code: 'no_dustbin', text: 'Check the dust bag' },
    ];
    await act(() => render(<WarningList warnings={warnings} notices={['It may have changed.']} t={t} />, host));
    // The order in which a screen reader reads each item: the warning, then its advice.
    const read = [...host.querySelectorAll('li')].map((item) =>
      [...item.querySelector(':scope > span')!.childNodes].map((node) => node.textContent),
    );
    expect(read).toEqual([
      [t('warning.vacuum_error', { error: 'Side brush jammed' }), 'Take the brush off and remove the hair.'],
      [t('warning.dock_error', { error: 'Check the dirty water tank' }), 'Empty the tank and seat it firmly.'],
      [t('warning.dock_error', { error: 'Check the dust bag' })],
      ['It may have changed.'],
    ]);
    expect(host.querySelectorAll('.warning-advice')).toHaveLength(2);
    expect([...host.querySelectorAll('li')].map((item) => item.className)).toEqual(['advised', 'advised', '', '']);
    expect(host.querySelector('[aria-label], [aria-describedby], [title]')).toBeNull();
    await act(() => render(null, host));
  });

  it('says the advice of the water warnings in the language of the card', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const warnings: Warning[] = [{ key: 'water_shortage' }, { key: 'dirty_water_full' }];
    await act(() => render(<WarningList warnings={warnings} t={createTranslator('pl')} />, host));
    expect([...host.querySelectorAll('.warning-advice')].map((line) => line.textContent)).toEqual([
      'Dolej wody i dobrze osadź zbiornik.',
      'Opróżnij zbiornik i dobrze go osadź.',
    ]);
    await act(() => render(null, host));
  });

  it('names a warning by its key or its error', () => {
    expect(warningName({ key: 'water_shortage' })).toBe('water_shortage');
    expect(warningName({ error: 'vacuum', code: 'x', text: 'x' })).toBe('vacuum error');
    expect(warningName({ error: 'dock', unknown: true })).toBe('unknown dock error');
  });

  it.each([
    ['en', 'Unknown error. Check it in the Roborock app.', 'Unknown dock error. Check it in the Roborock app.'],
    ['pl', 'Nieznany błąd. Sprawdź go w aplikacji Roborock.', 'Nieznany błąd stacji. Sprawdź go w aplikacji Roborock.'],
  ])('says in %s whose error is unknown and where to look', async (language, vacuum, dock) => {
    const host = document.body.appendChild(document.createElement('div'));
    const warnings: Warning[] = [
      { error: 'vacuum', unknown: true },
      { error: 'dock', unknown: true },
    ];
    await act(() => render(<WarningList warnings={warnings} t={createTranslator(language)} />, host));
    expect([...host.querySelectorAll('li')].map((item) => item.textContent)).toEqual([vacuum, dock]);
    await act(() => render(null, host));
  });
});
