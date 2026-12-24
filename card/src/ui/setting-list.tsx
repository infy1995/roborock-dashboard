// The rows of settings that open a list of values with their descriptions right
// under them (the boards settings-*), and the head of a setting row, which the
// cleaning settings (ui/settings.tsx) share. What a row says, what it offers and
// what a tap does come from the caller: nothing here knows whose settings they are.
import type { ComponentChildren, Ref } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PendingSetting } from '../data/controls';
import type { Translate } from '../i18n';
import { focusIfLost, holdsFocus, useFocusFallback } from './focus';
import { CURRENT_GROUP } from './group-list';
import { Icon, Spinner } from './icon';
import type { IconName } from './icons';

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
  class: name = '',
  rowRef,
  onTap,
}: {
  icon?: IconName;
  label: string;
  value: ComponentChildren;
  /** A change the vacuum does not show yet: whether one of it is on its way, or it waits for its turn. */
  pending?: { sending: boolean } | null;
  /** Takes no tap now; the caller's `onTap` still hears it. */
  off?: boolean;
  dim?: boolean;
  /** Whether what it opens is open; left out where a tap opens nothing. */
  open?: boolean;
  end?: IconName;
  class?: string;
  rowRef?: Ref<HTMLElement>;
  onTap?: () => void;
}) {
  const classes = ['setting-row', name, dim && 'dim'].filter(Boolean).join(' ');
  const head = (
    <>
      {icon && <Icon name={icon} size={20} />}
      <span class="setting-label">{label}</span>
      <span class="setting-value">
        {pending && <Spinner size={16} waiting={!pending.sending} />}
        {value}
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
      aria-expanded={open}
      aria-disabled={off || undefined}
      aria-busy={pending !== null || undefined}
      ref={rowRef as Ref<HTMLButtonElement>}
      onClick={onTap}
    >
      {head}
    </button>
  );
}

/** A value of a list, with what it means where that is not plain. */
export interface ListOption {
  option: string;
  label: string;
  note?: string;
  /** It goes with a time of day, which the user sets before it is sent. */
  timed?: boolean;
}

/** A setting of the list. */
export interface ListRow {
  key: string;
  label: string;
  /** What the row says of its value: the one chosen, while it waits. */
  value: string;
  /** `reading`: a dash, not a button; `unread`: a tap asks for it. */
  stands: 'value' | 'reading' | 'unread';
  /** What may be chosen; none makes a plain row. */
  options: readonly ListOption[];
  /** The option it is set to, null while that is not known. */
  current: string | null;
  /** The time of day the vacuum has stored, from which the user sets one. */
  time: string | null;
  pending: PendingSetting | null;
}

/** The time of day of an option: typed first, sent with "Set" only. A push does not change what is typed. */
function TimeField({ label, time, t, onSet }: { label: string; time: string | null; t: Translate; onSet(time: string): void }) {
  const [typed, setTyped] = useState(time ?? '');
  return (
    <form
      class="setting-time"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed) {
          onSet(typed);
        }
      }}
    >
      <input type="time" aria-label={label} value={typed} onInput={(event) => setTyped(event.currentTarget.value)} />
      <button type="submit" class="control control-main" aria-disabled={typed === '' || undefined}>
        {t('settings.set_time')}
      </button>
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
              <TimeField key={`${option} time`} label={label} time={row.time} t={t} onSet={(time) => onChoose(option, time)} />
            ),
          ];
        })}
      </div>
    </div>
  );
}

/** The rows on the page, of every list of the tab, in their order. */
const itemsOf = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.setting-item')];

/** One setting: its row and, open, its values. */
function ListItem({
  row,
  t,
  open,
  blocked,
  plain,
  onOpen,
  onChoose,
  onRetry,
}: {
  row: ListRow;
  t: Translate;
  open: boolean;
  blocked: boolean;
  plain: boolean;
  onOpen(open: boolean): void;
  onChoose(option: string, time?: string): void;
  onRetry(): void;
}) {
  const item = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  const opens = !plain && row.stands === 'value' && row.options.length > 0;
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
  const asks = !plain && row.stands === 'unread';
  const tap = opens ? () => onOpen(!isOpen) : asks ? onRetry : undefined;
  return (
    <div
      class={`setting-item${isOpen ? ' open' : ''}`}
      data-setting={row.key}
      ref={item}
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
        value={row.value}
        pending={row.pending}
        off={blocked}
        dim={row.stands === 'reading' || undefined}
        open={opens ? isOpen : undefined}
        end={asks ? 'readAgain' : isOpen ? 'collapse' : opens || (row.stands === 'reading' && !plain) ? 'next' : undefined}
        class={asks ? 'unread' : ''}
        rowRef={head}
        onTap={tap && (() => !blocked && tap())}
      />
      {isOpen && (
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
 * value applies it and closes the row, with the focus back on it; Esc closes it.
 * A row not read asks for its value instead. While `blocked` the rows keep their
 * values, dimmed, and neither open nor ask. `plain` shows the values only.
 */
export function SettingList({
  rows,
  t,
  open,
  blocked = false,
  plain = false,
  onOpen,
  onChoose,
  onRetry,
}: {
  rows: readonly ListRow[];
  t: Translate;
  /** The key of the row that is open, if one is. */
  open: string | null;
  blocked?: boolean;
  plain?: boolean;
  onOpen(key: string | null): void;
  onChoose(key: string, option: string, time?: string): void;
  onRetry(key: string): void;
}) {
  return (
    <div class={`setting-list${plain ? ' plain' : ''}`}>
      {rows.map((row) => (
        <ListItem
          key={row.key}
          row={row}
          t={t}
          open={open === row.key}
          blocked={blocked}
          plain={plain}
          onOpen={(opened) => onOpen(opened ? row.key : null)}
          onChoose={(option, time) => onChoose(row.key, option, time)}
          onRetry={() => onRetry(row.key)}
        />
      ))}
    </div>
  );
}
