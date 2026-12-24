// The slider of a setting with steps: the water of a mode (ui/settings.tsx) and the
// volume (ui/setting-list.tsx). It knows neither setting nor vacuum: its steps, marks
// and words come from the caller, which also sends what it chooses.
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

/** How long the slider waits after the last arrow key before it sends. */
export const KEY_WAIT_MS = 1000;

/** A step of the slider and what it says. */
export interface Step {
  value: string;
  text: string;
}

/**
 * A native range over the steps, with marks under some of them. A drag sends on
 * release; keys move it here and send on
 * Enter, on leaving it, or a second after the last key, at most once for each
 * value it was moved to. A step sent keeps the thumb until the vacuum shows it,
 * and the next step can be taken meanwhile. While it is disabled it takes no change and shows
 * the vacuum's value; nothing is sent after it went. While a pointer presses it,
 * a bubble over the thumb shows the step it stands on, and what it was moved to
 * (`onDraft`) is the row's value until the vacuum's comes back.
 */
export function StepSlider({
  steps,
  current,
  raw,
  valueText,
  name,
  disabled,
  pending = null,
  start,
  marks,
  onChoose,
  onDraft,
}: {
  steps: readonly Step[];
  /** The step the vacuum is on; null, or none of them, for another value. */
  current: string | null;
  /** The vacuum's own value, for telling a push that changes it; null: not told. */
  raw: string | null;
  /** What that value is called, also where it is no step. */
  valueText: string;
  name: string;
  disabled: boolean;
  /** The newest step sent, or waiting to be, that the vacuum does not show yet. */
  pending?: string | null;
  /** The step to start from while the value is none of them; without it no thumb is drawn. */
  start?: string;
  marks: readonly Step[];
  onChoose(value: string): void;
  /** The text of the step it was moved to and not yet shown by the vacuum, or null. */
  onDraft?(text: string | null): void;
}): JSX.Element {
  const found = steps.findIndex((option) => option.value === current);
  // A value outside the steps (an old water level, a volume between two): a click on the
  // step it starts from sends that. No value told (a dash) is not outside: a click alone
  // sends nothing then.
  const outside = found < 0 && raw !== null;
  // The thumb stays on the step sent until the vacuum shows it, not on its old one.
  const out = steps.findIndex((option) => option.value === pending);
  const first = steps.findIndex((option) => option.value === start);
  // The step shown without a move of its own; none (no fill, the thumb not drawn)
  // while the vacuum's value is not one of the steps and there is none to start from.
  const rest = [out, found, first].find((position) => position >= 0) ?? null;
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
  // The steps sent since the last time nothing was pending: the vacuum showing one of them ends nothing.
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
  // A push that changes the vacuum's value to another than a step of ours (also from one
  // old level outside the steps to another, which presses the same nothing) ends what
  // the keys and a press started, and so does a slider that becomes disabled.
  useLayoutEffect(() => {
    if (raw === null || !mine.current.has(raw)) {
      reset();
    }
  }, [raw]);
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
  const index = disabled || local === null ? (rest ?? 0) : local;
  // No step to show: the slider is drawn without a thumb or fill until it is moved.
  const unset = (disabled || local === null) && rest === null;
  const text = local !== null && !disabled ? steps[index].text : out >= 0 ? steps[out].text : valueText;
  const draft = local === null || disabled ? null : steps[local].text;
  const told = useRef(onDraft);
  told.current = onDraft;
  useEffect(() => {
    told.current?.(draft);
  }, [draft]);
  useEffect(() => () => told.current?.(null), []);
  const at = (position: number) => (steps.length > 1 ? (position / (steps.length - 1)) * 100 : 0);
  const placed = marks
    .map((mark) => ({ ...mark, position: steps.findIndex((option) => option.value === mark.value) }))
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
          // the vacuum's own value ends as already set.
          // A release whose press began elsewhere sends nothing. Keys during the press
          // wait for its end and then send as keys do.
          setHeld(false);
          if (!pressing.current) {
            // A press that a push or a disabled slider ended shows the vacuum's value again.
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
          {steps[index].text}
        </span>
      )}
      <div class="setting-marks" aria-hidden="true">
        {placed.map(({ value, text: mark, position }) => (
          <span key={value} style={{ left: `${at(position)}%` }}>
            {mark}
          </span>
        ))}
      </div>
    </div>
  );
}
