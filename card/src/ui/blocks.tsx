// The small blocks that sections hold: number tiles, rows of a label and a value,
// the parts and the cleans of a list, and the days of a list (DayGroups, shared
// by the cleans of History and the photos of Photos). Each is the same wherever
// it is used, so that the tabs look alike. Nothing here changes anything on the
// vacuum.
import type { ComponentChildren, Ref } from 'preact';
import { useId } from 'preact/hooks';
import type { Part, PartKey } from '../data/facts';
import type { RecordSummary } from '../data/types';
import { byDay } from '../format/dates';
import { formatPercent, formatWhole } from '../format/values';
import type { MessageKey, Translate } from '../i18n';
import { Icon, Spinner } from './icon';
import type { IconName } from './icons';

/** One number with its label and icon: a tinted tile of a `StatGrid`. */
export function Stat({ icon, label, value }: { icon?: IconName; label: string; value: string }) {
  return (
    <div class="stat">
      {icon && <Icon name={icon} size={20} />}
      <div>
        <div class="stat-label">{label}</div>
        <b class="stat-value">{value}</b>
      </div>
    </div>
  );
}

/**
 * A small pill with a word or two: the state of the vacuum in the header (26px
 * high), or a result in a section (24px). The tone says what it is about: the
 * primary colour while it works, the warning colour for a fault, quiet for the
 * rest. Its tint is opaque, so the text on it is measured against it. A long text
 * wraps inside it; it is never cut.
 */
export function Chip({
  tone,
  dot,
  class: extra,
  title,
  children,
}: {
  tone: 'primary' | 'warning' | 'neutral';
  /** A dot before the text, in the colour of the tone, or in the colour of "fine". */
  dot?: boolean | 'success';
  class?: string;
  /** The whole text, where the chip may cut it. */
  title?: string;
  children: ComponentChildren;
}) {
  const classes = ['chip', `chip-${tone}`, extra].filter(Boolean).join(' ');
  return (
    <span class={classes} title={title}>
      {dot && <span class={dot === 'success' ? 'chip-dot success' : 'chip-dot'} aria-hidden="true" />}
      {children}
    </span>
  );
}

/** How a clean or a patrol ended, in a word, which agrees with the noun in Polish. */
const resultWord = (result: 'completed' | 'interrupted', patrol: boolean | undefined, t: Translate) =>
  t(patrol ? `patrol.${result}` : `clean.${result}`);

/**
 * How a clean ended, beside its headline: its icon (a check in a circle or a
 * warning triangle, in the colour of what it means) and its word. The icon says
 * it too, so it is not read twice.
 */
export function ResultMark({
  result,
  patrol,
  t,
}: {
  result: 'completed' | 'interrupted';
  patrol?: boolean;
  t: Translate;
}) {
  return (
    <span class={`result-mark ${result}`}>
      <Icon name={result === 'completed' ? 'completed' : 'warning'} />
      {resultWord(result, patrol, t)}
    </span>
  );
}

/**
 * The headline of one clean with how it ended (`ResultMark`) beside it, wrapping
 * under it where the line is too narrow: the last clean of "Now" and the clean
 * shown in History. The panel gives the headline itself and its size.
 */
export function CleanHeadline({
  result,
  patrol,
  t,
  class: extra,
  headRef,
  tabIndex,
  children,
}: {
  result: 'completed' | 'interrupted';
  /** It is of a patrol, not of a clean. */
  patrol?: boolean;
  t: Translate;
  /** What the headline is, for the stylesheet. */
  class?: string;
  headRef?: Ref<HTMLDivElement>;
  /** -1 where the focus may come to it, not by Tab. */
  tabIndex?: number;
  children: ComponentChildren;
}) {
  return (
    <div class={['clean-headline', extra].filter(Boolean).join(' ')} ref={headRef} tabIndex={tabIndex}>
      {children}
      <ResultMark result={result} patrol={patrol} t={t} />
    </div>
  );
}

/** The tiles side by side, wrapping where one would be narrower than 120px. */
export function StatGrid({ children }: { children: ComponentChildren }) {
  return <div class="stat-grid">{children}</div>;
}

