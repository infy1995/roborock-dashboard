// The layer "No-go zones and walls" of the map of "Now": the no-go zones, the no-mop zones
// and the walls that the user drew in the Roborock app, and their legend under the map.
// Shown only: nothing here can be changed or sent, and a tap goes through to the map. The
// shape says the same as the colour: a full line and the no-entry sign, a dashed line and a
// crossed drop, a thick line with a bar at each end. Never hatched, which means "no data".
import type { MapLimits } from '../data/types';
import type { Translate } from '../i18n';
import { ICONS } from './icons';
import type { OverlayPlace } from './map-picture';
import { MapCut } from './room-choice';

type LimitKind = keyof MapLimits;

const KINDS: readonly LimitKind[] = ['no_go', 'no_mop', 'walls'];
/** The size of a sign, and the least width of a zone that has one, in pixels of the screen. */
const SIGN = 16;
const SIGN_FROM = 24;
/** How far the bar at an end of a wall reaches to each side, in pixels. */
const BAR = 6;
/** The lines, in pixels: the dark edge under each, for light and dark rooms, and the line. */
const ZONE_LINE = { edge: 5, line: 2.5 };
const WALL_LINE = { edge: 7, line: 4 };
const DASH = [6, 5];

/** Whether there is anything to say of a kind: some of it, or that it is not known. */
const isTold = (limits: MapLimits, kind: LimitKind) => limits[kind]?.length !== 0;

/** Whether the map has any zone or wall, or some kind of them is not known while another is. */
export const hasLimits = (limits: MapLimits | null | undefined): limits is MapLimits =>
  !!limits && KINDS.some((kind) => limits[kind]) && KINDS.some((kind) => isTold(limits, kind));

/** The kinds in the log. */
const LOGGED: Record<LimitKind, string> = { no_go: 'no-go', no_mop: 'no-mop', walls: 'walls' };

/** What is known of them, for the log: counts only. */
export const limitsSaid = (limits: MapLimits | null | undefined): string =>
  limits
    ? KINDS.map((kind) => (limits[kind] ? `${limits[kind].length} ${LOGGED[kind]}` : `${LOGGED[kind]} not known`)).join(', ')
    : 'not known';

/** The sign of a kind in a box of 16 by 16, on the map and in the legend; the legend shows a wall by a short one. */
function Sign({ kind }: { kind: LimitKind }) {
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
        <path class="limit-mark" transform="translate(2.6 2.6) scale(.45)" d={ICONS.noMop} />
      )}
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

/** The length of the shortest side: how wide a zone is, also a turned one. */
const narrowest = (corners: readonly Corner[]) =>
  Math.min(
    ...corners.map(([x, y], index) => {
      const [nextX, nextY] = corners[(index + 1) % corners.length];
      return Math.hypot(nextX - x, nextY - y);
    }),
  );

/**
 * The zones and the walls over the picture, cut off at the edge of the map. Lines and
 * signs are as large at every size and zoom of the map; a zone narrower than 24 px has no
 * sign. The legend says to a screen reader what is there.
 */
export function LimitsLayer({ limits, place }: { limits: MapLimits; place: OverlayPlace }) {
  const { width, height } = place.natural;
  /** A pixel of the screen, in pixels of the picture. */
  const px = width / ((place.shown ?? place.natural).width * place.scale);
  return (
    <MapCut flush>
      <svg class="map map-limits" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        {KINDS.flatMap((kind) =>
          (limits[kind] ?? []).map((shape, index) => {
            const corners = shape.map(([x, y]): Corner => [x * width, y * height]);
            const wall = kind === 'walls';
            const path = wall ? wallLine(corners, BAR * px) : outline(corners);
            const lines = wall ? WALL_LINE : ZONE_LINE;
            const middle = (axis: 0 | 1) => corners.reduce((sum, corner) => sum + corner[axis], 0) / corners.length - (SIGN / 2) * px;
            return (
              <g key={`${kind} ${index}`} class={`limit ${kind}`}>
                <path class="limit-edge" d={path} stroke-width={lines.edge * px} />
                <path
                  class="limit-line"
                  d={path}
                  stroke-width={lines.line * px}
                  stroke-dasharray={kind === 'no_mop' ? DASH.map((part) => part * px).join(' ') : undefined}
                />
                {!wall && narrowest(corners) >= SIGN_FROM * px - 1e-6 && (
                  <g class="limit-sign" transform={`translate(${at([middle(0), middle(1)])}) scale(${px})`}>
                    <Sign kind={kind} />
                  </g>
                )}
              </g>
            );
          }),
        )}
      </svg>
    </MapCut>
  );
}

/** Under the map: how many there are of each kind that the map has, which kind is not known, and where they are from. */
export function LimitsLegend({ limits, t }: { limits: MapLimits; t: Translate }) {
  return (
    <div class="map-legend" role="group" aria-label={t('map.layer_limits')}>
      <span class="limits-kinds">
        {KINDS.filter((kind) => isTold(limits, kind)).map((kind) => (
          <span key={kind}>
            <svg width={SIGN} height={SIGN} viewBox="0 0 16 16" aria-hidden="true">
              <Sign kind={kind} />
            </svg>
            {t(`limits.${kind}`, { count: limits[kind]?.length ?? t('statistics.no_data') })}
          </span>
        ))}
      </span>
      <p class="control-note map-note">{t('limits.note')}</p>
    </div>
  );
}
