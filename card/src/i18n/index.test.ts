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
    expect(t('details.passes')).toBe('Przejazdy');
    expect(t('detail.passes', { value: 2 })).toBe('przejazdy: 2');
  });

  it('holds the Polish names of settings', () => {
    const t = createTranslator('pl');
    expect(t('detail.times', { count: 2 })).toBe('przejazdy: 2');
    expect(t('step.settings_count')).toBe('Ręczna zmiana liczby przejazdów');
    // Values that can no longer appear alone at a start: a smart or custom
    // mode is named as a mode there.
    expect(t('suction.6')).toBe('własne');
    expect(t('suction.10')).toBe('automatyczne');
    expect(t('water.4')).toBe('własna ilość');
    expect(t('water.9')).toBe('automatycznie');
    expect(t('route.2')).toBe('własna');
    expect(t('route.6')).toBe('automatyczna');
    expect(t('water.5')).toBe('minimum');
    expect(t('water.6')).toBe('maksimum');
  });

  it('holds the wording of the design', () => {
    const t = createTranslator('pl');
    expect(
      t('now.last_clean_headline', { day: 'Dziś', time: '17:31', area: '14 m²', duration: '18 min' }),
    ).toBe('Dziś, 17:31, 14 m² w 18 min');
    expect(
      createTranslator('en')('now.last_clean_headline', {
        day: 'Today',
        time: '17:31',
        area: '14 m²',
        duration: '18 min',
      }),
    ).toBe('Today, 17:31, 14 m² in 18 min');
    expect(t('now.this_clean_since', { time: '18:22' })).toBe('To sprzątanie, od 18:22');
    expect(createTranslator('en')('now.timeline_note', { time: '18:22' })).toBe('since 18:22, all steps');
    expect(t('now.room_in_progress', { room: 'Kuchnia' })).toBe('Kuchnia, w trakcie');
    expect(t('history.loading_older')).toBe('Wczytuję starsze sprzątania');
    expect(t('notice.choose_vacuum')).toBe('Wybierz odkurzacz w edytorze karty.');
    expect(t('details.dust_emptying')).toBe('Opróżnianie pojemnika');
    expect(t('map.alt', { name: 'Parter' })).toBe('Mapa: Parter');
    expect(createTranslator('en')('map.alt', { name: 'Downstairs' })).toBe('Map: Downstairs');
  });
});
