import { render, type ComponentChildren, type Ref } from 'preact';
import { act } from 'preact/test-utils';
import { controlNote, controlState, HALTS, SERVICE_OF, useControls, type ButtonKind, type Controls, type LiveState, type StationAction } from '../data/controls';
import { createTranslator } from '../i18n';
import type { Hass } from '../data/hass';
import { fakeHass, mount } from '../testing/fake-hass';
import { finger, guardTaps } from '../testing/finger';
import { ICONS } from './icons';
import { QUICK } from './press';
import { ActionPills, CleanPills, ControlsSection, DockJobs, StationButtons, type Pill } from './controls';
import type { CleaningPayload, DockTask, LivePayload } from '../data/types';
import liveActive from '../../../tests/fixtures/websocket/live_active.json';

const t = createTranslator('en');

function controlsOf(
  state: string,
  live: LiveState = { state: null, active: false },
  more: Partial<Controls> = {},
): Controls {
  return { buttons: controlState(state, live), station: [], pending: new Set(), busy: false, blocked: state === 'error', note: controlNote(state, live), notices: [], press: vi.fn(), stop: vi.fn(), justStopped: () => false, dockTask: null, dockActions: [], runDockAction: vi.fn(), pendingSettings: new Map(), disabledSettings: new Set(), settingsBlocked: () => state === 'error', choiceDisabled: state === 'error', choose: vi.fn(), chooseDevice: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null, pendingPart: null, partSending: false, resetNotice: null, otherNotices: [], resetPart: vi.fn(), cleanActions: [], act: vi.fn(), addArea: vi.fn(), saveOrder: vi.fn(), savingOrder: false, resetRooms: vi.fn(), resettingRooms: false, tell: vi.fn(), routines: 'hidden', pendingRoutine: null, pressRoutine: vi.fn(), ...more };
}

const show = (controls: Controls, clean = 'Clean: whole home') =>
  mount(<ControlsSection controls={controls} clean={clean} t={t} />);
const labels = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('.control')].map((node) => node.textContent);

describe('a double tap', () => {
  it('on Pause does not press Resume, which takes its place', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const { later, leave } = await guardTaps();
    const press = vi.fn();
    const root = await show(controlsOf('cleaning', { state: 'segment_cleaning', active: true, open: true }, { press }));
    const main = () => root.querySelector('.control-main')!;
    await finger(main());
    await act(() => render(<ControlsSection controls={controlsOf('paused', { state: 'paused', active: true, open: true }, { press })} clean="Clean" t={t} />, root));
    later(200);
    await finger(main());
    expect(press.mock.calls).toEqual([['pause']]);
    later(QUICK);
    await finger(main());
    expect(press.mock.calls).toEqual([['pause'], ['resume']]);
    leave();
    await act(() => render(null, root));
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });
});

describe('what stops, pauses or sends the vacuum home', () => {
  afterEach(() => document.body.replaceChildren());

  it('is marked so in every state, wherever it stands, and nothing else is', async () => {
    const marked = new Map<string, Set<boolean>>();
    const note = (root: ParentNode) => {
      for (const button of root.querySelectorAll<HTMLElement>('.control')) {
        const name = button.textContent!;
        marked.set(name, (marked.get(name) ?? new Set()).add(button.hasAttribute('data-halts')));
      }
    };
    const states = ['docked', 'idle', 'cleaning', 'paused', 'returning', 'error', 'unavailable', 'unknown'];
    const finer = [null, 'mapping', 'going_to_wash_the_mop', 'washing_the_mop', 'emptying_the_bin', 'updating', 'returning_home'];
    const flags: Partial<LiveState>[] = [
      {},
      { active: true, open: true },
      { active: true, open: true, returning: true },
      { open: true, ended: true, returning: true },
    ];
    for (const vacuum of states) {
      for (const state of finer) {
        for (const more of flags) {
          note(await show(controlsOf(vacuum, { state, active: false, ...more }), 'Clean'));
          document.body.replaceChildren();
        }
      }
    }
    const live = liveActive as unknown as LivePayload;
    for (const running of [true, false]) {
      for (const dockTask of [null, 'clean_tray', 'drain_tank'] as const) {
        const controls = controlsOf('docked', undefined, {
          dockTask,
          dockActions: (['clean_tray', 'drain_tank'] as const).map((key) => ({ key, running: key === dockTask, disabled: false })),
          cleanActions: [
            { kind: 'skip', disabled: false },
            { kind: 'add_area', disabled: false },
            { kind: 'back', disabled: false },
            { kind: 'empty', running, disabled: false },
            { kind: 'wash', running, disabled: false },
          ],
        });
        const buttons = (['empty', 'wash', 'dry'] as const).map((action) => ({ action, running, disabled: false }));
        note(await mount(<StationButtons buttons={buttons} controls={controls} t={t} />));
        note(await mount(<CleanPills live={live} controls={controls} addArea={{ disabled: false, open: vi.fn() }} t={t} />));
        note(await mount(<DockJobs line={null} controls={controls} t={t} />));
      }
    }
    const of = (halts: boolean) => [...marked].filter(([, one]) => one.has(halts)).map(([name]) => name).sort();
    expect(of(true)).toEqual([
      'End and go to the dock', 'Pause', 'Stop', 'Stop drying', 'Stop emptying', 'Stop washing', 'To the dock',
    ]);
    const others = of(false);
    expect(others.filter((name) => /^(Stop|Pause|End|To the dock)/.test(name))).toEqual([]);
    expect(others).toEqual(
      expect.arrayContaining(['Clean', 'Resume', 'Empty the bin', 'Wash the mop', 'Dry the mop', 'Clean the tray', "Drain the vacuum's tank"]),
    );
  });

  it('is each kind of button that calls no start', () => {
    for (const [kind, service] of Object.entries(SERVICE_OF)) {
      expect([kind, HALTS[kind as ButtonKind]]).toEqual([kind, service !== 'start']);
    }
    expect(HALTS.back).toBe(false);
  });

  it('is stopped at once where the dock works beside what just closed; a start there waits', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const controls = controlsOf('docked');
    const editor = () => <p>Order</p>;
    const view = (running: boolean, open?: () => ComponentChildren) => (
      <>
        <ControlsSection controls={controls} clean="Clean" editor={open} t={t} />
        <section class="section">
          <StationButtons buttons={[{ action: 'empty', running, disabled: false }]} controls={controls} t={t} />
        </section>
      </>
    );
    const root = await mount(view(true, editor));
    const tap = () =>
      act(() => {
        const button = root.querySelector('.action-empty')!;
        button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      });
    await act(() => render(view(true), root));
    await tap();
    expect(controls.stop).toHaveBeenCalledExactlyOnceWith('empty');
    await act(() => render(view(false, editor), root));
    await act(() => render(view(false), root));
    await tap();
    expect(controls.press).not.toHaveBeenCalled();
    // It listens on the page, which the tests share.
    act(() => render(null, root));
    vi.restoreAllMocks();
  });
});

