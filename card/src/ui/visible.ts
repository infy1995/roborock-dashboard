// Whether an element can be seen: attached to the page, in the viewport and in
// a tab that is shown. Used to request a picture only then.
import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

/**
 * True while the element is attached to the page (Lovelace keeps views you left
 * detached in memory and stops sending them `hass`), intersects the viewport
 * and the document is visible. Without `IntersectionObserver` the viewport does
 * not count. Starts false, so nothing is requested before the first check. It
 * has no timers: the browser reports changes, and a render checks again.
 */
export function useVisible(ref: RefObject<Element | null>): boolean {
  const [visible, setVisible] = useState(false);
  const inView = useRef(typeof IntersectionObserver === 'undefined');

  const check = () =>
    // The ref may be cleared before the cleanup that stops the reports.
    setVisible(
      ref.current?.isConnected === true && inView.current && document.visibilityState === 'visible',
    );

  // Every render: a card attached again is not announced to the observer of a
  // page that never saw it leave, but it gets a new state to render.
  useEffect(check);

  useEffect(() => {
    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        inView.current = entries[entries.length - 1].isIntersecting;
        check();
      });
      observer.observe(ref.current!);
    }
    document.addEventListener('visibilitychange', check);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  return visible;
}
