// The three zones every panel is laid out in: List (the list), Stage (the scene,
// a map) and Details (the details). One tree for every width; the stylesheet
// places the wrappers by the form of the card (see FRONTEND.md, Layout).
import type { ComponentChildren, Ref, RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Form } from './form';
import { SCROLL_NAME, useScrollRegions } from './region';
import { sayOnChange } from './said';

/** What scrolls in each zone, by its name as a region (see `useScrollRegions`). */
export interface ZoneScroll {
  /**
   * A string names a zone that scrolls on its own; `{ inner: true, name }` one
   * whose own block scrolls, as `details` below.
   */
  list: string | { inner: true; name: string };
  /** Not named where the zone holds a map, which never scrolls. */
  stage?: string;
  /**
   * A string names a zone that scrolls on its own. `{ inner: true, name }` is a
   * zone whose own block (with a name of its own) scrolls; the zone takes `name`
   * for the time it scrolls as a whole, when its blocks do not fit.
   */
  details?: string | { inner: true; name: string };
}

/** The least height of the map on the medium zones, in rem, before Details gives way. */
export const MAP_FLOOR = 16;
/** The least height, in rem, that Details keeps below the map on the medium zones. */
export const DETAILS_FLOOR = 10;

export const px = (value: string) => Number.parseFloat(value) || 0;

/** The words of the log for the zones a form, `full` and `equal` give. */
function zonesOf(form: Form, full: boolean | undefined, equal: boolean | undefined): string {
  if (form === 'wide' && full) {
    return 'three columns';
  }
  if (form === 'narrow' || form === 'split') {
    return 'one column';
  }
  return equal ? 'two columns' : 'side column';
}

/** The attributes of a zone: its class and, where it may scroll, its name. */
function zone(which: string, scroll: string | { inner: true; name: string } | undefined) {
  const inner = typeof scroll === 'object';
  const name = inner ? scroll.name : scroll;
  return {
    class: inner ? `zone-${which} inner` : `zone-${which}`,
    ...(name === undefined ? {} : { [SCROLL_NAME]: name }),
  };
}

/**
 * The wrapper of Stage or Details, exactly as `PanelLayout` draws it, for a
 * part of a panel that draws the two itself (`pair`), such as the clean that
 * History shows beside its list.
 */
export function Zone({
  which,
  scroll,
  zoneRef,
  children,
}: {
  which: 'stage' | 'details';
  scroll?: string | { inner: true; name: string };
  zoneRef?: Ref<HTMLDivElement>;
  children?: ComponentChildren;
}) {
  return (
    <div ref={zoneRef} {...zone(which, scroll)}>
      {children}
    </div>
  );
}

/**
 * Stage when it holds only a line in place of a map: Now's "No map", a notice
 * of what is not there yet, or a map of a past clean without a frame.
 */
export function sceneLine(zones: HTMLElement): HTMLElement | null {
  return zones.querySelector<HTMLElement>(
    ['.no-map', '.notice', '.past-map.no-frame'].map((line) => `:scope > .zone-stage > ${line}`).join(', '),
  );
}

/**
 * Lets the map give way on the medium zones of a fixed view, from the sizes
 * inside `zones`: `--map-floor` where 16rem would leave Details less than
 * 10rem (a large text in a low window; see `mapFloor`). None in three columns,
 * where the page scrolls, except History's cramped two columns of a clean
 * without a timeline, and with only a line in Stage (`sceneLine`). Returns
 * the floor of the map, or null where it has none.
 */
export function fitMap(zones: HTMLElement): number | null {
  const fixed = zones.closest('.fixed') !== null;
  // Three columns have no map row of their own, except History's two columns of
  // a clean without a timeline, cramped: Details has its box under the map.
  const rows =
    zones.closest('.full') === null ||
    (zones.querySelector(':scope > .zone-details.cramped > .clean-head') !== null &&
      zones.querySelector(':scope > .zone-details > .past-steps') === null);
  const rem = px(getComputedStyle(document.documentElement).fontSize);
  const gap = px(getComputedStyle(zones).rowGap);
  const map = fixed && rows && !sceneLine(zones) ? mapFloor(zones.clientHeight, gap, rem) : null;
  if (map !== null && map < MAP_FLOOR * rem) {
    zones.style.setProperty('--map-floor', `${map}px`);
  } else {
    zones.style.removeProperty('--map-floor');
  }
  return map;
}

