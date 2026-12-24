// "Schedule": the cleans the vacuum starts by itself, on the three zones of the card
// (ui/panel-layout.tsx): the list in List, the map with the rooms of the shown clean in
// Stage, when it starts and what it does in Details. A medium or wide card shows the
// next clean beside the list until one is opened; on a phone an opened clean takes the
// place of the list, with a way back in List, and its map comes only with its rooms.
// What the switches of the rows and Delete send goes through the `ScheduleControls`.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { RoomGrid } from '../../data/map-rooms';
import { blockText, schedulesStand, type ScheduleControls } from '../../data/schedules';
import type { LivePayload, ScheduleEntry, SchedulesPayload } from '../../data/types';
import { datePassed, daysText, goesBothWays, goneText, inOrder, modeText, onceText, placeText, refusedText, repeatText, zoneLine } from '../../format/schedules';
import type { MessageKey, Translate } from '../../i18n';
import { Back } from '../../ui/back';
import { FactList } from '../../ui/blocks';
import { ActionButton } from '../../ui/controls';
import { focusFirstIfLost, focusIfLost, holdsFocus } from '../../ui/focus';
import { MapPicture } from '../../ui/map-picture';
import { NoMapLine } from '../../ui/no-map-line';
import { ErrorNotice, Notice } from '../../ui/notice';
import { fitMap, PanelLayout } from '../../ui/panel-layout';
import { Question } from '../../ui/question';
import { RoomLayer, type RoomChoice } from '../../ui/room-choice';
import { sayOnChange } from '../../ui/said';
import { Section } from '../../ui/section';
import { useVisible } from '../../ui/visible';
import { TabNotices } from '../../ui/warnings';
import { List } from './list';

/** Whether a clean is of rooms of another map: told only with the rooms of the current one at hand. */
const ofOtherMap = ({ map, rooms }: ScheduleEntry, grid: RoomGrid | null): boolean =>
  !!rooms?.length && map !== null && grid !== null && grid.payload.map !== map;

/** The rooms of a clean on the current map; none for one the vacuum no longer accepts, whose rooms are of an older map. */
function roomsOnMap({ state, map, rooms }: ScheduleEntry, grid: RoomGrid | null): number[] {
  if (!rooms || state === 'disable' || !grid || grid.payload.map !== map) {
    return [];
  }
  const there = new Set(grid.payload.labels.map(({ id }) => id));
  return rooms.filter(({ id, on_map }) => on_map !== false && there.has(id)).map(({ id }) => id);
}

export function ScheduleTab(props: PanelProps) {
  const { live } = props.data;
  if (live.status === 'error') {
    return <ErrorNotice code={live.code} t={props.t} />;
  }
  if (live.status !== 'ready' || !live.data.schedules) {
    return <Notice>{props.t(live.status === 'loading' ? 'notice.loading' : 'notice.unavailable')}</Notice>;
  }
  return <Schedules {...props} live={live.data} schedules={live.data.schedules} />;
}

