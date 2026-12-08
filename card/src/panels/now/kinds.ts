// How an obstacle on the map looks: a glyph of Material Design Icons for its kind
// and a colour for its group of kinds. Only the paths imported here reach the
// bundle.
import {
  mdiAlert,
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
  mdiTableChair,
  mdiTshirtCrew,
} from '@mdi/js';

/**
 * The glyph of each type of obstacle the card has a name for. Wire and cords,
 * the two bags, the two fabrics, and an unknown and a plain obstacle share one.
 */
export const GLYPHS: Readonly<Record<string, string>> = {
  pet: mdiPaw,
  pet_waste: mdiEmoticonPoop,
  wire: mdiPowerPlug,
  cords: mdiPowerPlug,
  power_strip: mdiPowerSocketEu,
  shoe: mdiShoeSneaker,
  pedestal: mdiStairs,
  scale: mdiScaleBathroom,
  fabric: mdiTshirtCrew,
  curled_fabric: mdiTshirtCrew,
  dustpan: mdiBroom,
  crossbar_furniture: mdiTableChair,
  floor_mirror: mdiMirror,
  green_plant: mdiSprout,
  hanger: mdiHanger,
  plastic_bag: mdiShopping,
  carryout_bag: mdiShopping,
  card: mdiCardText,
  obstacle: mdiAlert,
  unknown: mdiAlert,
};

/**
 * The colours of the groups of kinds, the same in every theme: the pin is
 * white, and each has a contrast of at least 3:1 on white.
 */
export const COLOURS = {
  pet: '#e65100',
  waste: '#795548',
  cables: '#1976d2',
  textiles: '#8e24aa',
  plant: '#2e7d32',
  other: '#546e7a',
} as const;

const GROUPS: Readonly<Record<string, keyof typeof COLOURS>> = {
  pet: 'pet',
  pet_waste: 'waste',
  wire: 'cables',
  cords: 'cables',
  power_strip: 'cables',
  shoe: 'textiles',
  fabric: 'textiles',
  curled_fabric: 'textiles',
  green_plant: 'plant',
};

/** The glyph of a type; a type newer than the card's gets that of an obstacle. */
export const glyphOf = (type: string): string => GLYPHS[type] ?? mdiAlert;

/** The colour of a type. */
export const colourOf = (type: string): string => COLOURS[GROUPS[type] ?? 'other'];
