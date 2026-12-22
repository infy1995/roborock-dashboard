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

  it('is for these keys and no other', () => {
    expect(ADVICE).toEqual({
      'error.lidar_blocked': 'lidar',
      'error.bumper_stuck': 'bumper',
      'error.wheels_suspended': 'flat_floor',
      'error.robot_tilted': 'flat_floor',
      'error.cliff_sensor_error': 'cliff',
      'error.main_brush_jammed': 'main_brush',
      'error.side_brush_jammed': 'side_brush',
      'error.wheels_jammed': 'wheels',
      'error.robot_trapped': 'trapped',
      'error.no_dustbin': 'dustbin',
      'error.strainer_error': 'filter_dry',
      'error.low_battery': 'low_battery',
      'error.charging_error': 'contacts',
      'error.battery_error': 'temperature',
      'error.temperature_protection': 'temperature',
      'error.dock': 'dock_power',
      'error.return_to_dock_fail': 'dock_return',
      'error.optical_flow_sensor_dirt': 'optical_flow',
      'error.visual_sensor': 'camera',
      'error.vibrarise_jammed': 'mop_module',
      'error.audio_error': 'mop_module',
      'error.filter_blocked': 'carpet',
      'error.cannot_cross_carpet': 'sensors',
      'error.mopping_roller_error_2': 'sensors',
      'error.internal_error': 'dock_bin',
      'dock_error.no_dustbin_or_filter': 'dock_bin',
      'error.collect_dust_error_3': 'duct',
      'dock_error.duct_blockage': 'duct',
      'error.clear_water_box_hoare': 'clean_water',
      'dock_error.water_empty': 'clean_water',
      'warning.clean_water_empty': 'clean_water',
      'warning.water_shortage': 'clean_water',
      'error.dirty_water_box_hoare': 'dirty_water',
      'dock_error.waste_water_tank_full': 'dirty_water',
      'warning.dirty_water_full': 'dirty_water',
      'error.filter_screen_exception': 'water_filter',
      'dock_error.dirty_tank_latch_open': 'water_filter',
      'error.clean_carousel_water_full': 'tray',
      'dock_error.cleaning_tank_full_or_blocked': 'tray',
      'error.check_clean_carouse': 'tray',
      'error.clean_carousel_exception': 'tray',
    });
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
