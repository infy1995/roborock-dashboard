// "Next clean": what the vacuum starts by itself next, above the last clean.
import { useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { changed } from '../../data/schedules';
import type { SchedulesPayload } from '../../data/types';
import { cleanText, nextText } from '../../format/schedules';
import { held, useFocusFallback } from '../../ui/focus';
import { Section } from '../../ui/section';

/**
 * Whether there is something to say: a clean in the next days, or schedules whose
 * time cannot be read, which are never left unsaid. The integration tells neither
 * during a clean, nor while the schedules are not known.
 */
export const nextShown = (schedules: SchedulesPayload | null | undefined): schedules is SchedulesPayload =>
  !!schedules && (schedules.next !== null || schedules.uncounted > 0);

type NextCleanProps = Pick<PanelProps, 'data' | 'nav' | 't' | 'language'>;

export function NextClean(props: NextCleanProps) {
  const { live } = props.data;
  const schedules = live.status === 'ready' ? live.data.schedules : null;
  return nextShown(schedules) ? <NextCleanSection {...props} schedules={schedules} /> : null;
}

function NextCleanSection({ data, nav, t, language, schedules }: NextCleanProps & { schedules: SchedulesPayload }) {
  const { next, uncounted, entries } = schedules;
  const entry = entries.find(({ id }) => id === next?.id);
  const section = useRef<HTMLElement>(null);
  // A clean that starts takes the section away; else the last clean stays under it. Its own link
  // takes it away too: the row it opened is next, or the list (on a phone the way back has the focus).
  useFocusFallback(
    section,
    (root) => [
      held(root, '.this-clean'),
      root.querySelector<HTMLElement>('.last-clean .section-action'),
      root.querySelector<HTMLElement>('.entry-row.selected button'),
      held(root, '.schedule-list'),
    ],
    (target) => [
      'roborock-dashboard-card: Next clean went with the focus; the focus goes to %s',
      !target ? 'nothing' : target.matches('.this-clean') ? 'This clean' : target.matches('.last-clean *') ? 'Details' : 'Schedule',
    ],
  );
  return (
    <Section
      class="next-clean"
      icon="schedule"
      title={t('schedule.next')}
      sectionRef={section}
      action={
        nav.available('schedule')
          ? {
              label: t('panel.schedule'),
              onClick: () => {
                // Without a next clean the list, not a clean left open there before.
                data.schedule.open = next?.id ?? null;
                // Nor an empty form; one with changes stays.
                const { draft } = data.schedule;
                if (draft && !changed(draft.draft, draft.from)) {
                  data.schedule.draft = null;
                }
                nav.open('schedule');
              },
            }
          : undefined
      }
    >
      <p class="next-clean-when">{next ? nextText(next, t, language) : t('schedule.in_app')}</p>
      {entry && <p class="next-clean-what">{cleanText(entry, t)}</p>}
      {next && uncounted > 0 && (
        <p class="control-note">
          {uncounted === 1 ? t('schedule.uncounted_one') : t('schedule.uncounted', { count: uncounted })}
        </p>
      )}
    </Section>
  );
}
