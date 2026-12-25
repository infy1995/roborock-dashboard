import { mount } from '../testing/fake-hass';
import { createTranslator } from '../i18n';
import { InfoLine, MapNote, NoMapLine } from './no-map-line';

afterEach(() => document.body.replaceChildren());

describe('NoMapLine', () => {
  it('is a line with the info icon and the text, as the boards draw it', async () => {
    const root = await mount(<NoMapLine>No map</NoMapLine>);
    const line = root.querySelector('p.no-map')!;
    expect(line.textContent).toBe('No map');
    expect(line.querySelector('svg')).not.toBeNull();
  });

  it('is drawn as any other line with that icon, which is no sign of a missing map', async () => {
    const root = await mount(<InfoLine>Said</InfoLine>);
    expect(root.querySelector('p.info-line:not(.no-map) > svg')).not.toBeNull();
    expect((await mount(<NoMapLine>No map</NoMapLine>)).querySelector('p.info-line.no-map')).not.toBeNull();
  });
});

describe('the line under the map of before a patrol', () => {
  it.each([
    ['en', 'The map from before the patrol. It does not show where the vacuum is.'],
    ['pl', 'Mapa sprzed patrolu. Nie pokazuje, gdzie jest robot.'],
  ])('is there while that map is shown, and not by an integration that does not tell (%s)', async (language, words) => {
    const t = createTranslator(language);
    const text = async (kept?: boolean) => (await mount(<MapNote live={{ map_before_patrol: kept }} t={t} />)).textContent;
    expect(await text(true)).toBe(words);
    expect(await text(false)).toBe('');
    expect(await text()).toBe('');
  });
});
