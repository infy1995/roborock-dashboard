import { focusFirstIfLost, focusIfLost, holdsFocus } from './focus';

afterEach(() => document.body.replaceChildren());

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
