// The "Photos" panel. For now it only subscribes to the saved photos; what shows
// them is still to be built.
import type { PanelProps } from '../../card/panels';

export function PhotosPanel({ data }: PanelProps) {
  data.usePhotos();
  return null;
}
