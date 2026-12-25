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
  const observer = useRef<IntersectionObserver | null>(null);
  const watched = useRef<Element | null>(null);

  // The element may be another one after a render, or none.
  const watch = () => {
    if (observer.current === null || ref.current === watched.current) {
      return;
    }
    observer.current.disconnect();
    inView.current = false;
    watched.current = ref.current;
    if (ref.current) {
      observer.current.observe(ref.current);
    }
  };

  const check = () =>
    // The ref may be cleared before the cleanup that stops the reports.
    setVisible(
      ref.current?.isConnected === true && inView.current && document.visibilityState === 'visible',
    );

  // Every render: a card attached again is not announced to the observer of a
  // page that never saw it leave, but it gets a new state to render.
  useEffect(() => {
    watch();
    check();
  });

  useEffect(() => {
    if (typeof IntersectionObserver !== 'undefined') {
      observer.current = new IntersectionObserver((entries) => {
        inView.current = entries[entries.length - 1].isIntersecting;
        check();
      });
      watch();
    }
    document.addEventListener('visibilitychange', check);
    return () => {
      observer.current?.disconnect();
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  return visible;
}
