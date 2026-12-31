import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { ICONS } from './icons';
import { TabBar, type Tab } from './tab-bar';

afterEach(() => document.body.replaceChildren());

const TABS: Tab<'now' | 'settings'>[] = [
  { key: 'now', icon: 'now', titleKey: 'panel.now' },
  { key: 'settings', icon: 'settings', titleKey: 'tab.settings' },
];

describe('TabBar', () => {
  it('has a button for each tab, with its icon and its name, and marks the open one', async () => {
    const root = await mount(<TabBar tabs={TABS} current="settings" onSelect={() => {}} t={createTranslator('pl')} />);
    expect(root.innerHTML).toMatch(/^<nav><button type="button">/);
    expect(texts(root, 'nav > button > .tab-label')).toEqual(['Teraz', 'Ustawienia']);
    expect([...root.querySelectorAll('nav > button > svg > path')].map((path) => path.getAttribute('d'))).toEqual([ICONS.now, ICONS.settings]);
    expect(texts(root, '[aria-current="page"]')).toEqual(['Ustawienia']);
    expect(root.querySelectorAll('[aria-current]')).toHaveLength(1);
  });

  it('tells which one was tapped, and keeps the focus on it as it opens', async () => {
    const chosen = vi.fn();
    const draw = (current: 'now' | 'settings', root?: HTMLElement) =>
      mount(<TabBar tabs={TABS} current={current} onSelect={chosen} t={createTranslator('en')} />, root);
    const root = await draw('now');
    const settings = root.querySelectorAll('button')[1];
    settings.focus();
    await act(() => settings.click());
    expect(chosen.mock.calls).toEqual([['settings']]);
    await draw('settings', root);
    expect(document.activeElement).toBe(settings);
    expect(settings.getAttribute('aria-current')).toBe('page');
  });
});
