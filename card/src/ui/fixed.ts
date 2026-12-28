import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Form } from './form';

/**
 * Whether the card is as high as the window and its columns scroll on their own: in a
 * panel view, in a form with columns, in a window that is high enough (`useTall`).
 * Logged as it changes.
 */
export function useFixed(panel: boolean, form: Form, tall: boolean): boolean {
  const fixed = panel && (form === 'medium' || form === 'wide') && tall;
  const wasFixed = useRef(false);
  useLayoutEffect(() => {
    if (fixed !== wasFixed.current) {
      wasFixed.current = fixed;
      console.debug(
        fixed
          ? 'roborock-dashboard-card: the columns of the panel view scroll on their own'
          : 'roborock-dashboard-card: the page scrolls',
      );
    }
  }, [fixed]);
  return fixed;
}
