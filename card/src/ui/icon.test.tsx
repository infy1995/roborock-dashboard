import { mount } from '../testing/fake-hass';
import { Icon } from './icon';
import { ICONS } from './icons';

afterEach(() => document.body.replaceChildren());

describe('an icon', () => {
  it('is hidden from assistive technology without a label', async () => {
    const svg = (await mount(<Icon name="photos" />)).querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.hasAttribute('role')).toBe(false);
    expect(svg.getAttribute('width')).toBe('18');
    expect(svg.querySelector('path')!.getAttribute('d')).toBe(ICONS.photos);
  });

  it('is an image with a label, and has the size it is given', async () => {
    const svg = (await mount(<Icon name="close" label="Close" size={24} />)).querySelector('svg')!;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('Close');
    expect(svg.hasAttribute('aria-hidden')).toBe(false);
    expect(svg.getAttribute('height')).toBe('24');
  });
});
