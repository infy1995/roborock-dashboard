// "History": the past cleans, and the one that was opened. A medium or wide card
// shows the two side by side, with the newest clean until one is opened.
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { focusIfLost } from '../../ui/focus';
import { Details } from './details';
import { List, newestFirst } from './list';

export function HistoryPanel(props: PanelProps) {
  const { form, nav } = props;
  const { history } = props.data;
  const { recordId } = nav;
  const columns =
    (form === 'medium' || form === 'wide') &&
    history.status === 'ready' &&
    history.data.records.length > 0;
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
  const root = useRef<HTMLDivElement>(null);
  const closing =
    shown === null && root.current?.querySelector('.clean:focus-within')
      ? preselected.current
      : null;
  useLayoutEffect(() => {
    // No row when the clean closed because the history failed or loads again.
    const row = root.current!.querySelector<HTMLElement>(`[data-record="${closing}"]`);
    if (row) {
      focusIfLost(row);
    }
  });
  // Only a clean that the user opened may be asked of the robot.
  const opened = recordId !== null;

  // Without columns nothing here scrolls on its own: the panel of the card does.
  const fixed = props.fixed && columns;

  // One tree in every form, and keys: a change of form remounts no clean.
  return (
    <div class={columns ? 'history-panel columns' : 'history-panel'} ref={root}>
      {(columns || recordId === null) && (
        <List
          key="list"
          {...props}
          fixed={fixed}
          returnTo={seen.current}
          selected={columns ? shown : null}
        />
      )}
      {shown !== null && (
        <Details
          key={`${shown}:${opened}`}
          {...props}
          fixed={fixed}
          recordId={shown}
          ask={opened}
          back={!columns}
        />
      )}
    </div>
  );
}
