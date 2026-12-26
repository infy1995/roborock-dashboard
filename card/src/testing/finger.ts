import { h, render } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { vi } from 'vitest';
import { useTapGuard } from '../ui/taps';

function Guard() {
  const self = useRef<HTMLElement>(null);
  useTapGuard(self);
  return h('i', { ref: self });
}

/** What a finger sends from its touch to its click, all at one place of the screen unless told. */
export function finger(on: Element, [clientX, clientY] = [100, 100]): Promise<void> {
  const init = { bubbles: true, cancelable: true, composed: true, clientX, clientY, detail: 1 };
  const pointer = { ...init, isPrimary: true, pointerType: 'touch' };
  return act(() => {
    on.dispatchEvent(new PointerEvent('pointerdown', pointer));
    on.dispatchEvent(new PointerEvent('pointerup', pointer));
    on.dispatchEvent(new MouseEvent('mousedown', init));
    on.dispatchEvent(new PointerEvent('click', pointer));
  });
}

/**
 * The rule of ui/taps.ts for the whole page of a test, as Shell has it for its card, and a
 * clock that stands still until told. `leave` ends both.
 */
export async function guardTaps(): Promise<{ later(ms: number): void; leave(): void }> {
  let now = 1_000_000;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const host = document.body.appendChild(document.createElement('div'));
  await act(() => render(h(Guard, null), host));
  return {
    later: (ms) => void (now += ms),
    leave: () => {
      act(() => render(null, host));
      host.remove();
      clock.mockRestore();
    },
  };
}
