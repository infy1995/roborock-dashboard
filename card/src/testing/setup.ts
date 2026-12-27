import { render } from 'preact';
import { act } from 'preact/test-utils';

// Runs before every test file. jsdom has no canvas and reports an error when one
// is asked for, so there is no context; the tests of reading a picture replace
// this. Assigned rather than spied on, so that restoring mocks keeps it.
HTMLCanvasElement.prototype.getContext = (() =>
  null) as typeof HTMLCanvasElement.prototype.getContext;

// jsdom has no modal dialog: a minimal one, as browsers have it, only where it
// lacks one. `showModal` opens it as modal and focuses its `autofocus` element;
// `close` closes an open one and tells so as a task later; `:modal` matches a
// dialog opened so.
if (!('showModal' in HTMLDialogElement.prototype)) {
  const modal = new WeakSet<Element>();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
      modal.add(this);
      this.querySelector<HTMLElement>('[autofocus]')!.focus();
    },
    close(this: HTMLDialogElement) {
      if (!this.open) {
        return;
      }
      this.removeAttribute('open');
      modal.delete(this);
      setTimeout(() => this.dispatchEvent(new Event('close')));
    },
  });
  const matches = Element.prototype.matches;
  Element.prototype.matches = function (this: Element, selectors: string) {
    return selectors === ':modal' ? modal.has(this) : matches.call(this, selectors);
  } as typeof matches;
}

// jsdom lays nothing out: nothing stands at any place.
Document.prototype.elementFromPoint ??= () => null;

// The card stores the zoom of the map, which must not reach the next test.
beforeEach(() => localStorage.clear());

/**
 * Unmounts what stands on the page. In `act`, which runs the clean-up of the effects at
 * once: Preact leaves it to a frame, and after the last test there is none any more.
 */
function unmountPage(): void {
  void act(() => {
    for (const root of [...document.body.children]) {
      render(null, root);
    }
  });
}

// The tests clear the page with `document.body.replaceChildren()`. Taking an element off the page does
// not unmount what was drawn in it: its timers went on, and one that ended after its file drew without jsdom.
const replaceChildren = document.body.replaceChildren;
document.body.replaceChildren = function (this: HTMLElement, ...nodes: (Node | string)[]): void {
  unmountPage();
  replaceChildren.apply(this, nodes);
};

// How long Preact waits at most for the frame of an effect (35 ms), and a little more.
const EFFECTS_MS = 40;
const later = setTimeout;

// What a file leaves on the page goes before jsdom does, for the same reason. Then the effects of what was
// drawn outside `act` get their time. By the clock, not a frame: a test that replaced the clock may have stopped those.
afterAll(async () => {
  unmountPage();
  await new Promise<void>((done) => later(done, EFFECTS_MS));
});
