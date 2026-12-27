// The layer "No-go zones and walls" of the map of "Now": the no-go zones, the no-mop zones
// and the walls that the user drew in the Roborock app, and their legend under the map.
// Shown only: nothing here can be changed or sent, and a tap goes through to the map. The
// shape says the same as the colour: a full line and the no-entry sign, a dashed line and a
// crossed drop, a thick line with a bar at each end. Never hatched, which means "no data".
// On the map that the card draws also where a carpet is not treated as one: a dotted line
// and a crossed rug, and the thresholds: a ladder in its doorway. The live payload does not have
// those, so over a picture nothing is said of them.
import type { DrawingLimits, MapLimits } from '../data/types';
import type { Translate } from '../i18n';
import { ICONS } from './icons';
import { MapLegend, SIGN } from './map-legend';
import type { Area, OverlayPlace } from './map-picture';

type LimitKind = keyof MapLimits;
/** The kinds on the map: with those that only the drawing of the map tells. */
export type DrawnLimits = MapLimits & Partial<Pick<DrawingLimits, 'thresholds' | 'no_carpet'>>;

const KINDS: readonly LimitKind[] = ['no_go', 'no_mop', 'walls'];
/** The harmless one lies under the others. */
const DRAWN_KINDS = ['no_carpet', ...KINDS] as const;
/** Those of the legend, in its order. */
const LEGEND = [...KINDS, 'no_carpet', 'thresholds'] as const;
/** The least width of a zone that has a sign, in pixels of the screen. */
export const SIGN_FROM = 24;
/** How far the bar at an end of a wall reaches to each side, in pixels. */
const BAR = 6;
/** The lines, in pixels: the dark edge under each, for light and dark rooms, and the line. */
const ZONE_LINE = { edge: 5, line: 2.5 };
const WALL_LINE = { edge: 7, line: 4 };
const DASHES = { no_mop: [6, 5], no_carpet: [0, 5] };
/** A threshold, in pixels: how high it is at least, how far its rungs are apart, and its lines. */
const SILL = { high: 10, step: 7, edge: 1.5, rung: 1.6 };

const isDrawnOnly = (kind: (typeof LEGEND)[number]): kind is 'no_carpet' | 'thresholds' => kind === 'no_carpet' || kind === 'thresholds';

/** Whether there is anything to say of a kind: some of it, or that it is not known while another of `KINDS` is, which is not said of what only a drawing tells. */
const isTold = (limits: DrawnLimits, kind: (typeof LEGEND)[number]) =>
  !!limits[kind]?.length || (!isDrawnOnly(kind) && !limits[kind] && KINDS.some((one) => limits[one]));

/** Whether the map has any zone or wall, or some kind of them is not known while another is; on a drawing also a threshold or a zone without carpets. */
export const hasLimits = <L extends DrawnLimits>(limits: L | null | undefined): limits is L =>
  !!limits && LEGEND.some((kind) => isTold(limits, kind));

/** The kinds in the log. */
const LOGGED: Record<LimitKind, string> = { no_go: 'no-go', no_mop: 'no-mop', walls: 'walls' };

/** What is known of them, for the log: counts only. */
export const limitsSaid = (limits: DrawnLimits | null | undefined): string =>
  limits
    ? [
        ...KINDS.map((kind) => (limits[kind] ? `${limits[kind].length} ${LOGGED[kind]}` : `${LOGGED[kind]} not known`)),
        ...(limits.thresholds ? [`${limits.thresholds.length} thresholds`] : []),
        ...(limits.no_carpet ? [`${limits.no_carpet.length} no-carpet`] : []),
      ].join(', ')
    : 'not known';

/** The sign of a kind in a box of 16 by 16, on the map and in the legend; the legend shows a wall by a short one. */
function Sign({ kind }: { kind: (typeof LEGEND)[number] }) {
  if (kind === 'thresholds') {
    return <Sill corners={[[1, 3], [15, 3], [15, 13], [1, 13]]} px={1} />;
  }
  if (kind === 'walls') {
    const wall = 'M2 8H14M2 4V12M14 4V12';
    return (
      <g class="limit walls">
        <path class="limit-edge" d={wall} stroke-width="5" />
        <path class="limit-line" d={wall} stroke-width="3" />
      </g>
    );
  }
  return (
    <>
      <circle class={`limit-disc ${kind}`} cx="8" cy="8" r="7.25" stroke-width="1.5" />
      {kind === 'no_go' ? (
        <path class="limit-mark" d="M4.5 6.75H11.5V9.25H4.5Z" />
      ) : (
        <path class="limit-mark" transform="translate(1.7 1.7) scale(.525)" d={kind === 'no_mop' ? ICONS.noMop : ICONS.carpets} />
      )}
      {/* The stroke through the rug, and a gap around it in the colour of the disc. */}
      {kind === 'no_carpet' && ['gap', 'line'].map((part) => <path key={part} class={`limit-cross ${part}`} d="M3.5 3.5L12.5 12.5" />)}
    </>
  );
}

