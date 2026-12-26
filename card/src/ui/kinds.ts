// How an obstacle on the map looks: a glyph of Material Design Icons for its kind
// and a colour of its own for each glyph. Only the paths imported here reach the
// bundle.
import {
  mdiBroom,
  mdiCardText,
  mdiEmoticonPoop,
  mdiHanger,
  mdiMirror,
  mdiPaw,
  mdiPowerPlug,
  mdiPowerSocketEu,
  mdiScaleBathroom,
  mdiShoeSneaker,
  mdiShopping,
  mdiSprout,
  mdiStairs,
  mdiStool,
  mdiTrafficCone,
  mdiTshirtCrew,
} from '@mdi/js';

/** The colour of an obstacle of no other kind, and of a type newer than the card. */
export const OTHER = '#c92a2a';

/**
 * The glyph and colour of each type of obstacle the card has a name for. Wire
 * and cords, the two bags, the two fabrics, and an unknown and a plain obstacle
 * share both. The colours are the same in every theme; the white glyph and
 * outline have a contrast of at least 3:1 on each.
 */
const KINDS: Readonly<Record<string, readonly [glyph: string, colour: string]>> = {
  pet: [mdiPaw, '#e8590c'],
  pet_waste: [mdiEmoticonPoop, '#6d4c41'],
  wire: [mdiPowerPlug, '#1971c2'],
  cords: [mdiPowerPlug, '#1971c2'],
  power_strip: [mdiPowerSocketEu, '#3b5bdb'],
  shoe: [mdiShoeSneaker, '#9c36b5'],
  pedestal: [mdiStairs, '#495057'],
  scale: [mdiScaleBathroom, '#087f5b'],
  fabric: [mdiTshirtCrew, '#c2255c'],
  curled_fabric: [mdiTshirtCrew, '#c2255c'],
  dustpan: [mdiBroom, '#a61e4d'],
  // A table with a chair reads as letters at the size of a pin.
  crossbar_furniture: [mdiStool, '#8d6e00'],
  floor_mirror: [mdiMirror, '#1098ad'],
  green_plant: [mdiSprout, '#2b8a3e'],
  hanger: [mdiHanger, '#5f3dc4'],
  plastic_bag: [mdiShopping, '#0b7285'],
  carryout_bag: [mdiShopping, '#0b7285'],
  card: [mdiCardText, '#364fc7'],
  obstacle: [mdiTrafficCone, OTHER],
  unknown: [mdiTrafficCone, OTHER],
};

/** The glyph of each type the card has a name for. */
export const GLYPHS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(KINDS).map(([type, [glyph]]) => [type, glyph]),
);

/** The glyph of a type; a type newer than the card's gets that of an obstacle. */
export const glyphOf = (type: string): string => KINDS[type]?.[0] ?? mdiTrafficCone;

/** The colour of a type; a type newer than the card's gets that of an obstacle. */
export const colourOf = (type: string): string => KINDS[type]?.[1] ?? OTHER;
