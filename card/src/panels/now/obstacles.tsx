// The obstacles of the current map on "Now": a pin where the robot saw each, and
// a view of one with its photo, which a tap on its pin opens.
import type { RefObject } from 'preact';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { DashboardData } from '../../card/panels';
import type { MapObstacle, MapObstacles } from '../../data/types';
import { obstacleName } from '../../format/labels';
import type { Translate } from '../../i18n';
import type { OverlayPlace } from '../../ui/map-picture';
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

/**
 * The pins of the obstacles, drawn over the loaded map picture: one for each,
 * or one with a count for those that would cover each other. `logged` keeps
 * what was logged last, so that only a change is.
 */
export function ObstaclePins({
  obstacles,
  place,
  preview,
  onOpen,
  logged,
  t,
}: {
  obstacles: MapObstacles | null | undefined;
  place: OverlayPlace;
  preview: boolean;
  /** Opens the view of these obstacles, the first one shown. */
  onOpen(keys: string[]): void;
  logged: RefObject<string | null>;
  t: Translate;
}) {
  const reason = hiddenBecause(obstacles, place, preview);
  const items = reason === null ? obstacles!.items : [];
  const groups: Group[] = place.shown
    ? cluster(items, place.shown, place.scale)
    : // Not measured: each on its own.
      items.map(({ key, x, y }) => ({ keys: [key], x, y }));
  const message = reason === null ? `${groups.length} shown` : `hidden: ${reason}`;
  useEffect(() => {
    if (logged.current !== message) {
      logged.current = message;
      console.debug('roborock-dashboard-card: obstacle markers: %s', message);
    }
  }, [message]);
  const byKey = new Map(items.map((item) => [item.key, item]));
  // The lower ones last, so that they are drawn over those above them.
  const ordered = [...groups].sort((a, b) => a.y - b.y);
  return (
    <>
      {ordered.map((group) => {
        const first = byKey.get(group.keys[0])!;
        const several = group.keys.length > 1;
        return (
          <button
            key={group.keys.join(' ')}
            type="button"
            class={several ? 'map-pin group' : 'map-pin'}
            data-keys={group.keys.join(' ')}
            aria-label={
              several ? t('map.obstacles', { count: group.keys.length }) : obstacleLabel(first, t)
            }
            // Only those in what is seen of a zoomed map are in the tab order.
            tabIndex={place.seen(group.x, group.y) ? 0 : -1}
            style={{
              // Fractions of the picture; the stylesheet places them in its box.
              '--x': rounded(group.x),
              '--y': rounded(group.y),
              ...(several ? {} : { color: colourOf(first.type) }),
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
 * A pin: a circle with a ring and the glyph in the colour of the kind, on a short
 * tail whose tip is the obstacle's place; or, for several, filled with their
 * count. The ring of the focus is drawn around the circle.
 */
function Pin({ glyph, count }: { glyph: string | null; count: number }) {
  return (
    <svg viewBox="0 0 32 40" aria-hidden="true">
      <circle class="pin-focus" cx="16" cy="16" r="18.5" />
      <path class="pin-tail" d="M11 26L16 40L21 26Z" />
      <circle class="pin-head" cx="16" cy="16" r="14.75" />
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
 * Gives the focus back after the view closed, without scrolling: to the pin that
 * now holds the obstacle, else the button that shows the whole map, else the map,
 * else the tab of "Now".
 */
export function focusBack(dialog: HTMLElement, key: string | null): void {
  const panel = dialog.parentElement!;
  const pin = [...panel.querySelectorAll<HTMLElement>('.map-pin')].find(
    (one) => key !== null && one.dataset.keys!.split(' ').includes(key),
  );
  const view = panel.querySelector<HTMLElement>('.map-view');
  const targets: [string, HTMLElement | null | undefined][] = [
    ['its marker', pin],
    ['the button that shows the whole map', panel.querySelector<HTMLElement>('.map-reset')],
    ['the map', view && view.tabIndex >= 0 ? view : null],
    [
      'the tab of Now',
      dialog.closest('.shell')?.querySelector<HTMLElement>('nav button[aria-current]'),
    ],
  ];
  const found = targets.find(([, target]) => target);
  if (found) {
    console.debug('roborock-dashboard-card: obstacle view closed; focus to %s', found[0]);
    found[1]!.focus({ preventScroll: true });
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
  /** The dialog closed, however that came: it is to be forgotten. */
  onClosed(): void;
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
  // The element follows what is wanted, from what it is: a dialog shown
  // otherwise than modal is shown again as one.
  useLayoutEffect(() => {
    const element = dialog.current!;
    if (wanted) {
      if (!element.open) {
        element.showModal();
      } else if (!element.matches(':modal')) {
        console.debug('roborock-dashboard-card: obstacle view was not modal; shown again');
        element.close();
        element.showModal();
      }
    } else if (element.open) {
      element.close();
    }
  });
  useLayoutEffect(() => {
    const element = dialog.current!;
    const closed = () => {
      // Shown again since it was closed, as when it was made modal.
      if (element.open) {
        return;
      }
      latest.current.onClosed();
      focusBack(element, latest.current.key);
    };
    element.addEventListener('close', closed);
    return () => element.removeEventListener('close', closed);
  }, []);
  // A click on the dimmed page closes it: one that began there too, and not a
  // second one of a double click.
  const pressed = useRef(false);

  const [answer, setAnswer] = useState<{ showing: number; state: PhotoState; url?: string }>({
    showing: 0,
    state: 'loading',
  });
  const id = obstacle?.id ?? null;
  useEffect(() => {
    if (!wanted) {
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
  // Without an id there is nothing to ask, from the first draw on.
  const state: PhotoState =
    answer.showing === showing ? answer.state : id === null ? 'no_photo' : 'loading';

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
                  src={answer.url}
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
