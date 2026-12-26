// The rows of settings that open a list of values with their descriptions right
// under them (the boards settings-*), and the head of a setting row, which the
// cleaning settings (ui/settings.tsx) share. What a row says, what it offers and
// what a tap does come from the caller: nothing here knows whose settings they are.
import type { ComponentChildren, Ref } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PendingSetting } from '../data/controls';
import type { TimedForm } from '../data/device-settings';
import type { Translate } from '../i18n';
import { focusIfLost, holdsFocus, useFocusFallback } from './focus';
import { CURRENT_GROUP } from './group-list';
import { Icon, Spinner } from './icon';
import type { IconName } from './icons';
import { onceHeld, usePress } from './press';
import { StepSlider } from './step-slider';

/**
 * The head of a setting: its icon, where the rows have one, its name and its
 * value, with the ring while a change waits. With `onTap` a button that ends in
 * `end`; without it plain text (`end` keeps the place of the glyph where it may
 * become a button).
 */
export function SettingRow({
  icon,
  label,
  value,
  pending = null,
  off = false,
  dim = off && pending === null,
  open,
  end,
  note,
  current,
  checked,
  describedBy,
  class: name = '',
  rowRef,
  onTap,
}: {
  icon?: IconName;
  label: ComponentChildren;
  /** Left out where the row only opens something (`EntryRow`). */
  value?: ComponentChildren;
  /** A change the vacuum does not show yet: whether one of it is on its way, or it waits for its turn. */
  pending?: { sending: boolean } | null;
  /** Takes no tap now; the caller's `onTap` still hears it. */
  off?: boolean;
  dim?: boolean;
  /** Whether what it opens is open; left out where a tap opens nothing. */
  open?: boolean;
  end?: IconName;
  /** What the setting does, under its name. */
  note?: ComponentChildren;
  /** The entry of a list that is shown beside it. */
  current?: boolean;
  /** Makes the button a switch, which shows whether it is on in the place of its value. */
  checked?: boolean;
  /** The id of a line beside it that says more of it. */
  describedBy?: string;
  class?: string;
  rowRef?: Ref<HTMLElement>;
  onTap?: () => void;
}) {
  const classes = ['setting-row', name, dim && 'dim'].filter(Boolean).join(' ');
  const head = (
    <>
      {icon && <Icon name={icon} size={20} />}
      <span class="setting-label">
        {label}
        {note !== undefined && <span class="setting-option-note">{note}</span>}
      </span>
      <span class="setting-value">
        {pending && <Spinner size={16} waiting={!pending.sending} />}
        {checked === undefined ? value : <span class="setting-switch" />}
      </span>
      {end ? <Icon name={end} size={20} /> : <span />}
    </>
  );
  if (!onTap) {
    // A place for the focus of a button it was a moment ago, out of the tab order.
    return (
      <div class={classes} tabIndex={rowRef ? -1 : undefined} ref={rowRef as Ref<HTMLDivElement>}>
        {head}
      </div>
    );
  }
  return (
    <button
      type="button"
      class={classes}
      role={checked === undefined ? undefined : 'switch'}
      aria-checked={checked}
      aria-current={current || undefined}
      aria-expanded={open}
      aria-disabled={off || undefined}
      aria-busy={pending !== null || undefined}
      aria-describedby={describedBy}
      ref={rowRef as Ref<HTMLButtonElement>}
      onKeyDown={onceHeld}
      onClick={onTap}
    >
      {head}
    </button>
  );
}

/**
 * A row of a list of things that open, with a switch of its own: two targets, as no
 * button may hold another. The one that opens is the head of a setting row, and the
 * stylesheet lets it take every tap of the row but those on the switch.
 */
