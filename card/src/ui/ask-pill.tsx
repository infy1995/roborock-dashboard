// The pill under a line that says that something has not come: the one tap that asks the
// integration for it (the photos of a patrol, the map of a past clean). While it waits
// it keeps its place with the ring; it gives the focus on as it goes.
import { useRef } from 'preact/hooks';
import { ActionButton } from './controls';
import { useFocusFallback } from './focus';
import type { IconName } from './icons';

export function AskPill({
  class: more,
  icon,
  label,
  waiting,
  targets,
  said,
  onPress,
}: {
  class: string;
  icon: IconName;
  label: string;
  waiting: boolean;
  /** Where the focus goes, and how it is logged, when the button goes with it (`useFocusFallback`). */
  targets: Parameters<typeof useFocusFallback>[1];
  said: Parameters<typeof useFocusFallback>[2];
  onPress(): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useFocusFallback(button, targets, said);
  return (
    <ActionButton
      class={`control ask-pill ${more}`}
      icon={icon}
      label={label}
      disabled={waiting}
      pending={waiting}
      buttonRef={button}
      onPress={onPress}
    />
  );
}
