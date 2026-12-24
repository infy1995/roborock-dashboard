// The cleaning settings of the Clean section on wide and medium screens: one
// row per setting (Mode, Suction, Water, Passes and route), each opening its
// choice right under it, one row at a time (the boards' now-settings-wide). On a
// phone the Settings line stands in their place and opens the sheet
// (ui/settings-sheet.tsx). The choice of one setting (`SettingChoice`: chips, or
// the water slider) is shared by the rows and the sheet. What a choice sends is
// `controls.choose` (data/controls.ts); the words and what is offered are data/settings.ts.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Controls, PendingSetting } from '../data/controls';
import { rowKey } from '../data/setting-queue';
import {
  gentleSuction,
  rowValue,
  settingRows,
  settingsSummary,
  type GroupKey,
  type RowId,
  type SettingGroup,
  type SettingRow as Row,
} from '../data/settings';
import type { CleaningPayload } from '../data/types';
import type { Translate } from '../i18n';
import { DASH } from '../format/values';
import { focusIfLost, holdsFocus } from './focus';
import { Icon, Spinner } from './icon';
import type { IconName } from './icons';
import { SettingRow } from './setting-list';
import { useVisible } from './visible';

const ROW_ICON: Record<RowId, IconName> = {
  mode: 'cleaningMode',
  fan: 'suction',
  water: 'water',
  passes_route: 'route',
};

/** The change of a group's setting that waits or is not shown yet, if any. */
export const pendingOf = (controls: Controls, group: SettingGroup): PendingSetting | null =>
  controls.pendingSettings.get(rowKey({ group: 'cleaning', key: group.key })) ?? null;

/** Whether a group takes no change now: the settings are blocked, or a change of the mode decides what it offers. */
export const groupBlocked = (controls: Controls, group: SettingGroup): boolean =>
  controls.settingsBlocked('cleaning') || controls.disabledSettings.has(group.key);

/** How long the water slider waits after the last arrow key before it sends. */
export const KEY_WAIT_MS = 1000;

/**
 * The water slider: a native range over the robot's steps, with the app's marks
 * at 5, 15 and 25. A drag sends on release; keys move it here and send on
 * Enter, on leaving it, or a second after the last key, at most once for each
 * value it was moved to. A step sent keeps the thumb until the robot shows it,
 * and the next step can be taken meanwhile. While the settings are blocked it takes no change and shows
 * the robot's value; nothing is sent after it went. While a pointer presses it,
 * a bubble over the thumb shows the step it stands on, and what it was moved to
 * (`onDraft`) is the row's value until the robot's comes back.
 */