describe('controls section', () => {
  it('draws End and go to the dock as the way to the dock, not as the dock itself', async () => {
    const root = await show(controlsOf('cleaning', { state: 'cleaning', active: true }));
    expect(root.querySelector('.control-end path')!.getAttribute('d')).toBe(ICONS.toDock);
  });

  it('draws Clean with what it cleans and To the dock, which is off at the dock', async () => {
    const root = await show(controlsOf('docked'), 'Clean: whole home, Attic');
    expect(labels(root)).toEqual(['Clean: whole home, Attic', 'To the dock']);
    const [main, dock] = root.querySelectorAll<HTMLButtonElement>('.control');
    expect(main.getAttribute('aria-disabled')).toBeNull();
    expect(dock.getAttribute('aria-disabled')).toBe('true');
    expect(dock.querySelector('path')!.getAttribute('d')).toBe(ICONS.toDock);
    // To the dock is its icon alone on a phone: it has a name of its own.
    expect(dock.getAttribute('aria-label')).toBe('To the dock');
    expect(root.querySelector('.section-title')?.textContent).toBe('Clean');
  });

  it.each([
    ['cleaning', { state: 'cleaning', active: true }, ['Pause', 'End and go to the dock']],
    ['paused', { state: 'paused', active: true }, ['Resume', 'End and go to the dock']],
    ['returning', { state: 'returning_home', active: false }, ['Pause']],
    ['paused', { state: 'paused', active: false }, ['Resume']],
  ] as const)('draws %s %j as %j', async (state, live, expected) => {
    const root = await show(controlsOf(state, live));
    expect(labels(root)).toEqual(expected);
    expect(root.querySelector('.control-row')?.classList.contains('has-end')).toBe(expected.length === 2);
  });

  const note = (root: ParentNode) => root.querySelector('.control-note')?.textContent ?? null;
  const OPEN = { state: null, active: true, open: true };
  const RESUME = 'Tap “Resume” to continue this clean. To end it, tap “Resume”, then “End and go to the dock”.';

  it.each([
    ['docked', OPEN, ['Resume', 'To the dock'], RESUME],
    ['docked', { ...OPEN, charging: true }, ['Resume', 'To the dock'], `${RESUME} The vacuum may also go on by itself once charged.`],
    ['docked', { ...OPEN, state: 'washing_the_mop' }, ['Resume', 'To the dock'], null],
    ['idle', OPEN, ['Resume', 'End and go to the dock'], null],
    ['docked', undefined, ['Clean: whole home', 'To the dock'], null],
    ['error', undefined, ['Clean: whole home'], 'Fix the problem first, then tap “Clean”.'],
    ['error', OPEN, ['Resume'], 'Fix the problem first, then tap “Resume”.'],
    ['error', { ...OPEN, returning: true }, ['To the dock'], 'Fix the problem first, then tap “To the dock”.'],
  ] as const)('%s with %j draws %j and the note %s under them', async (state, live, buttons, expected) => {
    const root = await show(controlsOf(state, live));
    expect(labels(root)).toEqual(buttons);
    expect(note(root)).toBe(expected);
    if (expected !== null) {
      expect(root.querySelector('.control-row + .control-note')).not.toBeNull();
    }
  });

  it('says that do not disturb may hold back a clean only where it says that the vacuum may go on by itself', async () => {
    const said = async (state: string, live: LiveState | undefined, language = 'en') =>
      note(
        await mount(
          <ControlsSection
            controls={controlsOf(state, live)}
            clean="Clean"
            quietHours={['22:00', '07:00']}
            t={createTranslator(language)}
          />,
        ),
      );
    const charging = { ...OPEN, charging: true };
    expect(await said('docked', charging)).toBe(
      'Tap “Resume” to continue this clean. To end it, tap “Resume”, then “End and go to the dock”. The vacuum may also go on by itself once charged, but during Do not disturb (22:00–07:00) it may not.',
    );
    expect(await said('docked', charging, 'pl')).toBe(
      'Aby dokończyć to sprzątanie, naciśnij „Wznów”. Aby z niego zrezygnować, naciśnij „Wznów”, a potem „Zakończ i wróć”. Robot może też ruszyć sam po naładowaniu, ale w godzinach „Nie przeszkadzać” (22:00–07:00) może tego nie zrobić.',
    );
    expect(await said('docked', OPEN)).toBe('Tap “Resume” to continue this clean. To end it, tap “Resume”, then “End and go to the dock”.');
    expect(await said('docked', undefined)).toBeNull();
    expect(await said('error', charging)).toBe('Fix the problem first, then tap “Resume”.');
  });

  it('lets a lone To the dock keep its words on a phone', async () => {
    // `has-dock` makes it the round icon beside Clean (the stylesheet).
    const lone = await show(controlsOf('error', { ...OPEN, returning: true }));
    expect(lone.querySelector('.control-row')!.className).toBe('control-row');
    expect((await show(controlsOf('docked'))).querySelector('.control-row')!.className).toBe('control-row has-dock');
  });

  it.each([
    // The settings section follows on a phone and carries the title; the stylesheet hides it elsewhere.
    ['narrow', true, ['part-settings']],
    ['split', true, ['part-settings']],
    ['narrow', false, ['part-controls']],
    ['split', false, ['part-controls']],
    ['medium', true, ['part-controls']],
    ['wide', true, ['part-controls']],
  ] as const)('has one heading Clean: %s, with settings %s', async (form, withSettings, expected) => {
    const cleaning = withSettings ? (liveActive.cleaning as unknown as CleaningPayload) : null;
    const root = await mount(
      <ControlsSection controls={controlsOf('docked')} clean="Clean" t={t} form={form} cleaning={cleaning} />,
    );
    const phone = form === 'narrow' || form === 'split';
    const titles = [...root.querySelectorAll(`section${phone ? '' : ':not(.part-settings)'} > .section-head > .section-title`)];
    expect(titles.map((title) => title.textContent)).toEqual(['Clean']);
    expect(titles.map((title) => [...title.closest('section')!.classList].find((name) => name.startsWith('part-')))).toEqual(expected);
  });

  it('offers What to clean with Clean only, not with Resume', async () => {
    const rooms = {
      area: 'whole', grid: null, chosen: [], zones: [], frame: null, names: {},
      choose: vi.fn(), chooseDevice: vi.fn(), toggle: vi.fn(), select: vi.fn(), setZones: vi.fn(), clear: vi.fn(),
    } as const;
    const tabs = async (state: string, live?: LiveState) =>
      (await mount(<ControlsSection controls={controlsOf(state, live)} clean="Clean" t={t} rooms={rooms} form="wide" />))
        .querySelector('.clean-tabs');
    expect(await tabs('docked')).not.toBeNull();
    expect(await tabs('error')).not.toBeNull();
    for (const state of ['docked', 'idle', 'error']) {
      expect(await tabs(state, OPEN)).toBeNull();
    }
  });

  it('says only that the vacuum is offline, whatever settings are held, and nothing without a state', async () => {
    const { cleaning } = liveActive as unknown as LivePayload;
    const root = await mount(<ControlsSection controls={controlsOf('unavailable')} clean="Clean" cleaning={cleaning} t={t} />);
    expect(root.querySelectorAll('section')).toHaveLength(1);
    expect(note(root)).toBe('The vacuum is offline. Check that it is on and has Wi-Fi. What you see may be out of date.');
    expect(root.querySelector('.control, .setting-rows, .settings-line, dialog')).toBeNull();
    expect((await show(controlsOf('unknown'))).querySelector('.controls')).toBeNull();
  });

  it.each([
    ['patrol', 'unknown', 'The vacuum is on patrol, not cleaning. You can stop it in the Roborock app.', 'Robot patroluje, nie sprząta. Zatrzymasz go w aplikacji Roborock.'],
    ['manual_mode', 'cleaning', 'The vacuum is driven by hand. You can stop it in the Roborock app.', 'Robot jest sterowany ręcznie. Zatrzymasz go w aplikacji Roborock.'],
    ['remote_control_active', 'cleaning', 'The vacuum is driven by hand. You can stop it in the Roborock app.', 'Robot jest sterowany ręcznie. Zatrzymasz go w aplikacji Roborock.'],
  ])('in %s has a sentence in place of the buttons, and the settings wait', async (name, state, english, polish) => {
    const { cleaning } = liveActive as unknown as LivePayload;
    const controls = controlsOf(state, { state: name, active: false }, { settingsBlocked: () => true });
    for (const form of ['wide', 'narrow'] as const) {
      const root = await mount(<ControlsSection controls={controls} clean="Clean" cleaning={cleaning} form={form} t={t} />);
      expect(root.querySelector('.control, .control-row, .clean-tabs, dialog')).toBeNull();
      const line = root.querySelector('.part-controls > .info-line')!;
      expect(line.textContent).toBe(english);
      expect(line.querySelector('svg')).not.toBeNull();
      // Over the rows, which stand after it; on a phone the Settings line, in a section of its own.
      expect(line.nextElementSibling!.classList.contains('setting-rows')).toBe(true);
      expect(root.querySelector('.settings-line')!.getAttribute('aria-disabled')).toBe('true');
      expect([...root.querySelectorAll('.section-title')].map((title) => title.textContent)).toContain('Clean');
    }
    const alone = await mount(<ControlsSection controls={controls} clean="Clean" t={createTranslator('pl')} />);
    expect(alone.querySelector('.info-line')!.textContent).toBe(polish);
  });

  it.each(['patrol', 'manual_mode'])('gives the focus of a button that goes in %s to the section, which says so, and never takes another one', async (name) => {
    const { cleaning } = liveActive as unknown as LivePayload;
    const [main, patrol] = [controlsOf('idle'), controlsOf('unknown', { state: name, active: false })];
    const view = (controls: Controls) => <ControlsSection controls={controls} clean="Clean" cleaning={cleaning} t={t} />;
    for (const button of ['.control-main', '.control-dock']) {
      // One card on the page at a time, as in its own shadow root.
      document.body.replaceChildren();
      const root = await mount(view(main));
      root.querySelector<HTMLButtonElement>(button)!.focus();
      await act(() => render(view(patrol), root));
      await act(async () => {});
      expect(root.querySelector('.control')).toBeNull();
      expect(document.activeElement).toBe(root.querySelector('.part-controls'));
      expect(document.activeElement!.querySelector('.info-line')).not.toBeNull();
    }
    const outside = document.body.appendChild(document.createElement('button'));
    for (const focused of [outside, null]) {
      const root = await mount(view(main));
      (document.activeElement as HTMLElement).blur();
      focused?.focus();
      await act(() => render(view(patrol), root));
      await act(async () => {});
      expect(document.activeElement).toBe(focused ?? document.body);
    }
    outside.remove();
  });

  it.each([
    ['en', 'The last clean was 4 days ago. It is worth vacuuming before mopping.'],
    ['pl', 'Ostatnie sprzątanie było 4 dni temu. Przed mopowaniem warto odkurzyć.'],
  ])('says over Clean that vacuuming is worth it first, and Clean stays (%s)', async (language, words) => {
    const root = await mount(<ControlsSection controls={controlsOf('docked')} clean="Clean" vacuumFirst={4} t={createTranslator(language)} />);
    const line = root.querySelector('.control-row')!.previousElementSibling!;
    expect(line.className).toBe('control-note control-advice');
    expect(line.textContent).toBe(words);
    expect(root.querySelector('.control-clean')!.getAttribute('aria-disabled')).toBeNull();
    expect((await show(controlsOf('docked'))).querySelector('.control-advice')).toBeNull();
  });

  it('has its notes in Polish', async () => {
    const polish = createTranslator('pl');
    const root = await mount(<ControlsSection controls={controlsOf('error')} clean="Clean" t={polish} />);
    expect(note(root)).toBe('Najpierw usuń problem, potem naciśnij „Sprzątaj”.');
  });

  it('presses the kind of the button that was tapped', async () => {
    const controls = controlsOf('cleaning', { state: 'cleaning', active: true });
    const root = await show(controls);
    const [pause, end] = root.querySelectorAll<HTMLButtonElement>('.control');
    pause.click();
    end.click();
    expect(vi.mocked(controls.press).mock.calls.map(([kind]) => kind)).toEqual<ButtonKind[]>(['pause', 'end']);
  });

  it('never disables a button natively, so that the one just pressed keeps the focus', async () => {
    const root = await show(controlsOf('docked'));
    expect(root.querySelector('.control[disabled]')).toBeNull();
  });

  it('marks the pending button busy with a ring in place of its icon', async () => {
    const controls = controlsOf('idle', undefined, { pending: new Set(['clean' as const]), busy: true });
    controls.buttons.main!.disabled = true;
    const root = await show(controls);
    const [main, dock] = root.querySelectorAll<HTMLButtonElement>('.control');
    expect(main.getAttribute('aria-busy')).toBe('true');
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(main.querySelector('.control-spinner')).not.toBeNull();
    expect(dock.getAttribute('aria-busy')).toBeNull();
    expect(dock.querySelector('.control-spinner')).toBeNull();
  });

  it('keeps the same button element when Clean turns into Pause, so that the focus stays', async () => {
    const root = await show(controlsOf('idle'));
    const before = root.querySelector('.control-main');
    await mount(
      <ControlsSection controls={controlsOf('cleaning', { state: 'cleaning', active: true })} clean="x" t={t} />,
      root,
    );
    expect(root.querySelector('.control-main')).toBe(before);
    expect(before?.textContent).toBe('Pause');
  });

  it('speaks Polish', async () => {
    const root = await mount(
      <ControlsSection controls={controlsOf('idle')} clean="Sprzątaj: cały dom" t={createTranslator('pl')} />,
    );
    expect(labels(root)).toEqual(['Sprzątaj: cały dom', 'Do stacji']);
  });
});

