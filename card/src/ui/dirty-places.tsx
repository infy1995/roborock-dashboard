// The dirty places on the map that the card draws, of Now and of a past clean: a soft area each,
// inside the drawing (`MapFloor`), and an icon in its middle, a layer over it as the pins are, as
// large on the screen at every zoom: dots for dry dirt, a drop for wet. Their legend stands under
// the map and tells a screen reader of them. None of them takes a tap.
import type { DirtyPlace } from '../data/types';
import type { Translate } from '../i18n';
import type { DirtySpot } from '../map/extras';
import type { MapModel } from '../map/model';
import { iconArea, touch } from './furniture';
import { ICONS } from './icons';
import { MapLegend } from './map-legend';
import { spotStyle, type Area, type OverlayPlace } from './map-picture';

type DirtyKind = DirtyPlace['kind'];
const KINDS: readonly DirtyKind[] = ['dry', 'wet'];
const GLYPHS: Record<DirtyKind, string> = { dry: ICONS.dryDirt, wet: ICONS.wetDirt };

/** The size of an icon as a part of the width of a pin: 22 px beside the narrowest. */
const OF_PIN = 22 / 32;
export const dirtySize = (pin: number): number => pin * OF_PIN;

const countOf = (spots: readonly DirtySpot[], kind: DirtyKind) => spots.filter((spot) => spot.kind === kind).length;

/** What is known of them, for the log: counts only. */
export const dirtySaid = (model: MapModel | null): string =>
  model?.drawing.payload.dirty ? KINDS.map((kind) => `${countOf(model.dirty, kind)} ${kind}`).join(', ') : 'not known';

/** The areas, for the inside of the drawing. */
export const DirtyAreas = ({ spots }: { spots: readonly DirtySpot[] }) => (
  <>
    {spots.map(({ kind, path }, index) => (
      <path key={index} class="map-dirty" data-kind={kind} d={path} />
    ))}
  </>
);

/** The mark of a kind in a box of 24 by 24: its glyph on a disc with a white ring. */
const Mark = ({ kind }: { kind: DirtyKind }) => (
  <>
    <circle class="dirty-disc" cx="12" cy="12" r="11" />
    <path class="dirty-glyph" transform="translate(4.6 4.6) scale(.617)" d={GLYPHS[kind]} />
  </>
);

/**
 * The places whose icon stands, also on an area smaller than it, and what each icon takes, in
 * fractions of the map. Of icons that would lie on each other only the first, until the map is
 * enlarged; which these are goes by the settled zoom. None before the map is measured.
 */
export function dirtyIcons({ drawing: { payload }, dirty }: MapModel, { shown, scale, settled }: OverlayPlace, pin: number): { spot: DirtySpot; area: Area }[] {
  if (!shown) {
    return [];
  }
  const size = dirtySize(pin);
  const areaAt = (spot: DirtySpot, zoom: number): Area => {
    const [width, height] = [shown.width * zoom, shown.height * zoom];
    const { x0, y0, x1, y1 } = iconArea(payload, spot, width, height, size);
    return { x0: x0 / width, y0: y0 / height, x1: x1 / width, y1: y1 / height };
  };
  const taken: Area[] = [];
  return dirty
    .filter((spot) => {
      const area = areaAt(spot, settled);
      const isFree = !taken.some((other) => touch(area, other));
      if (isFree) {
        taken.push(area);
      }
      return isFree;
    })
    .map((spot) => ({ spot, area: areaAt(spot, scale) }));
}

/** The icons over the map. */
export function DirtyIcons({ model, place, pin }: { model: MapModel; place: OverlayPlace; pin: number }) {
  const { width, height } = model.drawing.payload;
  const size = dirtySize(pin);
  return (
    <>
      {dirtyIcons(model, place, pin).map(({ spot: { kind, x, y } }, index) => (
        <svg key={index} class="map-spot map-dirty-icon" data-kind={kind} style={spotStyle(x / width, y / height)} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
          <Mark kind={kind} />
        </svg>
      ))}
    </>
  );
}

/** Under the map: how many there are of each kind; nothing without any. */
export function DirtyLegend({ spots, t }: { spots: readonly DirtySpot[]; t: Translate }) {
  const rows = KINDS.map((kind) => ({ kind, count: countOf(spots, kind) })).filter(({ count }) => count > 0);
  return rows.length === 0 ? null : (
    <MapLegend
      label={t('map.layer_dirty')}
      rows={rows.map(({ kind, count }) => ({ key: kind, box: 24, sign: <Mark kind={kind} />, text: t(`dirty.${kind}`, { count }) }))}
    />
  );
}
