import { act } from 'preact/test-utils';
import type { DeviceSettingsGroup } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, settle, texts } from '../testing/fake-hass';
import { GroupList } from './group-list';
import { ICONS } from './icons';

describe('the list of the groups of settings', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('has a button with its icon for each group, marks the shown one, and tells every tap', async () => {
    const onSelect = vi.fn<(group: DeviceSettingsGroup) => void>();
    const root = await mount(
      <GroupList groups={['dock', 'carpet', 'floor', 'robot', 'camera']} current="carpet" onSelect={onSelect} t={createTranslator('en')} />,
    );
    const buttons = [...root.querySelectorAll('button')];
    expect(texts(root, 'button')).toEqual(['Dock', 'Carpets', 'Floors', 'Vacuum', 'Camera']);
    expect(buttons.map((one) => one.getAttribute('aria-current'))).toEqual([null, 'true', null, null, null]);
    expect(buttons.map((one) => one.querySelector('path')!.getAttribute('d'))).toEqual([ICONS.station, ICONS.carpets, ICONS.floors, ICONS.vacuum, ICONS.camera]);
    await act(() => buttons[1].click());
    expect(onSelect.mock.lastCall).toEqual(['carpet']);
    await act(() => buttons[2].click());
    expect(onSelect.mock.calls).toEqual([['carpet'], ['floor']]);
  });

  it.each([[true, 'the current tab'], [false, 'nothing']])('a focused list that goes, with a tab bar %s, gives the focus to %s', async (bar, told) => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const card = (listed: boolean) => (
      <div>
        {bar && <nav><button aria-current="page">Settings</button></nav>}
        {listed && <GroupList groups={['dock', 'floor']} current="floor" onSelect={() => {}} t={createTranslator('en')} />}
      </div>
    );
    const root = await mount(card(true));
    root.querySelector<HTMLElement>('.group-button[aria-current]')!.focus();
    await mount(card(false), root);
    await settle();
    expect(document.activeElement).toBe(bar ? root.querySelector('nav button') : document.body);
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: the focused group %s went; the focus goes to %s', 'floor', told,
    );
  });
});