describe('a tap on a pill of the dock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const ALL = ['empty', 'wash', 'dry'] as const;
  type Place = 'the Dock section' | 'This clean';
  /** The pills of the dock where they stand, with the actions in `running` as their Stop. */
  const view = (place: Place, controls: Controls, actions: readonly StationAction[], running: readonly StationAction[]) => {
    if (place === 'the Dock section') {
      const buttons = actions.map((action) => ({ action, running: running.includes(action), disabled: false }));
      return <StationButtons buttons={buttons} controls={controls} t={t} />;
    }
    const cleanActions = actions.map((kind) => ({ kind: kind as 'empty' | 'wash', running: running.includes(kind), disabled: false }));
    return <CleanPills live={liveActive as unknown as LivePayload} controls={{ ...controls, cleanActions }} t={t} />;
  };
  const pill = (root: ParentNode, action: StationAction) => root.querySelector<HTMLButtonElement>(`.action-${action}`)!;
  const fire = (button: HTMLElement, type: string, init: { detail?: number; key?: string; repeat?: boolean } = {}) =>
    act(() => {
      const Event_ = type.startsWith('key') ? KeyboardEvent : MouseEvent;
      button.dispatchEvent(new Event_(type, { bubbles: true, cancelable: true, ...init }));
    });
  const PLACES = [
    ...ALL.map((action) => ['the Dock section', action] as const),
    ['This clean', 'empty'] as const,
    ['This clean', 'wash'] as const,
  ];

  it.each(PLACES)('in %s, %s: a press begun on Stop that ends on the action sends nothing, nor the other way round', async (place, action) => {
    const controls = controlsOf('docked');
    const root = await mount(view(place, controls, [action], [action]));
    await fire(pill(root, action), 'pointerdown');
    await act(() => render(view(place, controls, [action], []), root));
    await fire(pill(root, action), 'click', { detail: 1 });
    await fire(pill(root, action), 'pointerdown');
    await act(() => render(view(place, controls, [action], [action]), root));
    await fire(pill(root, action), 'click', { detail: 1 });
    // A space that went down on the other one, as well.
    await fire(pill(root, action), 'keydown', { key: ' ' });
    await act(() => render(view(place, controls, [action], []), root));
    await fire(pill(root, action), 'click');
    expect([vi.mocked(controls.press).mock.calls, vi.mocked(controls.stop).mock.calls]).toEqual([[], []]);
    // The next tap counts for what it is now.
    await fire(pill(root, action), 'pointerdown');
    await fire(pill(root, action), 'click', { detail: 1 });
    expect([vi.mocked(controls.press).mock.calls, vi.mocked(controls.stop).mock.calls]).toEqual([[[action]], []]);
  });

  it.each(PLACES)('in %s, %s: a double tap on Stop never starts it, though its switch went off between', async (place, action) => {
    const controls = controlsOf('docked');
    const root = await mount(view(place, controls, [action], [action]));
    await fire(pill(root, action), 'pointerdown');
    await fire(pill(root, action), 'click', { detail: 1 });
    await act(() => render(view(place, controls, [action], []), root));
    await fire(pill(root, action), 'pointerdown');
    await fire(pill(root, action), 'click', { detail: 2 });
    expect([vi.mocked(controls.press).mock.calls, vi.mocked(controls.stop).mock.calls]).toEqual([[], [[action]]]);
  });

  // The time is kept by `useControls`, so these run on the real one.
  const Placed = ({ place, action, on, hass, entityId = 'vacuum.one' }: { place: Place; action: StationAction; on: boolean; hass: Hass; entityId?: string }) => {
    const clean = place === 'This clean';
    const controls = useControls(
      hass,
      entityId,
      clean ? 'cleaning' : 'docked',
      { state: null, active: clean },
      t,
      0,
      [{ action, entityId: `switch.${action}`, on }],
      { cleaning: null, actions: clean ? [{ kind: action as 'empty' | 'wash', running: on }] : [] },
      [],
    );
    return clean ? (
      <CleanPills key="clean" live={liveActive as unknown as LivePayload} controls={controls} t={t} />
    ) : (
      <StationButtons key="dock" buttons={controls.station} controls={controls} t={t} />
    );
  };
  const MOVES = [
    ...ALL.map((action) => ['the Dock section', 'the Dock section', action] as const),
    ...(['empty', 'wash'] as const).flatMap((action) => [
      ['This clean', 'This clean', action] as const,
      // As the dock finishes the clean ends too, and the pill moves.
      ['This clean', 'the Dock section', action] as const,
      ['the Dock section', 'This clean', action] as const,
    ]),
  ];

  it.each(
    MOVES.flatMap(([from, to, action]) => [
      [from, to, action, 'a tap', 'pointerdown', { detail: 1 }] as const,
      [from, to, action, 'Enter', 'keydown', { detail: 0 }] as const,
      // Assistive technology presses nothing first.
      [from, to, action, 'a click alone', null, { detail: 0 }] as const,
    ]),
  )('from %s to %s, %s: %s starts nothing for a second after its Stop went', async (from, to, action, _, down, click) => {
    const callService = vi.fn().mockResolvedValue(undefined);
    const hass = fakeHass({ callService: callService as Hass['callService'] });
    const root = await mount(<Placed place={from} action={action} on hass={hass} />);
    const services = () => callService.mock.calls.map((call) => call[1]);
    const tap = async (heldFor = 0) => {
      if (down) {
        await fire(pill(root, action), down, { key: 'Enter' });
      }
      vi.advanceTimersByTime(heldFor);
      await fire(pill(root, action), 'click', click);
    };
    await tap();
    vi.advanceTimersByTime(3000);
    await act(() => render(<Placed place={to} action={action} on={false} hass={hass} />, root));
    await tap();
    vi.advanceTimersByTime(999);
    // Judged at the press: one held past the second does not start it either.
    await tap(down ? 500 : 0);
    expect(services()).toEqual(['turn_off']);
    expect(console.debug).toHaveBeenLastCalledWith('roborock-dashboard-card: controls: a tap ignored (%s)', 'its Stop just went');
    vi.advanceTimersByTime(1);
    await tap();
    expect(services()).toEqual(['turn_off', 'turn_on']);
  });

  it('the Stop of one vacuum holds back no start of another', async () => {
    const callService = vi.fn().mockResolvedValue(undefined);
    const hass = fakeHass({ callService: callService as Hass['callService'] });
    const root = await mount(<Placed place="the Dock section" action="dry" on hass={hass} />);
    await act(() => render(<Placed place="the Dock section" action="dry" on={false} hass={hass} entityId="vacuum.two" />, root));
    await fire(pill(root, 'dry'), 'pointerdown');
    await fire(pill(root, 'dry'), 'click', { detail: 1 });
    expect(callService.mock.calls.map((call) => call[1])).toEqual(['turn_on']);
  });

  it('nor does it start another action that came under the finger', async () => {
    const controls = controlsOf('docked');
    const root = await mount(view('This clean', controls, ['wash'], ['wash']));
    await fire(pill(root, 'wash'), 'click', { detail: 1 });
    await act(() => render(view('This clean', controls, ['empty', 'wash'], []), root));
    await fire(pill(root, 'empty'), 'click', { detail: 2 });
    expect(controls.press).not.toHaveBeenCalled();
    // A single tap does.
    await fire(pill(root, 'empty'), 'click', { detail: 1 });
    expect(controls.press).toHaveBeenCalledExactlyOnceWith('empty');
  });

  it('a held Enter clicks once', async () => {
    const root = await mount(view('the Dock section', controlsOf('docked'), ALL, ['wash']));
    const down = async (key: string, repeat: boolean) => {
      const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
      await act(() => void pill(root, 'wash').dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect([await down('Enter', false), await down('Enter', true), await down(' ', true), await down('Tab', true)]).toEqual([
      false, true, false, false,
    ]);
  });
});

describe('the jobs of the dock', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });
  const KEYS = ['clean_tray', 'drain_tank'] as const;
  const jobsOf = (running: DockTask | null, more: Partial<Controls> = {}) =>
    controlsOf('docked', undefined, {
      dockTask: running,
      dockActions: KEYS.map((key) => ({ key, running: key === running, disabled: running !== null && key !== running })),
      ...more,
    });
  const view = (controls: Controls, language = 'en') => <DockJobs line={null} controls={controls} t={createTranslator(language)} />;
  const job = (root: ParentNode, key: DockTask) => root.querySelector<HTMLButtonElement>(`.action-${key}`)!;
  const said = (root: ParentNode) =>
    [...root.querySelectorAll('.dock-job')].map((one) => [...one.children].map((part) => part.textContent!.replace(/[\u00a0\u2060]/g, (c) => (c === '\u00a0' ? ' ' : ''))));
  const tap = (button: HTMLElement, detail = 1) =>
    act(() => {
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    });

  it('says what each does over its button, and starts it on a tap, without a question', async () => {
    const controls = jobsOf(null);
    const root = await mount(view(controls));
    expect(said(root)).toEqual([
      ['Cleans the tray where the mop is washed. Takes about a minute.', 'Clean the tray'],
      ['Drains the water from the vacuum, for example before moving it. Takes 5–10 minutes.', "Drain the vacuum's tank"],
    ]);
    // As on the boards: no icon but the one of Stop.
    expect(root.querySelector('svg')).toBeNull();
    for (const key of KEYS) {
      await tap(job(root, key));
    }
    expect(vi.mocked(controls.runDockAction).mock.calls).toEqual([['clean_tray'], ['drain_tank']]);
    expect(controls.stop).not.toHaveBeenCalled();
  });

  it('turns the button of the one that runs into Stop, under what happens; the other waits', async () => {
    const controls = jobsOf('drain_tank');
    const root = await mount(view(controls, 'pl'));
    expect(said(root)).toEqual([
      ['Czyści tacę, na której stacja myje mop. Trwa około minuty.', 'Wyczyść tacę'],
      ['Opróżnia zbiornik robota', 'Spuszcza wodę z robota, np. przed przenoszeniem. Trwa 5–10 minut.', 'Zatrzymaj'],
    ]);
    expect(job(root, 'clean_tray').getAttribute('aria-disabled')).toBe('true');
    await tap(job(root, 'drain_tank'));
    expect(controls.stop).toHaveBeenCalledExactlyOnceWith('wash');
    expect(controls.runDockAction).not.toHaveBeenCalled();
  });

  it('keeps the button, and so the focus, as it turns into Stop; its ring is that of what it does', async () => {
    const root = await mount(view(jobsOf(null, { pending: new Set(['clean_tray']) })));
    const button = job(root, 'clean_tray');
    button.focus();
    expect(button.getAttribute('aria-busy')).toBe('true');
    await act(() => render(view(jobsOf('clean_tray')), root));
    expect(job(root, 'clean_tray')).toBe(button);
    expect([document.activeElement, button.getAttribute('aria-busy')]).toEqual([button, null]);
    await act(() => render(view(jobsOf('clean_tray', { pending: new Set(['wash']) })), root));
    expect(button.getAttribute('aria-busy')).toBe('true');
  });

  it('a tap that began on Stop and ends on the start of the job sends nothing, nor the other way round', async () => {
    const controls = jobsOf('clean_tray');
    const idle = { ...jobsOf(null), stop: controls.stop, runDockAction: controls.runDockAction };
    const root = await mount(view(controls));
    const button = job(root, 'clean_tray');
    const fire = (type: string) => act(() => void button.dispatchEvent(new MouseEvent(type, { bubbles: true, detail: 1 })));
    await fire('pointerdown');
    await act(() => render(view(idle), root));
    await fire('click');
    await fire('pointerdown');
    await act(() => render(view(controls), root));
    await fire('click');
    expect([vi.mocked(controls.stop).mock.calls, vi.mocked(controls.runDockAction).mock.calls]).toEqual([[], []]);
  });

  it('neither job starts right after the Stop of one went, wherever the finger is', async () => {
    const controls = jobsOf(null, { justStopped: (one) => one === 'clean_tray' });
    const root = await mount(view(controls));
    await tap(job(root, 'clean_tray'));
    await tap(job(root, 'drain_tank'));
    expect(controls.runDockAction).not.toHaveBeenCalled();
    // Nor by the second click of a double one.
    const running = jobsOf('clean_tray');
    const next = await mount(view(running));
    await tap(job(next, 'clean_tray'));
    await act(() => render(view({ ...jobsOf(null), runDockAction: running.runDockAction }), next));
    await tap(job(next, 'drain_tank'), 2);
    expect(running.runDockAction).not.toHaveBeenCalled();
  });

  it('gives a focus that goes with its job to the other one, else to the open tab', async () => {
    const tab = <nav><button aria-current="page">Settings</button></nav>;
    const root = await mount(<div>{tab}{view(jobsOf(null))}</div>);
    job(root, 'clean_tray').focus();
    const left = jobsOf(null);
    await act(() => render(<div>{tab}{view({ ...left, dockActions: left.dockActions.slice(1) })}</div>, root));
    await act(async () => {});
    expect(document.activeElement).toBe(job(root, 'drain_tank'));
    await act(() => render(<div>{tab}</div>, root));
    await act(async () => {});
    expect(document.activeElement).toBe(root.querySelector('nav button'));
  });

  it.each([
    [null, 'Stop washing', 'Stop emptying'],
    ['clean_tray', 'Stop', 'Stop emptying'],
    ['drain_tank', 'Stop', 'Stop emptying'],
  ] as const)('with the job %s the Stop of a wash reads %s, in the Dock section and in This clean', async (dockTask, wash, empty) => {
    const controls = controlsOf('docked', undefined, {
      dockTask,
      cleanActions: [{ kind: 'wash', running: true, disabled: false }, { kind: 'empty', running: true, disabled: false }],
    });
    const buttons = (['wash', 'empty'] as const).map((action) => ({ action, running: true, disabled: false }));
    expect(labels(await mount(<StationButtons buttons={buttons} controls={controls} t={t} />))).toEqual([wash, empty]);
    expect(labels(await mount(<CleanPills live={liveActive as unknown as LivePayload} controls={controls} t={t} />))).toEqual([wash, empty]);
    // One that does not run is named as ever.
    expect(labels(await mount(<StationButtons buttons={[{ action: 'wash', running: false, disabled: false }]} controls={controls} t={t} />))).toEqual(['Wash the mop']);
  });
});

