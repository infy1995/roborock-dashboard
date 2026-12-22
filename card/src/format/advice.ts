// The advice under a warning of "Now": what to do first. Each id has its text
// in the translations (`advice.<id>`); a warning without one stays as it is.
// History and the timeline show none: the error is past there.
import type { Warning } from '../data/facts';
import type { MessageKey } from '../i18n';

export type AdviceId =
  | 'lidar'
  | 'bumper'
  | 'flat_floor'
  | 'cliff'
  | 'main_brush'
  | 'side_brush'
  | 'wheels'
  | 'trapped'
  | 'dustbin'
  | 'filter_dry'
  | 'low_battery'
  | 'contacts'
  | 'temperature'
  | 'dock_power'
  | 'dock_return'
  | 'optical_flow'
  | 'camera'
  | 'mop_module'
  | 'carpet'
  | 'sensors'
  | 'dock_bin'
  | 'duct'
  | 'clean_water'
  | 'dirty_water'
  | 'water_filter'
  | 'tank_lid'
  | 'tray';

/**
 * By the message key of the warning's name. An error of the robot and one of the
 * dock can share a code and mean another thing (`no_dustbin`), so each is named
 * with whose it is.
 */
export const ADVICE: Readonly<Record<string, AdviceId>> = {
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
  // Not `mopping_roller_1`: core gives that name also to a hatch that does not close.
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
  'dock_error.dirty_tank_latch_open': 'tank_lid',
  'error.clean_carousel_water_full': 'tray',
  'dock_error.cleaning_tank_full_or_blocked': 'tray',
  'error.check_clean_carouse': 'tray',
  'error.clean_carousel_exception': 'tray',
};

/** The text of the advice for a warning, null where there is none. */
export function adviceKey(warning: Warning): MessageKey | null {
  let name: string;
  if ('key' in warning) {
    name = `warning.${warning.key}`;
  } else if ('code' in warning) {
    name = `${warning.error === 'vacuum' ? 'error' : 'dock_error'}.${warning.code}`;
  } else {
    return null;
  }
  return Object.hasOwn(ADVICE, name) ? `advice.${ADVICE[name]!}` : null;
}
