import type { Warning } from '../data/facts';
import { createTranslator, hasMessage } from '../i18n';
import { ADVICE, adviceKey } from './advice';

const robot = (code: string): Warning => ({ error: 'vacuum', code, text: code });
const dock = (code: string): Warning => ({ error: 'dock', code, text: code });

describe('the advice under a warning', () => {
  it.each<[Warning, string | null]>([
    [robot('main_brush_jammed'), 'advice.main_brush'],
    [dock('duct_blockage'), 'advice.duct'],
    [{ key: 'water_shortage' }, 'advice.clean_water'],
    [{ key: 'clean_water_empty' }, 'advice.clean_water'],
    [{ key: 'dirty_water_full' }, 'advice.dirty_water'],
    // The dock's own error of that name is a dust bag to check, not the robot's dustbin.
    [robot('no_dustbin'), 'advice.dustbin'],
    [dock('no_dustbin'), null],
    // One name of core for a dirty sensor and for a hatch that does not close.
    [robot('mopping_roller_1'), null],
    // A code of one side says nothing on the other.
    [dock('main_brush_jammed'), null],
    [robot('water_empty'), null],
    [robot('a_new_error'), null],
    [robot('constructor'), null],
    [{ error: 'vacuum', unknown: true }, null],
    [{ error: 'dock', unknown: true }, null],
  ])('of %j is %s', (warning, key) => {
    expect(adviceKey(warning)).toBe(key);
  });

  it('is only for warnings the card names, each with a text in both languages', () => {
    for (const [name, id] of Object.entries(ADVICE)) {
      expect(name).toMatch(/^(error|dock_error|warning)\./);
      expect(hasMessage(name), name).toBe(true);
      expect(hasMessage(`advice.${id}`), id).toBe(true);
    }
    for (const language of ['en', 'pl']) {
      const t = createTranslator(language);
      for (const id of Object.values(ADVICE)) {
        expect(t(`advice.${id}`), id).toBeTruthy();
      }
    }
  });
});
