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
