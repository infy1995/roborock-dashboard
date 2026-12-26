// The battery beside its level in the header, drawn as Home Assistant draws its
// battery icons: an upright outline filled to the level, and while it charges a slimmer
// one with a bolt beside it, so that the bolt never covers the level. Only decoration: the
// text beside it says the level.
import { ownBatteryCharging } from './own-icons';

/** At this level or below the battery takes the colour of a warning. */
export const LOW_BATTERY = 20;

/** The inside of the outline that the level fills, from the bottom; and that of the one beside a bolt. */
const INSIDE = { x: 8.5, bottom: 20.5, width: 7, height: 15 };
const INSIDE_CHARGING = { x: 5, bottom: 19, width: 5, height: 13 };

export function BatteryIcon({ level, charging }: { level: number | null; charging: boolean }) {
  const share = level === null ? 0 : Math.min(Math.max(level, 0), 100) / 100;
  const inside = charging ? INSIDE_CHARGING : INSIDE;
  const filled = inside.height * share;
  const low = level !== null && level <= LOW_BATTERY;
  return (
    <svg class={low ? 'battery-icon low' : 'battery-icon'} viewBox="0 0 24 24" aria-hidden="true">
      {charging ? (
        <path class="battery-charging" d={ownBatteryCharging} />
      ) : (
        <>
          <rect class="battery-cap" x="10" y="1.75" width="4" height="2.25" rx="0.5" />
          <rect class="battery-shell" x="7.25" y="4" width="9.5" height="17.75" rx="1.5" />
        </>
      )}
      {filled > 0 && (
        <rect
          class="battery-level"
          x={inside.x}
          y={inside.bottom - filled}
          width={inside.width}
          height={filled}
          rx="0.5"
        />
      )}
    </svg>
  );
}