function WaterSlider({
  group,
  name,
  disabled,
  onChoose,
  onDraft,
  pending = null,
}: {
  group: SettingGroup;
  name: string;
  disabled: boolean;
  /** The newest step sent, or waiting to be, that the vacuum does not show yet. */
  pending?: string | null;
  onChoose(value: string): void;
  /** The text of the step it was moved to and not yet shown by the robot, or null. */
  onDraft?(text: string | null): void;
}) {
  const steps = group.options;
  const found = steps.findIndex((option) => option.value === group.pressed);
  // A value outside the steps (an old level): a click on the first step sends it. No
  // value reported (a dash) is not outside: a click alone sends nothing then.
  const outside = found < 0 && group.reported;
  // The thumb stays on the step sent until the robot shows it, not on the robot's old one.
  const out = steps.findIndex((option) => option.value === pending);
  // The step shown without a move of its own; none (no fill, the thumb not drawn)
  // while the robot's value is not one of the steps.
  const robot = out >= 0 ? out : found >= 0 ? found : null;
  const [local, setLocal] = useState<number | null>(null);
  // A press of a pointer on it is on: the bubble shows and the thumb has its ring.
  const [held, setHeld] = useState(false);
  // The pointer whose press shows the bubble: another finger's release elsewhere does not end it.
  const holder = useRef<number | null>(null);
  // Whether a key moved it since the last press of a pointer.
  const keyed = useRef(false);
  const wait = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The value sent for the current local value, so that Enter and then leaving send once.
  const sent = useRef<string | null>(null);
  // A press of a pointer that began on the slider and has not ended; only its release sends.
  const pressing = useRef(false);
  // The press began while the slider was disabled, or a push or that ended it: its change sends nothing either.
  const pressLost = useRef(false);
  const alive = useRef(true);
  const shown = useRef(local);
  shown.current = local;
  const clearWait = () => {
    if (wait.current !== null) {
      clearTimeout(wait.current);
      wait.current = null;
    }
  };
  useEffect(
    () => () => {
      alive.current = false;
      clearWait();
    },
    [],
  );
  // The steps sent since the last time nothing was pending: the robot showing one of them ends nothing.
  const mine = useRef(new Set<string>());
  const reset = () => {
    clearWait();
    if (pressing.current) {
      pressLost.current = true;
    }
    pressing.current = false;
    setLocal(null);
    setHeld(false);
  };
  // A push that changes the robot's value to another than a step of ours (also from one
  // old level outside the steps to another, which presses the same nothing) ends what
  // the keys and a press started, and so does a slider that becomes disabled.
  useLayoutEffect(() => {
    if (group.current === null || !mine.current.has(group.current)) {
      reset();
    }
  }, [group.current]);
  useLayoutEffect(reset, [disabled]);
  // What was sent is shown as pending from here, not as a move of its own.
  useLayoutEffect(() => {
    if (pending === null) {
      mine.current.clear();
      // It ended, also as a failure: the vacuum's step is shown, unless a move goes on.
      if (!pressing.current && wait.current === null) {
        setLocal(null);
      }
    } else if (!pressing.current && local !== null && steps[local]?.value === pending) {
      setLocal(null);
    }
  }, [pending]);
  // A release away from it (the browser sends no pointerup here then) ends the bubble too.
  useEffect(() => {
    if (!held) {
      return;
    }
    const release = (event: PointerEvent) => {
      if (event.pointerId === holder.current) {
        setHeld(false);
      }
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, [held]);
  const send = (index: number) => {
    clearWait();
    const value = steps[index]?.value;
    if (!alive.current || value === undefined || value === sent.current) {
      return;
    }
    sent.current = value;
    mine.current.add(value);
    onChoose(value);
  };
  /** Sends a step the keys moved it to, a second after the last key. */
  const waitThenSend = (next: number) => {
    clearWait();
    wait.current = setTimeout(() => {
      wait.current = null;
      send(next);
    }, KEY_WAIT_MS);
  };
  const index = disabled || local === null ? (robot ?? 0) : local;
  // No step to show: the slider is drawn without a thumb or fill until it is moved.
  const unset = (disabled || local === null) && robot === null;
  const text = local !== null && !disabled ? steps[index].text : out >= 0 ? steps[out].text : group.valueText;
  const draft = local === null || disabled ? null : steps[local].text;
  const told = useRef(onDraft);
  told.current = onDraft;
  useEffect(() => {
    told.current?.(draft);
  }, [draft]);
  useEffect(() => () => told.current?.(null), []);
  const at = (position: number) => (steps.length > 1 ? (position / (steps.length - 1)) * 100 : 0);
  const marks = ['225', '235', '245']
    .map((value) => ({ value, position: steps.findIndex((option) => option.value === value) }))
    .filter(({ position }) => position >= 0);
  return (
    <div
      class={`setting-slider${held && !disabled ? ' held' : ''}${unset ? ' unset' : ''}`}
      style={{ '--fill': String(unset ? 0 : at(index) / 100) }}
    >
      <input
        type="range"
        min={0}
        max={steps.length - 1}
        step={1}
        value={index}
        aria-label={name}
        aria-valuetext={text}
        aria-disabled={disabled || undefined}
        onPointerDown={(event) => {
          // A second finger while one presses it leaves that press alone.
          if (pressing.current && !event.isPrimary && event.pointerId !== holder.current) {
            return;
          }
          // A pointer ends what the keys started: nothing keyed is sent in the middle of a drag.
          clearWait();
          sent.current = null;
          keyed.current = false;
          // A press that began while the slider was disabled sends nothing, also after
          // that ended; nor does one of another button than the main one (a right click).
          pressing.current = !disabled && event.button === 0 && event.isPrimary;
          pressLost.current = disabled;
          holder.current = event.pointerId;
          setHeld(pressing.current);
        }}
        onPointerCancel={(event) => {
          if (pressing.current && event.pointerId !== holder.current) {
            return;
          }
          // A press the browser took back: what it moved is dropped, so no later release sends it.
          pressing.current = false;
          pressLost.current = true;
          setLocal(null);
          setHeld(false);
        }}
        onPointerUp={(event) => {
          // The release of another finger than the one that presses it ends nothing.
          if (pressing.current && event.pointerId !== holder.current) {
            return;
          }
          // A press that moved nothing fires no change: a click on the thumb at the
          // step the keys left it on, or a drag back to where it started. The step it
          // shows is sent here, as is the first step where an old value outside the
          // steps put the thumb. `sent` keeps a change that follows from sending twice;
          // the robot's own value ends as already set.
          // A release whose press began elsewhere sends nothing. Keys during the press
          // wait for its end and then send as keys do.
          setHeld(false);
          if (!pressing.current) {
            // A press that a push or a disabled slider ended shows the robot's value again.
            if (pressLost.current) {
              setLocal(null);
            }
            return;
          }
          // Not disabled here: that ended the press (the layout effect).
          pressing.current = false;
          if (keyed.current) {
            if (shown.current !== null) {
              waitThenSend(shown.current);
            }
          } else if (shown.current !== null || outside) {
            send(Number(event.currentTarget.value));
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            // Enter sends the step shown, but not during a press: its release decides,
            // and a drag can still be cancelled.
            if (shown.current !== null && !disabled && !pressing.current) {
              send(shown.current);
            }
            return;
          }
          keyed.current = true;
        }}
        onInput={(event) => {
          const input = event.currentTarget;
          if (disabled) {
            // It takes no change while it is disabled.
            input.value = String(index);
            return;
          }
          const next = Number(input.value);
          setLocal(next);
          sent.current = null;
          // Keys during a press wait for its end: nothing keyed is sent in the middle of a drag.
          if (keyed.current && !pressing.current) {
            waitThenSend(next);
          }
        }}
        onChange={(event) => {
          // A pointer let go: the value applies at once.
          setHeld(false);
          if (!disabled && !keyed.current && !pressLost.current) {
            send(Number(event.currentTarget.value));
          } else if (pressLost.current && !keyed.current) {
            // Not after a key: a key fires a change too (Chrome), and its wait sends what it moved to.
            setLocal(null);
          }
        }}
        onBlur={() => {
          if (wait.current !== null && shown.current !== null) {
            send(shown.current);
          }
        }}
      />
      {held && !disabled && !unset && (
        <span class="setting-bubble" aria-hidden="true">
          {text}
        </span>
      )}
      <div class="setting-marks" aria-hidden="true">
        {marks.map(({ value, position }) => (
          <span key={value} style={{ left: `${at(position)}%` }}>
            {Number(value) - 220}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * The choice of one setting: its options as chips (the pressed one is the
 * current value, the pending one has the ring, dimmed while its change waits
 * for its turn), or the water slider. Shared by
 * the rows and the phone's settings sheet.
 */
export function SettingChoice({
  group,
  name,
  disabled,
  pending,
  heading,
  onChoose,
  onDraft,
}: {
  group: SettingGroup;
  /** The name of the choice where it has no label of its own (the row's). */
  name: string;
  /** What is written above it where that is more than its name (the sheet adds the value); its name for assistive technology stays. */
  heading?: string;
  disabled: boolean;
  /** The change of this setting that the vacuum does not show yet, if any. */
  pending: PendingSetting | null;
  onChoose(value: string): void;
  /** What the slider was moved to and the robot does not show yet (its text), or null. */
  onDraft?(text: string | null): void;
}) {
  const off = disabled || group.waiting;
  return (
    <div class={`setting-group${off ? ' off' : ''}${pending !== null ? ' pending' : ''}`}>
      {(heading ?? group.label) !== null && <span class="setting-group-label">{heading ?? group.label}</span>}
      {group.options.length === 0 ? (
        // Nothing to choose from yet (the mode is not read): a dash, dimmed, not an empty strip.
        <p class="setting-empty">{DASH}</p>
      ) : group.slider ? (
        <WaterSlider group={group} name={group.label ?? name} disabled={off} onChoose={onChoose} onDraft={onDraft} pending={pending?.option} />
      ) : (
        <div class="setting-options" role="group" aria-label={group.label ?? name} aria-disabled={off || undefined}>
          {group.options.map((option) => (
            <button
              key={option.value}
              type="button"
              class="setting-option"
              aria-pressed={option.value === group.pressed}
              aria-disabled={off || undefined}
              aria-busy={option.value === pending?.option || undefined}
              onClick={() => {
                if (!off) {
                  onChoose(option.value);
                }
              }}
            >
              {option.value === pending?.option && <Spinner size={16} waiting={!pending.sending} />}
              {option.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * What stands above a choice, as the boards write it: the setting, and for
 * Suction and Water its value too (what the chip pressed says for the rest).
 */
function headingOf(row: Row, group: SettingGroup, value: string): string {
  if (row.groups.length > 1) {
    return group.label ?? row.label;
  }
  return row.id === 'fan' || row.id === 'water' ? `${row.label}: ${value}` : row.label;
}

/**
 * The choice of each setting of a row, named over it: where the choices of several
 * rows stand at once (the phone's sheet, an open room of ui/room-settings.tsx).
 */
export function RowChoices({
  row,
  gentle,
  pending,
  disabled,
  onChoose,
  t,
}: {
  row: Row;
  /** As `gentleSuction` tells it. */
  gentle: boolean;
  /** The changes that the vacuum does not show yet, by `rowKey`. */
  pending: ReadonlyMap<string, PendingSetting>;
  disabled(group: SettingGroup): boolean;
  onChoose(key: GroupKey, value: string): void;
  t: Translate;
}) {
  // What the water slider was moved to: the heading shows it until the robot's value comes.
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? rowValue(row, pending, t, gentle);
  return (
    <>
      {row.groups.map((group) => (
        <SettingChoice
          key={group.key}
          group={group}
          heading={headingOf(row, group, value)}
          name={row.label}
          disabled={disabled(group)}
          pending={pending.get(rowKey({ group: 'cleaning', key: group.key })) ?? null}
          onDraft={group.slider ? setDraft : undefined}
          onChoose={(chosen) => onChoose(group.key, chosen)}
        />
      ))}
    </>
  );
}

/** A row under Mode for a mode whose settings are not one set of the vacuum (ui/room-settings.tsx). */
export interface OwnRow {
  /** What it is of: another one is not open where this one was. */
  id: 'rooms' | 'zones';
  /** The line under Mode, in the place of the one of the mode. */
  line: string;
  /** The row and, open, what it opens. */
  render(open: boolean, onOpen: (open: boolean) => void): ComponentChildren;
}

/**
 * The tap on the mode not read yet (its row or line, in the rows and in the
 * sheet): it asks the vacuum once more, not while the settings wait.
 */
export function askModeOf(view: { mode: string; editable: boolean }, disabled: boolean, onAskMode?: () => void): () => void {
  return () => {
    if (view.mode === 'unknown' && view.editable && !disabled) {
      onAskMode?.();
    }
  };
}

/**
 * The Settings line of a phone, in the place of the rows: the settings in one
 * line, a button that opens the sheet (`onOpen`). It waits (dimmed, opens
 * nothing) as the rows do; a read-only vacuum shows the line without a button.
 */
export function SettingsLine({
  cleaning,
  t,
  disabled,
  onOpen,
}: {
  cleaning: CleaningPayload;
  t: Translate;
  /** The settings wait: the rows would be dimmed. */
  disabled: boolean;
  onOpen(): void;
}) {
  const head = [
    <Icon key="icon" name="cleaningMode" size={24} />,
    <span key="text" class="settings-line-text">
      <span>{t('settings.line')}</span>
      <span class="settings-line-summary">{settingsSummary(cleaning, t)}</span>
    </span>,
  ];
  if (!cleaning.editable) {
    return (
      <div class="settings-line">
        {head}
      </div>
    );
  }
  return (
    <button
      type="button"
      class={`settings-line${disabled ? ' dim' : ''}`}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) {
          onOpen();
        }
      }}
    >
      {head}
      <Icon name="next" size={24} />
    </button>
  );
}

/**
 * The setting rows of the Clean section. Each opens its choice under it, one at
 * a time; a choice of a chip applies at once and closes the row, the focus
 * staying on the row. The rows wait (dimmed) while the robot refuses settings,
 * and those the mode decides while a change of it is sent; one whose change is
 * on its way, or waits for its turn, shows its new value with the ring and takes
 * another. A read-only vacuum (`editable: false`) shows the values only. `onShown`
 * hears whether the rows can be seen, which lets the card read the mode;
 * `onAskMode` a tap on the Mode row, or the line under it, while the vacuum has
 * not told the mode, which asks it once more. `own` is one more row after them,
 * which opens as they do.
 */
export function SettingRows({
  cleaning,
  controls,
  t,
  own = null,
  onShown,
  onAskMode,
}: {
  cleaning: CleaningPayload;
  controls: Controls;
  t: Translate;
  own?: OwnRow | null;
  onShown?: (shown: boolean) => void;
  onAskMode?: () => void;
}) {
  const view = settingRows(cleaning, t);
  const box = useRef<HTMLDivElement>(null);
  const visible = useVisible(box);
  const report = useRef(onShown);
  report.current = onShown;
  useEffect(() => {
    report.current?.(visible);
  }, [visible]);
  useEffect(() => () => report.current?.(false), []);
  useEffect(() => {
    console.debug('roborock-dashboard-card: settings: mode %s', view.mode);
  }, [view.mode]);

  const [open, setOpen] = useState<RowId | OwnRow['id'] | null>(null);
  // What the water slider was moved to: the row shows it until the robot's value comes.
  const [draft, setDraft] = useState<string | null>(null);
  const items = useRef(new Map<RowId | OwnRow['id'], HTMLElement>());
  const buttons = useRef(new Map<RowId | OwnRow['id'], HTMLElement>());
  // An open row that a push took away closes; a focus in it goes to Mode, what took
  // its place. A focused option that a push took away from a row that stays gives
  // the focus to that row's button.
  const gone = open !== null && own?.id !== open && !view.rows.some((row) => row.id === open);
  const focusWasIn = open !== null && holdsFocus(items.current.get(open) ?? null);
  useLayoutEffect(() => {
    if (!focusWasIn && !gone) {
      return;
    }
    if (gone) {
      setOpen(null);
      const mode = buttons.current.get('mode');
      if (focusWasIn && mode && focusIfLost(mode)) {
        console.debug('roborock-dashboard-card: settings: the open row went; focus to Mode');
      }
      return;
    }
    const row = open === null ? undefined : buttons.current.get(open);
    if (row && focusIfLost(row)) {
      console.debug('roborock-dashboard-card: settings: the focused option went; focus to its row');
    }
  });

  const disabled = controls.settingsBlocked('cleaning');
  const askMode = askModeOf(view, disabled, onAskMode);
  const line = own?.line ?? view.line;
  return (
    <div class="setting-rows" ref={box}>
      {view.rows.map((row) => {
        const isOpen = view.editable && open === row.id;
        const pending = row.groups.flatMap((group) => pendingOf(controls, group) ?? []);
        const waits = pending.length > 0;
        const off = row.waiting || row.groups.every((group) => groupBlocked(controls, group));
        const head = {
          icon: ROW_ICON[row.id],
          label: row.label,
          value: (row.id === 'water' && isOpen && draft) || rowValue(row, controls.pendingSettings, t, gentleSuction(cleaning)),
        };
        return (
          <div
            key={row.id}
            class={`setting-item${isOpen ? ' open' : ''}`}
            ref={(element) => {
              if (element) items.current.set(row.id, element);
            }}
          >
            {view.editable ? (
              <SettingRow
                {...head}
                pending={waits ? { sending: pending.some((one) => one.sending) } : null}
                off={off}
                open={isOpen}
                end={isOpen ? 'collapse' : 'next'}
                rowRef={(element) => {
                  if (element) buttons.current.set(row.id, element);
                }}
                onTap={() => {
                  if (!off) {
                    setOpen(isOpen ? null : row.id);
                  } else if (row.id === 'mode') {
                    askMode();
                  }
                }}
              />
            ) : (
              <SettingRow {...head} />
            )}
            {row.id === 'mode' && line !== null && (
              // A tap on the line asks as the row does; the row is what the keyboard reaches.
              <p class={`setting-line${disabled ? ' dim' : ''}`} onClick={askMode}>
                {line}
              </p>
            )}
            {isOpen && (
              <div class="setting-choice">
                {row.groups.map((group) => (
                  <SettingChoice
                    key={group.key}
                    group={group}
                    name={row.label}
                    disabled={groupBlocked(controls, group)}
                    pending={pendingOf(controls, group)}
                    onDraft={group.slider ? setDraft : undefined}
                    onChoose={(value) => {
                      controls.choose(group.key, value);
                      // The slider stays open: it is moved, not tapped.
                      if (!group.slider) {
                        setOpen(null);
                        buttons.current.get(row.id)?.focus();
                      }
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
      {own && (
        <div
          key={own.id}
          class={`setting-item${open === own.id ? ' open' : ''}`}
          ref={(element) => {
            if (element) items.current.set(own.id, element);
          }}
        >
          {own.render(open === own.id, (opened) => setOpen(opened ? own.id : null))}
        </div>
      )}
    </div>
  );
}
