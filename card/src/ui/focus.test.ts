import { focusIfLost, holdsFocus } from './focus';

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
