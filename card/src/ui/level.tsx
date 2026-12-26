// A small indicator of how much: an icon and a few bars, as many filled as the level.
// Beside each other in a list the levels can be compared (the rooms of a suggestion,
// ui/room-advice.tsx). The bars alone say nothing to assistive technology: `name` does.
import { Icon } from './icon';
import type { IconName } from './icons';

export function Level({ icon, level, of, changed = false, name }: {
  icon: IconName;
  /** How many bars are filled, from the left. */
  level: number;
  of: number;
  /** Drawn in the primary ink: it is not what there is now. The name has to say it too. */
  changed?: boolean;
  /** What it is and its value in words. */
  name: string;
}) {
  return (
    <span class={`level${changed ? ' changed' : ''}`} role="img" aria-label={name}>
      <Icon name={icon} size={16} />
      <span class="level-bars">
        {Array.from({ length: of }, (_, index) => (
          <span key={index} class={index < level ? 'on' : ''} />
        ))}
      </span>
    </span>
  );
}
