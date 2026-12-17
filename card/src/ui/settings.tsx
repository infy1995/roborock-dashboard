// The cleaning settings of the Clean section on wide and medium screens: one
// row per setting (Mode, Suction, Water, Passes and route), each opening its
// choice right under it, one row at a time (the boards' now-settings-wide). On a
// phone the Settings line stands in their place and opens the sheet
// (ui/settings-sheet.tsx). The choice of one setting (`SettingChoice`: chips, or
// the water slider) is shared by the rows and the sheet. What a choice sends is
// `controls.choose` (data/controls.ts); the words and what is offered are data/settings.ts.
import type { Ref } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Controls, PendingSetting, SettingKey } from '../data/controls';
import { settingRows, settingsSummary, type RowId, type SettingGroup, type SettingRow } from '../data/settings';
import type { CleaningPayload } from '../data/types';
import type { Translate } from '../i18n';
import { DASH } from '../format/values';
import { Spinner } from './controls';
import { focusIfLost, holdsFocus } from './focus';
import { Icon } from './icon';
import type { IconName } from './icons';
import { useVisible } from './visible';

const ROW_ICON: Record<RowId, IconName> = {
  mode: 'cleaningMode',
  fan: 'suction',
  water: 'water',
  passes_route: 'route',
};

/** The row a setting is in. */
const rowOf = (key: SettingKey): RowId => (key === 'passes' || key === 'route' ? 'passes_route' : key);

/** How long the water slider waits after the last arrow key before it sends. */
export const KEY_WAIT_MS = 1000;

