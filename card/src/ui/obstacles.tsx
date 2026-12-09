// The obstacles of a map, on "Now" and in "History": a pin where the robot saw each,
// and a view of one with its photo, which a tap on its pin opens.
import type { RefObject } from 'preact';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { DashboardData } from '../card/panels';
import type { MapObstacle, MapObstacles, PastMapObstacle } from '../data/types';
import { obstacleName } from '../format/labels';
import type { Translate } from '../i18n';
import type { OverlayPlace } from './map-picture';
import { INSET } from './zoom';
import { cluster, type Group } from './cluster';
import { colourOf, glyphOf } from './kinds';

/**
 * How soon after the view opened a press still belongs to the double click or
 * tap whose first click opened it, in milliseconds: the time of a double click.
 */
const QUICK = 500;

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

/** A fraction to six decimals: 0.27500000000000004 is 0.275. */
const rounded = (fraction: number) => String(Math.round(fraction * 1e6) / 1e6);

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
function pinWidth(whole: { width: number } | null): number {
  const width = whole ? (whole.width / INSET) * OF_MAP : NARROWEST;
  return Math.round(Math.min(WIDEST, Math.max(NARROWEST, width)) * 10) / 10;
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
  place,
  preview,
  onOpen,
  logged,
  focused,
  t,
}: {
  obstacles: MapObstacles | null | undefined;
  place: OverlayPlace;
  preview: boolean;
  /** Opens the view of these obstacles, the first one shown. */
  onOpen(keys: string[]): void;
  logged: RefObject<string | null>;
  focused: RefObject<FocusedPin | null>;
  t: Translate;
}) {
  const reason = hiddenBecause(obstacles, place, preview);
  const items = reason === null ? obstacles!.items : NONE;
  const width = pinWidth(place.whole);
  const { shown, scale } = place;
  const groups: Group[] = useMemo(
    () =>
      shown
        ? cluster(items, shown, scale, width)
        : // Not measured: each on its own.
          items.map(({ key, x, y }) => ({ keys: [key], x, y })),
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
            class={several ? 'map-pin group' : 'map-pin'}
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
              '--x': rounded(group.x),
              '--y': rounded(group.y),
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

type PhotoState = 'loading' | 'shown' | 'no_photo' | 'busy' | 'unavailable';

/** What a refusal of the photo command means to the user. */
function refusalState(code: string): PhotoState {
  if (code === 'busy') {
    return 'busy';
  }
  return code === 'no_photo' || code === 'not_found' ? 'no_photo' : 'unavailable';
}

/**
 * Focuses, without scrolling, the pin in `scope` that holds one of these
 * obstacles, if it is in the tab order (not cut off by a zoomed map), else the
 * button that shows the whole map, else the map, else the tab of "Now". Says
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
      'the tab of Now',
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
    console.debug('roborock-dashboard-card: obstacle view closed; focus to %s', target);
  } else {
    console.debug('roborock-dashboard-card: obstacle view closed; nothing to focus');
  }
}

/**
 * The view of one obstacle: its name, how sure the robot was, its photo, and for
 * several, a way to step through them. A native modal dialog, shown while
 * `obstacle` is set: on a small screen over all of it, otherwise in the middle
 * over a dimmed page. Only a tap or a step asks for a photo (`showing` counts
 * them), once; an answer is shown only for the showing it was asked for.
 */
export function ObstacleView({
  obstacle,
  index,
  count,
  showing,
  onStep,
  onClosed,
  data,
  t,
}: {
  obstacle: MapObstacle | null;
  /** Where it is among the obstacles the view was opened with that are left. */
  index: number;
  count: number;
  showing: number;
  onStep(by: 1 | -1): void;
  /**
   * The dialog closed, however that came: the showing it was shown for (null if
   * none) is to be forgotten, and not a newer one.
   */
  onClosed(showing: number | null): void;
  data: Pick<DashboardData, 'obstaclePhoto'>;
  t: Translate;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const wanted = obstacle !== null;
  // For the listener of `close`, which is added once.
  const latest = useRef({ onClosed, key: obstacle?.key ?? null });
  latest.current.onClosed = onClosed;
  if (obstacle) {
    latest.current.key = obstacle.key;
  }
  // A click on the dimmed page closes it: one that began there too, and not a
  // second one of a double click.
  const pressed = useRef(false);
  // A click on a button of the view counts from the keyboard or an assistive
  // tool, or when it was pressed in the open view a while after it opened: not
  // one of the double click or tap whose first click opened it, nor one pressed
  // on the map before it opened. Quick clicks after that all count. `began` is
  // when the press of the next click began in it, null for none.
  const opened = useRef(0);
  const began = useRef<number | null>(null);
  // The showing the dialog was shown for, and the one that was closed (by
  // Escape, a button, a click beside it or because it is no longer wanted)
  // while its close event, which comes later, has not told so: a draw before
  // that does not show that showing again, but shows a newer one. Both are
  // forgotten with the close event.
  const shownFor = useRef<number | null>(null);
  const closedFor = useRef<number | null>(null);
  // The element follows what is wanted, from what it is: a dialog shown
  // otherwise than modal is shown again as one.
  useLayoutEffect(() => {
    const element = dialog.current!;
    if (!element.open && shownFor.current !== null && closedFor.current === null) {
      closedFor.current = shownFor.current;
      console.debug(
        'roborock-dashboard-card: obstacle view was closed; not shown again before it says so',
      );
    }
    if (wanted) {
      if (!element.open) {
        if (closedFor.current === showing) {
          return;
        }
        closedFor.current = null;
        began.current = null;
        opened.current = performance.now();
        element.showModal();
      } else if (!element.matches(':modal')) {
        console.debug('roborock-dashboard-card: obstacle view was not modal; shown again');
        element.close();
        element.showModal();
      }
      // Also a step in the open view.
      shownFor.current = showing;
    } else if (element.open) {
      element.close();
    }
  });
  useLayoutEffect(() => {
    const element = dialog.current!;
    const closed = () => {
      // Shown again since it was closed, as when it was made modal or another
      // showing was opened.
      if (element.open) {
        return;
      }
      const was = shownFor.current;
      shownFor.current = null;
      closedFor.current = null;
      latest.current.onClosed(was);
      focusBack(element, latest.current.key);
    };
    element.addEventListener('close', closed);
    return () => element.removeEventListener('close', closed);
  }, []);

  const [answer, setAnswer] = useState<{ showing: number; state: PhotoState; url?: string }>({
    showing: 0,
    state: 'loading',
  });
  // The saved photo of an obstacle of a kept map, a link or none; undefined for the
  // obstacles of the current map, which ask the robot.
  const saved =
    obstacle && 'photo_url' in obstacle ? (obstacle as PastMapObstacle).photo_url : undefined;
  const id = obstacle?.id ?? null;
  useEffect(() => {
    if (!wanted) {
      return undefined;
    }
    if (saved !== undefined) {
      // An obstacle of a kept map never asks the robot, whatever its id: its saved photo
      // is shown from the first draw on, or it has none.
      console.debug(
        saved === null
          ? 'roborock-dashboard-card: obstacle photo: none saved, nothing is asked'
          : 'roborock-dashboard-card: obstacle photo: the saved one',
      );
      return undefined;
    }
    if (id === null) {
      console.debug('roborock-dashboard-card: obstacle photo: none, the obstacle has no photo');
      setAnswer({ showing, state: 'no_photo' });
      return undefined;
    }
    let current = true;
    console.debug('roborock-dashboard-card: asking for the photo of an obstacle');
    void data.obstaclePhoto(id).then((result) => {
      if (!current) {
        console.debug(
          'roborock-dashboard-card: obstacle photo: answer dropped, another one is shown',
        );
        return;
      }
      if ('url' in result) {
        console.debug('roborock-dashboard-card: obstacle photo: shown');
        setAnswer({ showing, state: 'shown', url: result.url });
      } else {
        const state = refusalState(result.code);
        console.debug('roborock-dashboard-card: obstacle photo: %s (%s)', state, result.code);
        setAnswer({ showing, state });
      }
    });
    return () => {
      current = false;
    };
  }, [showing, wanted]);
  // Without an id there is nothing to ask, from the first draw on, and a saved
  // photo is shown from it.
  const state: PhotoState =
    answer.showing === showing
      ? answer.state
      : typeof saved === 'string'
        ? 'shown'
        : saved === null || id === null
          ? 'no_photo'
          : 'loading';
  const url = answer.showing === showing && answer.url !== undefined ? answer.url : saved ?? undefined;

  const name = obstacle ? obstacleName(obstacle, t) : '';
  const close = () => dialog.current!.close();
  const step = (by: 1 | -1) => {
    const next = index + by;
    if (next >= 0 && next < count) {
      onStep(by);
    }
  };
  return (
    <dialog
      ref={dialog}
      class="obstacle-dialog"
      aria-labelledby={titleId}
      onPointerDown={(event) => {
        pressed.current = event.target === event.currentTarget;
        began.current = performance.now();
      }}
      onClickCapture={(event) => {
        const pressedAt = began.current;
        began.current = null;
        // A click without a pointer is of the keyboard or of an assistive tool.
        const pointer = (event as unknown as Partial<PointerEvent>).pointerType;
        if (!pointer || !(event.target as Element).closest('button')) {
          return;
        }
        const why =
          pressedAt === null
            ? 'a click that did not begin in it'
            : pressedAt - opened.current < QUICK
              ? 'a click right after it opened'
              : null;
        if (why) {
          console.debug('roborock-dashboard-card: obstacle view: %s ignored', why);
          event.stopPropagation();
          event.preventDefault();
        }
      }}
      onClick={(event) => {
        if (pressed.current && event.target === event.currentTarget && event.detail === 1) {
          console.debug('roborock-dashboard-card: obstacle view closed by a click beside it');
          close();
        }
        pressed.current = false;
      }}
    >
      {obstacle && (
        <div class="obstacle-view">
          <div class="obstacle-bar">
            <button type="button" class="back obstacle-back" autofocus onClick={close}>
              {t('photos.back')}
            </button>
            <button
              type="button"
              class="obstacle-close"
              aria-label={t('obstacle_view.close')}
              autofocus
              onClick={close}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div class="obstacle-body">
            <div class="obstacle-frame">
              {state === 'shown' ? (
                <img
                  key={showing}
                  src={url}
                  alt={name}
                  onError={() => {
                    // Not the link: it is signed.
                    console.debug('roborock-dashboard-card: obstacle photo: the picture did not load');
                    setAnswer({ showing, state: 'unavailable' });
                  }}
                />
              ) : (
                <p class="obstacle-message" role="status">
                  {state === 'loading'
                    ? t('notice.loading')
                    : t(`obstacle_view.${state}` as const)}
                </p>
              )}
            </div>
            <div class="obstacle-facts">
              <h2 id={titleId}>{name}</h2>
              {obstacle.accuracy !== null && (
                <p class="secondary">{t('photos.accuracy', { accuracy: obstacle.accuracy })}</p>
              )}
              {count > 1 && (
                <div class="obstacle-steps">
                  <button
                    type="button"
                    aria-disabled={index === 0 ? 'true' : undefined}
                    onClick={() => step(-1)}
                  >
                    {t('obstacle_view.previous')}
                  </button>
                  <span>{t('obstacle_view.position', { index: index + 1, count })}</span>
                  <button
                    type="button"
                    aria-disabled={index === count - 1 ? 'true' : undefined}
                    onClick={() => step(1)}
                  >
                    {t('obstacle_view.next')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