export function EntryRow({
  label,
  note,
  selected,
  dim,
  toggle,
  aside,
  waits = false,
  onOpen,
  rowRef,
}: {
  label: ComponentChildren;
  /** The lines under it. */
  note?: ComponentChildren;
  /** It is the one shown beside the list. */
  selected: boolean;
  /** Its first line is quiet, as it is off. */
  dim: boolean;
  toggle: { checked: boolean; pending: boolean; disabled: boolean; name: string; onToggle(): void } | null;
  /** What stands in the place of the switch where there is none. */
  aside?: ComponentChildren;
  /** It cannot be opened now: dimmed, and a tap on it does nothing. */
  waits?: boolean;
  onOpen(): void;
  rowRef?: Ref<HTMLElement>;
}) {
  // What the switch showed as it was pressed, null for one that took no tap: a push may change it since.
  const usable = toggle !== null && !toggle.disabled && !toggle.pending;
  const press = usePress(() => (usable ? toggle.checked : null));
  return (
    <div class={['entry-row', selected && 'selected', dim && 'dim', waits && 'waits'].filter(Boolean).join(' ')}>
      <SettingRow label={label} note={note} current={selected} off={waits} dim={false} rowRef={rowRef} onTap={() => !waits && onOpen()} />
      {toggle ? (
        <button
          type="button"
          class="entry-switch"
          role="switch"
          aria-label={toggle.name}
          aria-checked={toggle.checked}
          aria-disabled={toggle.disabled || undefined}
          aria-busy={toggle.pending || undefined}
          {...press.handlers}
          onClick={(event) => {
            const pressed = press.pressed(event);
            if (!usable) {
              return;
            }
            if (pressed && pressed.was !== toggle.checked) {
              console.debug('roborock-dashboard-card: a tap on the switch of a row ignored (it changed under the finger)');
              return;
            }
            toggle.onToggle();
          }}
        >
          {toggle.pending ? <Spinner /> : <span class="setting-switch" />}
        </button>
      ) : (
        <span class="entry-aside">{aside}</span>
      )}
      <Icon name="next" size={20} />
    </div>
  );
}

/** A value of a list, with what it means where that is not plain. */
export interface ListOption {
  option: string;
  label: string;
  note?: string;
  /** It goes with a time of day or a period, which the user sets before it is sent. */
  timed?: TimedForm;
}

/** A setting of the list. */
export interface ListRow {
  key: string;
  /** `list`: a tap opens its values; `slider`: it opens a slider whose steps they are; `switch`: a tap turns it on (`1`) or off (`0`). */
  kind: 'list' | 'slider' | 'switch';
  label: string;
  /** What it does, under its name, where that is not plain. */
  note?: string;
  /** What the row says of its value: the one chosen, while it waits. */
  value: string;
  /** `reading`: a dash, not a button; `unread`: a tap asks for it. */
  stands: 'value' | 'reading' | 'unread';
  /** What may be chosen; none makes a plain row. */
  options: readonly ListOption[];
  /** The option it is set to, null while that is not known. */
  current: string | null;
  /** The step a slider starts from where its value is none of them. */
  start?: string;
  /** The time of day (`07:05`) or the period (`22:00-07:00`) of the vacuum, from which the user sets one. */
  time: string | null;
  pending: PendingSetting | null;
  /** Takes no change now; it may still be asked for where it was not read. */
  blocked: boolean;
  /** What is said right under it, of it alone: why it waits. */
  line?: string | null;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** What is said of a period, the first that fits, and whether it can be set; nothing is said while an end is empty. */
function judgePeriod(from: string, to: string, atLeast: number, t: Translate): { line: string; ready: boolean } {
  if (!from || !to) {
    return { line: '', ready: false };
  }
  const day = 24 * 60;
  const length = (minutesOf(to) - minutesOf(from) + day) % day;
  if (length < atLeast) {
    // Equal ends are too short as well, where that has a length to name.
    return { line: atLeast > 1 ? t('settings.at_least_hours', { n: atLeast / 60 }) : t('settings.same_ends'), ready: false };
  }
  return { line: to < from ? t('settings.next_day') : '', ready: true };
}

/**
 * The time of day of an option, or both ends of its period: typed first, sent with
 * "Set" only, a period in one text. A push does not change what is typed.
 */
function TimeForm({
  label,
  form,
  time,
  t,
  onSet,
}: {
  label: string;
  form: TimedForm;
  time: string | null;
  t: Translate;
  onSet(time: string): void;
}) {
  const period = form === 'time' ? null : form;
  const [typed, setTyped] = useState(() => (period ? (time?.split('-') ?? [period.from, period.to]) : [time ?? '']));
  const { line, ready } = period ? judgePeriod(typed[0], typed[1], period.atLeast, t) : { line: null, ready: typed[0] !== '' };
  const field = (index: number, name?: string) => (
    <input
      type="time"
      aria-label={name}
      value={typed[index]}
      onInput={(event) => {
        const { value } = event.currentTarget;
        setTyped((all) => all.map((one, at) => (at === index ? value : one)));
      }}
    />
  );
  return (
    <form
      class="setting-time"
      aria-label={period ? label : undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) {
          onSet(typed.join('-'));
        }
      }}
    >
      {period
        ? (['settings.from', 'settings.to'] as const).map((name, index) => (
            <label key={name}>
              {t(name)}
              {field(index)}
            </label>
          ))
        : field(0, label)}
      <button type="submit" class="control control-main" aria-disabled={!ready || undefined}>
        {t('settings.set_time')}
      </button>
      {line !== null && <p aria-live="polite">{line}</p>}
    </form>
  );
}

