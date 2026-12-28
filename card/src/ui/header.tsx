// The head of a card: the name of the vacuum, its state in a pill, what stands at
// the right end (the battery) and, under them, a line where there is one to say.
import type { ComponentChildren } from 'preact';

export function Header({
  name,
  pill,
  end,
  below,
}: {
  name: string;
  /** The state, a `Chip` of the class `state-pill`. */
  pill: ComponentChildren;
  /** What stands at the right end; its box is left out without it. */
  end?: ComponentChildren;
  /** What comes after all these; the stylesheet gives it no place yet. */
  below?: ComponentChildren;
}) {
  return (
    <header>
      <div class="name">{name}</div>
      {pill}
      {end && <div class="header-end">{end}</div>}
      {below}
    </header>
  );
}
