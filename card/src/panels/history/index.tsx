// "History": the past cleans, and the one that was opened, on the three zones of
// the card (ui/panel-layout.tsx): the list in List, the map of the shown clean in
// Stage, its heading, its facts and its steps in Details. A medium or wide card
// shows the newest clean beside the list until one is opened; on a phone an
// opened clean takes the place of the list, with a way back in List. The totals
// stand above the list, which scrolls under them. A switch above it all chooses what
// is shown: the cleans, the patrols where there are any, above which stands what was
// recorded of them, or the statistics, in columns of their own.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { Back } from '../../ui/back';
import { focusIfLost, holdsFocus } from '../../ui/focus';
import { fitMap, MAP_FLOOR, PanelLayout, px, sceneLine } from '../../ui/panel-layout';
import { SCROLL_NAME } from '../../ui/region';
import { sayOnChange } from '../../ui/said';
import { useVisible } from '../../ui/visible';
import { Details } from './details';
import { List, newestFirst } from './list';
import { partsState, Statistics, statisticsParts, type Picked } from './statistics';
import type { StatisticsPart } from './statistics-part';
import { RecordedPatrols, Totals } from './totals';
import { HistoryViews, listOf, viewsOf } from './view';

/**
 * Tells the stylesheet, from the sizes of the boxes, what it cannot know itself:
 * - on the medium zones of a fixed view, `--map-floor` (`fitMap`, as on Now);
 * - in three columns of a fixed view with a clean shown, `cramped` on Details
 *   where the heading and the facts under the map would leave it less than its
 *   minimum M (16rem and the legend under it, or the line without a map frame): then they move into the
 *   third column above the timeline, which scrolls as a whole, and the map is
 *   alone in the middle column. With Z the height of the zones, g the gap
 *   between the rows of the middle column and H the heading and the facts as
 *   high as they are now, it is cramped while Z − M − H − 2g < 0.
 * What each branch measures does not depend on what that branch sets: not
 * cramped, H is the heading and the facts in the middle column, whose width does
 * not follow the map's row; cramped, H is the two in the third column (340px)
 * with the gap of the zone between them, or in two columns (without a timeline)
 * under the map, in its box; Z, M and g are the panel's and the root font's.
 * The bound between the branches is one way: a narrower column wraps more, so H
 * cramped is at least H not cramped (the boards measured 383–453 against
 * 242–304), and a cramp or an un-cramp holds, never flipping at the edge.
 * Returns whether Details is cramped, for the log, only where it can be (a fixed
 * view in three columns with a clean whose record is there).
 */
export function arrange(zones: HTMLElement): string | undefined {
  fitMap(zones);
  const details = zones.querySelector<HTMLElement>(':scope > .zone-details');
  const head = details?.querySelector<HTMLElement>(':scope > .clean-head');
  const facts = details?.querySelector<HTMLElement>(':scope > .clean-facts');
  const fixed = zones.closest('.fixed') !== null;
  const full = zones.closest('.full') !== null;
  if (!details || !head || !facts || !fixed || !full) {
    details?.classList.remove('cramped');
    return undefined;
  }
  const line = sceneLine(zones);
  const legend = zones.querySelector<HTMLElement>(':scope > .zone-stage > .past-map > .map-legend');
  const under = legend ? legend.offsetHeight + px(getComputedStyle(legend).marginTop) : 0;
  const least = line ? line.offsetHeight : MAP_FLOOR * px(getComputedStyle(document.documentElement).fontSize) + under;
  const gap = px(getComputedStyle(zones).rowGap);
  const inBox = details.classList.contains('cramped') ? px(getComputedStyle(details).rowGap) : 0;
  const high = head.offsetHeight + inBox + facts.offsetHeight;
  const cramped = zones.clientHeight - least - high - 2 * gap < 0;
  details.classList.toggle('cramped', cramped);
  // The floor of the map of the cramped two columns follows the class.
  fitMap(zones);
  return cramped ? 'cramped' : 'not cramped';
}