/** The values of an open row: a tap applies one; one with a time opens its field first. */
function Values({ row, t, onChoose }: { row: ListRow; t: Translate; onChoose(option: string, time?: string): void }) {
  const [timing, setTiming] = useState<string | null>(null);
  return (
    <div class="setting-choice">
      <div class="setting-values" role="group" aria-label={row.label}>
        {row.options.map(({ option, label, note, timed }) => {
          const waits = row.pending?.option === option ? row.pending : null;
          return [
            <button
              key={option}
              type="button"
              class="setting-list-option"
              aria-pressed={option === row.current}
              aria-expanded={timed ? timing === option : undefined}
              aria-busy={waits !== null || undefined}
              onClick={() => (timed ? setTiming(option) : onChoose(option))}
            >
              <span class="setting-option-text">
                {label}
                {note !== undefined && <span class="setting-option-note">{note}</span>}
              </span>
              {waits ? <Spinner waiting={!waits.sending} /> : option === row.current && <Icon name="chosen" size={20} />}
            </button>,
            timed && timing === option && (
              <TimeForm key={`${option} time`} label={label} form={timed} time={row.time} t={t} onSet={(time) => onChoose(option, time)} />
            ),
          ];
        })}
      </div>
    </div>
  );
}

/** The slider of an open row: its marks are the first and the last step. */
function Steps({ row, onChoose, onDraft }: { row: ListRow; onChoose(option: string): void; onDraft(text: string | null): void }) {
  const steps = row.options.map(({ option, label }) => ({ value: option, text: label }));
  const ends = [0, steps.length - 1];
  return (
    <div class="setting-choice">
      <StepSlider
        steps={steps}
        current={row.current}
        raw={row.current}
        valueText={row.value}
        name={row.label}
        disabled={false}
        pending={row.pending?.option}
        start={row.start}
        marks={steps.filter((_, position) => ends.includes(position))}
        onChoose={onChoose}
        onDraft={onDraft}
      />
    </div>
  );
}

/** The rows on the page, of every list of the tab, in their order. */
const itemsOf = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.setting-item')];

