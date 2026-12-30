// The list of warnings and notices: the facts that need the user's eye (a fault
// of the vacuum, a low battery) and what a control that was refused or failed
// may have done. One list for "Now" and for the settings sheet; the block that
// frames it, and what is logged, are the caller's. The row of a part repeats the
// notice of its reset with it.
import type { Warning } from '../data/facts';
import { adviceKey } from '../format/advice';
import type { Translate } from '../i18n';
import { Icon } from './icon';
import type { IconName } from './icons';
import { Section } from './section';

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

/**
 * The notices of a tab, over all its columns; nothing without one. `quiet`: not announced, for one
 * that changes by itself. `more`: a second line of the last one.
 */
export function TabNotices({ notices, more, quiet, t }: { notices: readonly string[]; more?: string; quiet?: boolean; t: Translate }) {
  return notices.length === 0 ? null : (
    <Section class="tab-notices" warning role="group" aria-label={t('tiles.warnings')}>
      <WarningList warnings={[]} notices={notices} more={more} repeated={quiet} t={t} />
    </Section>
  );
}

/** One warning of a list, with its icon and, on a line of its own, the advice. */
export function WarningRow({ icon, text, advice }: { icon: IconName; text: string; advice?: string }) {
  return (
    <li class={advice ? 'advised' : undefined}>
      <Icon name={icon} size={20} />
      <span>
        {text}
        {advice && <span class="warning-advice">{advice}</span>}
      </span>
    </li>
  );
}

/** What a control that was refused or failed may have done; with `quiet` it is only shown, not announced. */
export function NoticeRow({ text, more, quiet = false }: { text: string; more?: string; quiet?: boolean }) {
  return (
    <li role={quiet ? undefined : 'status'}>
      <Icon name="warning" size={20} />
      <span>
        {text}
        {more && <span class="warning-advice">{more}</span>}
      </span>
    </li>
  );
}

/** The warnings, each with its advice where it has one, then the notices; each with its icon. */
export function WarningList({
  warnings,
  notices = [],
  more,
  repeated = false,
  t,
}: {
  warnings: readonly Warning[];
  /** What a control that was refused or failed may have done (data/controls.ts). */
  notices?: readonly string[];
  /** A second and smaller line of the last notice. */
  more?: string;
  /** The notices are only shown, not announced, as where that is done elsewhere already. */
  repeated?: boolean;
  t: Translate;
}) {
  return (
    <ul>
      {warnings.map((warning) => {
        const text = warningText(warning, t);
        const advice = adviceKey(warning);
        return (
          <WarningRow
            key={text}
            icon={'low' in warning ? 'lowBattery' : 'warning'}
            text={text}
            advice={advice ? t(advice) : undefined}
          />
        );
      })}
      {notices.map((text, index) => (
        <NoticeRow key={text} text={text} more={index === notices.length - 1 ? more : undefined} quiet={repeated} />
      ))}
    </ul>
  );
}
