// "Now": the current clean while the vacuum cleans, otherwise the last one.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { capitalize, DASH } from '../../format/values';
import { MapPicture, type OverlayPlace } from '../../ui/map-picture';
import { ErrorNotice, Notice } from '../../ui/notice';
import { useScrollRegions } from '../../ui/region';
import { forClean, type StickMemory, useStickToEnd } from '../../ui/stick';
import { CleanHeading, CleanSteps, stepsKey } from './current-clean';
import { LastClean } from './last-clean';
import { Tiles, Warnings } from './tiles';
import { type FocusedPin, forgetPin, ObstaclePins, ObstacleView } from '../../ui/obstacles';

/** The least height, in rem, of what scrolls below the warnings or in the last clean. */
const FLOOR = 10;
/** The gap between the sections of a column, in px. */
const GAP = 16;

/**
 * Tells the stylesheet, from the sizes of the boxes, what it cannot know itself:
 * - `crowded` where the warnings leave what scrolls below them less than its
 *   floor; there the columns scroll as one, so that no scrolling box sits in
 *   another, and the warnings scroll with them;
 * - `roomy` where the column of the last clean leaves its steps at least their
 *   floor, between the head of the clean and the cleans before it and the
 *   totals; only there do the steps scroll on their own;
 * - the room the warnings take at the top of a list that scrolls under them,
 *   as `--warnings-room`, which the stylesheet gives what the keyboard reaches
 *   in the list as its `scroll-margin-top`, so that it is not hidden under
 *   them. Not as the list's `scroll-padding-top`: that would also apply to the
 *   pins of the map, which stays where it is, and move the list to its top.
 * None of what it measures depends on what it sets: the height of the columns
 * and of the column of the last clean, the warnings, and the parts of the last
 * clean, laid out the same either way. (A scrollbar of the column while it is
 * not roomy can only make its parts taller, which keeps it so.)
 */
export function arrange(columns: HTMLElement): void {
  const floor = FLOOR * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  const warnings = columns.querySelector<HTMLElement>(':scope > .now-warnings');
  const crowded = warnings !== null && columns.clientHeight - warnings.offsetHeight - GAP < floor;
  columns.classList.toggle('crowded', crowded);
  if (warnings && !crowded) {
    columns.style.setProperty('--warnings-room', `${warnings.offsetHeight + GAP}px`);
  } else {
    columns.style.removeProperty('--warnings-room');
  }
  columns.classList.toggle('roomy', !crowded && roomForSteps(columns) >= floor);
}

/** What the column of the last clean leaves its steps; 0 without steps. */
function roomForSteps(columns: HTMLElement): number {
  const beside = columns.querySelector<HTMLElement>(':scope > .beside');
  const clean = beside?.querySelector(':scope > .last-clean');
  const steps = clean?.querySelector(':scope > .last-steps');
  if (!beside || !clean || !steps) {
    return 0;
  }
  const around = [...beside.children]
    .filter((child) => child !== clean)
    .reduce((sum, child) => sum + child.getBoundingClientRect().height + GAP, 0);
  const outer = clean.getBoundingClientRect();
  const inner = steps.getBoundingClientRect();
  return beside.clientHeight - around - (inner.top - outer.top) - (outer.bottom - inner.bottom);
}

/**
 * The columns of "Now": the warnings, the map, the clean and the tiles, one
 * element while a clean starts and ends, so that the map and the tiles stay.
 * Where the stylesheet lets them scroll as one list beside the map, they follow
 * the newest step of a clean, until the user scrolls away from it.
 */
function NowColumns({
  cleaning,
  follow,
  atEnd,
  name,
  children,
}: {
  cleaning: boolean;
  follow: string;
  /** Shared with the steps, which scroll instead in three columns. */
  atEnd: StickMemory;
  name: string;
  children: ComponentChildren;
}) {
  const columns = useRef<HTMLDivElement>(null);
  useStickToEnd(columns, follow, cleaning, atEnd);
  useScrollRegions(columns, arrange);
  return (
    // While it cleans the columns stay as they are, also while nothing is there
    // yet for the tiles.
    <div ref={columns} class={cleaning ? 'now-columns cleaning' : 'now-columns'} data-scroll-name={name}>
      {children}
    </div>
  );
}