/** The zones, always there, so that they tell whether the tab is on screen: only then are the schedules asked for. */
function Schedules(props: PanelProps & { live: LivePayload; schedules: SchedulesPayload }) {
  const { data, schedules, t, language, form } = props;
  const kept = data.schedule;
  const zones = useRef<HTMLDivElement>(null);
  const visible = useVisible(zones);
  const { asking, retry } = data.useSchedules(visible ? 'schedule' : null);
  // It asks as it comes on screen, so until then nothing is said to have failed.
  const reads = { asking: asking || !visible, retry };
  const [, redraw] = useState(0);
  const phone = form === 'narrow' || form === 'split';
  const stands = schedulesStand(schedules, reads);
  const entries = stands === 'list' ? inOrder(schedules.entries) : [];
  const has = (id: string | null) => entries.some((entry) => entry.id === id);
  // Only a list read in full says that a clean is gone.
  if (kept.open !== null && schedules.status === 'ready' && !has(kept.open)) {
    console.debug('roborock-dashboard-card: schedule: the open clean is gone; closed');
    kept.open = null;
  }
  // The next clean when the columns first needed one: it stays, also when another one
  // is the next, for as long as the list holds it.
  const preselected = useRef<string | null>(null);
  if (!has(preselected.current)) {
    preselected.current = null;
  }
  if (!phone && kept.open === null && preselected.current === null && entries.length > 0) {
    const next = schedules.next?.id ?? null;
    preselected.current = has(next) ? next : entries[0].id;
  }
  const id = kept.open ?? (phone ? null : preselected.current);
  const shown = entries.find((entry) => entry.id === id) ?? null;
  // The clean shown last, so that the list can give its row the focus back.
  const seen = useRef<string | null>(null);
  seen.current = shown?.id ?? seen.current;
  // The clean that the user deletes, and the one whose row stands after it.
  const deleted = useRef<{ id: string; next: string | null } | null>(null);
  // What had the focus may go with this drawing (Back, the row of a clean deleted elsewhere,
  // "Try again"): read here, while it is still on the page.
  const held = holdsFocus(zones.current);
  useLayoutEffect(() => {
    const gone = deleted.current && deleted.current.id !== shown?.id ? deleted.current : null;
    if (gone) {
      deleted.current = null;
    }
    if (!held || !zones.current) {
      return;
    }
    const rows = [...zones.current.querySelectorAll<HTMLElement>('[data-entry]')];
    const row = gone
      ? rows.find((one) => one.dataset.entry === gone.next)
      : (rows.find((one) => one.dataset.entry === seen.current) ?? rows[0]);
    const section = zones.current.querySelector<HTMLElement>('.schedule-list');
    if (section) {
      section.tabIndex = -1;
    }
    focusFirstIfLost([zones.current.querySelector<HTMLElement>('.back'), row?.querySelector('button'), section]);
  });
  // Another clean begins at its top, wherever the one before it was scrolled to.
  useLayoutEffect(() => {
    zones.current?.querySelector(':scope > .zone-details')?.scrollTo?.({ top: 0 });
  }, [shown?.id]);
  const said = stands === 'list' ? `${entries.length} clean(s)` : stands;
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: Schedule shows: %s', said);
  }, [said, data.photoChanges]);

  const open = (next: string | null) => {
    console.debug('roborock-dashboard-card: schedule: a clean %s', next === null ? 'closed' : 'opened');
    kept.open = next;
    redraw((count) => count + 1);
  };
  // Whoever may not change them gets no Delete and dimmed switches, and is told why once.
  const locked = data.scheduleControls !== null && !schedules.can_change && entries.length > 0;
  const controls = schedules.can_change ? data.scheduleControls : null;
  useEffect(() => {
    if (locked) {
      console.debug('roborock-dashboard-card: schedule: only an administrator may change it');
    }
  }, [locked]);
  const remove = async (entry: string) => {
    const at = entries.findIndex((one) => one.id === entry);
    deleted.current = { id: entry, next: entries[at + 1]?.id ?? null };
    const { code } = await controls!.send({ action: 'delete_schedule', schedule: entry });
    if (code !== 'ok') {
      deleted.current = null;
    } else if (kept.open === entry) {
      open(null);
    }
  };
  const now = new Date();
  const zone = stands === 'list' ? zoneLine(schedules, now, t) : null;
  return (
    <>
      <TabNotices notices={controls?.notice ? [controls.notice.text] : []} t={t} />
      {/* Its time goes on by itself, which is not to be announced each time. */}
      <TabNotices notices={zone === null ? [] : [zone]} quiet t={t} />
      {locked && <p class="control-note schedule-locked">{t('schedule.admins_only')}</p>}
      <PanelLayout
        name="schedule"
        form={form}
        full={props.full}
        memory={data.photoChanges}
        zonesRef={zones}
        arrange={(element) => void fitMap(element)}
        scroll={{ list: t('panel.schedule'), details: t('region.clean') }}
        list={
          phone && shown ? (
            <Back text={t('panel.schedule')} label={t('schedule.back')} onBack={() => open(null)} />
          ) : (
            <List
              schedules={schedules}
              entries={entries}
              reads={reads}
              now={now}
              selected={shown?.id ?? null}
              controls={data.scheduleControls}
              t={t}
              language={language}
              onOpen={open}
            />
          )
        }
        stage={shown && <Stage {...props} entry={shown} phone={phone} />}
        details={
          shown && (
            <>
              {phone && (
                <h2 class="schedule-head">
                  {shown.time === null ? t('schedule.in_app') : `${shown.time}, ${repeatText(shown, t, language)}`}
                </h2>
              )}
              <When entry={shown} passed={datePassed(shown, schedules.zone, now)} t={t} language={language} />
              <What entry={shown} grid={data.mapRooms.grid} t={t} changes={controls !== null} bothWays={goesBothWays(shown, schedules, now)} />
              {controls && <Delete key={shown.id} entry={shown} controls={controls} onDelete={() => void remove(shown.id)} t={t} />}
            </>
          )
        }
      />
    </>
  );
}

