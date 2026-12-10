// The plain line that stands in Scena where there is no map: the info icon and
// what is missing. One for Now ("No map") and for History ("No map of this clean
// is kept"), as the boards draw both.
import type { ComponentChildren } from 'preact';
import { Icon } from './icon';

export function NoMapLine({ children }: { children: ComponentChildren }) {
  return (
    <p class="no-map">
      <Icon name="info" size={20} />
      {children}
    </p>
  );
}
