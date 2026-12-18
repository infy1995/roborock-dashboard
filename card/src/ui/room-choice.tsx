// What to clean (Whole home or Rooms) and the rooms chosen on the map of "Now".
// The rooms of the map come from `map_rooms` (data/map-rooms.ts); a room is
// chosen by a tap inside it (a tap that hits no pin, ui/map-picture.tsx) or by
// its name on the map, which is a button (Tab, Enter or Space). The order of the
// taps does not count, as in the Roborock app, which sends the same command: a
// chosen room has a check, never a number.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { CleanTarget } from '../data/controls';
import {
  dimMask,
  roomAt,
  roomsCall,
  roomsOf,
  type MapRoomsState,
  type RoomGrid,
} from '../data/map-rooms';
import type { CleaningPayload } from '../data/types';
import { roomName } from '../format/labels';
import type { Translate } from '../i18n';
import { Icon } from './icon';
import type { OverlayPlace } from './map-picture';

export type CleanArea = 'whole' | 'rooms';

/** The choice of what Clean cleans, shared by the Clean section and the map. */
export interface RoomChoice {
  /** What Clean cleans: Rooms only while the rooms of the map are known. */
  area: CleanArea;
  /** The rooms of the map; null while they are not known. */
  grid: RoomGrid | null;
  /** The rooms chosen, in the order of the taps (which does not count). */
  chosen: readonly number[];
  /** The names of the rooms of the map, by id. */
  names: Record<string, string>;
  choose(area: CleanArea): void;
  /** Adds a room, or removes it if it was chosen. */
  toggle(id: number): void;
}

interface Held {
  area: CleanArea;
  chosen: number[];
  /** The flag of the map the rooms were chosen on. */
  map: number | null;
}

/**
 * The choice of what to clean. It starts with the whole home. A grid that is
 * being read anew keeps the last one meanwhile. Another map clears the chosen
 * rooms and stays in Rooms; a new version of the same map keeps those it still
 * has.
 */
export function useRoomChoice(rooms: MapRoomsState, names: Record<string, string>): RoomChoice {
  const kept = useRef<RoomGrid | null>(null);
  if (rooms.status === 'ready') {
    kept.current = rooms.grid;
  } else if (rooms.status !== 'loading') {
    kept.current = null;
  }
  const grid = kept.current;
  const [held, setHeld] = useState<Held>({ area: 'whole', chosen: [], map: null });
  useEffect(() => {
    if (!grid) {
      return;
    }
    setHeld((old) => {
      const map = grid.payload.map;
      if (old.map !== null && old.map !== map) {
        if (old.chosen.length > 0) {
          console.debug('roborock-dashboard-card: rooms: another map; the choice is cleared');
        }
        return { ...old, chosen: [], map };
      }
      const present = roomsOf(grid);
      const chosen = old.chosen.filter((id) => present.has(id));
      if (old.map === map && chosen.length === old.chosen.length) {
        return old;
      }
      if (chosen.length < old.chosen.length) {
        console.debug('roborock-dashboard-card: rooms: %s chosen, the others left the map', chosen.length);
      }
      return { ...old, chosen, map };
    });
  }, [grid]);
  const choose = (area: CleanArea) => {
    setHeld((old) => {
      if (old.area === area) {
        return old;
      }
      console.debug('roborock-dashboard-card: what to clean: %s', area);
      return { ...old, area };
    });
  };
  const toggle = (id: number) => {
    setHeld((old) => {
      const chosen = old.chosen.includes(id) ? old.chosen.filter((one) => one !== id) : [...old.chosen, id];
      console.debug('roborock-dashboard-card: rooms: %s chosen', chosen.length);
      return { ...old, chosen };
    });
  };
  return {
    area: held.area === 'rooms' && grid ? 'rooms' : 'whole',
    grid,
    chosen: grid ? held.chosen : [],
    names,
    choose,
    toggle,
  };
}

/** What Clean cleans now (data/controls.ts): the whole home, the chosen rooms, or none. */
export function choiceTarget(choice: RoomChoice, cleaning: CleaningPayload | null): CleanTarget {
  if (choice.area === 'whole' || !choice.grid) {
    return null;
  }
  return choice.chosen.length === 0 ? 'none' : roomsCall(choice.grid, choice.chosen, cleaning);
}

/** The most rooms Clean names; from one more it counts them. */
const NAMED = 2;

/** The text of Clean in Rooms; null for the whole home, which says its own. */
export function roomsLabel(choice: RoomChoice, t: Translate): string | null {
  if (choice.area === 'whole') {
    return null;
  }
  const { chosen } = choice;
  if (chosen.length === 0) {
    return t('controls.choose_rooms');
  }
  if (chosen.length > NAMED) {
    return t('controls.clean_room_count', { count: chosen.length });
  }
  return t('controls.clean_rooms', { rooms: chosen.map((id) => roomName(id, choice.names, t)!).join(', ') });
}