/**
 * Rows of a label and a value. A row without a value (`null`) is left out; a
 * value that is not reported but should show is a dash string, not `null`.
 */
export function FactList({ rows }: { rows: [label: string, value: string | null][] }) {
  return (
    <dl class="facts">
      {rows
        .filter(([, value]) => value !== null)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

export interface FigureRow {
  key: string | number;
  label: string;
  /** At the right of the label, where the row has one figure or word to say. */
  value?: string;
  /** Small quiet lines under the label. */
  notes?: string[];
  /** Before the label; decoration. */
  icon?: ComponentChildren;
}

/**
 * Rows of a thing by its name with a figure at the right and small lines of its own
 * under it: the rooms, the obstacles, the errors and the parts of the statistics.
 */
export function FigureList({ rows }: { rows: FigureRow[] }) {
  return (
    <ul class="figures">
      {rows.map(({ key, label, value, notes = [], icon }) => (
        <li key={key} class={icon === undefined ? undefined : 'with-icon'}>
          {icon}
          <span class="figure-label">{label}</span>
          {value !== undefined && <span class="figure-value">{value}</span>}
          {notes.map((note) => (
            <span key={note} class="figure-note">
              {note}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

const PART_NAMES: Record<PartKey, MessageKey> = {
  filter: 'part.filter',
  main_brush: 'part.main_brush',
  side_brush: 'part.side_brush',
  sensor: 'part.sensor',
  dock_brush: 'part.dock_brush',
  strainer: 'part.strainer',
};

/** How to clean each part; of three the words that their warnings have too. */
export const PART_HINTS: Record<PartKey, MessageKey> = {
  filter: 'part.hint_filter',
  main_brush: 'advice.main_brush',
  side_brush: 'advice.side_brush',
  sensor: 'advice.sensors',
  dock_brush: 'part.hint_dock_brush',
  strainer: 'part.hint_strainer',
};

const PART_ICONS: Record<PartKey, IconName> = {
  filter: 'filter',
  main_brush: 'mainBrush',
  side_brush: 'sideBrush',
  sensor: 'sensor',
  dock_brush: 'dockBrush',
  strainer: 'strainer',
};

/** The name and the icon of a part. `tray`: the dock has a cleaning tray, which is what counts as its strainer then. */
export const partLook = (key: PartKey, tray: boolean): { name: MessageKey; icon: IconName } =>
  tray && key === 'strainer' ? { name: 'part.tray', icon: 'tray' } : { name: PART_NAMES[key], icon: PART_ICONS[key] };

/** What a due part asks for: the sensors and the strainer (or tray) are cleaned, the others replaced, whose counter tells their wear. */
export const isCleaned = (part: PartKey) => part === 'sensor' || part === 'strainer';

/**
 * What a row of a part (the class `part`, with `due` or `soon`) holds: its icon, its name with
 * a line of detail and that it is due soon below, the share left (or that it is due) on the right,
 * then the bar, which it has only with a share.
 */
export function PartLine({
  icon,
  name,
  detail,
  soon,
  due,
  share,
  left,
  children,
}: {
  icon: IconName;
  name: string;
  /** The hours left or used. */
  detail: string | null;
  /** The words of a part with little left. */
  soon: string | null;
  due: boolean;
  /** The words at the right: the share left, what a due part asks for, or that nothing is known. */
  share: string;
  /** The share left, from 0 to 1; null when it is not known. */
  left: number | null;
  /** What stands between the share and the bar, as a chevron. */
  children?: ComponentChildren;
}) {
  return (
    <>
      <Icon name={icon} size={20} />
      <span class="part-text">
        <span class="part-name">{name}</span>
        {detail !== null && <span class="part-used">{detail}</span>}
        {soon !== null && <span class="part-soon">{soon}</span>}
      </span>
      <span class={due ? 'part-left replace' : left === null ? 'part-left unknown' : 'part-left'}>{share}</span>
      {children}
      {left !== null && <span class="part-bar" aria-hidden="true" style={{ '--left': String(left) }} />}
    </>
  );
}

/**
 * A row of a list of parts (ui/part-list.tsx) with its `PartLine`: a button with a chevron that opens and
 * closes what stands under it (`children`), or plain text where nothing `opens`.
 */
export function PartItem({
  look,
  opens = true,
  expanded = false,
  waiting = false,
  disabled = false,
  buttonRef,
  onToggle,
  children,
  ...line
}: Omit<Parameters<typeof PartLine>[0], 'children'> & {
  /** The class `part`, with `due` or `soon`. */
  look: string;
  opens?: boolean;
  /** Whether what stands under the row is open. */
  expanded?: boolean;
  /** The row waits for its new value: a ring in the place of the chevron, so that nothing moves. */
  waiting?: boolean;
  /** A tap does nothing now. */
  disabled?: boolean;
  buttonRef?: (element: HTMLElement | null) => void;
  onToggle: () => void;
  children?: ComponentChildren;
}) {
  return (
    <li>
      {opens ? (
        <button
          ref={buttonRef}
          type="button"
          class={look}
          aria-expanded={expanded}
          aria-disabled={disabled || undefined}
          aria-busy={waiting || undefined}
          onClick={() => !disabled && onToggle()}
        >
          <PartLine {...line}>{waiting ? <Spinner size={20} /> : <Icon name={expanded ? 'collapse' : 'next'} size={20} />}</PartLine>
        </button>
      ) : (
        <div ref={buttonRef} class={look}>
          <PartLine {...line} />
        </div>
      )}
      {children}
    </li>
  );
}

/**
 * A part as the maintenance screen of the Roborock app shows it (`PartLine`): the hours left of its
 * life (the hours used, once it is due) and the share left. Without a share it says "no data" there;
 * in a unit that is not one of a time, Home Assistant's words of the time left stand below its name.
 * The row opens what stands under it (`PartItem`).
 */
export function PartRow({
  part,
  t,
  language,
  tray = false,
  ...row
}: Omit<Parameters<typeof PartItem>[0], 'look' | Exclude<keyof Parameters<typeof PartLine>[0], 'children'>> & {
  part: Part;
  t: Translate;
  language: string;
  /** The dock has a cleaning tray (`partLook`). */
  tray?: boolean;
}) {
  const cleaned = isCleaned(part.key);
  const { name, icon } = partLook(part.key, tray);
  // Rounded up as the share is, to six places first (a duration in days is not exact).
  const hoursLeft = (used: number) => Math.min(part.life, Math.ceil(Number((part.hoursLeft ?? part.life - used).toFixed(6))));
  const share = part.overdue
    ? t(cleaned ? 'part.clean' : 'part.replace')
    : part.percent === null
      ? t('statistics.no_data')
      : formatPercent(part.percent);
  const detail =
    part.used !== null
      ? part.overdue
        ? t('part.used_of', { used: formatWhole(part.used, language), life: formatWhole(part.life, language) })
        : t('part.left_of', { left: formatWhole(hoursLeft(part.used), language), life: formatWhole(part.life, language) })
      : part.text !== null
        ? t('tiles.left', { value: part.text })
        : null;
  const look = part.overdue ? 'part due' : part.soon ? 'part soon' : 'part';
  return (
    <PartItem
      look={look}
      icon={icon}
      name={t(name)}
      detail={detail}
      soon={part.soon ? t(cleaned ? 'part.clean_soon' : 'part.replace_soon') : null}
      due={part.overdue}
      share={share}
      left={part.left}
      {...row}
    />
  );
}

/**
 * A clean of a list: when it began, how much it did and how it started, and how
 * it ended as a labelled icon. With `onOpen` it is a button; without, a plain
 * row. It keeps `data-record`, `aria-current` and the full label, on which the
 * focus that returns to it and the list that keeps its place depend.
 */
export function RecordRow({
  record,
  when,
  title,
  source,
  state,
  current = false,
  onOpen,
  t,
  class: extra,
  chevron = false,
}: {
  record: RecordSummary;
  /** When it began: the time, with its day where the list does not give one. */
  when: string;
  /** What it did: the area in the time, or the kind of a patrol. */
  title: string;
  /** How it started, of a patrol after its time. */
  source: string;
  state: 'completed' | 'interrupted';
  current?: boolean;
  onOpen?: () => void;
  t: Translate;
  /** What the row is, for the stylesheet. */
  class?: string;
  /**
   * A chevron after the result, that the row opens a page of its own: the list
   * of History, which shows it only where the clean replaces the list (a phone).
   */
  chevron?: boolean;
}) {
  const result = resultWord(state, record.patrol, t);
  const classes = ['record', extra].filter(Boolean).join(' ');
  const content = (
    <>
      <time dateTime={record.begin ?? undefined}>{when}</time>
      <span class="record-text">
        <span class="record-line">{title}</span>
        <span class="record-line secondary">{source}</span>
      </span>
      <span class={`record-state ${state}`}>
        <Icon name={state === 'completed' ? 'completed' : 'warning'} label={result} />
      </span>
      {chevron && (
        <span class="record-chevron" aria-hidden="true">
          <Icon name="next" size={20} />
        </span>
      )}
    </>
  );
  return onOpen === undefined ? (
    <div class={classes} data-record={record.record_id}>
      {content}
    </div>
  ) : (
    <button
      type="button"
      class={classes}
      data-record={record.record_id}
      aria-current={current ? 'true' : undefined}
      // The icon says the result too; the label names it with the rest.
      aria-label={t('history.row', { time: when, clean: title, start: source, result })}
      onClick={onOpen}
    >
      {content}
    </button>
  );
}

/**
 * Items grouped by the local day of each (`byDay`), newest first: the cleans of
 * History and the photos of Photos. Each day is a group named by its quiet
 * label (not a heading), so that a screen reader names the day as it enters its
 * items, and holds them in a list. The caller gives the surface around it (a
 * section in History, the zone in Photos) and what each item shows.
 */
export function DayGroups<T>({
  items,
  timeOf,
  label,
  itemKey,
  children,
}: {
  /** In the order to show, newest first. */
  items: readonly T[];
  /** When the item was seen or began (ISO text or Unix seconds), null for none. */
  timeOf(item: T): string | number | null;
  /** The label of a day, from its first item. */
  label(first: T): string;
  itemKey(item: T): string | number;
  /** What an item shows inside its row of the list. */
  children(item: T): ComponentChildren;
}) {
  // The ids of the labels, apart from those of another card on the page.
  const ids = useId();
  return (
    <>
      {byDay(items, timeOf).map((day) => (
        <div class="day" key={day.id} role="group" aria-labelledby={`${ids}-${day.id}`}>
          <span class="day-label" id={`${ids}-${day.id}`}>
            {label(day.items[0])}
          </span>
          <ul>
            {day.items.map((item) => (
              <li key={itemKey(item)}>{children(item)}</li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/**
 * A round button of only an icon, 40px, without a border: Close and Back of the
 * photo viewer, and its Previous and Next, which are 48px over the picture (44px
 * on a phone). Named by its label; the icon is decoration. `disabled` keeps it focusable (`aria-disabled`, so that the focus
 * never falls to the page at the end of a list) and a press does nothing.
 * `pending` does the same with a ring in the place of the icon, while what it sent
 * is on its way. `title` adds a tooltip (the header's Find the vacuum).
 */
export function IconButton({
  icon,
  label,
  onClick,
  disabled,
  pending,
  title,
  size = 20,
  class: extra,
  autofocus,
  buttonRef,
}: {
  icon: IconName;
  label: string;
  onClick(): void;
  disabled?: boolean;
  pending?: boolean;
  title?: string;
  size?: number;
  class?: string;
  autofocus?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      class={['icon-button', extra].filter(Boolean).join(' ')}
      aria-label={label}
      title={title}
      aria-disabled={disabled || pending ? 'true' : undefined}
      aria-busy={pending ? 'true' : undefined}
      autofocus={autofocus}
      onClick={() => {
        if (!disabled && !pending) {
          onClick();
        }
      }}
    >
      {pending ? <Spinner size={size} /> : <Icon name={icon} size={size} />}
    </button>
  );
}
