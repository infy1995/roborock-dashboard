// What the start of a clean or of a room shows under its title: which cleaning
// mode to name and whether its settings follow. Only the decision is here;
// `labels.ts` words it. The rules follow the Roborock app where its code decides
// when a start is smart or custom; the wording is the card's own.
import type { TimelineEvent } from '../data/types';
import {
  field,
  flowOf,
  isCustom,
  isSmart,
  type ModeValues,
  type SettingsFlow,
} from './settings';

/** What the card shows under the start of a clean or a room; the texts are in labels.ts. */
export type StartView = {
  /** The cleaning mode named first, or null without one. */
  flow: SettingsFlow | null;
  /** Whether suction, mop, route and passes follow (false for a smart or custom mode). */
  settings: boolean;
};

/** What the start of a clean or a room shows, read from its own fields; null: nothing. `gentle` as in `flowOf`. */
export function startView({ type, values }: TimelineEvent, gentle = false): StartView | null {
  const mode: Partial<ModeValues> = {};
  for (const [key, name] of [
    ['3', 'suction'],
    ['4', 'water'],
    ['5', 'route'],
  ] as const) {
    const value = field(values, key);
    if (value !== undefined) mode[name] = value;
  }
  const empty = Object.keys(mode).length === 0;
  // Only a clean start reads vacuum then mop (field 8); a room start never does.
  const sequence = type === 'clean_start' && field(values, '8') === 1 ? 1 : 0;

  // With field 10 and no setting the app shows nothing under the start; seen in
  // the app's code only.
  if (field(values, '10') !== undefined && empty) return null;
  if (isSmart(mode)) return { flow: 'smart', settings: false };
  if (isCustom(mode)) return { flow: flowOf({ ...mode, sequence }), settings: false };
  // The robot reported no setting: the app would still name a mode, the card
  // names none, except vacuum then mop, which field 8 alone tells (the card's choice).
  if (empty) return { flow: sequence === 1 ? 'vac_then_mop' : null, settings: true };
  return { flow: flowOf({ ...mode, sequence }, gentle), settings: true };
}