/** The sections of a column of the statistics and, for its region, their names; no name without any. */
function columnOf(parts: StatisticsPart[]) {
  const shown = parts.filter((part) => part.missing === undefined);
  return {
    name: shown.map(({ title }) => title).join(', ') || undefined,
    sections: shown.map(({ element }) => element),
  };
}

export function HistoryPanel(props: PanelProps) {
  const { form, nav, t, data } = props;
  const { history } = data;
  const { recordId } = nav;
  const views = viewsOf(history.status === 'ready' ? history.data : null);
  // A view remembered from a time when there was something for it reads as the cleans.
  const view = views.includes(nav.view) ? nav.view : 'cleans';
  const switched = views.length > 1;
  useEffect(() => {
    if (switched) {
      sayOnChange(data.photoChanges, 'roborock-dashboard-card: history shows the %s', view);
    }
  }, [switched, view, data.photoChanges]);
  const records = history.status === 'ready' && view !== 'statistics' ? listOf(history.data, view).records : null;
  const listed = records !== null && records.length > 0;
  const phone = form === 'narrow' || form === 'split';
  const columns = !phone && listed;
  // The clean opened last, so that the list can give its row the focus back.
  const seen = useRef<number | null>(null);
  if (recordId !== null) {
    seen.current = recordId;
  }
  // The newest record of the view when the columns first needed one: it stays, also
  // when a newer one arrives, for as long as the list holds it.
  const preselected = useRef<number | null>(null);
  if (records && !records.some((record) => record.record_id === preselected.current)) {
    preselected.current = null;
  }
  if (columns && recordId === null && preselected.current === null) {
    console.debug(
      `roborock-dashboard-card: showing the newest ${view === 'patrols' ? 'patrol' : 'clean'} as stored, without asking the robot`,
    );
    preselected.current = newestFirst(records)[0].record_id;
  }
  const shown = recordId ?? (columns ? preselected.current : null);
  // A preselected clean closes in a card that becomes too narrow for it. A focus
  // it had goes to its row; read here, while the clean is still on the page.
  const zones = useRef<HTMLDivElement>(null);
  const onScreen = useVisible(zones);
  const figures = data.useStatistics(view !== 'cleans' && onScreen);
  const [picked, setPicked] = useState<Picked>({ unit: 'week', start: null });
  const parts = statisticsParts(figures, data.facts.parts, { t, language: props.language });
  const partsShown = view === 'statistics' ? partsState(parts) : null;
  useEffect(() => {
    if (partsShown !== null) {
      sayOnChange(data.photoChanges, 'roborock-dashboard-card: statistics beside the cleans over time: %s', partsShown);
    }
  }, [partsShown, data.photoChanges]);
  const closing =
    shown === null && zones.current?.querySelector('.zone-stage:focus-within, .zone-details:focus-within')
      ? preselected.current
      : null;
  // Back had the focus and goes (the card became wider): read here, while it is
  // still on the page.
  const backGoes = !(phone && recordId !== null) && holdsFocus(zones.current?.querySelector('.back') ?? null);
  // The switch goes with the last patrol, and with it the list of patrols: whether
  // the focus was in one of them, or in what stood beside, is read here too.
  const alone = useRef<HTMLDivElement>(null);
  const hadSwitch = useRef(false);
  const switchGoes = hadSwitch.current && !switched && holdsFocus(zones.current);
  // So does Try again of a history that was refused, with the answer.
  const retryGoes = holdsFocus((alone.current ?? zones.current)?.querySelector('.history > .action') ?? null);
  useLayoutEffect(() => {
    hadSwitch.current = switched;
    const place = zones.current ?? alone.current;
    const next =
      (switchGoes || retryGoes) &&
      (place?.querySelector<HTMLElement>('[data-record]') ?? place?.querySelector<HTMLElement>('.notice'));
    if (next) {
      if (next.matches('.notice')) {
        next.tabIndex = -1;
      }
      focusIfLost(next);
    }
  });
  useLayoutEffect(() => {
    // No row when the clean closed because the history failed or loads again:
    // then the zones went too.
    const row = zones.current?.querySelector<HTMLElement>(`[data-record="${closing}"]`);
    if (row) {
      focusIfLost(row);
    } else if (backGoes && !zones.current?.querySelector('[data-record]')) {
      // No row to take Back's place (the history failed or loads): the focus goes
      // to the notice that stands in List (inside its region, where that scrolls).
      const notice = zones.current?.querySelector<HTMLElement>('.zone-list .notice');
      if (notice) {
        notice.tabIndex = -1;
        focusIfLost(notice);
      }
    }
  });
  // Only a clean that the user opened may be asked of the robot.
  const opened = recordId !== null;
  // The switch keeps its element, and so its focus, whatever is under it.
  const choice = (
    <HistoryViews
      key="views"
      views={views}
      view={view}
      onView={(next) => {
        // The list that is shown already: the opened record stays.
        if (next === view) {
          return;
        }
        // Where a click gives the switch no focus (Safari), the row of a record
        // opened before must not take it when its list comes back.
        seen.current = null;
        nav.open('history', null, next);
      }}
      t={t}
    />
  );
  const totals =
    view === 'patrols' ? (
      <RecordedPatrols key="patrols" figures={figures} memory={data.photoChanges} t={t} language={props.language} />
    ) : (
      <Totals key="totals" totals={data.facts.totals} t={t} language={props.language} />
    );
  if (view === 'statistics') {
    const [stage, details] = [columnOf(parts.stage), columnOf(parts.details)];
    // Two columns: the third one's sections scroll with the first.
    const two = form === 'medium';
    const first = two && details.name ? `${t('statistics.over_time')}, ${details.name}` : t('history.statistics');
    return (
      <PanelLayout
        // The columns of the statistics; the element is that of the other views.
        name="statistics"
        form={form}
        full={form === 'wide'}
        equal
        memory={data.photoChanges}
        zonesRef={zones}
        scroll={{
          list: { inner: true, name: first },
          stage: stage.name,
          details: two ? undefined : details.name,
        }}
        list={
          <>
            {choice}
            <div key={view} class="statistics-scroll" {...{ [SCROLL_NAME]: first }}>
              <Statistics
                figures={figures}
                memory={data.photoChanges}
                zones={zones}
                picked={picked}
                onPick={setPicked}
                t={t}
                language={props.language}
              >
                {two && details.sections}
              </Statistics>
            </div>
          </>
        }
        stage={stage.sections}
        details={two ? null : details.sections}
      />
    );
  }
  const listName = t(view === 'patrols' ? 'history.patrols' : 'region.list');

  if (shown === null && !listed && !switched) {
    // Nothing to list, to show or to choose: the notice of the list alone,
    // across the panel, as Now's while its live data loads.
    return (
      <div class="history-alone" ref={alone}>
        {totals}
        <List key="list" {...props} view={view} returnTo={seen.current} selected={null} />
      </div>
    );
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
      scroll={{ list: { inner: true, name: listName }, details: t(view === 'patrols' ? 'region.patrol' : 'region.clean') }}
      list={
        phone && recordId !== null ? (
          <Back text={t('panel.history')} label={t('details.back')} onBack={() => nav.open('history', null)} />
        ) : (
          <>
            {choice}
            {totals}
            {/* Keyed by the view: each list starts at its top. */}
            <div key={view} class="history-scroll" {...{ [SCROLL_NAME]: listName }}>
              <List key="list" {...props} view={view} returnTo={seen.current} selected={phone ? null : shown} />
            </div>
          </>
        )
      }
      {...(shown === null
        ? { stage: null, details: null }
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
