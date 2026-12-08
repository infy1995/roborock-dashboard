import { createRef } from 'preact';
import { mount } from '../testing/fake-hass';
import { Section } from './section';

afterEach(() => document.body.replaceChildren());

describe('the section', () => {
  it('is a section with the shared class, its own after it, and the shared title', async () => {
    const root = await mount(
      <Section class="totals" title="Totals">
        <p>All</p>
      </Section>,
    );
    const section = root.querySelector('section')!;
    expect(section.className).toBe('section totals');
    expect(section.firstElementChild!.outerHTML).toBe('<h3 class="section-title">Totals</h3>');
    // No name of its own: it is not a landmark unless it scrolls on its own.
    expect(section.getAttribute('aria-label')).toBeNull();
  });

  it('has no title without one, the warning variant, and what a box that scrolls needs', async () => {
    const ref = createRef<HTMLElement>();
    const root = await mount(
      <Section class="now-warnings" warning sectionRef={ref} tabIndex={0} role="region" aria-label="Warnings">
        <ul />
      </Section>,
    );
    const section = root.querySelector('section')!;
    expect(ref.current).toBe(section);
    expect(section.className).toBe('section section-warning now-warnings');
    expect(section.querySelector('h3')).toBeNull();
    expect(['tabindex', 'role', 'aria-label'].map((name) => section.getAttribute(name))).toEqual([
      '0',
      'region',
      'Warnings',
    ]);
  });
});
