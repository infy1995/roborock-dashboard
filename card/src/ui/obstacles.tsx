// The obstacles of a map, on "Now" and in "History": a pin where the robot saw each,
// which a tap opens in the photo viewer (`ui/pin-viewer.tsx`).
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo } from 'preact/hooks';
import type { MapObstacle, MapObstacles } from '../data/types';
import { obstacleName } from '../format/labels';
import type { Translate } from '../i18n';
import { spotStyle, type OverlayPlace } from './map-picture';
import { INSET } from './zoom';
import { cluster, type Group } from './cluster';
import { colourOf, glyphOf } from './kinds';

/** The most a pin of several obstacles counts; more read as this and a plus. */
const MOST = 99;

/** What a pin and the view call an obstacle: its name and how sure the robot was. */
export function obstacleLabel(obstacle: MapObstacle, t: Translate): string {
  const name = obstacleName(obstacle, t);
  return obstacle.accuracy === null
    ? name
    : t('map.obstacle', { name, accuracy: obstacle.accuracy });
}

/** No obstacles, the same each time, so that their pins are not grouped anew. */
const NONE: readonly MapObstacle[] = [];

/** Why no pin is drawn, or null if they are. */
function hiddenBecause(
  obstacles: MapObstacles | null | undefined,
  place: OverlayPlace,
  preview: boolean,
): string | null {
  if (preview) {
    return 'the card is shown in the card editor';
  }
  if (obstacles === undefined) {
    return 'the integration does not send them';
  }
  if (obstacles === null || obstacles.items.length === 0) {
    return 'there are none on the map';
  }
  if (obstacles.width !== place.natural.width || obstacles.height !== place.natural.height) {
    return 'the picture has another size than they were placed on';
  }
  return null;
}

/** The narrowest and widest pin, in pixels, and its width as a part of the map's. */
const NARROWEST = 32;
const WIDEST = 56;
const OF_MAP = 0.05;
/** How far above its tip the middle of a pin's head is, in widths of the pin. */
const HEAD = 26 / 32;

/**
 * How wide a pin is on a map shown this large: a twentieth of the box the view
 * fits it in, which is the map as drawn divided by `INSET`, from 32 to 56 px.
 */
export function pinWidth(whole: { width: number } | null): number {
  const width = whole ? (whole.width / INSET) * OF_MAP : NARROWEST;
  return Math.round(Math.min(WIDEST, Math.max(NARROWEST, width)) * 10) / 10;
}

/** A pin is as tall as it is wide times this (the stylesheet draws it so). */
export const PIN_RATIO = 42 / 32;

/** The markers for these obstacles on a map shown as `shown`, at `scale`; none are drawn before it is measured. */
let lastGroups: { items: readonly MapObstacle[]; width: number; height: number; scale: number; pin: number; groups: Group[] } | null = null;

function groupsOf(
  items: readonly MapObstacle[],
  shown: OverlayPlace['shown'],
  scale: number,
  width: number,
): Group[] {
  // The pins and the names that keep clear of them ask for the same markers: grouped once.
  const last = lastGroups;
  if (last && last.items === items && last.width === shown?.width && last.height === shown?.height && last.scale === scale && last.pin === width) {
    return last.groups;
  }
  const groups = shown
    ? cluster(items, shown, scale, width)
    : // Not measured: each on its own.
      items.map(({ key, x, y }) => ({ keys: [key], x, y }));
  lastGroups = { items, width: shown?.width ?? 0, height: shown?.height ?? 0, scale, pin: width, groups };
  return groups;
}

/**
 * The markers drawn on this map as it is shown, at their places (the tip of a
 * pin, in fractions of the picture) and how wide a pin is: none while they are
 * hidden (`hiddenBecause`: the card editor, a picture of another size). What
 * else on the map keeps clear of the pins asks this, not the raw obstacles.
 */
export function shownPins(
  obstacles: MapObstacles | null | undefined,
  place: OverlayPlace,
  preview: boolean,
): { pins: Group[]; width: number } {
  const width = pinWidth(place.whole);
  const items = hiddenBecause(obstacles, place, preview) === null ? obstacles!.items : NONE;
  return { pins: groupsOf(items, place.shown, place.scale, width), width };
}

/** The pin with the focus and the obstacles it holds. */
export interface FocusedPin {
  pin: HTMLElement;
  keys: string[];
  /** Stops listening for the user going elsewhere. */
  stop(): void;
}

