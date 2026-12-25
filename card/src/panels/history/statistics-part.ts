// What the sections of the statistics have in common.
import type { ComponentChildren } from 'preact';
import type { Translate } from '../../i18n';

export interface Words {
  t: Translate;
  language: string;
}

/** A section under the cleans over time, or for the log why there is none. */
export type StatisticsPart =
  | { key: string; title: string; element: ComponentChildren; missing?: undefined }
  | { key: string; missing: string };