/** The map of the current rooms, with those of the clean as Clean shows the chosen ones, only to look at. */
function Stage({ data, live, entry, phone, fixed, t }: PanelProps & { live: LivePayload; entry: ScheduleEntry; phone: boolean }) {
  // A picture that fails is added to `failedPictures`, and one that loads gives `mapShape`.
  const [, setPictures] = useState(0);
  const redraw = () => setPictures((count) => count + 1);
  const { grid, names } = data.mapRooms;
  const picture = data.mapPicture(live.map_entity);
  const noMap = picture === null || (picture !== 'held' && data.failedPictures.has(picture.url));
  const chosen = roomsOnMap(entry, grid);
  const other = ofOtherMap(entry, grid) && entry.state !== 'disable';
  const said = noMap ? 'no map' : chosen.length > 0 ? `${chosen.length} room(s) of the clean` : other ? 'another map' : 'no rooms of the clean';
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: the map of Schedule shows: %s', said);
  }, [said, data.photoChanges]);
  if (phone && (noMap || chosen.length === 0)) {
    return null;
  }
  // Rooms of its own, so that what Clean cleans stays as the user chose it.
  const nothing = () => {};
  const choice: RoomChoice = {
    area: 'rooms', grid, chosen, zones: [], frame: null, names,
    choose: nothing, toggle: nothing, setZones: nothing, clear: nothing,
  };
  return (
    <>
      {noMap && <NoMapLine>{t('now.no_map')}</NoMapLine>}
      <MapPicture
        picture={picture}
        failed={data.failedPictures}
        shape={data.mapShape}
        entity={live.map_entity ?? ''}
        zoom={data.mapZoom}
        fixed={!!fixed}
        overlay={(place) =>
          grid && <RoomLayer choice={choice} place={place} disabled mode={chosen.length > 0 ? 'choose' : 'read'} t={t} />
        }
        hint={other ? t('schedule.other_map_rooms') : undefined}
        onFailed={redraw}
        onLoaded={redraw}
        t={t}
      />
    </>
  );
}

/** When the clean starts; not there for a time that cannot be read, of which What says enough. */
function When({ entry, passed, t, language }: { entry: ScheduleEntry; passed: boolean; t: Translate; language: string }) {
  if (entry.time === null) {
    return null;
  }
  const once = onceText(entry, language);
  return (
    <Section class="schedule-when" title={t('schedule.when')} icon="schedule">
      <FactList
        rows={[
          [t('schedule.time'), entry.time],
          once === null ? [t('schedule.chosen_days'), daysText(entry.days ?? [], t)] : [t('schedule.once'), once],
        ]}
      />
      {passed && <p class="control-note">{t('schedule.date_passed')}</p>}
    </Section>
  );
}