/**
 * Forgets the pin with the focus, if any; `why` is logged. The focus is then
 * not given back when the pins come back.
 */
export function forgetPin(focused: RefObject<FocusedPin | null>, why?: string): void {
  const was = focused.current;
  if (!was) {
    return;
  }
  was.stop();
  focused.current = null;
  if (why) {
    console.debug('roborock-dashboard-card: the obstacle marker with the focus is forgotten: %s', why);
  }
}

/**
 * Keeps the pin with the focus. While it is gone with the pins, a press of a
 * pointer or a focus anywhere means the user went elsewhere: it is forgotten.
 */
function rememberPin(focused: RefObject<FocusedPin | null>, pin: HTMLElement, keys: string[]) {
  forgetPin(focused);
  const elsewhere = () => {
    if (!pin.isConnected) {
      forgetPin(focused, 'the user went elsewhere');
    }
  };
  // Capturing, so that nothing that stops the event hides it.
  document.addEventListener('pointerdown', elsewhere, true);
  document.addEventListener('focusin', elsewhere, true);
  focused.current = {
    pin,
    keys,
    stop: () => {
      document.removeEventListener('pointerdown', elsewhere, true);
      document.removeEventListener('focusin', elsewhere, true);
    },
  };
}

/**
 * The pins of the obstacles, drawn over the loaded map picture: one for each,
 * or one with a count for those that would cover each other. `logged` keeps
 * what was logged last, so that only a change is. `focused` keeps the pin with
 * the focus, above the pins, so that it outlives them.
 */
export function ObstaclePins({
  obstacles,
  off = null,
  place,
  preview,
  onOpen,
  logged,
  focused,
  t,
}: {
  obstacles: MapObstacles | null | undefined;
  /** Why none is drawn, for the log: the user hid them, or the map takes other taps. */
  off?: string | null;
  place: OverlayPlace;
  preview: boolean;
  /** Opens the view of these obstacles, the first one shown. */
  onOpen(keys: string[]): void;
  logged: RefObject<string | null>;
  focused: RefObject<FocusedPin | null>;
  t: Translate;
}) {
  const reason = off ?? hiddenBecause(obstacles, place, preview);
  const items = reason === null ? obstacles!.items : NONE;
  const width = pinWidth(place.whole);
  const { shown, scale } = place;
  const groups: Group[] = useMemo(
    () => groupsOf(items, shown, scale, width),
    [items, shown?.width, shown?.height, scale, width],
  );
  // The head, in fractions of the picture, which is what is seen of a pin.
  const lift = shown ? (HEAD * width) / (shown.height * scale) : 0;
  const message = reason === null ? `${groups.length} shown` : `hidden: ${reason}`;
  // The pin with the focus, which a change of the pins may take away, also with
  // the pins themselves when the map is drawn anew at once (a clean that starts
  // or ends draws another map, and a picture of another size has none): the
  // focus then goes, once there are pins again, to the one that holds its
  // obstacle, else near the map, unless it went elsewhere before. A map that
  // could not be seen, or the user going elsewhere meanwhile, forgets it.
  const frame = place.frame;
  useLayoutEffect(() => {
    const was = focused.current;
    if (!was) {
      return;
    }
    if (was.pin.isConnected) {
      // It may hold other obstacles now.
      was.keys = was.pin.dataset.keys!.split(' ');
      return;
    }
    forgetPin(focused);
    // Nothing has it: the page then holds it in its body.
    if (document.activeElement !== document.body) {
      return;
    }
    // The map's frame holds the button that shows the whole map.
    console.debug(
      'roborock-dashboard-card: the obstacle marker with the focus went; focus to %s',
      focusNear(frame, was.keys),
    );
  });
  useEffect(() => {
    if (logged.current !== message) {
      logged.current = message;
      console.debug('roborock-dashboard-card: obstacle markers: %s', message);
    }
  }, [message]);
  const byKey = new Map(items.map((item) => [item.key, item]));
  // The lower ones are drawn over those above them by their rank, not by their
  // order in the page, which stays that of the obstacles: moving the pin with
  // the focus would take it away.
  const ranks = new Map(
    [...groups].sort((a, b) => a.y - b.y).map((group, index) => [group, index + 1]),
  );
  return (
    <>
      {groups.map((group) => {
        const first = byKey.get(group.keys[0])!;
        const several = group.keys.length > 1;
        return (
          <button
            // By its first obstacle: a pin that takes in others stays, with its focus.
            key={group.keys[0]}
            type="button"
            class={several ? 'map-spot map-pin group' : 'map-spot map-pin'}
            data-keys={group.keys.join(' ')}
            aria-label={
              several ? t('map.obstacles', { count: group.keys.length }) : obstacleLabel(first, t)
            }
            // Only those whose head is in what the view shows of a map that can
            // move are in the tab order (`seen` says all of one that cannot, which
            // nothing cuts off).
            tabIndex={scale > 1 && !place.seen(group.x, group.y - lift) ? -1 : 0}
            style={{
              // Fractions of the picture; the stylesheet places them in its box.
              ...spotStyle(group.x, group.y),
              '--pin': `${width}px`,
              '--rank': String(ranks.get(group)),
              ...(several ? {} : { color: colourOf(first.type) }),
            }}
            onFocus={(event) => {
              rememberPin(focused, event.currentTarget, group.keys);
            }}
            onBlur={(event) => {
              // Let go of a pin the user left; not of one that loses the focus as
              // it goes, which is heard only after it went.
              const pin = event.currentTarget;
              const held = focused.current;
              queueMicrotask(() => {
                if (pin.isConnected && focused.current === held) {
                  forgetPin(focused);
                }
              });
            }}
            onClick={() => onOpen(group.keys)}
          >
            <Pin glyph={several ? null : glyphOf(first.type)} count={group.keys.length} />
          </button>
        );
      })}
    </>
  );
}

