import { render } from 'preact';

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

// What a file leaves on the page goes before jsdom does: a timer of it would draw without one.
afterAll(() => {
  for (const root of document.body.children) {
    render(null, root);
  }
});
