// The card of one wet-dry vacuum: its head, its tabs, and under them Now, the sections of its state in
// the three zones of a panel, History (history.tsx) or, where it has settings, Settings (settings.tsx). It shows what the
// integration tells, and only a tap in the section of the dock, on a suction or a water, on the
// reset of a part or on a setting asks something of the vacuum
// (data/wet-dry-controls.ts). Its times are worked out as it is drawn, which Home Assistant has
// it do at every change of a state, and the integration at every message.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Hass } from '../data/hass';
import { serverNow, useWetDry, type WetDryState } from '../data/wet-dry';
import { useWetDryControls, type WetDryCommands } from '../data/wet-dry-controls';
import { noticeText, phaseLabel, seenLine } from '../format/wet-dry';
import type { Translate } from '../i18n';
import { Battery } from '../ui/battery';
import { useFixed } from '../ui/fixed';
import { focusable, focusIfLost, holdsFocus } from '../ui/focus';
import { useForm, useTall, type Form } from '../ui/form';
import { Header, StatePill } from '../ui/header';
import { ErrorNotice, Notice } from '../ui/notice';
import { PanelLayout } from '../ui/panel-layout';
import { sayOnChange } from '../ui/said';
import { ShellFrame } from '../ui/shell-frame';
import { TabBar, type Tab } from '../ui/tab-bar';
import { forClean, type StickMemory, useStickToEnd } from '../ui/stick';
import { useSwapGuard } from '../ui/press';
import { useTapGuard } from '../ui/taps';
import { WetDryDrawing } from './drawing';
import { HISTORY_START, WetDryHistoryPanel } from './history';
import { isAway, sceneOf } from './scene';
import {
  DockSection,
  EarlierSection,
  ErrorSection,
  hasCleaningRow,
  LastCleanSection,
  ModeSection,
  PartsSection,
  ThisCleanSection,
  TimelineSection,
  useOpenCleaning,
  useOpenProgram,
  type OpenCleaning,
  type OpenRow,
} from './sections';
import { WetDrySettings } from './settings';

/** The name of a device as its page of Home Assistant has it; null where the frontend does not know it. */
const deviceName = (hass: Hass, id: string): string | null => {
  const device = hass.devices?.[id];
  return device?.name_by_user || device?.name || null;
};

/** The state in the pill: in the primary colour what it does, with the dot of "fine" on the dock. */
function pillOf(state: WetDryState, t: Translate) {
  const text = phaseLabel(state, t);
  if (text === null) {
    return null;
  }
  const { phase } = state;
  const docked = !isAway(state) && (phase === 'docked' || phase === 'drying');
  const quiet = isAway(state) || docked || phase === 'off_dock' || phase === 'scheduled' || phase === 'unknown';
  return <StatePill text={text} tone={quiet ? 'neutral' : 'primary'} dot={docked ? 'success' : true} />;
}

/**
 * What the places of the controls go by, for `useSwapGuard`: the buttons and why one waits, a notice and
 * an error, what of the program and the parts opens, the rows of the suction and the water with their notes,
 * and which row is open. Not the figures and times, which move nothing.
 */
const layoutOf = (
  state: WetDryState,
  controls: WetDryCommands | null,
  program: OpenRow<'program'>,
  cleaning: OpenCleaning,
): string =>
  JSON.stringify([
    sceneOf(state).main,
    state.phase,
    state.error?.code,
    controls?.buttons,
    controls?.notice,
    state.controls?.program.editable,
    // Its row stands over the program.
    state.schedule,
    state.controls?.parts,
    program.open,
    // With the mode, which has a note.
    cleaning,
  ]);

export interface PanelProps {
  state: WetDryState;
  /** What asks something of the vacuum; null for a card that only shows. */
  controls: WetDryCommands | null;
  now: number;
  /** The time zone of Home Assistant; null while it is not known. */
  zone: string | null;
  t: Translate;
  language: string;
  form: Form;
  memory: object;
  /** The frame of the card, which stays while the sections come and go. */
  frame: RefObject<HTMLElement | null>;
}

