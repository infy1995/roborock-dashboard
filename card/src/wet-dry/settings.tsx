// The tab Settings of a wet-dry vacuum: what it does by itself, in the sections Dock, Vacuum and Sound.
// The rows are those of a robot's settings (ui/setting-list.tsx); this file makes them of what the
// integration tells and turns a choice into one request. A request holds no other row back: a change
// tapped while one is on its way never goes out, and the notice says so.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PendingSetting } from '../data/controls';
import type { PeriodForm } from '../data/device-settings';
import type { WetDryPeriod, WetDrySettingKey, WetDrySettingRow, WetDryState } from '../data/wet-dry';
import type { SettingRequest, WetDryCommands } from '../data/wet-dry-controls';
import { hoursOf, periodOf, scheduleNote, settingChoice, settingName } from '../format/wet-dry';
import type { MessageKey, Translate } from '../i18n';
import type { IconName } from '../ui/icons';
import { PanelLayout } from '../ui/panel-layout';
import { useSwapGuard } from '../ui/press';
import { Section } from '../ui/section';
import { SettingList, type ListRow } from '../ui/setting-list';
import { TabNotices } from '../ui/warnings';
import type { PanelProps } from './panel';
import { ErrorSection } from './sections';

/** The sections with their rows, in the card's order. */
const SECTIONS: readonly { icon: IconName; keys: readonly WetDrySettingKey[]; title(keys: readonly WetDrySettingKey[]): MessageKey }[] = [
  { icon: 'station', keys: ['self_clean_docked', 'auto_dry', 'solution'], title: () => 'tiles.station' },
  { icon: 'wetDryVacuum', keys: ['wheel_assist', 'dirt_light', 'start_unlocked'], title: () => 'wet_dry.vacuum' },
  {
    icon: 'sound',
    keys: ['volume', 'screen_off'],
    title: (keys) => (keys.includes('screen_off') ? 'wet_dry.sound_and_screen' : 'wet_dry.sound'),
  },
];

/** What a setting brings with it, under its name; that of the self-clean goes by the schedule (`scheduleNote`). */
const NOTES: Partial<Record<WetDrySettingKey, MessageKey>> = {
  start_unlocked: 'wet_dry.tilt_starts',
  screen_off: 'wet_dry.screen_after_a_minute',
};

/** The hours to start from while the vacuum's are not known. */
const HOURS: PeriodForm = { from: '22:00', to: '07:00', atLeast: 1 };
const VOLUMES = Array.from({ length: 101 }, (_, volume) => volume);

const isOnOff = ({ choices }: WetDrySettingRow) => choices?.length === 2 && choices.includes(0) && choices.includes(1);

/** The option of a row that a value is: for the hours whether they are on. */
const optionOf = (value: number | WetDryPeriod): string => String(typeof value === 'number' ? value : Number(value.on));

/** A change on its way as the row of its setting has it. */
const pendingOf = ({ value }: SettingRequest): PendingSetting => ({
  option: optionOf(value),
  ...(typeof value === 'object' ? { time: hoursOf(value) } : {}),
  sending: true,
});

/** What the row shows as set: the value held, and through a change of it the one that was there at the tap; null while it is not known. */
const heldOf = (row: WetDrySettingRow, own: SettingRequest | null) => (own ? own.seen : row.known ? row.value : null);

function listRow(row: WetDrySettingRow, own: SettingRequest | null, schedule: string | null, t: Translate): ListRow {
  const held = heldOf(row, own);
  const current = held === null ? null : optionOf(held);
  const pending = own && pendingOf(own);
  const of = (value: number) => ({ option: String(value), label: settingChoice(row, value, t) });
  const shown = {
    key: row.key,
    label: settingName(row.key, t),
    note: row.key === 'self_clean_docked' ? (schedule ?? undefined) : NOTES[row.key] && t(NOTES[row.key]!),
    value: held === null ? t('wet_dry.unknown_value') : settingChoice(row, held, t),
    stands: 'value' as const,
    current,
    time: null,
    pending,
    blocked: false,
  };
  if (row.key === 'volume') {
    // Without a value the slider would have no place to stand.
    return { ...shown, kind: 'slider', options: held === null ? [] : VOLUMES.map(of), start: String(VOLUMES.at(-1)) };
  }
  if (row.key === 'screen_off') {
    return {
      ...shown,
      kind: 'list',
      options: [
        { option: '0', label: t('device.off') },
        { option: '1', label: t('device.set_hours'), timed: HOURS },
      ],
      time: pending?.time ?? (typeof held === 'object' && held ? hoursOf(held) : null),
    };
  }
  // A switch has no place for a value that is neither on nor off: that row opens to the two.
  return isOnOff(row) && (current === '0' || current === '1')
    ? // The switch stays where the vacuum is until the answer, with the ring.
      { ...shown, kind: 'switch', options: row.choices!.map(of), pending: pending && { ...pending, option: current } }
    : { ...shown, kind: 'list', options: (row.choices ?? []).map(of) };
}

/** What an option of a row asks for: the hours keep both ends as they are turned off. */
function valueOf(row: WetDrySettingRow, held: number | WetDryPeriod | null, option: string, time?: string): number | WetDryPeriod {
  if (row.key !== 'screen_off') {
    return Number(option);
  }
  return time === undefined && typeof held === 'object' && held
    ? { ...held, on: option === '1' }
    : periodOf(option === '1', time ?? `${HOURS.from}-${HOURS.to}`);
}