describe('the editor in the place of Clean', () => {
  const rooms = {
    area: 'whole', grid: null, chosen: [], zones: [], frame: null, names: {},
    choose: vi.fn(), chooseDevice: vi.fn(), toggle: vi.fn(), select: vi.fn(), setZones: vi.fn(), clear: vi.fn(),
  } as const;
  const editor = (main: Ref<HTMLElement>, settings: Ref<HTMLElement>) => (
    <>
      <section class="section" ref={main}>
        <button type="button" class="in-editor">Cancel</button>
      </section>
      <section class="section" ref={settings} />
    </>
  );
  const controls = controlsOf('docked');
  const view = (form: 'wide' | 'narrow', editing: boolean, order = true) => (
    <ControlsSection
      controls={controls}
      clean="Clean: whole home"
      form={form}
      rooms={rooms}
      order={order ? { disabled: false, open: vi.fn() } : undefined}
      editor={editing ? editor : undefined}
      t={t}
    />
  );
  afterEach(() => document.body.replaceChildren());

  it.each(['wide', 'narrow'] as const)('takes the focus on a %s card and gives it back to Order', async (form) => {
    const root = await mount(view(form, false));
    await act(() => render(view(form, true), root));
    const [main, settings] = root.querySelectorAll<HTMLElement>('.section');
    expect(document.activeElement).toBe(form === 'wide' ? main : settings);
    main.querySelector<HTMLButtonElement>('.in-editor')!.focus();
    await act(() => render(view(form, false), root));
    expect(document.activeElement?.textContent).toBe('Order');
  });

  it('says that the setting rows are gone', async () => {
    const onShown = vi.fn();
    const { cleaning } = liveActive as unknown as LivePayload;
    const rows = (editing: boolean) => (
      <ControlsSection controls={controls} clean="Clean" cleaning={cleaning} onShown={onShown} editor={editing ? editor : undefined} t={t} />
    );
    const root = await mount(rows(false));
    expect(onShown).toHaveBeenLastCalledWith(true);
    await act(() => render(rows(true), root));
    expect(onShown).toHaveBeenLastCalledWith(false);
  });

  it('closes with nothing left to draw or to focus, as a clean starts', async () => {
    const root = await mount(view('wide', false));
    await act(() => render(view('wide', true), root));
    root.querySelector<HTMLButtonElement>('.in-editor')!.focus();
    await act(() =>
      render(<ControlsSection controls={controlsOf('unknown')} clean="Clean" rooms={rooms} t={t} />, root),
    );
    expect(root.querySelector('section')).toBeNull();
  });

  it('leaves a focus elsewhere where it is', async () => {
    const outside = document.body.appendChild(document.createElement('button'));
    const root = await mount(view('wide', false));
    outside.focus();
    await act(() => render(view('wide', true), root));
    await act(() => render(view('wide', false), root));
    expect(document.activeElement).toBe(outside);
  });

  it('without Order to give it to, gives the focus to nothing it cannot take', async () => {
    const root = await mount(view('wide', false));
    await act(() => render(view('wide', true), root));
    root.querySelector<HTMLButtonElement>('.in-editor')!.focus();
    await act(() => render(view('wide', false, false), root));
    expect(root.querySelector('.section-action')).toBeNull();
    expect(document.activeElement?.classList.contains('in-editor')).toBe(false);
  });
});