type Corner = readonly [number, number];

/** A number of a path: to a hundredth of a pixel of the picture. */
const short = (value: number) => Math.round(value * 100) / 100;
const at = ([x, y]: Corner) => `${short(x)} ${short(y)}`;

/** A zone by its corners. */
const outline = (corners: readonly Corner[]) => `M${corners.map(at).join('L')}Z`;

/** A wall from end to end with a bar across each of them, which reaches `reach` to both sides. */
function wallLine([from, to]: readonly Corner[], reach: number): string {
  const [across, down] = [to[0] - from[0], to[1] - from[1]];
  const long = Math.hypot(across, down) || 1;
  const [x, y] = [(-down / long) * reach, (across / long) * reach];
  const bar = ([endX, endY]: Corner) => `M${at([endX - x, endY - y])}L${at([endX + x, endY + y])}`;
  return `M${at(from)}L${at(to)}${bar(from)}${bar(to)}`;
}

/** Where a threshold lies: its middle, its two sides, the long one first, and the turn of that one. */
function sillOf(corners: readonly Corner[]): { middle: Corner; long: number; high: number; turn: number } {
  const [[ax, ay], [bx, by], [cx, cy]] = corners;
  const [one, other] = [
    [bx - ax, by - ay],
    [cx - bx, cy - by],
  ].map(([across, down]) => ({ side: Math.hypot(across, down), turn: (Math.atan2(down, across) * 180) / Math.PI }));
  const [long, short_] = one.side >= other.side ? [one, other] : [other, one];
  return { middle: middleOf(corners), long: long.side, high: short_.side, turn: long.turn };
}

/** A threshold as a ladder along its doorway. `px` is a pixel of the screen, in pixels of the picture. */
function Sill({ corners, px }: { corners: readonly Corner[]; px: number }) {
  const { middle, long, high, turn } = sillOf(corners);
  const tall = Math.max(SILL.high * px, high);
  const rungs = Math.max(2, Math.floor(long / (SILL.step * px)));
  const step = long / rungs;
  return (
    <g class="limit thresholds" transform={`translate(${at(middle)}) rotate(${short(turn)})`}>
      <rect class="limit-sill" x={short(-long / 2)} y={short(-tall / 2)} width={short(long)} height={short(tall)} rx={short(2 * px)} stroke-width={SILL.edge * px} />
      <path
        class="limit-rungs"
        d={Array.from({ length: rungs }, (_, index) => `M${at([-long / 2 + (index + 0.5) * step, -0.3 * tall])}v${short(0.6 * tall)}`).join('')}
        stroke-width={SILL.rung * px}
      />
    </g>
  );
}

/** The length of the shortest side: how wide a zone is, also a turned one. */
export const narrowest = (corners: readonly Corner[]) =>
  Math.min(
    ...corners.map(([x, y], index) => {
      const [nextX, nextY] = corners[(index + 1) % corners.length];
      return Math.hypot(nextX - x, nextY - y);
    }),
  );

const middleOf = (corners: readonly Corner[]): Corner =>
  [0, 1].map((axis) => corners.reduce((sum, corner) => sum + corner[axis], 0) / corners.length) as [number, number];

/** The part of a zone that lies in a box, by its corners; none where it lies beside it. */
const partIn = (corners: readonly Corner[], { x0, y0, x1, y1 }: Area): readonly Corner[] =>
  ([[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]] as const).reduce<readonly Corner[]>((part, [axis, edge, side]) => {
    const inside = (corner: Corner) => (corner[axis] - edge) * side >= 0;
    // Along each side of what is left: where it crosses the edge, and its end when that is inside.
    return part.flatMap((to, index) => {
      const from = part.at(index - 1)!;
      const share = (edge - from[axis]) / (to[axis] - from[axis]);
      const crossing: Corner = [from[0] + share * (to[0] - from[0]), from[1] + share * (to[1] - from[1])];
      return [...(inside(from) === inside(to) ? [] : [crossing]), ...(inside(to) ? [to] : [])];
    });
  }, corners);

