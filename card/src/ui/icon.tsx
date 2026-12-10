import { ICONS, type IconName } from './icons';

/**
 * An icon of the card. Without a label it is only decoration, hidden from
 * assistive technology (the text beside it says what it means); with one it is
 * an image of that name.
 */
export function Icon({ name, size = 18, label }: { name: IconName; size?: number; label?: string }) {
  return (
    <svg
      class="icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      {...(label === undefined ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': label })}
    >
      <path d={ICONS[name]} />
    </svg>
  );
}
