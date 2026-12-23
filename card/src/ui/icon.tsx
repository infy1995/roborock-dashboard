import { ICONS, type IconName } from './icons';
import { glyphOf } from './kinds';

type IconProps = { size?: number; label?: string } & (
  | { name: IconName; kind?: never }
  | { kind: string; name?: never }
);

/**
 * An icon of the card: a meaning (`name`) or an obstacle type (`kind`, drawn
 * with the glyph of `kinds.ts`, so an obstacle looks the same wherever it
 * appears). Without a label it is only decoration, hidden from assistive
 * technology (the text beside it says what it means); with one it is an image
 * of that name.
 */
export function Icon({ name, kind, size = 18, label }: IconProps) {
  const d = kind === undefined ? ICONS[name] : glyphOf(kind);
  return (
    <svg
      class="icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      {...(label === undefined ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': label })}
    >
      <path d={d} />
    </svg>
  );
}

/** What was tapped waits for its answer or its new value: a ring that turns where its icon stood; dimmed for one that is not sent yet (`waiting`). */
export function Spinner({ size = 20, waiting }: { size?: number; waiting?: boolean }) {
  return (
    <svg class={`icon control-spinner${waiting ? ' waiting' : ''}`} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-opacity=".3" stroke-width="2.5" />
      <path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
    </svg>
  );
}
