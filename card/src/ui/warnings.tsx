// The list of warnings and notices: the facts that need the user's eye (a fault
// of the vacuum, a low battery) and what a control that was refused or failed
// may have done. One list for "Now" and for the settings sheet; the block that
// frames it, and what is logged, are the caller's. The row of a part repeats the
// notice of its reset with it.
import type { Warning } from '../data/facts';
import type { Translate } from '../i18n';
import { Icon } from './icon';

function warningText(warning: Warning, t: Translate): string {
  if ('key' in warning) {
    return t(`warning.${warning.key}`);
  }
  return 'unknown' in warning
    ? t(`warning.unknown_${warning.error}_error`)
    : t(`warning.${warning.error}_error`, { error: warning.text });
}

/** What a warning is in the log: its key, or which error it is. */
export const warningName = (warning: Warning) =>
  'key' in warning ? warning.key : `${'unknown' in warning ? 'unknown ' : ''}${warning.error} error`;

/** The warnings, then the notices, each with its icon. */
export function WarningList({
  warnings,
  notices = [],
  repeated = false,
  t,
}: {
  warnings: readonly Warning[];
  /** What a control that was refused or failed may have done (data/controls.ts). */
  notices?: readonly string[];
  /** The notices are announced elsewhere already: here they are only shown. */
  repeated?: boolean;
  t: Translate;
}) {
  return (
    <ul>
      {warnings.map((warning) => {
        const text = warningText(warning, t);
        return (
          <li key={text}>
            <Icon name={'low' in warning ? 'lowBattery' : 'warning'} size={20} />
            <span>{text}</span>
          </li>
        );
      })}
      {notices.map((text) => (
        <li key={text} role={repeated ? undefined : 'status'}>
          <Icon name="warning" size={20} />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}
