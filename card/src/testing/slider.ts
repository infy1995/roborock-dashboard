// Moves a slider of the card in a unit test, by a pointer and by keys.
import { act } from 'preact/test-utils';

/** Sends an event to the slider: of a key, of a pointer, or another one. */
export const fire = (input: HTMLInputElement, type: string, init: { isPrimary?: boolean; pointerId?: number; button?: number; key?: string } = {}) =>
  act(() => {
    const Event_ = type.startsWith('key') ? KeyboardEvent : type.startsWith('pointer') ? MouseEvent : Event;
    const event = new Event_(type, { bubbles: true, ...init });
    if (type.startsWith('pointer')) {
      // jsdom has no PointerEvent: a mouse event with the main pointer's flag stands in.
      Object.defineProperty(event, 'isPrimary', { value: init.isPrimary ?? true });
      Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
    }
    input.dispatchEvent(event);
  });

/** Puts the thumb on a step, as the browser does while it is dragged or a key is pressed. */
export const move = async (input: HTMLInputElement, to: number) => {
  input.value = String(to);
  await fire(input, 'input');
};

export const key = (input: HTMLInputElement, name: string) => fire(input, 'keydown', { key: name });

/** Lets this much of the fake time pass. */
export const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
