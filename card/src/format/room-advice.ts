// The words of the settings suggested for each room (ui/room-advice.tsx): why a room gets
// them, and what is told in words beside the indicators.
import { valueText } from '../data/settings';
import type { DraftRoom } from '../data/room-advice';
import type { AdviceReason, RoomValues } from '../data/types';
import { hasMessage, localeFor, type MessageKey, type Translate } from '../i18n';
import { isWaterLevel } from './labels';
import { capitalize } from './values';

/** The bars of a suction, of 4; 0 for a code that is no strength. */
const SUCTION_BARS: Readonly<Record<number, number>> = { 101: 1, 102: 2, 103: 3, 104: 4, 105: 1, 108: 4 };
/** Those of the named amounts of water, of 3, by their code less 200. */
const WATER_BARS: Readonly<Record<number, number>> = { 1: 1, 5: 1, 2: 2, 3: 3, 6: 3, 8: 3 };

const NO_WATER = 200;

export const suctionBars = (code: number): number => SUCTION_BARS[code] ?? 0;

/** The bars of an amount of water: the slider's 30 steps in thirds around its marks 5, 15 and 25. */
export function waterBars(code: number): number {
  const value = code - 200;
  return isWaterLevel(value) ? Math.min(3, Math.ceil((value - 20) / 10)) : (WATER_BARS[value] ?? 0);
}

/** The suction and the water that a reason decided: "Turbo and little water". */
function decided({ fan, water }: AdviceReason, t: Translate, language: string): string {
  const parts: string[] = [];
  if (fan !== undefined) {
    parts.push(valueText('fan', fan, t));
  }
  const key = `suggest.water_${water === undefined ? '' : waterBars(water)}`;
  if (hasMessage(key)) {
    parts.push(t(key));
  }
  return capitalize(new Intl.ListFormat(localeFor(language), { type: 'conjunction' }).format(parts));
}

type Named = 'fan' | 'water' | 'route' | 'passes';

/** The settings that a room has beside its passes, which the goal moves. */
const settingsOf = ({ water, route }: RoomValues): readonly Named[] =>
  water === NO_WATER ? ['fan'] : route === null ? ['fan', 'water'] : ['fan', 'water', 'route'];

/** Settings by name with why they are so: "Suction and water: as usual in this home". */
function named(keys: readonly Named[], why: MessageKey, t: Translate, language: string): string {
  const names = keys.map((key) => t(`settings.${key}`).toLocaleLowerCase(localeFor(language)));
  const settings = capitalize(new Intl.ListFormat(localeFor(language), { type: 'conjunction' }).format(names));
  return t('suggest.kind', { settings, why: t(why) });
}

/**
 * That the settings are the usual ones of the home. Where the past cleans told only some of
 * them, those are named; the passes only where they are all it told, as the goal moves them.
 */
function asUsual(reason: AdviceReason, values: RoomValues, t: Translate, language: string): string {
  const all = settingsOf(values);
  const known = all.filter((key) => reason[key] !== undefined);
  const told = known.length === 0 && reason.passes !== undefined ? (['passes'] as const) : known;
  if (told.length === 0 || known.length === all.length) {
    return t('suggest.as_usual');
  }
  return named(told, 'suggest.usual_these', t, language);
}

/** Why a room gets what is suggested; null for a reason this card does not know. */
export function reasonText(
  reason: AdviceReason,
  { kind, floor, values }: Pick<DraftRoom, 'kind' | 'floor' | 'values'>,
  t: Translate,
  language: string,
): string | null {
  switch (reason.code) {
    case 'kind': {
      const why = `suggest.kind_${kind}`;
      return hasMessage(why) ? t('suggest.kind', { settings: decided(reason, t, language), why: t(why) }) : null;
    }
    case 'floor':
      return t(floor === 'wood' ? 'suggest.floor_wood' : 'suggest.floor_unknown');
    case 'often':
      return t('suggest.often', { passes: reason.passes!, n: reason.days! });
    case 'dry':
      return t('suggest.dry');
    case 'own': {
      const held = ([...settingsOf(values), 'passes'] as const).filter((key) => reason[key] !== undefined);
      return held.length > 0 ? named(held, 'suggest.own', t, language) : null;
    }
    case 'usual':
      return asUsual(reason, values, t, language);
    case 'basic':
      return t('suggest.basic');
    default:
      return null;
  }
}

/** What stands under the name of a room: who decided, else the reasons, only the first one while it is closed. */
export function whyLines(room: DraftRoom, open: boolean, t: Translate, language: string): string[] {
  if (room.by !== 'advice') {
    return [t(room.by === 'user' ? 'suggest.by_user' : 'suggest.kept')];
  }
  // Where the room keeps each of its settings, nothing is left that could be a basic one.
  const own = room.reasons.find(({ code }) => code === 'own');
  const keepsAll = own !== undefined && settingsOf(room.values).every((key) => own[key] !== undefined);
  const reasons = room.reasons
    .filter(({ code }) => !(keepsAll && code === 'basic'))
    .flatMap((one) => reasonText(one, room, t, language) ?? []);
  return open ? reasons : reasons.slice(0, 1);
}

/** A setting that changes, with what it is now: "Mode: Vac & Mop (now Mop)". */
export function changeText(room: DraftRoom, key: 'mode' | 'fan' | 'water' | 'route' | 'passes', t: Translate, gentle: boolean): string {
  return t('suggest.was', {
    setting: t(`settings.${key}` satisfies MessageKey),
    value: valueText(key, room.values[key], t, gentle),
    was: valueText(key, room.now[key], t, gentle),
  });
}

/** What no indicator shows: that a room had no settings, and a change of its mode or its route. */
export const changeLines = (room: DraftRoom, t: Translate): string[] => [
  ...(!room.now.own && room.by !== 'kept' ? [t('suggest.unset')] : []),
  ...(['mode', 'route'] as const).filter((key) => room.differs.has(key)).map((key) => changeText(room, key, t, false)),
];
