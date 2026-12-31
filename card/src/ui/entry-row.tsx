// One entry of a list of History that opens it: a clean or a patrol of a robot, a clean of
// a wet-dry vacuum. (The row of a schedule, with a switch beside it, is that of setting-list.tsx.)
import type { ComponentChildren } from 'preact';
import { Icon } from './icon';

/**
 * When it began, two lines of what it was, and what stands at the end of the row. With
 * `onOpen` it is a button; without, a plain row. It keeps `data-record`, `aria-current`
 * and the full label, on which the focus that returns to it and the list that keeps its
 * place (`useListPlace`) depend.
 */
export function EntryRow({
  id,
  at,
  when,
  title,
  source,
  state,
  label,
  current = false,
  onOpen,
  class: extra,
  chevron = false,
}: {
  /** What tells it from the others of the list. */
  id: string | number;
  /** When it began, as the ISO time of the `<time>`. */
  at: string | null;
  /** The same in words: the time, with its day where the list does not give one. */
  when: string;
  title: ComponentChildren;
  /** The lines under the title. */
  source: ComponentChildren;
  /** What stands at the end of the row, such as how it ended. */
  state?: ComponentChildren;
  /** All of the row in words, as icons say a part of it. */
  label: string;
  current?: boolean;
  onOpen?: () => void;
  /** What the row is, for the stylesheet. */
  class?: string;
  /**
   * A chevron at the end, that the row opens a page of its own; the stylesheet
   * shows it only where the entry replaces the list (a phone).
   */
  chevron?: boolean;
}) {
  const classes = ['record', extra].filter(Boolean).join(' ');
  const content = (
    <>
      <time dateTime={at ?? undefined}>{when}</time>
      <span class="record-text">
        <span class="record-line">{title}</span>
        <span class="record-line secondary">{source}</span>
      </span>
      {state}
      {chevron && (
        <span class="record-chevron" aria-hidden="true">
          <Icon name="next" size={20} />
        </span>
      )}
    </>
  );
  return onOpen === undefined ? (
    <div class={classes} data-record={id}>
      {content}
    </div>
  ) : (
    <button
      type="button"
      class={classes}
      data-record={id}
      aria-current={current ? 'true' : undefined}
      aria-label={label}
      onClick={onOpen}
    >
      {content}
    </button>
  );
}
