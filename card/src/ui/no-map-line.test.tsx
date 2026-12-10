import { mount } from '../testing/fake-hass';
import { NoMapLine } from './no-map-line';

afterEach(() => document.body.replaceChildren());

describe('NoMapLine', () => {
  it('is a line with the info icon and the text, as the boards draw it', async () => {
    const root = await mount(<NoMapLine>No map</NoMapLine>);
    const line = root.querySelector('p.no-map')!;
    expect(line.textContent).toBe('No map');
    expect(line.querySelector('svg')).not.toBeNull();
  });
});