/** One setting: its row and, open, its values or its slider. */
function ListItem({
  row,
  t,
  open,
  allBlocked,
  plain,
  asks: mayAsk,
  onOpen,
  onChoose,
  onRetry,
}: {
  row: ListRow;
  t: Translate;
  open: boolean;
  allBlocked: boolean;
  plain: boolean;
  asks: boolean;
  onOpen(open: boolean): void;
  onChoose(option: string, time?: string): void;
  onRetry(): void;
}) {
  const item = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  // What the slider was moved to: the row says it until the vacuum's value comes.
  const [draft, setDraft] = useState<string | null>(null);
  const asks = mayAsk && row.stands === 'unread';
  // A read is no change: only what holds back all the rows holds it back too.
  const blocked = allBlocked || (row.blocked && !asks);
  const changes = !plain && row.stands === 'value' && row.options.length > 0;
  // What a switch is on its way to counts as shown, so that a second tap turns it back.
  const shown = row.pending?.option ?? row.current;
  const flips = changes && row.kind === 'switch';
  const opens = changes && !flips;
  const isOpen = open && opens && !blocked;
  useLayoutEffect(() => {
    if (open && !isOpen) {
      console.debug('roborock-dashboard-card: settings: the open row %s closed (%s)', row.key, blocked ? 'blocked' : 'nothing to choose');
      onOpen(false);
    }
  }, [open, isOpen]);
  // The button of a row goes while its value is read, and a list that closes takes
  // its focused option with it: the focus stays on the row.
  const focusWasIn = holdsFocus(item.current);
  useLayoutEffect(() => {
    if (focusWasIn && head.current) {
      focusIfLost(head.current);
    }
  });
  // A row that goes with the focus gives it to the next one, else to the one before
  // it, else to the shown group, else to the open tab; first to itself, where its section only moved to
  // another column. The order is noted as it goes, while its neighbours still stand.
  const heirs = useRef<(string | undefined)[]>([]);
  useLayoutEffect(() => {
    const self = item.current!;
    return () => {
      const items = itemsOf(self.getRootNode() as Document | ShadowRoot);
      const at = items.indexOf(self);
      heirs.current = [...items.slice(at), ...items.slice(0, at).reverse()].map((one) => one.dataset.setting);
    };
  }, []);
  useFocusFallback(
    item,
    (root) => {
      const items = itemsOf(root);
      return [
        ...heirs.current.map((key) => items.find((one) => one.dataset.setting === key)?.querySelector<HTMLElement>('.setting-row')),
        root.querySelector<HTMLElement>(CURRENT_GROUP),
        root.querySelector<HTMLElement>('nav button[aria-current="page"]'),
      ];
    },
    (next) => [
      'roborock-dashboard-card: settings: the focused row %s went; the focus goes to %s',
      row.key,
      next
        ? (next.closest<HTMLElement>('.setting-item')?.dataset.setting ?? (next.matches(CURRENT_GROUP) ? 'the current group' : 'the current tab'))
        : 'nothing',
    ],
  );
  // A tap means the opposite of what the row showed as it was pressed, also when a push
  // changed it since: then the row may show already what was meant. A press on a row that
  // was no switch with a value yet meant no change. Every click of the row takes the note,
  // also one that changes nothing, so that none is left for a later one.
  const press = usePress(() => (flips ? shown : null));
  const clicked = useRef<{ was: string | null } | null>(null);
  const flip = () => {
    const was = clicked.current ? clicked.current.was : shown;
    const meant = was === '1' ? '0' : '1';
    if (was === null) {
      console.debug('roborock-dashboard-card: settings: a tap on %s ignored (it had no value when pressed)', row.key);
    } else if (meant === shown) {
      console.debug('roborock-dashboard-card: settings: a tap on %s ignored (it changed under the finger)', row.key);
    } else {
      onChoose(meant);
    }
  };
  const why = `${row.key}-why`;
  const tap = opens ? () => onOpen(!isOpen) : flips ? flip : asks ? onRetry : undefined;
  return (
    <div
      class={`setting-item${isOpen ? ' open' : ''}`}
      data-setting={row.key}
      ref={item}
      {...press.handlers}
      onClickCapture={(event) => {
        clicked.current = press.pressed(event);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && isOpen) {
          event.stopPropagation();
          onOpen(false);
          head.current?.focus();
        }
      }}
    >
      <SettingRow
        label={row.label}
        note={row.note}
        value={draft ?? row.value}
        checked={flips ? shown === '1' : undefined}
        pending={row.pending}
        off={blocked}
        dim={row.stands === 'reading' || undefined}
        open={opens ? isOpen : undefined}
        end={asks ? 'readAgain' : isOpen ? 'collapse' : opens || (row.stands === 'reading' && !plain && row.kind !== 'switch') ? 'next' : undefined}
        class={[asks && 'unread', row.kind === 'switch' && 'on-off'].filter(Boolean).join(' ')}
        describedBy={row.line ? why : undefined}
        rowRef={head}
        onTap={tap && (() => !blocked && tap())}
      />
      {row.line && (
        <p class="control-note" id={why}>
          {row.line}
        </p>
      )}
      {isOpen && row.kind === 'slider' && <Steps row={row} onChoose={onChoose} onDraft={setDraft} />}
      {isOpen && row.kind === 'list' && (
        <Values
          row={row}
          t={t}
          onChoose={(option, time) => {
            onChoose(option, time);
            onOpen(false);
            head.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/**
 * Settings, one row each. A tap on a row opens its values under it, one row at a
 * time (`open`, kept by the caller, so that several lists share it); a tap on a
 * value applies it and closes the row, with the focus back on it; Esc closes it;
 * a slider stays open as it is moved; a switch changes at the tap. A row not read asks for its value instead. While
 * `blocked` the rows keep their values, dimmed, and neither change nor ask; a row that
 * is blocked on its own (`ListRow.blocked`) may still ask. `line`, above the rows, says
 * why some wait, and a row alone may say it under itself (`ListRow.line`); `footer`, under them, what a choice brings with it. `plain` shows the values only,
 * where `asks` says so still with a way to ask for one not read.
 */
export function SettingList({
  rows,
  t,
  open,
  blocked = false,
  line = null,
  footer = null,
  plain = false,
  asks = !plain,
  onOpen,
  onChoose,
  onRetry,
}: {
  rows: readonly ListRow[];
  t: Translate;
  /** The key of the row that is open, if one is. */
  open: string | null;
  blocked?: boolean;
  line?: string | null;
  footer?: string | null;
  plain?: boolean;
  asks?: boolean;
  onOpen(key: string | null): void;
  onChoose(key: string, option: string, time?: string): void;
  onRetry(key: string): void;
}) {
  return (
    <div class={`setting-list${plain ? ' plain' : ''}`}>
      {line !== null && <p class="control-note">{line}</p>}
      {rows.map((row) => (
        <ListItem
          key={row.key}
          row={row}
          t={t}
          open={open === row.key}
          allBlocked={blocked}
          plain={plain}
          asks={asks}
          onOpen={(opened) => onOpen(opened ? row.key : null)}
          onChoose={(option, time) => onChoose(row.key, option, time)}
          onRetry={() => onRetry(row.key)}
        />
      ))}
      {footer !== null && <p class="control-note">{footer}</p>}
    </div>
  );
}
