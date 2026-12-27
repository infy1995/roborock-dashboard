import { h, render } from 'preact';
import { useEffect } from 'preact/hooks';
import { act } from 'preact/test-utils';

// The modal dialog the tests give jsdom behaves as a browser's.
it('tells of a close only when the dialog was open', async () => {
  const dialog = document.body.appendChild(document.createElement('dialog'));
  dialog.innerHTML = '<button autofocus>Back</button>';
  const closes = vi.fn();
  dialog.addEventListener('close', closes);
  dialog.close();
  await new Promise((done) => setTimeout(done));
  expect(closes).not.toHaveBeenCalled();
  dialog.showModal();
  expect(dialog.open).toBe(true);
  expect(dialog.matches(':modal')).toBe(true);
  expect(document.activeElement).toBe(dialog.querySelector('button'));
  dialog.close();
  expect(dialog.matches(':modal')).toBe(false);
  await new Promise((done) => setTimeout(done));
  expect(closes).toHaveBeenCalledTimes(1);
  dialog.remove();
});

// Else a timer of it ends after its file, when there is no page to draw on.
it('ends the effects of what stood on the page as a test clears it', async () => {
  const ended = vi.fn();
  const Waiting = () => {
    useEffect(() => ended, []);
    return null;
  };
  const root = document.body.appendChild(document.createElement('div'));
  await act(() => render(h(Waiting, null), root));
  expect(ended).not.toHaveBeenCalled();
  document.body.replaceChildren();
  expect(ended).toHaveBeenCalledTimes(1);
  expect(document.body.children).toHaveLength(0);
});
