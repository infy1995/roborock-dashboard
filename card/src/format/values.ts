import { localeFor, type Translate } from '../i18n';

/** Shown for a value the robot did not report; never 0. */
export const DASH = '–';

/** An area in whole square metres, as the Roborock app shows it. */
export function formatArea(m2: number | null, language: string): string {
  if (m2 === null) {
    return DASH;
  }
  const number = new Intl.NumberFormat(localeFor(language), { maximumFractionDigits: 0 });
  return `${number.format(m2)} m²`;
}

/** A whole number in the language, as "1,234". */
export function formatWhole(value: number, language: string): string {
  return new Intl.NumberFormat(localeFor(language), { maximumFractionDigits: 0 }).format(value);
}

export function formatPercent(percent: number | null): string {
  return percent === null ? DASH : `${percent}%`;
}

export function formatDuration(seconds: number | null, t: Translate): string {
  if (seconds === null) {
    return DASH;
  }
  const total = Math.round(seconds / 60);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) {
    return t('format.minutes', { minutes });
  }
  return minutes === 0
    ? t('format.hours', { hours })
    : t('format.hours_minutes', { hours, minutes });
}

/** The text with a capital first letter: Home Assistant words some states without. */
export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * What a clean did, "21 m² in 36 min": a dash for one of the two that was not reported,
 * and words where neither was, as a line of dashes tells nothing.
 */
export function areaInDuration(
  record: { cleaned_area_m2: number | null; duration_s: number | null },
  t: Translate,
  language: string,
): string {
  const { cleaned_area_m2: area, duration_s: duration } = record;
  return area === null && duration === null
    ? t('clean.no_data')
    : t('clean.area_in_duration', { area: formatArea(area, language), duration: formatDuration(duration, t) });
}
