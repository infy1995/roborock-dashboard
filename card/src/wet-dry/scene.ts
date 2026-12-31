// What the card of a wet-dry vacuum shows in each of its states: the drawing, the main
// section and which of the others. While the state is not that of now nothing says where
// the vacuum is or what it does, and what it was set to stays as remembered; only a clean
// that the vacuum sleeps in a pause of goes on.
import type { WetDryState } from '../data/wet-dry';

export interface Drawn {
  /** What the vacuum stands on; null where nobody knows. */
  ground: 'dock' | 'floor' | null;
  /** The brush works. */
  brush: boolean;
  /** Air dries it. */
  air: boolean;
  /** The state is not that of now: all grey. */
  away: boolean;
}

export interface Scene {
  drawn: Drawn;
  /** The dock with its program, the clean that goes on, or none of them. */
  main: 'dock' | 'clean' | null;
  /** The mode of cleaning, which the clean that goes on tells itself. */
  mode: boolean;
  /** The last clean; not beside one that goes on. */
  last: boolean;
}

/** Whether the state is not that of now: from a gap, or a start, until the vacuum tells one. */
export const isAway = ({ fresh, phase }: Pick<WetDryState, 'fresh' | 'phase'>): boolean => !fresh || phase === null;

/** Whether a clean goes on and is paused now, so that its suction and water may be changed. */
export const isPaused = (state: Pick<WetDryState, 'fresh' | 'phase' | 'session'>): boolean =>
  !isAway(state) && state.phase === 'off_dock' && state.session?.kind === 'clean';

const drawn = (ground: Drawn['ground'], brush = false, air = false): Drawn => ({ ground, brush, air, away: false });

/**
 * Whether the vacuum sleeps in a pause of its clean, or is awake again and has not told its
 * state yet: that clean stays open. Any other break leaves no clean open.
 */
const isAsleep = ({ session }: Pick<WetDryState, 'session'>): boolean =>
  session?.kind === 'clean' && session.pauses.at(-1)?.end === null;

export function sceneOf(state: Pick<WetDryState, 'fresh' | 'phase' | 'session'>): Scene {
  const { phase, session } = state;
  if (isAway(state)) {
    const asleep = isAsleep(state);
    return { drawn: { ...drawn(null), away: true }, main: asleep ? 'clean' : 'dock', mode: !asleep, last: !asleep };
  }
  const cleans = session?.kind === 'clean';
  switch (phase) {
    case 'docked':
      return { drawn: drawn('dock'), main: 'dock', mode: true, last: true };
    case 'cleaning':
    case 'off_dock':
      return { drawn: drawn('floor', phase === 'cleaning'), main: cleans ? 'clean' : null, mode: !cleans, last: !cleans };
    case 'self_cleaning':
    case 'self_clean_paused':
      return { drawn: drawn('dock', phase === 'self_cleaning'), main: 'dock', mode: false, last: true };
    case 'drying':
      return { drawn: drawn('dock', true, true), main: 'dock', mode: false, last: true };
    case 'scheduled':
      return { drawn: drawn(null), main: 'dock', mode: true, last: true };
    default:
      return { drawn: drawn(null), main: null, mode: false, last: true };
  }
}
