// The head of a card: the name of the vacuum, its state in a pill, what stands at
// the right end (the battery) and, under them, a line where there is one to say.
import type { ComponentChildren, ComponentProps } from 'preact';
import { Chip } from './blocks';

/** The state of the vacuum in the head; its whole text is the title too, as a phone may cut it. */
export function StatePill({ text, tone, dot = true }: { text: string } & Pick<ComponentProps<typeof Chip>, 'tone' | 'dot'>) {
  return (
    <Chip class="state-pill" tone={tone} dot={dot} title={text}>
      <span class="pill-text">{text}</span>
    </Chip>
  );
}

export function Header({
  name,
  pill,
  end,
  below,
}: {
  name: string;
  /** The state, a `StatePill`. */
  pill: ComponentChildren;
  /** What stands at the right end; its box is left out without it. */
  end?: ComponentChildren;
  /** What comes after all these, on a small line of its own across the card; left out without it. */
  below?: ComponentChildren;
}) {
  return (
    <header>
      <div class="name">{name}</div>
      {pill}
      {end && <div class="header-end">{end}</div>}
      {below && <div class="header-below">{below}</div>}
    </header>
  );
}
