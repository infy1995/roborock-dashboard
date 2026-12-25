// The button in the upper right corner of the map of "Now" and its menu: one switch for each
// layer of the map. What each switch does is the caller's; the menu only lists them.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Translate } from '../i18n';
import { holdsFocus, useSectionFocusFallback } from './focus';
import { Icon } from './icon';
import { SettingRow } from './setting-list';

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
 * The menu closes by its button, by Escape and by a tap on the map, which does nothing else:
 * it chooses no room and opens no obstacle.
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
  const close = () => {
    // Before the menu goes with the focus in it.
    if (holdsFocus(self.current)) {
      button.current!.focus({ preventScroll: true });
    }
    setOpen(false);
  };
  useEffect(() => {
    const view = self.current!.closest('.map-view');
    if (!open || !view) {
      return undefined;
    }
    // On its way down, before anything drawn on the map hears it.
    const onClick = (event: Event) => {
      if ((event.target as Element).closest('.map-layers, .map-controls, .map-tools')) {
        return;
      }
      event.stopPropagation();
      close();
    };
    view.addEventListener('click', onClick, true);
    return () => view.removeEventListener('click', onClick, true);
  }, [open]);
  useSectionFocusFallback(self, 'the button of the map layers');
  const name = t('map.layers');
  const said = hidden.length > 0 ? t('map.hidden', { what: hidden.join(', ').toLowerCase() }) : null;
  const changed = said !== null || items.some((item) => item.extra && item.on);
  return (
    <div
      class="map-layers"
      ref={self}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          close();
        }
      }}
    >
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