/** Chooses the room at a spot of the picture, if there is one; says whether there was. */
export function tapRoom(choice: RoomChoice, x: number, y: number): boolean {
  const id = choice.grid && roomAt(choice.grid, x, y);
  if (!id) {
    return false;
  }
  choice.toggle(id);
  return true;
}

/**
 * What to clean, as a group of two radio buttons: Whole home and Rooms (with
 * the count of the chosen rooms). Rooms is dimmed while the rooms of the map are
 * not known, with a line that says so; both are dimmed while the settings wait
 * (`disabled`). Never `disabled`, so that a focus on them stays.
 */
export function RoomTabs({ choice, disabled, t }: { choice: RoomChoice; disabled: boolean; t: Translate }) {
  const group = useRef<HTMLDivElement>(null);
  const known = choice.grid !== null;
  const offered = (area: CleanArea) => !disabled && (area === 'whole' || known);
  const pick = (area: CleanArea) => {
    if (offered(area)) {
      choice.choose(area);
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const area: CleanArea | null = ['ArrowLeft', 'ArrowUp'].includes(event.key)
      ? 'whole'
      : ['ArrowRight', 'ArrowDown'].includes(event.key)
        ? 'rooms'
        : null;
    if (area === null) {
      return;
    }
    event.preventDefault();
    if (offered(area)) {
      choice.choose(area);
      group.current?.querySelector<HTMLElement>(`[data-area="${area}"]`)?.focus();
    }
  };
  const count = choice.chosen.length;
  const tab = (area: CleanArea, label: string) => {
    const on = choice.area === area;
    return (
      <button
        type="button"
        role="radio"
        class="clean-tab"
        data-area={area}
        aria-checked={on ? 'true' : 'false'}
        aria-disabled={offered(area) ? undefined : 'true'}
        // One stop for the group, the one chosen; the arrows move between them.
        tabIndex={on ? 0 : -1}
        onClick={() => pick(area)}
      >
        {label}
      </button>
    );
  };
  return (
    <div class="clean-choice">
      <div role="radiogroup" class="clean-tabs" aria-label={t('rooms.what')} ref={group} onKeyDown={onKeyDown}>
        {tab('whole', t('rooms.whole'))}
        {tab('rooms', count > 0 ? t('rooms.rooms_count', { count }) : t('rooms.rooms'))}
      </div>
      {!known && <p class="clean-choice-line">{t('rooms.unknown')}</p>}
    </div>
  );
}

/** A fraction to four decimals, as the integration places a name. */
const rounded = (fraction: number) => String(Math.round(fraction * 1e4) / 1e4);

/**
 * The rooms over the map in Rooms: the others dimmed while some are chosen, and
 * the name of each room where the integration places it, a button that adds or
 * removes it (a check before the name of a chosen one). Under the pins, which a
 * tap hits first.
 */
export function RoomLayer({
  choice,
  place,
  disabled,
  t,
}: {
  choice: RoomChoice;
  place: OverlayPlace;
  disabled: boolean;
  t: Translate;
}) {
  const { grid, chosen } = choice;
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = chosen.join(' ');
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!grid || !context) {
      return;
    }
    const { width, height } = grid.payload;
    const pixels = context.createImageData(width, height);
    dimMask(grid.cells, new Set(chosen), pixels.data);
    context.putImageData(pixels, 0, 0);
  }, [grid, shown]);
  if (!grid) {
    return null;
  }
  const some = chosen.length > 0;
  return (
    <>
      <canvas
        ref={canvas}
        class="map-rooms-dim"
        width={grid.payload.width}
        height={grid.payload.height}
        aria-hidden="true"
      />
      {grid.payload.labels.map(({ id, x, y }) => {
        const on = chosen.includes(id);
        return (
          <button
            key={id}
            type="button"
            class={`map-room${on ? ' chosen' : some ? ' dim' : ''}`}
            data-room={id}
            aria-pressed={on ? 'true' : 'false'}
            aria-disabled={disabled ? 'true' : undefined}
            // As the pins: on a map that can move, only what the view shows.
            tabIndex={place.scale > 1 && !place.seen(x, y) ? -1 : 0}
            style={{ '--x': rounded(x), '--y': rounded(y) }}
            onClick={() => {
              if (!disabled) {
                choice.toggle(id);
              }
            }}
          >
            {on && (
              <span class="map-room-check">
                <Icon name="chosen" size={14} />
              </span>
            )}
            <span class="map-room-name">{roomName(id, choice.names, t)}</span>
          </button>
        );
      })}
    </>
  );
}