/** The sections, each in the zone that the form of the card gives it; one that has nothing to say draws nothing. */
export function WetDryPanel({ state, controls, now, zone, t, language, form, memory, frame }: PanelProps) {
  const scene = sceneOf(state);
  const shown = { state, now, t, language };
  const program = useOpenProgram(state, controls, scene.main === 'dock', t);
  const cleaning = useOpenCleaning(state, controls);
  // Pause and Stop come where a start was pressed, and a notice or an open row moves what is under it: a
  // quick press after that was for what stood there before.
  useSwapGuard(layoutOf(state, controls, program, cleaning), () => frame.current, true);
  // That of a setting stands in its own tab.
  const notice = controls?.notice?.at === 'settings' ? null : (controls?.notice ?? null);
  // Whether the place of the notice is on the card: a part, the dock with its program, or the row of the suction or the water.
  const hasPlace =
    notice?.at === 'dock' || notice?.at === 'program'
      ? scene.main === 'dock'
      : notice?.at === 'cleaning'
        ? hasCleaningRow(state, cleaning, notice.setting)
        : state.parts.some(({ key }) => key === notice?.at);
  const main = (
    <>
      <ErrorSection {...shown} notice={notice && !hasPlace ? notice.text : null} />
      <WetDryDrawing {...scene.drawn} />
      {scene.main === 'dock' && <DockSection {...shown} controls={controls} program={program} />}
      {scene.main === 'clean' && <ThisCleanSection {...shown} controls={controls} cleaning={cleaning} />}
    </>
  );
  // The column of the timeline stays at its newest step, as Details of a robot's "Now" does:
  // to the end of the timeline, not to the cleans before below it, and only while a clean
  // goes on, so that the last clean that then takes its place moves nothing.
  const details = useRef<HTMLDivElement>(null);
  const [atEnd] = useState<StickMemory>(() => ({ current: true }));
  const going = scene.main === 'clean' ? state.session! : null;
  if (going) {
    forClean(atEnd, going.start);
  }
  useStickToEnd(
    details,
    going ? JSON.stringify([form, going.lifted, going.pauses]) : '',
    going !== null,
    atEnd,
    () => details.current!.querySelector(':scope > .wet-dry-timeline'),
  );
  const mode = scene.mode && <ModeSection {...shown} controls={controls} cleaning={cleaning} />;
  const timeline = scene.main === 'clean' && <TimelineSection {...shown} />;
  const last = scene.last && <LastCleanSection {...shown} zone={zone} />;
  const parts = <PartsSection {...shown} controls={controls} />;
  const earlier = <EarlierSection {...shown} />;
  // The timeline and the cleans stand in Details on both widths with columns, so that
  // nothing of them is drawn anew between the two; the empty place of the mode, which a
  // wide card has in List, keeps them where they are in it.
  const zones =
    form === 'wide'
      ? { list: [mode, parts], stage: main, details: [false, timeline, last, earlier] }
      : form === 'medium'
        ? { list: [main, parts], stage: null, details: [mode, timeline, last, earlier] }
        : { list: [main, timeline, mode, last, parts], stage: null, details: null };
  // The column of the cleans is named after what stands at its top.
  const cleans = t(timeline ? 'details.timeline' : 'now.last_clean');
  const scroll =
    form === 'wide'
      ? { list: t('region.clean'), stage: t('tiles.station'), details: cleans }
      : { list: t('tiles.station'), details: cleans };
  return (
    <PanelLayout
      name="wet-dry"
      form={form}
      // This card has its three columns on every wide width; the layout only logs it.
      full={form === 'wide'}
      equal
      memory={memory}
      detailsRef={details}
      scroll={scroll}
      {...zones}
    />
  );
}

type TabKey = 'now' | 'history' | 'settings';
const TABS: readonly Tab<TabKey>[] = [
  { key: 'now', icon: 'wetDryVacuum', titleKey: 'panel.now' },
  { key: 'history', icon: 'history', titleKey: 'panel.history' },
  { key: 'settings', icon: 'settings', titleKey: 'tab.settings' },
];

/**
 * The tabs and the open one, Now at first. Settings is there on a card with controls, of a vacuum that
 * has settings. While there is no state the last one decides, so that a reload of the integration or a
 * lost connection leaves the tab open. Once an open Settings is gone for good, Now is open and stays so,
 * and the `panel` takes a focus that went with the tab.
 */
