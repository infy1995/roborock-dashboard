// "History": the past cleans, and the one that was opened, on the three zones of
// the card (ui/panel-layout.tsx): the list in Lista, the map of the shown clean in
// Scena, its facts and its steps in Szczegoly. A medium or wide card shows the
// newest clean beside the list until one is opened; on a phone an opened clean
// takes the place of the list, with a way back in Lista.
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { focusIfLost, holdsFocus } from '../../ui/focus';
import { fitMap, PanelLayout } from '../../ui/panel-layout';
import { Details } from './details';
import { List, newestFirst } from './list';

/** Lets the map give way on the medium zones, as Now's does (see `fitMap`). */
function arrange(zones: HTMLElement): void {
  fitMap(zones);
}

export function HistoryPanel(props: PanelProps) {
  const { form, nav, t, data } = props;
  const { history } = data;
  const { recordId } = nav;
  const listed = history.status === 'ready' && history.data.records.length > 0;
  const phone = form === 'narrow' || form === 'split';
  const columns = !phone && listed;
  // The clean opened last, so that the list can give its row the focus back.
  const seen = useRef<number | null>(null);
  if (recordId !== null) {
    seen.current = recordId;
  }
  // The newest clean when the columns first needed one: it stays, also when a
  // newer one arrives, for as long as the list holds it.
  const preselected = useRef<number | null>(null);
  if (
    history.status === 'ready' &&
    !history.data.records.some((record) => record.record_id === preselected.current)
  ) {
    preselected.current = null;
  }
  if (columns && recordId === null && preselected.current === null) {
    console.debug(
      'roborock-dashboard-card: showing the newest clean as stored, without asking the robot',
    );
    preselected.current = newestFirst(history.data.records)[0].record_id;
  }
  const shown = recordId ?? (columns ? preselected.current : null);
  // A preselected clean closes in a card that becomes too narrow for it. A focus
  // it had goes to its row; read here, while the clean is still on the page.
  const zones = useRef<HTMLDivElement>(null);
  const closing =
    shown === null && zones.current?.querySelector('.zone-scena:focus-within, .zone-szczegoly:focus-within')
      ? preselected.current
      : null;
  // Back had the focus and goes (the card became wider): read here, while it is
  // still on the page.
  const backGoes = !(phone && recordId !== null) && holdsFocus(zones.current?.querySelector('.back') ?? null);
  useLayoutEffect(() => {
    // No row when the clean closed because the history failed or loads again:
    // then the zones went too.
    const row = zones.current?.querySelector<HTMLElement>(`[data-record="${closing}"]`);
    if (row) {
      focusIfLost(row);
    } else if (backGoes && !zones.current?.querySelector('[data-record]')) {
      // No row to take Back's place (the history failed or loads): the focus goes
      // to the notice that stands in Lista (inside its region, where that scrolls).
      const notice = zones.current?.querySelector<HTMLElement>('.zone-lista .notice');
      if (notice) {
        notice.tabIndex = -1;
        focusIfLost(notice);
      }
    }
  });
  // Only a clean that the user opened may be asked of the robot.
  const opened = recordId !== null;

  if (shown === null && !listed) {
    // Nothing to list and no clean to show: the notice of the list alone,
    // across the panel, as Now's while its live data loads.
    return <List key="list" {...props} returnTo={seen.current} selected={null} />;
  }
  // One tree in every form, and keys: a change of form remounts no clean, and
  // the list is never drawn anew while it stays.
  return (
    <PanelLayout
      name="history"
      form={form}
      full={props.full}
      memory={data.photoChanges}
      zonesRef={zones}
      arrange={arrange}
      scroll={{ lista: t('region.list'), szczegoly: t('region.clean') }}
      lista={
        phone && recordId !== null ? (
          <Back {...props} />
        ) : (
          <List key="list" {...props} returnTo={seen.current} selected={phone ? null : shown} />
        )
      }
      {...(shown === null
        ? { scena: null, szczegoly: null }
        : {
            pair: (scroll) => (
              <Details
                key={`${shown}:${opened}`}
                {...props}
                recordId={shown}
                ask={opened}
                scroll={scroll}
              />
            ),
          })}
    />
  );
}

/**
 * The way back to the list, where an opened clean took its place. Opening a
 * clean in one column removes the row that had the focus, and so does a card
 * that becomes too narrow for the list: the focus comes here.
 */
function Back({ nav, t }: PanelProps) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    focusIfLost(button.current!);
  }, []);
  return (
    <button ref={button} type="button" class="back" onClick={() => nav.open('history', null)}>
      {t('details.back')}
    </button>
  );
}
