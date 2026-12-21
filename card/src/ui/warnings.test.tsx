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
      { error: 'vacuum', text: 'Low battery', low: true },
      { error: 'dock', text: 'Stuck' },
    ] satisfies Warning[];
    await act(() => render(<WarningList warnings={warnings} notices={['It may have changed.']} t={t} />, host));
    const items = [...host.querySelectorAll('li')];
    expect(items.map((item) => item.querySelector('span')!.textContent)).toEqual([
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

  it('names a warning by its key or its error', () => {
    expect(warningName({ key: 'water_shortage' })).toBe('water_shortage');
    expect(warningName({ error: 'vacuum', text: 'x' })).toBe('vacuum error');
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