const isSame = (one: number | WetDryPeriod, other: number | WetDryPeriod | null) =>
  typeof one === 'object' && typeof other === 'object' && other
    ? one.on === other.on && one.from === other.from && one.to === other.to
    : one === other;

/** The one sentence over the rows that says why none can be changed; null while they can. */
function whyNot({ locked, editable }: NonNullable<NonNullable<WetDryState['controls']>['settings']>, state: WetDryState): MessageKey | null {
  if (locked) {
    return 'device.admins_only';
  }
  if (editable) {
    return null;
  }
  // There is a connection, but no state yet, or one that nobody knows.
  if (state.connection === 'online') {
    return 'wet_dry.settings_not_told';
  }
  // Off its dock, unused, it falls asleep; anywhere else it is the connection.
  return state.connection === 'offline' && state.phase === 'off_dock' ? 'wet_dry.settings_asleep' : 'wet_dry.settings_away';
}

/** The settings, which the caller shows only where the vacuum has one. */
export function WetDrySettings({ state, controls, now, t, language, form, memory, frame }: PanelProps & { controls: WetDryCommands }) {
  const settings = state.controls!.settings!;
  const [open, setOpen] = useState<string | null>(null);
  const { unsent } = controls;
  // A slider lets go of the step it was left on as its `pending` ends. A step that never went out has
  // none, so it gets one for a single render, which is over before anything is painted.
  const [noted, setNoted] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (unsent) {
      setNoted(unsent.id);
    }
  }, [unsent?.id]);
  const dropped = unsent && unsent.id !== noted && unsent.request.setting === 'volume' ? unsent.request : null;
  const own = controls.pending?.action === 'set_setting' ? controls.pending : null;

  const notice = controls.notice?.at === 'settings' ? controls.notice : null;
  const why = whyNot(settings, state);
  const schedule = scheduleNote(state.schedule, t, language);
  const sections = SECTIONS.flatMap(({ icon, keys, title }) => {
    const rows = keys.flatMap((key) => settings.rows.find((row) => row.key === key) ?? []);
    return rows.length > 0 ? [{ icon, title: t(title(rows.map(({ key }) => key))), rows }] : [];
  });
  // A notice, a sentence, a note or an open row moves the rows under it, so a quick press after that was for another one.
  useSwapGuard(
    JSON.stringify([state.error?.code, notice, why, schedule, sections.map(({ rows }) => rows.map(({ key }) => key)), open]),
    () => frame.current,
    true,
  );

  const choose = (key: string, option: string, time?: string) => {
    const row = settings.rows.find((one) => one.key === key)!;
    const waits = own?.setting === key;
    const held = heldOf(row, waits ? own : null);
    const value = valueOf(row, held, option, time);
    // The one that is set already, or is on its way: the slider asks for that again as it goes back to it after a
    // step that was not sent. Any other one, also the old value, is told as not sent while a change of it is on its way.
    if (isSame(value, waits ? own.value : held)) {
      return;
    }
    controls.send({ action: 'set_setting', setting: row.key, value, seen: held });
  };
  // The slider sends a step of the arrow keys a second after the last one: by what the card shows then, not at
  // the key, as the change before it may be confirmed meanwhile. A row that goes takes that wait with it.
  const latest = useRef(choose);
  latest.current = choose;
  const drawn = sections.map(({ icon, title, rows }) => (
    <Section key={icon} title={title} icon={icon}>
      <SettingList
        t={t}
        rows={rows.map((row) => {
          const listed = listRow(row, own?.setting === row.key ? own : null, schedule, t);
          return dropped?.setting === row.key ? { ...listed, pending: pendingOf(dropped) } : listed;
        })}
        open={open}
        blocked={!settings.locked && !settings.editable}
        plain={settings.locked}
        onOpen={setOpen}
        onChoose={(key, option, time) => latest.current(key, option, time)}
        // Every row has a value or says that it is not known: none is asked for on its own.
        onRetry={() => {}}
      />
    </Section>
  ));
  const names = sections.map(({ title }) => title);
  const rest = names.slice(1).join(', ');
  const three = sections.length > 2;
  // Three sections stand in the columns of Now, on a medium card the last two in one; fewer in the two of a robot's settings.
  const [first, ...others] = drawn;
  const zones =
    form === 'narrow' || form === 'split'
      ? { list: drawn, stage: null, details: null, scroll: { list: names.join(', ') } }
      : !three
        ? { list: first, stage: others, details: null, scroll: { list: names[0]!, stage: rest } }
        : form === 'wide'
          ? { list: first, stage: others[0], details: others.slice(1), scroll: { list: names[0]!, stage: names[1], details: names[2] } }
          : { list: first, stage: null, details: others, scroll: { list: names[0]!, details: rest } };
  return (
    <>
      <ErrorSection state={state} now={now} t={t} language={language} notice={null} />
      <TabNotices notices={notice ? [notice.text] : []} t={t} />
      <div class="settings-body">
        {why && <p class="control-note">{t(why)}</p>}
        <PanelLayout name={three ? 'wet-dry' : 'settings'} form={form} full={form === 'wide' && three} equal memory={memory} {...zones} />
      </div>
    </>
  );
}
