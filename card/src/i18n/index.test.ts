import en from './en.json';
import { createTranslator, hasMessage, localeFor } from './index';
import pl from './pl.json';

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe('i18n', () => {
  it('has the same keys in both languages', () => {
    expect(Object.keys(pl).sort()).toEqual(Object.keys(en).sort());
  });

  it('has the same placeholders in both languages', () => {
    const polish: Record<string, string> = pl;
    for (const [key, text] of Object.entries(en)) {
      expect([key, placeholders(polish[key])]).toEqual([key, placeholders(text)]);
    }
  });

  it('is Polish for pl and English for anything else', () => {
    expect(localeFor('pl')).toBe('pl');
    expect(localeFor('pl-PL')).toBe('pl');
    expect(localeFor('en-GB')).toBe('en');
    expect(localeFor('de')).toBe('en');
    expect(localeFor('plt')).toBe('en');
    expect(createTranslator('pl')('panel.now')).toBe('Teraz');
    expect(createTranslator('de')('panel.now')).toBe('Now');
  });

  it('fills placeholders once and keeps those without a value', () => {
    const t = createTranslator('en');
    expect(t('step.room_start', { room: 'Living room' })).toBe('Start: Living room');
    expect(t('step.with_room', { label: '{room}', room: '$& {label}' })).toBe(
      '{room}: $& {label}',
    );
    expect(t('step.room_start', {})).toBe('Start: {room}');
    expect(t('step.room_start')).toBe('Start: {room}');
  });

  it('knows which keys exist', () => {
    expect(hasMessage('panel.now')).toBe(true);
    expect(hasMessage('panel.nothing')).toBe(false);
    expect(hasMessage('toString')).toBe(false);
  });

  it('has one Polish word for passes', () => {
    const t = createTranslator('pl');
    expect(t('details.passes')).toBe('Przejścia');
    expect(t('detail.passes', { value: 2 })).toBe('przejścia: 2');
  });

  it('holds the wording of the design', () => {
    const t = createTranslator('pl');
    expect(
      t('now.summary', { state: 'Sprzątanie', area: '14 m²', duration: '18 min', time: '17:31' }),
    ).toBe('Sprzątanie, 14 m² w 18 min, start o 17:31');
    expect(
      createTranslator('en')('now.summary', {
        state: 'Cleaning',
        area: '14 m²',
        duration: '18 min',
        time: '17:31',
      }),
    ).toBe('Cleaning, 14 m² in 18 min, started at 17:31');
    expect(t('now.room_in_progress', { room: 'Kuchnia' })).toBe('Kuchnia, w trakcie');
    expect(t('history.loading_older')).toBe('Wczytuję starsze sprzątania');
    expect(t('notice.choose_vacuum')).toBe('Wybierz robota w edytorze karty.');
    expect(t('details.dust_emptying')).toBe('Opróżnianie kurzu');
  });
});