describe('the pills of the dock of a wet-dry vacuum', () => {
  let debug: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const made = (key: string): Pill => ({ key, label: key, halts: false, disabled: false, pending: false, onPress: () => {} });
  /** The section as the card of a wet-dry vacuum has it: the pills over the row of the program, a button or plain text. */
  const view = (keys: readonly string[], program: 'button' | 'text' | 'none' = 'button') => (
    <div class="wet-dry-dock">
      <ActionPills of="wetDry" pills={keys.map(made)} />
      {program === 'button' && (
        <button type="button" class="wet-dry-program">
          Dock program
        </button>
      )}
      {program === 'text' && <div class="wet-dry-program">Dock program</div>}
    </div>
  );
  const focusOn = async (program: 'button' | 'text' | 'none', after: readonly string[]) => {
    const outside = document.body.appendChild(document.createElement('button'));
    const root = await mount(view(['dry'], program));
    root.querySelector<HTMLElement>('.action-dry')!.focus();
    await act(() => render(view(after, program), root));
    outside.remove();
    return root;
  };
  const LINE = 'roborock-dashboard-card: controls: the focused button of the dock went; the focus goes to %s';

  it('gives the focus of one that went to the first button of the section', async () => {
    const root = await focusOn('button', ['pause', 'stop']);
    expect(document.activeElement).toBe(root.querySelector('.action-pause'));
    expect(debug.mock.calls).toContainEqual([LINE, 'the first button']);
  });

  it('gives it to the row of the program where no pill is left, and leaves a row that is a button in the tab order', async () => {
    const root = await focusOn('button', []);
    const row = root.querySelector('.wet-dry-program')!;
    expect(document.activeElement).toBe(row);
    expect(row.getAttribute('tabindex')).toBeNull();
    expect(debug.mock.calls).toContainEqual([LINE, 'the dock program']);
  });

  it('gives it to a row of the program that is no button, out of the tab order', async () => {
    const root = await focusOn('text', []);
    const row = root.querySelector('.wet-dry-program')!;
    expect(document.activeElement).toBe(row);
    expect(row.getAttribute('tabindex')).toBe('-1');
  });

  it('gives it to the section where that has neither', async () => {
    const root = await focusOn('none', []);
    expect(document.activeElement).toBe(root.querySelector('.wet-dry-dock'));
    expect(debug.mock.calls).toContainEqual([LINE, 'the dock']);
  });

  it.each([
    ['this-clean', 'this clean'],
    ['panel', 'the panel'],
  ])('gives it to .%s where the section went', async (place, name) => {
    const at = (dock: boolean) => (
      <div class="panel">{dock ? view(['dry'], 'text') : place === 'this-clean' && <section class="this-clean" />}</div>
    );
    const root = await mount(at(true));
    root.querySelector<HTMLElement>('.action-dry')!.focus();
    await act(() => render(at(false), root));
    expect(document.activeElement).toBe(root.querySelector(`.${place}`));
    expect(debug.mock.calls).toContainEqual([LINE, name]);
  });

  it('has nowhere to give it without any of them', async () => {
    const root = await mount(view(['dry']));
    root.querySelector<HTMLElement>('.action-dry')!.focus();
    await act(() => render(null, root));
    expect(document.activeElement).toBe(document.body);
    expect(debug.mock.calls).toContainEqual([LINE, 'nothing']);
  });
});