/**
 * One teardrop: a round head around (16, 16) that flows into a tip at the middle
 * of the lower edge, whose round outline ends at 42. The sides touch the head
 * where they meet it.
 */
const TEARDROP = 'M16 40.75L4.16 24.79A14.75 14.75 0 1 1 27.84 24.79Z';

/**
 * A pin: a teardrop in the colour of the kind with a white outline and a white
 * glyph, whose tip is the obstacle's place; or, for several, in the primary
 * colour with their count. The ring of the focus is drawn around it.
 */
function Pin({ glyph, count }: { glyph: string | null; count: number }) {
  return (
    <svg viewBox="0 0 32 42" aria-hidden="true">
      <path class="pin-focus" d={TEARDROP} />
      <path class="pin-shape" d={TEARDROP} />
      {glyph === null ? (
        <text
          class={count > 9 ? 'pin-count small' : 'pin-count'}
          x="16"
          y="16"
          text-anchor="middle"
          dominant-baseline="central"
        >
          {count > MOST ? `${MOST}+` : count}
        </text>
      ) : (
        <svg class="pin-glyph" x="7" y="7" width="18" height="18" viewBox="0 0 24 24">
          <path d={glyph} />
        </svg>
      )}
    </svg>
  );
}


/**
 * Focuses, without scrolling, the pin in `scope` that holds one of these
 * obstacles, if it is in the tab order (not cut off by a zoomed map), else the
 * button that shows the whole map, else the map, else the current tab. Says
 * which, or null if none.
 */
function focusNear(scope: HTMLElement, keys: readonly string[]): string | null {
  const pin = [...scope.querySelectorAll<HTMLElement>('.map-pin')].find(
    (one) =>
      one.tabIndex >= 0 && one.dataset.keys!.split(' ').some((key) => keys.includes(key)),
  );
  const view = scope.querySelector<HTMLElement>('.map-view');
  const targets: [string, HTMLElement | null | undefined][] = [
    ['its marker', pin],
    ['the button that shows the whole map', scope.querySelector<HTMLElement>('.map-reset')],
    ['the map', view && view.tabIndex >= 0 ? view : null],
    [
      'the current tab',
      scope.closest('.shell')?.querySelector<HTMLElement>('nav button[aria-current]'),
    ],
  ];
  const found = targets.find(([, target]) => target);
  found?.[1]!.focus({ preventScroll: true });
  return found ? found[0] : null;
}

/** Gives the focus back after the view closed, near the obstacle it showed. */
export function focusBack(dialog: HTMLElement, key: string | null): void {
  const target = focusNear(dialog.parentElement!, key === null ? [] : [key]);
  if (target) {
    console.debug('roborock-dashboard-card: viewer closed; focus to %s', target);
  } else {
    console.debug('roborock-dashboard-card: viewer closed; nothing to focus');
  }
}