/**
 * The water slider: a native range over the robot's steps, with the app's marks
 * at 5, 15 and 25. A drag sends on release; keys move it here and send on
 * Enter, on leaving it, or a second after the last key, at most once for each
 * value it was moved to. While a call is pending it takes no change and shows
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
  /** The option of this setting that waits for the vacuum, if any. */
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
  // The step sent last: the thumb stays there while that call is pending, not on the
  // robot's old step. A new value of the robot, or no call pending any more, ends it.
  const [parked, setParked] = useState<number | null>(null);
  useLayoutEffect(() => setParked(null), [group.current]);
  useLayoutEffect(() => {
    if (!disabled) {
      setParked(null);
    }
  }, [disabled]);
  // Only while the call pending is that step: a choice that `choose` turned down parks nothing.
  const shownParked = disabled && parked !== null && pending === steps[parked]?.value;
  // The step shown without a move of its own; none (no fill, the thumb not drawn)
  // while the robot's value is not one of the steps.
  const robot = shownParked ? parked : found >= 0 ? found : null;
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
  // The press began while a call was pending, or a push or a pending call ended it: its change sends nothing either.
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
  // A push that changes the robot's value (also from one old level outside the steps
  // to another, which presses the same nothing), and a call that becomes pending, end
  // what the keys and a press started.
  useLayoutEffect(() => {
    clearWait();
    if (pressing.current) {
      pressLost.current = true;
    }
    pressing.current = false;
    setLocal(null);
    setHeld(false);
  }, [group.current, disabled]);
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
    setParked(index);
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
  const text = shownParked ? steps[parked].text : local === null || disabled ? group.valueText : steps[index].text;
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
          // A press that began while a call was pending sends nothing, also after it
          // settled; nor does one of another button than the main one (a right click).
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
            // A press that a push or a pending call ended shows the robot's value again.
            if (pressLost.current) {
              setLocal(null);
            }
            return;
          }
          // No pending call here: one that became pending ended the press (the layout effect).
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
            // It takes no change while a call is pending.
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
 * current value, the pending one has the ring), or the water slider. Shared by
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
  /** The option chosen that waits for the vacuum, if it is of this setting. */
  pending: string | null;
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
        <WaterSlider group={group} name={group.label ?? name} disabled={off} onChoose={onChoose} onDraft={onDraft} pending={pending} />
      ) : (
        <div class="setting-options" role="group" aria-label={group.label ?? name} aria-disabled={off || undefined}>
          {group.options.map((option) => (
            <button
              key={option.value}
              type="button"
              class="setting-option"
              aria-pressed={option.value === group.pressed}
              aria-disabled={off || undefined}
              aria-busy={option.value === pending || undefined}
              onClick={() => {
                if (!off) {
                  onChoose(option.value);
                }
              }}
            >
              {option.value === pending && <Spinner size={16} />}
              {option.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The value a row shows: the option chosen while it waits, else the value of the payload. */
export function rowValue(row: SettingRow, pending: PendingSetting | null): string {
  const group = pending && row.groups.find((one) => one.key === pending.key);
  return group?.options.find((option) => option.value === pending!.option)?.text ?? row.value;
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
  lineRef,
  onOpen,
}: {
  cleaning: CleaningPayload;
  t: Translate;
  /** The settings wait: the rows would be dimmed. */
  disabled: boolean;
  /** The element, for the card to tell whether the line is drawn (it is not on a wide card). */
  lineRef?: Ref<HTMLElement>;
  onOpen(): void;
}) {
  const head = [
    <Icon key="icon" name="cleaningMode" size={20} />,
    <span key="text" class="settings-line-text">
      <span>{t('settings.line')}</span>
      <span class="settings-line-summary">{settingsSummary(cleaning, t)}</span>
    </span>,
  ];
  if (!cleaning.editable) {
    return (
      <div class="settings-line" ref={lineRef as Ref<HTMLDivElement>}>
        {head}
      </div>
    );
  }
  return (
    <button
      type="button"
      ref={lineRef as Ref<HTMLButtonElement>}
      class={`settings-line${disabled ? ' dim' : ''}`}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) {
          onOpen();
        }
      }}
    >
      {head}
      <Icon name="next" size={20} />
    </button>
  );
}

/**
 * The setting rows of the Clean section. Each opens its choice under it, one at
 * a time; a choice of a chip applies at once and closes the row, the focus
 * staying on the row. The rows wait (dimmed) while the robot refuses settings
 * and while any call is pending; the pending one shows its new value with the
 * ring. A read-only vacuum (`editable: false`) shows the values only. `onShown`
 * hears whether the rows can be seen, which lets the card read the mode;
 * `onAskMode` a tap on the Mode row, or the line under it, while the vacuum has
 * not told the mode, which asks it once more.
 */
export function SettingRows({
  cleaning,
  controls,
  t,
  onShown,
  onAskMode,
}: {
  cleaning: CleaningPayload;
  controls: Controls;
  t: Translate;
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

  const [open, setOpen] = useState<RowId | null>(null);
  // What the water slider was moved to: the row shows it until the robot's value comes.
  const [draft, setDraft] = useState<string | null>(null);
  const items = useRef(new Map<RowId, HTMLElement>());
  const buttons = useRef(new Map<RowId, HTMLButtonElement>());
  // An open row that a push took away closes; a focus in it goes to Mode, what took
  // its place. A focused option that a push took away from a row that stays gives
  // the focus to that row's button.
  const gone = open !== null && !view.rows.some((row) => row.id === open);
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

  const pending = controls.pendingSetting;
  const disabled = controls.settingsDisabled;
  // The mode not read yet: a tap on its row or line asks the vacuum once more (not while the rows wait).
  const askMode = () => {
    if (view.mode === 'unknown' && view.editable && !disabled) {
      onAskMode?.();
    }
  };
  return (
    <div class="setting-rows" ref={box}>
      {view.rows.map((row) => {
        const isOpen = view.editable && open === row.id;
        const waits = pending !== null && rowOf(pending.key) === row.id;
        const off = disabled || row.waiting;
        const head = [
          <Icon key="icon" name={ROW_ICON[row.id]} size={20} />,
          <span key="label" class="setting-label">
            {row.label}
          </span>,
          <span key="value" class="setting-value">
            {waits && <Spinner size={16} />}
            {(row.id === 'water' && isOpen && !waits && draft) || rowValue(row, waits ? pending : null)}
          </span>,
        ];
        return (
          <div
            key={row.id}
            class={`setting-item${isOpen ? ' open' : ''}`}
            ref={(element) => {
              if (element) items.current.set(row.id, element);
            }}
          >
            {view.editable ? (
              <button
                type="button"
                class={`setting-row${off && !waits ? ' dim' : ''}`}
                aria-expanded={isOpen}
                aria-disabled={off || undefined}
                aria-busy={waits || undefined}
                ref={(element) => {
                  if (element) buttons.current.set(row.id, element);
                }}
                onClick={() => {
                  if (!off) {
                    setOpen(isOpen ? null : row.id);
                  } else if (row.id === 'mode') {
                    askMode();
                  }
                }}
              >
                {head}
                <Icon name={isOpen ? 'collapse' : 'next'} size={20} />
              </button>
            ) : (
              <div class="setting-row">
                {head}
                <span />
              </div>
            )}
            {row.id === 'mode' && view.line !== null && (
              // A tap on the line asks as the row does; the row is what the keyboard reaches.
              <p class={`setting-line${disabled ? ' dim' : ''}`} onClick={askMode}>
                {view.line}
              </p>
            )}
            {isOpen && (
              <div class="setting-choice">
                {row.groups.map((group) => (
                  <SettingChoice
                    key={group.key}
                    group={group}
                    name={row.label}
                    disabled={disabled}
                    pending={pending?.key === group.key ? pending.option : null}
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
    </div>
  );
}
