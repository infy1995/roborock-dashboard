import { createTranslator } from '../i18n';
import { mount } from '../testing/fake-hass';
import { ErrorNotice, Notice } from './notice';

const t = createTranslator('en');

describe('notice', () => {
  it('announces a plain notice politely', async () => {
    const root = await mount(<Notice>{t('notice.loading')}</Notice>);
    expect(root.querySelector('[role="status"]')?.textContent).toBe('Loading…');
  });

  it('tells a missing record from a missing vacuum', async () => {
    const root = await mount(<ErrorNotice code="not_found" record t={t} />);
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'This clean was not found. The vacuum may no longer have it.',
    );
    const other = await mount(<ErrorNotice code="unavailable" record later t={t} />);
    expect(other.textContent).toBe('The data is not available right now. Come back to it in a moment.');
  });

  it('does not promise the data where nothing asks for it again', async () => {
    const said = async (language: string) =>
      (await mount(<ErrorNotice code="unavailable" later t={createTranslator(language)} />)).textContent;
    expect(await said('en')).toBe('The data is not available right now. Come back to it in a moment.');
    expect(await said('pl')).toBe('Dane są teraz niedostępne. Zajrzyj tu ponownie za chwilę.');
  });

  it.each([
    ['not_found', t('notice.not_found')],
    ['unavailable', t('notice.unavailable')],
    ['invalid_format', 'The data could not be loaded (invalid_format). Reload the page.'],
    ['unknown', 'The data could not be loaded (unknown). Reload the page.'],
    [
      'unknown_command',
      'The Roborock Dashboard integration is not running yet. If this message stays, check in Home Assistant ' +
        'that it is added. The card asks again by itself.',
    ],
    [
      'connection_lost',
      'The data could not be loaded (connection_lost). ' +
        'The card waits for Home Assistant and asks again by itself.',
    ],
  ])('says what a command failed with %s means', async (code, text) => {
    const root = await mount(<ErrorNotice code={code} t={t} />);
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(text);
  });

  it('says in Polish that the card asks again', async () => {
    const root = await mount(<ErrorNotice code="connection_lost" t={createTranslator('pl')} />);
    expect(root.textContent).toBe(
      'Nie udało się wczytać danych (connection_lost). ' +
        'Karta czeka na Home Assistant i sama zapyta ponownie.',
    );
  });
});
