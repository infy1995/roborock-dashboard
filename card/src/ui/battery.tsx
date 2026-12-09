// The battery beside its level in the header, drawn as Home Assistant draws its
// battery icons: an upright outline filled to the level, with a bolt while it
// charges. Only decoration: the text beside it says the level.

/** At this level or below the battery takes the colour of a warning. */
export const LOW_BATTERY = 20;

/** The inside of the outline that the level fills, from the bottom. */
const INSIDE = { x: 8.5, bottom: 20.5, width: 7, height: 15 };

export function BatteryIcon({ level, charging }: { level: number | null; charging: boolean }) {
  const share = level === null ? 0 : Math.min(Math.max(level, 0), 100) / 100;
  const filled = INSIDE.height * share;
  const low = level !== null && level <= LOW_BATTERY;
  return (
    <svg class={low ? 'battery-icon low' : 'battery-icon'} viewBox="0 0 24 24" aria-hidden="true">
      <rect class="battery-cap" x="10" y="1.75" width="4" height="2.25" rx="0.5" />
      <rect class="battery-shell" x="7.25" y="4" width="9.5" height="17.75" rx="1.5" />
      {filled > 0 && (
        <rect
          class="battery-level"
          x={INSIDE.x}
          y={INSIDE.bottom - filled}
          width={INSIDE.width}
          height={filled}
          rx="0.5"
        />
      )}
      {charging && <path class="battery-bolt" d="M13.25 7.5 9.5 13.5h2.75l-1.5 5 3.75-6.25h-2.75z" />}
    </svg>
  );
}
