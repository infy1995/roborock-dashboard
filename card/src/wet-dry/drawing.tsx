// The vacuum as the boards draw it, on its dock or on the floor: the brush in the primary
// colour while it works, air beside it while it dries, all grey while its state is not that
// of now. Decoration: the pill and the sections say the same in words.
import type { Drawn } from './scene';

export function WetDryDrawing({ ground, brush, air, away }: Drawn) {
  return (
    <div class={away ? 'wet-dry-drawing away' : 'wet-dry-drawing'} aria-hidden="true">
      <svg viewBox="0 0 150 156" width="120" height="124.8">
        <path d="M88 6 Q104 4 104 14 L92 52" />
        <rect x="66" y="50" width="34" height="58" rx="9" transform="rotate(8 83 79)" />
        <path d="M70 74 h31" />
        <rect x="69" y="54" width="29" height="18" rx="5" transform="rotate(8 83 63)" />
        <path d="M72 108 L62 122" />
        <rect x="34" y="118" width="62" height="20" rx="9" />
        <circle class={brush ? 'wet-dry-brush works' : 'wet-dry-brush'} cx="44" cy="128" r="8" />
        {ground === 'dock' && <path class="wet-dry-dock" d="M20 146 H122 V60 Q122 54 128 54 M20 146 V138" />}
        {ground === 'floor' && <path class="wet-dry-floor" d="M14 146 H136" />}
        {air && <path class="wet-dry-air" d="M8 118 q6 -5 0 -10 M18 114 q6 -5 0 -10" />}
      </svg>
    </div>
  );
}