/** The obstacles the view was opened with, the one it shows, and which showing that is. */
interface Opened {
  keys: string[];
  key: string;
  showing: number;
}

export function NowPanel(props: PanelProps) {
  const { data, t } = props;
  const { live, stateText } = data;
  // Above the switch between a clean and the last one, so that a clean that
  // starts or ends keeps the view open.
  const [opened, setOpened] = useState<Opened | null>(null);
  const showings = useRef(0);
  const logged = useRef<string | null>(null);
  // Above the switch too, so that a pin with the focus outlives its map.
  const focusedPin = useRef<FocusedPin | null>(null);
  // Where the user left the steps, whichever box scrolled them: the width of
  // the card decides whether the steps or the columns scroll. Above the switch
  // and the columns, which go while the live data loads or fails.
  const [atEnd] = useState<StickMemory>(() => ({ current: true }));
  // Not past the panel: it stops listening for the user going elsewhere.
  useEffect(() => () => forgetPin(focusedPin), []);
  // The map left the page as the card cannot be seen: who comes back to it
  // comes from elsewhere.
  const onHidden = () => forgetPin(focusedPin, 'the map is not shown');
  const obstacles = live.status === 'ready' ? live.data.obstacles : undefined;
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
  const follow = useMemo(
    () => (live.status === 'ready' && live.data.active ? stepsKey(props.fixed, live.data) : ''),
    [live, props.fixed],
  );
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
  if (live.status === 'loading') {
    return (
      <>
        <Notice>{t('notice.loading')}</Notice>
        {view}
      </>
    );
  }
  if (live.status === 'error') {
    return (
      <>
        <ErrorNotice code={live.code} t={t} />
        {view}
      </>
    );
  }
  const overlay = (place: OverlayPlace) => (
    <ObstaclePins
      obstacles={obstacles}
      place={place}
      preview={!!props.preview}
      onOpen={(keys) => {
        console.debug('roborock-dashboard-card: obstacle view opened, %s obstacles', keys.length);
        setOpened({ keys, key: keys[0], showing: (showings.current += 1) });
      }}
      logged={logged}
      focused={focusedPin}
      t={t}
    />
  );
  // Last in the columns, wherever the stylesheet shows them.
  const tiles = (
    <Tiles facts={data.facts} live={live.data} t={t} language={props.language} memory={data.photoChanges} />
  );
  // First in the columns: above the map in a narrow card. Always there, so that
  // a warning that comes or goes moves nothing after it in the tree.
  const warnings = (
    <Warnings warnings={data.facts.warnings} t={t} memory={data.photoChanges} />
  );
  const cleaning = live.data.active;
  // Another clean than the one the user scrolled starts at its newest step,
  // also one that began while the columns were not there. Before the steps
  // follow, which they do as they come.
  if (cleaning) {
    forClean(atEnd, live.data.begin);
  }
  return (
    <>
      {cleaning ? (
        <CleanHeading {...props} live={live.data} />
      ) : (
        <h2>{capitalize(stateText ?? DASH)}</h2>
      )}
      {/* The same tree with and without a map, in every form and while a clean
          starts and ends, so that the map, the steps and the tiles keep their
          state; the stylesheet places it. */}
      <NowColumns cleaning={cleaning} follow={follow} atEnd={atEnd} name={t('region.now')}>
        {warnings}
        <MapPicture
          picture={data.mapPicture(live.data.map_entity)}
          failed={data.failedPictures}
          shape={data.mapShape}
          entity={live.data.map_entity ?? ''}
          zoom={data.mapZoom}
          fixed={!!props.fixed}
          overlay={overlay}
          onHidden={onHidden}
          t={t}
        />
        {cleaning ? (
          <CleanSteps live={live.data} t={t} fixed={props.fixed} atEnd={atEnd} />
        ) : (
          <div class="beside" data-scroll-name={t('now.last_clean')}>
            <LastClean {...props} />
          </div>
        )}
        {tiles}
      </NowColumns>
      {view}
    </>
  );
}
