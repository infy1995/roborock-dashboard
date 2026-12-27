// The button in the upper right corner of the map of "Now" and its menu: one switch for each
// layer of the map. What each switch does is the caller's; the menu only lists them.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Translate } from '../i18n';
import { focusIfLost, holdsFocus, useSectionFocusFallback } from './focus';
import { Icon } from './icon';
import { SettingRow } from './setting-list';

/** What a press on the map, a tap, a drag or a double click is made of. */
const GESTURE = [
  'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'click', 'dblclick',
] as const;

/** A layer of the map: a row of the menu. */
export interface MapLayer {
  key: string;
  label: string;
  on: boolean;
  /** One that is off until the user wants it: the button is tinted while it is on. */
  extra?: boolean;
  set(on: boolean): void;
}

/**
 * The menu closes by its button, by Escape anywhere in the card and by a press on the map. That press does nothing
 * else, whatever it becomes: a tap chooses no room and opens no obstacle, a drag moves neither
 * the map nor a zone, and a double click leaves the zoom.
 */
export function MapLayers({
  items,
  hidden,
  t,
}: {
  items: readonly MapLayer[];
  /** The names of the layers that are missing on the map now, which the button says. */
  hidden: readonly string[];
  t: Translate;
}) {
  const [open, setOpen] = useState(false);
  const self = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const isOpen = useRef(open);
  isOpen.current = open;
  const close = () => {
    // Before the menu goes with the focus in it.
    if (holdsFocus(self.current)) {
      button.current!.focus({ preventScroll: true });
    }
    setOpen(false);
  };
  useEffect(() => {
    const view = self.current!.closest('.map-view');
    /** Whether the press that goes on, or went last, closed the menu. */
    let closing = false;
    /** Whether the last click did: a second one right after it is a double click. */
    let closed = false;
    const hear = (event: Event) => {
      const outside = !(event.target as Element).closest('.map-layers, .map-controls, .map-tools');
      const wasOpen = isOpen.current && outside;
      let taken = closing;
      if (event.type === 'pointerdown') {
        // Another finger belongs to the press of the first.
        if ((event as PointerEvent).isPrimary !== false || !closing) {
          closing = wasOpen;
        }
        taken = closing;
      } else if (event.type === 'click' || event.type === 'dblclick') {
        const { detail } = event as MouseEvent;
        // 0: a key or a script, which presses nothing.
        taken = outside && (wasOpen || (detail === 1 && closing) || (closed && (detail > 1 || event.type === 'dblclick')));
        closed = taken;
      }
      if (!taken) {
        return;
      }
      event.stopPropagation();
      if (wasOpen) {
        isOpen.current = false;
        close();
      }
    };
    // On their way down, before anything drawn on the map hears them. Always there, as the
    // press goes on after the menu closed.
    for (const type of GESTURE) {
      view?.addEventListener(type, hear, { capture: true, passive: true });
    }
    return () => {
      for (const type of GESTURE) {
        view?.removeEventListener(type, hear, true);
      }
    };
  }, []);
  const closeNow = useRef(close);
  closeNow.current = close;
  // Wherever the focus is in the card. What closes or steps back by Escape itself hears the key
  // first and keeps it, and an open dialog closes alone.
  useEffect(() => {
    if (!open) {
      return;
    }
    const root = self.current!.getRootNode() as Document | ShadowRoot;
    const hear = (event: Event) => {
      if ((event as KeyboardEvent).key === 'Escape' && !root.querySelector('dialog[open]')) {
        event.stopPropagation();
        closeNow.current();
      }
    };
    root.addEventListener('keydown', hear);
    return () => root.removeEventListener('keydown', hear);
  }, [open]);
  useSectionFocusFallback(self, 'the button of the map layers');
  // A row goes with its layer, as with a new drawing: read here, while it is still on the page.
  const inMenu = open && holdsFocus(self.current?.querySelector('.map-layers-menu') ?? null);
  useLayoutEffect(() => {
    if (inMenu && !holdsFocus(self.current!.querySelector('.map-layers-menu'))) {
      console.debug('roborock-dashboard-card: the focused map layer went; the focus goes to the button of the map layers');
      focusIfLost(button.current!);
    }
  });
  const name = t('map.layers');
  const said = hidden.length > 0 ? t('map.hidden', { what: hidden.join(', ').toLowerCase() }) : null;
  const changed = said !== null || items.some((item) => item.extra && item.on);
  return (
    <div class="map-layers" ref={self}>
      <button
        ref={button}
        type="button"
        class={changed ? 'map-layers-button changed' : 'map-layers-button'}
        aria-expanded={open}
        aria-label={said === null ? name : `${name}. ${said}`}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon name="layers" size={22} />
        {said !== null && <span>{said}</span>}
      </button>
      {open && (
        <div class="map-layers-menu setting-list plain" role="group" aria-label={name}>
          <span class="map-layers-title" aria-hidden="true">
            {name}
          </span>
          {items.map((item) => (
            <SettingRow key={item.key} label={item.label} checked={item.on} onTap={() => item.set(!item.on)} />
          ))}
        </div>
      )}
    </div>
  );
}
