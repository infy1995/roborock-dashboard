import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useRef } from 'preact/hooks';
import { CLEANING_PLACES, DOCK_PLACES, focusFirstIfLost, focusIfLost, holdsFocus, useWetDryFocusFallback } from './focus';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('useWetDryFocusFallback', () => {
  function Part({ places }: { places: typeof DOCK_PLACES }) {
    const self = useRef<HTMLButtonElement>(null);
    useWetDryFocusFallback(self, 'part', places);
    return h('button', { ref: self });
  }
  const PILL = '<button class="station-action"></button>';
  const dock = (inside: string) => `<section class="wet-dry-dock">${inside}</section>`;
  const clean = (inside: string) => `<section class="wet-dry-clean">${inside}</section>`;
  const PROGRAM = '<div class="wet-dry-program"></div>';
  const THIS = '<section class="this-clean"></section>';

  it.each<[string, typeof DOCK_PLACES, string, string, string]>([
    ['the dock', DOCK_PLACES, dock(PROGRAM + PILL) + clean('<button class="setting-row"></button>'), '.station-action', 'the first button'],
    ['the dock', DOCK_PLACES, dock(PROGRAM) + THIS, '.wet-dry-program', 'the dock program'],
    ['the dock', DOCK_PLACES, dock(''), '.wet-dry-dock', 'the dock'],
    ['the dock', DOCK_PLACES, THIS, '.this-clean', 'this clean'],
    ['the dock', DOCK_PLACES, clean('<button class="setting-row"></button>'), '.panel', 'the panel'],
    ['the cleaning', CLEANING_PLACES, dock(PILL) + clean('<div class="setting-row"></div><button class="setting-row"></button>'), 'button.setting-row', 'a row of Clean'],
    ['the cleaning', CLEANING_PLACES, dock(PILL) + clean('<div class="setting-row"></div>'), '.setting-row', 'a row of Clean'],
    ['the cleaning', CLEANING_PLACES, dock(PILL) + '<section class="this-clean"><button class="setting-row"></button></section>', '.setting-row', 'a row of This clean'],
    ['the cleaning', CLEANING_PLACES, dock(PILL) + THIS, '.this-clean', 'this clean'],
    ['the cleaning', CLEANING_PLACES, dock(PILL), '.panel', 'the panel'],
  ])('goes in the order of %s (%#)', async (_, places, others, selector, name) => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    document.body.innerHTML = `<div class="panel">${others}</div><div id="part"></div>`;
    const root = document.getElementById('part')!;
    await act(() => render(h(Part, { places }), root));
    root.querySelector('button')!.focus();
    await act(() => render(null, root));
    expect(document.activeElement).toBe(document.querySelector(selector));
    expect(debug.mock.calls).toEqual([['roborock-dashboard-card: controls: the focused part went; the focus goes to %s', name]]);
  });
});

describe('focusIfLost', () => {
  it('focuses the target only when nothing on the page has the focus', () => {
    document.body.innerHTML = '<button id="a"></button><button id="b"></button>';
    const [a, b] = [...document.querySelectorAll('button')];
    expect(focusIfLost(a)).toBe(true);
    expect(document.activeElement).toBe(a);
    expect(focusIfLost(b)).toBe(false);
    expect(document.activeElement).toBe(a);
  });
});

describe('focusFirstIfLost', () => {
  it('gives a lost focus to the first candidate that takes it, in their order', () => {
    // A div without tabindex cannot take the focus: it is passed over.
    document.body.innerHTML = '<div id="no"></div><button id="a"></button><button id="b"></button>';
    const [no, a, b] = ['no', 'a', 'b'].map((id) => document.getElementById(id)!);
    expect(focusFirstIfLost([null, no, a, b])).toBe(a);
    expect(document.activeElement).toBe(a);
  });

  it('leaves a focus that is elsewhere, and says when none took it', () => {
    document.body.innerHTML = '<button id="a"></button><button id="b"></button><div id="no"></div>';
    const [a, b, no] = ['a', 'b', 'no'].map((id) => document.getElementById(id)!);
    b.focus();
    expect(focusFirstIfLost([a])).toBeNull();
    expect(document.activeElement).toBe(b);
    b.blur();
    expect(focusFirstIfLost([no, undefined])).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('holdsFocus', () => {
  it('is whether the focus is inside the element', () => {
    document.body.innerHTML = '<div id="in"><button></button></div><button id="out"></button>';
    const inside = document.getElementById('in')!;
    expect(holdsFocus(inside)).toBe(false);
    inside.querySelector('button')!.focus();
    expect(holdsFocus(inside)).toBe(true);
    document.getElementById('out')!.focus();
    expect(holdsFocus(inside)).toBe(false);
  });

  it('is false for no element', () => {
    expect(holdsFocus(null)).toBe(false);
  });

  it('sees the focus inside a shadow root', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<section><button></button></section>';
    const section = shadow.querySelector('section')!;
    expect(holdsFocus(section)).toBe(false);
    shadow.querySelector('button')!.focus();
    expect(holdsFocus(section)).toBe(true);
  });
});