/**
 * Where the sign of a zone stands: in its middle, or, where the view of the whole map (`view`) cuts a
 * sign there, in the middle of the part in that view. It stays there at any zoom, so that it
 * does not wander over the zone. In a part too small for a sign (`half` of it) it would be cut too.
 */
export function signAt(corners: readonly Corner[], view: Area, half: number): Corner {
  const middle = middleOf(corners);
  const fits = ([x, y]: Corner) => x - half >= view.x0 && x + half <= view.x1 && y - half >= view.y0 && y + half <= view.y1;
  if (fits(middle)) {
    return middle;
  }
  const part = partIn(corners, view);
  const seen = part.length > 0 ? middleOf(part) : middle;
  return fits(seen) ? seen : middle;
}

/**
 * The zones and the walls over the picture, whole also where they reach past it: the drawing has
 * the box of the view (`place.view`), which alone cuts them off, so it makes nothing larger. Lines and
 * signs are as large at every size and zoom of the map; a zone narrower than 24 px has no
 * sign. The legend says to a screen reader what is there.
 */
export function LimitsLayer({ limits, place }: { limits: DrawnLimits; place: OverlayPlace }) {
  const { width, height } = place.natural;
  /** A pixel of the screen, in pixels of the picture. */
  const px = width / ((place.shown ?? place.natural).width * place.scale);
  const { x0, y0, x1, y1 } = place.view;
  const { wholeView } = place;
  const whole: Area = { x0: wholeView.x0 * width, y0: wholeView.y0 * height, x1: wholeView.x1 * width, y1: wholeView.y1 * height };
  return (
    <svg
      class="map-limits"
      style={{ '--x': String(x0), '--y': String(y0), '--w': String(x1 - x0), '--h': String(y1 - y0) }}
      viewBox={[x0 * width, y0 * height, (x1 - x0) * width, (y1 - y0) * height].map(short).join(' ')}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {(limits.thresholds ?? []).map((shape, index) => (
        <Sill key={`threshold ${index}`} corners={shape.map(([x, y]): Corner => [x * width, y * height])} px={px} />
      ))}
      {DRAWN_KINDS.flatMap((kind) =>
        (limits[kind] ?? []).map((shape, index) => {
          const corners = shape.map(([x, y]): Corner => [x * width, y * height]);
          const wall = kind === 'walls';
          const path = wall ? wallLine(corners, BAR * px) : outline(corners);
          const lines = wall ? WALL_LINE : ZONE_LINE;
          const [signX, signY] = signAt(corners, whole, (SIGN / 2) * px * place.scale);
          return (
            <g key={`${kind} ${index}`} class={`limit ${kind}`}>
              <path class="limit-edge" d={path} stroke-width={lines.edge * px} />
              <path
                class="limit-line"
                d={path}
                stroke-width={lines.line * px}
                stroke-dasharray={kind === 'no_mop' || kind === 'no_carpet' ? DASHES[kind].map((part) => part * px).join(' ') : undefined}
              />
              {!wall && narrowest(corners) >= SIGN_FROM * px - 1e-6 && (
                <g class="limit-sign" transform={`translate(${at([signX - (SIGN / 2) * px, signY - (SIGN / 2) * px])}) scale(${px})`}>
                  <Sign kind={kind} />
                </g>
              )}
            </g>
          );
        }),
      )}
    </svg>
  );
}

/** Under the map: how many there are of each kind that the map has, which kind is not known while another is, and where they are from. */
export function LimitsLegend({ limits, t }: { limits: DrawnLimits; t: Translate }) {
  return (
    <MapLegend
      label={t('map.layer_limits')}
      rows={LEGEND.filter((kind) => isTold(limits, kind)).map((kind) => ({
        key: kind,
        box: SIGN,
        sign: <Sign kind={kind} />,
        text: t(`limits.${kind}`, { count: limits[kind]?.length ?? t('statistics.no_data') }),
      }))}
      note={t('limits.note')}
    />
  );
}
