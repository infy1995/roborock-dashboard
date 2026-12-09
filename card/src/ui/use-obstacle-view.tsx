// The state around the pins of a map and the view of one obstacle, which "Now" and
// "History" share: which obstacle the view shows, the steps through those a pin
// held, the pin with the focus, and what is logged of it.
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { DashboardData } from '../card/panels';
import type { MapObstacles } from '../data/types';
import type { Translate } from '../i18n';
import type { OverlayPlace } from './map-picture';
import { type FocusedPin, forgetPin, ObstaclePins, ObstacleView } from './obstacles';

/** The obstacles the view was opened with, the one it shows, and which showing that is. */
interface Opened {
  keys: string[];
  key: string;
  showing: number;
}

export interface ObstacleViewParts {
  /** The dialog of the view. Always in the page, so that it keeps its state. */
  view: ComponentChildren;
  /** The pins, for the `overlay` of the map. */
  overlay(place: OverlayPlace): ComponentChildren;
  /** For the `onHidden` of the map. */
  onHidden(): void;
  /** The pin with the focus, which belongs to this map alone. */
  focused: RefObject<FocusedPin | null>;
}

/**
 * The pins of `obstacles` and the view they open. Call it above whatever may
 * replace the map, so that a view that is open stays when it does. The view
 * closes when its own obstacle leaves the map; the others it was opened with are
 * stepped through, and one that left does not come back into the steps.
 */
export function useObstacleView({
  obstacles,
  data,
  preview,
  t,
}: {
  /** What the map has: null for none, undefined where it cannot tell. */
  obstacles: MapObstacles | null | undefined;
  data: Pick<DashboardData, 'obstaclePhoto'>;
  /** True while the card is shown in the card editor or picker. */
  preview: boolean;
  t: Translate;
}): ObstacleViewParts {
  const [opened, setOpened] = useState<Opened | null>(null);
  const showings = useRef(0);
  const logged = useRef<string | null>(null);
  // Above the map, so that a pin with the focus outlives it.
  const focusedPin = useRef<FocusedPin | null>(null);
  // Not past the panel: it stops listening for the user going elsewhere.
  useEffect(() => () => forgetPin(focusedPin), []);
  // The map left the page as the card cannot be seen: who comes back to it
  // comes from elsewhere.
  const onHidden = () => forgetPin(focusedPin, 'the map is not shown');
  const items = obstacles?.items ?? [];
  // Those of the view that are still on the map; it closes when its own leaves.
  const left = opened ? opened.keys.filter((key) => items.some((item) => item.key === key)) : [];
  const shown = opened && left.includes(opened.key) ? opened.key : null;
  const obstacle = items.find((item) => item.key === shown) ?? null;
  const gone = useRef<Opened | null>(null);
  useLayoutEffect(() => {
    if (opened && !shown) {
      // Once, until the dialog tells it closed.
      if (gone.current !== opened) {
        gone.current = opened;
        console.debug('roborock-dashboard-card: the obstacle of the view left the map; closing it');
      }
    } else if (opened && left.length < opened.keys.length) {
      // Gone for good: one that comes back is not stepped to.
      setOpened({ ...opened, keys: left });
    }
  });
  const view = (
    <ObstacleView
      key="obstacle-view"
      obstacle={obstacle}
      index={shown ? left.indexOf(shown) : 0}
      count={left.length}
      showing={opened?.showing ?? 0}
      onStep={(by) =>
        setOpened({
          ...opened!,
          key: left[left.indexOf(shown!) + by],
          showing: (showings.current += 1),
        })
      }
      // A view opened since then stays.
      onClosed={(closed) => setOpened((now) => (now && now.showing !== closed ? now : null))}
      data={data}
      t={t}
    />
  );
  const overlay = (place: OverlayPlace) => (
    <ObstaclePins
      obstacles={obstacles}
      place={place}
      preview={preview}
      onOpen={(keys) => {
        console.debug('roborock-dashboard-card: obstacle view opened, %s obstacles', keys.length);
        setOpened({ keys, key: keys[0], showing: (showings.current += 1) });
      }}
      logged={logged}
      focused={focusedPin}
      t={t}
    />
  );
  return { view, overlay, onHidden, focused: focusedPin };
}
