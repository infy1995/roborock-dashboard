// The card of one wet-dry vacuum: its head, then the sections of its state in the three
// zones of a panel. It only shows what the integration tells: nothing in it can be tapped,
// and nothing is asked of the vacuum. Its times are worked out as it is drawn, which Home
// Assistant has it do at every change of a state, and the integration at every message.
import { useRef, useState } from 'preact/hooks';
import type { Hass } from '../data/hass';
import { serverNow, useWetDry, type WetDryState } from '../data/wet-dry';
import { noticeText, phaseLabel, seenLine } from '../format/wet-dry';
import type { Translate } from '../i18n';
import { Battery } from '../ui/battery';
import { useFixed } from '../ui/fixed';
import { useForm, useTall, type Form } from '../ui/form';
import { Header, StatePill } from '../ui/header';
import { ErrorNotice, Notice } from '../ui/notice';
import { PanelLayout } from '../ui/panel-layout';
import { sayOnChange } from '../ui/said';
import { ShellFrame } from '../ui/shell-frame';
import { forClean, type StickMemory, useStickToEnd } from '../ui/stick';
import { WetDryDrawing } from './drawing';
import { isAway, sceneOf } from './scene';
import {
  DockSection,
  EarlierSection,
  ErrorSection,
  LastCleanSection,
  ModeSection,
  PartsSection,
  ThisCleanSection,
  TimelineSection,
} from './sections';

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

interface PanelProps {
  state: WetDryState;
  now: number;
  t: Translate;
  language: string;
  form: Form;
  memory: object;
}

/** The sections, each in the zone that the form of the card gives it; one that has nothing to say draws nothing. */
export function WetDryPanel({ state, now, t, language, form, memory }: PanelProps) {
  const scene = sceneOf(state);
  const shown = { state, now, t, language };
  const main = (
    <>
      <ErrorSection {...shown} />
      <WetDryDrawing {...scene.drawn} />
      {scene.main === 'dock' && <DockSection {...shown} />}
      {scene.main === 'clean' && <ThisCleanSection {...shown} />}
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
  const mode = scene.mode && <ModeSection {...shown} />;
  const timeline = scene.main === 'clean' && <TimelineSection {...shown} />;
  const last = scene.last && <LastCleanSection {...shown} />;
  const parts = <PartsSection {...shown} />;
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

export function WetDryShell({ hass, device, panel, t }: { hass: Hass; device: string; panel: boolean; t: Translate }) {
  const frame = useRef<HTMLDivElement>(null);
  const memory = useRef({}).current;
  const { form, full } = useForm(frame);
  const fixed = useFixed(panel, form, useTall());
  const answer = useWetDry(hass, device);
  const state = answer.status === 'ready' && answer.data.state === 'ready' ? answer.data : null;
  const now = state && serverNow(state);
  const seen = state && seenLine(state, now!, t, hass.language);
  sayOnChange(
    memory,
    'roborock-dashboard-card: the wet-dry vacuum: %s',
    state ? `${state.phase ?? 'no state'}${state.phase === 'unknown' ? ` (code ${state.code})` : ''}${isAway(state) ? ', not of now' : ''}` : answer.status === 'ready' ? 'waiting' : answer.status,
  );
  return (
    <ShellFrame form={form} full={full} fixed={fixed} frameRef={frame}>
      <Header
        name={deviceName(hass, device) ?? t('editor.vacuum')}
        pill={state && pillOf(state, t)}
        end={state?.battery && <Battery level={state.battery.level} charging={false} t={t} />}
        below={seen}
      />
      <div class="panel">
        {state ? (
          <WetDryPanel state={state} now={now!} t={t} language={hass.language} form={form} memory={memory} />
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