/**
 * The least height of the map on the medium zones, in whole px, from the height
 * of the zones, the gap between the map and Details and the root font: 16rem,
 * unless that leaves Details less than 10rem (a large text in a low window,
 * where 16rem alone may be more than the zones). Then the map gives way, down to
 * 55% of the room, its share: Details always keeps a usable height.
 */
export function mapFloor(zones: number, gap: number, rem: number): number {
  const room = zones - gap;
  return Math.floor(Math.min(MAP_FLOOR * rem, Math.max(0.55 * room, room - DETAILS_FLOOR * rem)));
}

/** The buttons that the stylesheet keeps at the bottom of the view in some forms (sticky). */
const FEET = '.schedule-actions, .schedule-save, .part-controls > .control-row';

/**
 * Tells the stylesheet how high the buttons are that stay at the bottom of the view
 * (`--foot-room`), which what the keyboard reaches above them keeps clear as its
 * `scroll-margin-bottom`; nothing where none stay there.
 */
export function tellFoot(zones: HTMLElement): void {
  const foot = [...zones.querySelectorAll<HTMLElement>(FEET)].find((one) => getComputedStyle(one).position === 'sticky');
  if (foot) {
    zones.style.setProperty('--foot-room', `${foot.offsetHeight}px`);
  } else {
    zones.style.removeProperty('--foot-room');
  }
}

/** Stage and Details, given as blocks, or drawn by the panel with `Zone`. */
type Pair =
  | { stage: ComponentChildren; details: ComponentChildren; pair?: undefined }
  | {
      /**
       * Draws the wrappers of Stage and Details with `Zone`, given the names
       * of what scrolls (`scroll`), so that the names have one source.
       */
      pair: (scroll: ZoneScroll) => ComponentChildren;
      stage?: undefined;
      details?: undefined;
    };

export function PanelLayout(
  props: {
    /** The panel, as the debug log names it and the class of the zones. */
    name: string;
    form: Form;
    full?: boolean;
    /** Whether the stylesheet gives this panel columns of one width: only the log says so. */
    equal?: boolean;
    list: ComponentChildren;
    scroll: ZoneScroll;
    /**
     * Tells the stylesheet what it cannot know, from the sizes inside `zones`;
     * a word it returns is logged once per change (nothing keeps the last one).
     */
    arrange?: (zones: HTMLElement) => string | void;
    /** What the card keeps of the vacuum, with which what was logged is kept. */
    memory: object;
    /** Details itself, for a panel that follows what scrolls there. */
    detailsRef?: Ref<HTMLDivElement>;
    /** The zones themselves, for a panel that looks for the focus in them. */
    zonesRef?: RefObject<HTMLDivElement | null>;
  } & Pair,
) {
  const { name, form, full, list, scroll, memory, detailsRef, zonesRef } = props;
  const zones = useRef<HTMLDivElement>(null);
  // Read by the observers of `useScrollRegions`, which keep what they got first.
  const current = useRef(props);
  current.current = props;
  const mark = useRef((element: HTMLElement) => {
    const { arrange, name: panel, memory: kept } = current.current;
    const word = arrange?.(element);
    tellFoot(element);
    // Nothing to say keeps the last word: null would make it forget it.
    if (word) {
      sayOnChange(kept, `roborock-dashboard-card: ${panel} details: %s`, word);
    }
  }).current;
  useScrollRegions(zones, mark);
  const placed = zonesOf(form, full, props.equal);
  // Once per change, also when the tab is opened again.
  useLayoutEffect(() => {
    sayOnChange(memory, `roborock-dashboard-card: ${name} zones: %s`, placed);
  }, [name, placed, memory]);
  const own = (element: HTMLDivElement | null) => {
    zones.current = element;
    if (zonesRef) {
      zonesRef.current = element;
    }
  };
  // Always the three wrappers, in this order: Tab follows them. List is the
  // first child whatever comes after it, so that it is never drawn anew.
  return (
    <div ref={own} class={`zones zones-${name}`}>
      <div key="list" {...zone('list', scroll.list)}>
        {list}
      </div>
      {props.pair ? (
        props.pair(scroll)
      ) : (
        <>
          <Zone which="stage" scroll={scroll.stage}>
            {props.stage}
          </Zone>
          <Zone which="details" scroll={scroll.details} zoneRef={detailsRef}>
            {props.details}
          </Zone>
        </>
      )}
    </div>
  );
}