/**
 * What the clean does, and why it cannot be changed or turned on here. That it can be turned
 * off or on and deleted is said only where that holds.
 */
function What({ entry, grid, changes, bothWays, t }: {
  entry: ScheduleEntry;
  grid: RoomGrid | null;
  /** Whether the user has the switch and Delete. */
  changes: boolean;
  /** Whether it can be turned off and on again (`goesBothWays`). */
  bothWays: boolean;
  t: Translate;
}) {
  const { kind, state, map, rooms, edit } = entry;
  const other = ofOtherMap(entry, grid);
  const warning = refusedText(entry, t) ?? goneText(entry, t);
  // The rooms of another map mostly have no names; then the map is what tells them.
  const nameless = other && rooms!.every(({ name }) => name === null);
  const place = nameless ? [t('schedule.other_map_rooms'), entry.map_name].filter(Boolean).join(', ') : placeText(entry, t);
  // Whether its map is another one is not known yet.
  const unsure = grid === null && map !== null && !!rooms?.length;
  const reason: MessageKey | null =
    edit !== 'none' || state === 'disable'
      ? null
      : kind === 'patrol'
        ? changes && entry.state === 'on' ? 'schedule.open_patrol' : 'schedule.open_patrol_only'
        : other
          ? changes && bothWays ? 'schedule.open_other_map' : 'schedule.open_other_map_only'
          : unsure
            ? null
            : changes && bothWays ? 'schedule.open_unknown' : 'schedule.open_unknown_app';
  const block = changes ? blockText(entry, t) : null;
  return (
    <Section class="schedule-what" title={t('schedule.what')} icon="start">
      {kind !== 'patrol' && rooms !== null && (
        <FactList
          rows={[
            [t(rooms.length > 0 ? 'rooms.rooms' : 'rooms.what'), place],
            [t('settings.mode'), modeText(entry, t)],
          ]}
        />
      )}
      {warning && <p class="control-note warn">{warning}</p>}
      {reason && <p class="control-note">{t(reason)}</p>}
      {block && <p class="control-note">{block}</p>}
    </Section>
  );
}

/**
 * Deletes the clean, after a question in its place: Cancel and Esc close it, and so does an
 * answer, with the focus back on Delete.
 */
function Delete({ entry: { id, kind }, controls, onDelete, t }: { entry: ScheduleEntry; controls: ScheduleControls; onDelete(): void; t: Translate }) {
  const [asks, setAsks] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const { sending } = controls;
  const deleting = sending?.id === id && sending.action === 'delete_schedule';
  // The question of a clean being deleted is there also after another tab.
  const open = asks || deleting;
  const wasDeleting = useRef(deleting);
  const held = holdsFocus(box.current);
  useLayoutEffect(() => {
    if (wasDeleting.current && !deleting) {
      setAsks(false);
    }
    wasDeleting.current = deleting;
    if (held && button.current) {
      focusIfLost(button.current);
    }
  });
  return (
    <div
      ref={box}
      class="schedule-delete"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open && !deleting) {
          event.stopPropagation();
          setAsks(false);
        }
      }}
    >
      {open ? (
        <Section>
          <Question
            name={t('schedule.delete')}
            text={t(kind === 'patrol' ? 'schedule.delete_question_patrol' : 'schedule.delete_question')}
            confirm={t('schedule.delete')}
            cancel={t('schedule.cancel')}
            icon="delete"
            busy={sending !== null}
            sending={deleting}
            autoFocus={!deleting}
            onConfirm={() => sending === null && onDelete()}
            onCancel={() => setAsks(false)}
          />
        </Section>
      ) : (
        <ActionButton
          class="control control-secondary station-action"
          icon="delete"
          label={t('schedule.delete')}
          disabled={sending !== null}
          pending={false}
          buttonRef={button}
          onPress={() => sending === null && setAsks(true)}
        />
      )}
    </div>
  );
}