function useTab(state: WetDryState | null, controls: boolean, frame: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState<TabKey>('now');
  const hasSettings = useRef(false);
  if (state) {
    hasSettings.current = (state.controls?.settings?.rows.length ?? 0) > 0;
  }
  const withSettings = controls && hasSettings.current;
  const focusWasIn = holdsFocus(frame.current);
  useLayoutEffect(() => {
    if (withSettings) {
      return;
    }
    if (open === 'settings') {
      console.debug('roborock-dashboard-card: the wet-dry vacuum: no settings any more, back to Now');
      setOpen('now');
    }
    if (focusWasIn) {
      // After the parts that went have looked for a place of their own.
      queueMicrotask(() => focusIfLost(focusable(panel.current!)));
    }
  }, [withSettings]);
  return { tabs: TABS.filter(({ key }) => withSettings || key !== 'settings'), tab: withSettings || open !== 'settings' ? open : 'now', setOpen };
}

export function WetDryShell({
  hass,
  device,
  panel,
  controls,
  t,
}: {
  hass: Hass;
  device: string;
  panel: boolean;
  /** Whether the card has what asks something of the vacuum. */
  controls: boolean;
  t: Translate;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const memory = useRef({}).current;
  const { form, full } = useForm(frame);
  const fixed = useFixed(panel, form, useTall());
  useTapGuard(frame);
  const answer = useWetDry(hass, device);
  const state = answer.status === 'ready' && answer.data.state === 'ready' ? answer.data : null;
  const commands = useWetDryControls(hass, device, state);
  const place = useRef<HTMLDivElement>(null);
  const { tabs, tab, setOpen } = useTab(state, controls, frame, place);
  const [past, setPast] = useState(HISTORY_START);
  // Whether the panel had the focus as the state went.
  const went = useRef(false);
  went.current ||= !state && holdsFocus(place.current);
  const now = state && serverNow(state);
  const seen = state && seenLine(state, now!, t, hass.language);
  sayOnChange(
    memory,
    'roborock-dashboard-card: the wet-dry vacuum: %s',
    state ? `${state.phase ?? 'no state'}${state.phase === 'unknown' ? ` (code ${state.code})` : ''}${isAway(state) ? ', not of now' : ''}` : answer.status === 'ready' ? 'waiting' : answer.status,
  );
  const shown = state && { state, now: now!, zone: hass.config.time_zone ?? null, t, language: hass.language, form, memory, frame };
  return (
    <ShellFrame form={form} full={full} fixed={fixed} frameRef={frame}>
      <Header
        name={deviceName(hass, device) ?? t('editor.vacuum')}
        pill={state && pillOf(state, t)}
        end={state?.battery && <Battery level={state.battery.level} charging={false} t={t} />}
        below={seen}
      />
      <TabBar tabs={tabs} current={tab} onSelect={(key) => ((went.current = false), setOpen(key))} t={t} />
      <div class="panel" ref={place}>
        {state ? (
          tab === 'settings' ? (
            <WetDrySettings {...shown!} controls={commands} />
          ) : tab === 'history' ? (
            <WetDryHistoryPanel {...shown!} hass={hass} device={device} place={place} went={went} at={past} onMove={(changes) => setPast((old) => ({ ...old, ...changes }))} />
          ) : (
            <WetDryPanel {...shown!} controls={controls ? commands : null} />
          )
        ) : answer.status === 'loading' ? (
          <Notice>{t('notice.loading')}</Notice>
        ) : answer.status === 'ready' ? (
          <Notice>{noticeText('waiting', t)}</Notice>
        ) : (
          <Refused code={answer.code} t={t} />
        )}
      </div>
    </ShellFrame>
  );
}

/** Why there is nothing to show; the card asks again by itself where that may change (`useLoadable`). */
function Refused({ code, t }: { code: string; t: Translate }) {
  const text = noticeText(code, t);
  return text === null ? <ErrorNotice code={code} t={t} /> : <Notice alert>{text}</Notice>;
}
