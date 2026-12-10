// The three zones every panel is laid out in: Lista (the list), Scena (the scene,
// a map) and Szczegoly (the details). One tree for every width; the stylesheet
// places the wrappers by the form of the card (see FRONTEND.md, Layout).
import type { ComponentChildren, Ref } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Form } from './form';
import { SCROLL_NAME, useScrollRegions } from './region';
import { sayOnChange } from './said';

/** What scrolls in each zone, by its name as a region (see `useScrollRegions`). */
export interface ZoneScroll {
  /** The name of the zone that scrolls on its own. */
  lista: string;
  /** Not named where the zone holds a map, which never scrolls. */
  scena?: string;
  /**
   * A string names a zone that scrolls on its own. `{ inner: true, name }` is a
   * zone whose own block (with a name of its own) scrolls; the zone takes `name`
   * for the time it scrolls as a whole, when its blocks do not fit.
   */
  szczegoly?: string | { inner: true; name: string };
}

/** The words of the log for the zones a form and `full` give. */
function zonesOf(form: Form, full: boolean | undefined): string {
  if (form === 'wide' && full) {
    return 'three columns';
  }
  return form === 'narrow' || form === 'split' ? 'one column' : 'side column';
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

export function PanelLayout({
  name,
  form,
  full,
  lista,
  scena,
  szczegoly,
  scroll,
  arrange,
  memory,
  szczegolyRef,
}: {
  /** The panel, as the debug log names it. */
  name: string;
  form: Form;
  full?: boolean;
  lista: ComponentChildren;
  scena: ComponentChildren;
  szczegoly: ComponentChildren;
  scroll: ZoneScroll;
  /** Tells the stylesheet what it cannot know, from the sizes inside `zones`. */
  arrange?: (zones: HTMLElement) => void;
  /** What the card keeps of the vacuum, with which what was logged is kept. */
  memory: object;
  /** Szczegoly itself, for a panel that follows what scrolls there. */
  szczegolyRef?: Ref<HTMLDivElement>;
}) {
  const zones = useRef<HTMLDivElement>(null);
  useScrollRegions(zones, arrange);
  const placed = zonesOf(form, full);
  // Once per change, also when the tab is opened again.
  useLayoutEffect(() => {
    sayOnChange(memory, `roborock-dashboard-card: ${name} zones: %s`, placed);
  }, [name, placed, memory]);
  // Always the three wrappers, in this order: Tab follows them.
  return (
    <div ref={zones} class="zones">
      <div {...zone('lista', scroll.lista)}>{lista}</div>
      <div {...zone('scena', scroll.scena)}>{scena}</div>
      <div ref={szczegolyRef} {...zone('szczegoly', scroll.szczegoly)}>
        {szczegoly}
      </div>
    </div>
  );
}
