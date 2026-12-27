// A legend under the map: a sign and a text for each kind of what a layer shows, in a group
// with the name of the layer. It tells a screen reader what is on the map, as the drawings
// themselves are hidden from it.
import type { ComponentChildren } from 'preact';

/** The size of a sign, in pixels, as on the map. */
export const SIGN = 16;

export function MapLegend({ label, rows, note }: {
  label: string;
  /** `sign`: what is in the picture of a row, whose own size is `box`. */
  rows: readonly { key: string; box: number; sign: ComponentChildren; text: string; /** Only keeps its place: nobody sees or hears it. */ held?: boolean }[];
  note?: string;
}) {
  return (
    <div class="map-legend" role="group" aria-label={label} aria-hidden={rows.every(({ held }) => held) || undefined}>
      <span class="legend-rows">
        {rows.map(({ key, box, sign, text, held }) => (
          <span key={key} class={held ? 'held' : undefined}>
            <svg width={SIGN} height={SIGN} viewBox={`0 0 ${box} ${box}`} aria-hidden="true">
              {sign}
            </svg>
            {text}
          </span>
        ))}
      </span>
      {note !== undefined && <p class="control-note map-note">{note}</p>}
    </div>
  );
}
