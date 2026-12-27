// "Schedule": the cleans the vacuum starts by itself, on the three zones of the card
// (ui/panel-layout.tsx): the list in List, the map with the rooms of the shown clean in
// Stage, when it starts and what it does in Details. A medium or wide card shows the
// next clean beside the list until one is opened; on a phone an opened clean takes the
// place of the list, with a way back in List, and its map comes only with its rooms.
// An opened clean that can be changed here, and a new one, is the form (./form.tsx) over a draft
// that the card keeps; what the switches, Delete and Save send goes through the `ScheduleControls`.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { isPatrol } from '../../data/facts';
import type { RoomGrid } from '../../data/map-rooms';
import {
  afterSave,
  blockText,
  changed,
  draftOf,
  draftRooms,
  heldNow,
  newDraft,
  openClean,
  problemOf,
  roomsOnMap,
  saveCall,
  schedulesStand,
  wallTime,
  withPlace,
  withRoom,
  type HeldDraft,
  type ScheduleControls,
  type ScheduleDraft,
  type ScheduleOffer,
} from '../../data/schedules';
import type { LivePayload, ScheduleEntry, SchedulesPayload } from '../../data/types';
import { closedText, datePassed, daysText, entryText, goesBothWays, goneText, inOrder, modeText, onceText, placeText, refusedText, repeatText, zoneLine } from '../../format/schedules';
import type { Translate } from '../../i18n';
import { NEAR } from '../../map/places';
import { Back } from '../../ui/back';
import { FactList } from '../../ui/blocks';
import { ActionButton } from '../../ui/controls';
import { focusFirstIfLost, focusIfLost, holdsFocus } from '../../ui/focus';
import { clearAreas, drawnPicture, mapOnPage, robotMin, UnderNames } from '../../ui/drawn-map';
import { MapDock, MapRobot } from '../../ui/map-moving';
import { type Area, MapPicture } from '../../ui/map-picture';
import { pinWidth } from '../../ui/obstacles';
import { MapNote, NoMapLine } from '../../ui/no-map-line';
import { ErrorNotice, Notice } from '../../ui/notice';
import { fitMap, PanelLayout } from '../../ui/panel-layout';
import { Question } from '../../ui/question';
import { RoomLayer, tapRoom, type RoomChoice } from '../../ui/room-choice';
import { sayOnChange } from '../../ui/said';
import { Section } from '../../ui/section';
import { useVisible } from '../../ui/visible';
import { TabNotices } from '../../ui/warnings';
import { ScheduleForm, type DraftChange } from './form';
import { List } from './list';

/** Whether a clean is of rooms of another map: told only with the rooms of the current one at hand. */
const ofOtherMap = ({ map, rooms }: ScheduleEntry, grid: RoomGrid | null): boolean =>
  !!rooms?.length && map !== null && grid !== null && grid.payload.map !== map;

/** A choice of rooms of its own, so that what Clean cleans stays as the user chose it; without a frame there are no zones. */
const nothing = () => {};
/** No room has a ring, and no pin is there: the same each time. */
const NO_ROOMS: ReadonlySet<number> = new Set();
const NO_PINS: readonly { x: number; y: number }[] = [];
const NO_ZONES = { zones: [], frame: null, select: nothing, setZones: nothing, clear: nothing };

/** The rooms of a draft as the choice that the map and the tabs of What share, apart from what Clean cleans. */
function choiceOf(
  { draft }: HeldDraft,
  grid: RoomGrid | null,
  names: Record<string, string>,
  offer: ScheduleOffer,
  onChange: DraftChange,
): RoomChoice {
  return {
    ...NO_ZONES,
    area: draft.whole ? 'whole' : 'rooms',
    grid,
    chosen: draftRooms(draft, grid),
    names,
    choose: (area) => onChange('what to clean', (held) => withPlace(held.draft, held.from, area === 'whole', offer.modes)),
    toggle: (id) => {
      if (grid) {
        onChange('a room', (held) => withRoom(held.draft, id, grid));
      }
    },
  };
}

/** The draft of what is shown first: no change yet. */
const heldOf = (draft: ScheduleDraft): HeldDraft => ({ draft, from: draft });

/** How far into a minute the form is drawn anew: a timer may be a little early. */
const TICK_AFTER_MS = 100;

/** Whether the form can change an entry. */
const hasForm = ({ edit, time, rooms, values }: ScheduleEntry, { takesRooms }: ScheduleOffer): boolean =>
  edit !== 'none' && time !== null && rooms !== null && values !== null && (takesRooms || rooms.length === 0);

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
  // Whoever may not change them gets no Delete, no form and dimmed switches, and is told why once.
  const controls = schedules.can_change ? data.scheduleControls : null;
  const sending = controls?.sending ?? null;
  // The clean that the user deletes, and the one whose row stands after it.
  const deleted = useRef<{ id: string; next: string | null } | null>(null);
  const { grid } = data.mapRooms;
  // A list says too that the vacuum keeps its schedules itself, without which nothing is saved.
  const { offer } = kept;
  const forms = controls !== null && stands === 'list' && offer !== null && offer.saves && offer.modes.length > 0 ? offer : null;
  const drafted = kept.draft && (entries.find(({ id }) => id === kept.draft!.draft.id) ?? null);
  // While its Save is out it stays as it was sent, whatever the list says before the answer.
  const sent = data.scheduleControls?.sending;
  const out = kept.draft !== null && sent?.action === 'save_schedule' && sent.id === kept.draft.draft.id;
  if (kept.draft && drafted && !out) {
    kept.draft = heldNow(kept.draft, drafted, grid);
  } else if (kept.draft && !drafted && schedules.status === 'ready' && kept.draft.draft.id === (deleted.current?.id ?? (sending?.action === 'delete_schedule' ? sending.id : null))) {
    // The user deleted it, changes and all.
    kept.draft = null;
  }
  // A new clean, and one with changes, stays whatever comes: also with its entry gone.
  const unsaved = kept.draft !== null && changed(kept.draft.draft, kept.draft.from);
  const stays = kept.draft !== null && (out || unsaved || kept.draft.draft.version === null);
  if (kept.saved) {
    kept.saved.entries ??= schedules.entries;
    if (has(kept.saved.id) || kept.saved.entries !== schedules.entries) {
      kept.saved = null;
    }
  }
  // Only a list read in full says that a clean is gone.
  if (kept.open !== null && schedules.status === 'ready' && !has(kept.open) && kept.saved?.id !== kept.open && !(stays && kept.draft!.draft.id === kept.open)) {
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
  const id = forms && stays ? kept.draft!.draft.id : (kept.open ?? (phone ? null : preselected.current));
  const shown = entries.find((entry) => entry.id === id) ?? null;
  if (forms && !stays && kept.draft?.draft.id !== shown?.id) {
    kept.draft = null;
  }
  if (forms && !stays) {
    kept.draft = shown && hasForm(shown, forms) ? (kept.draft ?? heldOf(draftOf(shown, grid))) : null;
  }
  const held = forms ? kept.draft : null;
  const saving = sending?.action === 'save_schedule';
  // Nothing of it can be changed while something of its own clean is out.
  const locked = held !== null && sending?.id === held.draft.id;
  const waiting = held !== null && unsaved && !saving;
  // The clean shown last, so that the list can give its row the focus back.
  const seen = useRef<string | null>(null);
  seen.current = shown?.id ?? seen.current;
  const add = useRef<HTMLButtonElement>(null);
  // What the next drawing gives the focus: the time of a new clean, Add once that is cancelled,
  // or Save of a form that is of another clean now.
  const next = useRef<'time' | 'add' | 'save' | null>(null);
  // What had the focus may go with this drawing (Back, the row of a clean deleted elsewhere,
  // "Try again"): read here, while it is still on the page.
  const focused = holdsFocus(zones.current);
  useLayoutEffect(() => {
    const wanted = next.current;
    next.current = null;
    if (wanted === 'time' && !phone) {
      zones.current?.querySelector<HTMLElement>('.schedule-time input')?.focus();
      return;
    }
    const gone = deleted.current && deleted.current.id !== shown?.id ? deleted.current : null;
    if (gone) {
      deleted.current = null;
    }
    if (!focused || !zones.current) {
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
    const first = wanted === 'add' ? add.current : wanted === 'save' ? zones.current.querySelector<HTMLElement>('.schedule-save button') : null;
    focusFirstIfLost([first, zones.current.querySelector<HTMLElement>('.back'), row?.querySelector('button'), section]);
  });
  // Another clean begins at its top, wherever the one before it was scrolled to.
  useLayoutEffect(() => {
    zones.current?.querySelector(':scope > .zone-details')?.scrollTo?.({ top: 0 });
  }, [held?.draft.id ?? shown?.id]);
  const said = stands === 'list' ? `${entries.length} clean(s)` : stands;
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: Schedule shows: %s', said);
  }, [said, data.photoChanges]);

  const again = () => redraw((count) => count + 1);
  const open = (opened: string | null) => {
    console.debug('roborock-dashboard-card: schedule: a clean %s', opened === null ? 'closed' : 'opened');
    // Changes stay also here: they are only out of sight while the user may not change the schedule.
    openClean(kept, opened, data.scheduleControls);
    again();
  };
  const change: DraftChange = (what, make) => {
    const now = kept.draft;
    const draft = now && !locked ? make(now) : null;
    if (!now || !draft || draft === now.draft) {
      return;
    }
    console.debug('roborock-dashboard-card: schedule: the form changed: %s', what);
    kept.draft = { ...now, draft };
    // One shown by itself is now the user's, on a phone too.
    kept.open = draft.version === null ? kept.open : draft.id;
    again();
  };
  const begin = () => {
    if (!forms || waiting || saving) {
      return;
    }
    // The empty form that is there already is as good as a new one.
    if (held?.draft.version !== null) {
      console.debug('roborock-dashboard-card: schedule: a new clean');
      kept.draft = heldOf(newDraft(forms.modes, Date.now()));
      if (kept.said) {
        controls!.forget(kept.said.id);
      }
    }
    next.current = 'time';
    again();
  };
  const cancel = () => {
    const isNew = held?.draft.version === null;
    console.debug('roborock-dashboard-card: schedule: the form cancelled%s', unsaved ? ', its changes dropped' : '');
    // What was said of another clean stays.
    if (held) {
      controls!.forget(held.draft.id);
    }
    kept.draft = null;
    if (isNew) {
      next.current = 'add';
    } else if (phone) {
      kept.open = null;
    }
    again();
  };
  const now = new Date();
  // Save sends the date that the form shows, so it goes by the clock that this was drawn with.
  const clock = wallTime(schedules.zone, now);
  const problem = held && problemOf(held.draft, entries, grid, clock);
  // While its Save is out the form shows the date that was sent.
  const dateSent = locked && kept.out?.action === 'save_schedule' ? kept.out.date : undefined;
  // The date of one that runs once moves with the clock: drawn anew as each minute begins, and nothing is asked.
  const ticks = held !== null && held.draft.once && held.draft.time !== '';
  useEffect(() => {
    if (!ticks) {
      return;
    }
    const timer = setTimeout(again, 60_000 - (Date.now() % 60_000) + TICK_AFTER_MS);
    return () => clearTimeout(timer);
  });
  const save = () => {
    if (!kept.draft || sending !== null || problemOf(kept.draft.draft, entries, grid, clock) !== null) {
      return;
    }
    const asked = kept.draft;
    const { id: own } = asked.draft;
    // On what the card keeps, as the answer may come while another tab is open.
    void controls!.send(saveCall(asked.draft, grid, clock), (answer) => {
      if (kept.draft?.draft.id !== own) {
        return;
      }
      const left = afterSave(asked, answer, forms!.modes, grid, Date.now());
      kept.draft = left;
      if (left === null) {
        kept.open = own;
        kept.saved = { id: own };
        return;
      }
      const { id: now, version } = left.draft;
      if (version !== null) {
        // Its form is what is shown, also after a look at another clean meanwhile.
        kept.open = now;
      }
      if (left === asked) {
        return;
      }
      const became = answer.code !== 'rejected' && answer.reason === 'map_changed' ? 'without its rooms'
        : version === null ? 'a new clean, as its own is gone' : 'a change of what the vacuum has now';
      console.debug('roborock-dashboard-card: schedule: the form after its Save: %s', became);
      if (now !== own) {
        next.current = 'save';
      }
    });
  };
  // While nobody told yet what may be saved, Add is there and waits.
  const adds = data.scheduleControls !== null && stands === 'list' && (offer === null || (offer.saves && offer.modes.length > 0));
  const barred = data.scheduleControls !== null && !schedules.can_change && (entries.length > 0 || adds);
  useEffect(() => {
    if (barred) {
      console.debug('roborock-dashboard-card: schedule: only an administrator may change it');
    }
  }, [barred]);
  const remove = async (entry: string) => {
    const at = entries.findIndex((one) => one.id === entry);
    deleted.current = { id: entry, next: entries[at + 1]?.id ?? null };
    const { code } = await controls!.send({ action: 'delete_schedule', schedule: entry });
    if (code !== 'ok') {
      deleted.current = null;
      return;
    }
    if (kept.draft?.draft.id === entry) {
      kept.draft = null;
    }
    if (kept.open === entry) {
      open(null);
    }
  };
  const zone = stands === 'list' ? zoneLine(schedules, now, t) : null;
  const looks = shown && {
    other: ofOtherMap(shown, grid),
    // Whether its map is another one is not known yet.
    unsure: grid === null,
    changes: controls !== null,
    bothWays: goesBothWays(shown, schedules, now),
  };
  const choice = held && choiceOf(held, grid, data.mapRooms.names, forms!, change);
  // Whether rooms are chosen on the map.
  const picks = held !== null && held.draft.only === null && !held.draft.whole && grid !== null;
  const scene = { ...props, entry: shown, choice, picks, locked, phone };
  const notice = controls?.notice ?? null;
  // On a phone the list with its row is not there beside the form. It comes and goes with the notice.
  const onRobot = phone && held && shown && notice?.differs && notice.id === shown.id
    ? t('schedule.on_vacuum', { clean: entryText(shown, t, language) }) : undefined;
  const deletes = shown && controls && <Delete key={shown.id} entry={shown} controls={controls} onDelete={() => void remove(shown.id)} t={t} />;
  return (
    <>
      <TabNotices notices={notice ? [notice.text] : []} more={onRobot} t={t} />
      {/* Its time goes on by itself, which is not to be announced each time. */}
      <TabNotices notices={zone === null ? [] : [zone]} quiet t={t} />
      {barred && <p class="control-note schedule-locked">{t('schedule.admins_only')}</p>}
      <PanelLayout
        name="schedule"
        form={form}
        full={props.full}
        memory={data.photoChanges}
        zonesRef={zones}
        arrange={(element) => void fitMap(element)}
        scroll={{ list: t('panel.schedule'), details: t('region.clean') }}
        list={
          phone && (shown || held) ? (
            <Back text={t('panel.schedule')} label={t('schedule.back')} waits={waiting || saving} onBack={() => open(null)} />
          ) : (
            <List
              schedules={schedules}
              entries={entries}
              reads={reads}
              now={now}
              selected={shown?.id ?? null}
              unsaved={waiting}
              saving={saving}
              add={adds ? { disabled: !forms || waiting || saving, ref: add, onAdd: begin } : null}
              controls={data.scheduleControls}
              t={t}
              language={language}
              // Its own row takes no tap either while it has changes: that would drop them.
              onOpen={(opened) => !waiting && !saving && open(opened)}
            />
          )
        }
        stage={(shown || held) && !(phone && held) && <Stage {...scene} />}
        details={
          held ? (
            <ScheduleForm
              key={held.draft.id}
              held={held}
              entry={shown}
              offer={forms!}
              choice={choice!}
              problem={problem}
              closed={shown && looks && (refusedText(shown, t) ?? closedText(shown, looks, t))}
              clock={clock}
              dateSent={dateSent}
              passed={shown !== null && datePassed(shown, schedules.zone, now)}
              phone={phone}
              saving={saving && locked}
              locked={locked}
              waits={sending !== null && !(saving && locked)}
              unsaved={unsaved}
              map={phone && picks && <Stage {...scene} />}
              remove={deletes}
              onChange={change}
              onSave={save}
              onCancel={cancel}
              t={t}
              language={language}
            />
          ) : shown && (
            <>
              {phone && (
                <h2 class="schedule-head">
                  {shown.time === null ? t('schedule.in_app') : `${shown.time}, ${repeatText(shown, t, language)}`}
                </h2>
              )}
              <When entry={shown} passed={datePassed(shown, schedules.zone, now)} t={t} language={language} />
              <What entry={shown} looks={looks!} t={t} />
              {deletes}
            </>
          )
        }
      />
    </>
  );
}

/**
 * The map of the current rooms, with those of the clean as Clean shows the chosen ones: only to
 * look at, or, in the form, to choose them on (`choice`), with checks, as their order does not count.
 */
function Stage({ data, live, entry, choice: own, picks, locked, phone, fixed, t }: PanelProps & {
  live: LivePayload;
  /** The clean of the list; null for a new one. */
  entry: ScheduleEntry | null;
  choice: RoomChoice | null;
  /** The map is there to choose the rooms of the form on. */
  picks: boolean;
  /** The choice takes no tap now. */
  locked: boolean;
  phone: boolean;
}) {
  // A picture that fails is added to `failedPictures`, and one that loads gives `mapShape`.
  const [, setPictures] = useState(0);
  const redraw = () => setPictures((count) => count + 1);
  const { names } = data.mapRooms;
  const { model, picture, noMap, entity } = mapOnPage(data, live);
  const bare = !!model && (model.drawing.payload.held || isPatrol(live));
  // To read, also while the rooms of a newer map are on their way.
  const grid = data.mapRooms.grid ?? (bare ? null : (model?.drawing.grid ?? null));
  const chosen = own ? (picks ? own.chosen : []) : roomsOnMap(entry!, grid);
  const other = !own && ofOtherMap(entry!, grid) && entry!.state !== 'disable';
  const said = noMap ? 'no map' : chosen.length > 0 ? `${chosen.length} room(s) of the clean` : other ? 'another map' : 'no rooms of the clean';
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: the map of Schedule shows: %s', said);
  }, [said, data.photoChanges]);
  if (phone && !own && (noMap || chosen.length === 0)) {
    return null;
  }
  const choice: RoomChoice = own ?? {
    ...NO_ZONES, area: 'rooms', grid, chosen, names, choose: nothing, toggle: nothing,
  };
  const marked = !bare && chosen.length > 0 ? new Set(chosen) : null;
  const drawn = drawnPicture(data.mapDrawing, { shown: marked, ring: marked ?? NO_ROOMS, aged: null, route: false }, t);
  return (
    <>
      {picks && phone && !noMap && (
        // Unseen while no tap is taken, in its place, so that the map does not move.
        <p class={`control-note schedule-hint${locked ? ' held' : ''}`} aria-hidden={locked || undefined}>
          {t('rooms.hint')}
        </p>
      )}
      {noMap && <NoMapLine>{t('now.no_map')}</NoMapLine>}
      <MapPicture
        picture={picture}
        drawn={drawn}
        failed={data.failedPictures}
        shape={data.mapShape}
        entity={entity}
        zoom={data.mapZoom}
        fixed={!!fixed}
        overlay={(place) => {
          const on = bare ? null : model;
          const pin = pinWidth(place.whole);
          const under = (areas: Area[]) => <UnderNames model={on} limits={null} place={place} names={areas} pins={NO_PINS} pin={pin} icons />;
          return (
            <>
              {grid ? (
                <RoomLayer choice={choice} place={place} disabled={!picks || locked} mode={picks || chosen.length > 0 ? 'choose' : 'read'} pin={pin} drawn={on && { model: on, shown: marked, route: false, clear: clearAreas(on, place, pin, { icons: true, zones: false }) }} under={under} t={t} />
              ) : (
                under([])
              )}
              {model && <MapDock drawing={model.drawing} />}
              {on && <MapRobot drawing={on.drawing} cleaning={false} min={robotMin(phone)} />}
            </>
          );
        }}
        onTap={picks ? (x, y) => void (!locked && tapRoom(choice, x, y, model ? NEAR : 0)) : undefined}
        hint={other ? t('schedule.other_map_rooms') : picks && !phone && !locked ? t('rooms.hint') : undefined}
        onFailed={redraw}
        onLoaded={redraw}
        t={t}
      />
      {!noMap && <MapNote live={live} held={model?.drawing.payload.held} t={t} />}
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
 * What the clean does, and why it cannot be changed or turned on here.
 */
function What({ entry, looks, t }: { entry: ScheduleEntry; looks: Parameters<typeof closedText>[1]; t: Translate }) {
  const { kind, rooms } = entry;
  const { other, changes } = looks;
  const warning = refusedText(entry, t) ?? goneText(entry, t);
  // The rooms of another map mostly have no names; then the map is what tells them.
  const nameless = other && rooms!.every(({ name }) => name === null);
  const place = nameless ? [t('schedule.other_map_rooms'), entry.map_name].filter(Boolean).join(', ') : placeText(entry, t);
  const reason = closedText(entry, looks, t);
  const block = changes ? blockText(entry, t) : null;
  return (
    <Section class="schedule-what" title={t('schedule.what')} icon="cleaning">
      {kind !== 'patrol' && rooms !== null && (
        <FactList
          rows={[
            [t(rooms.length > 0 ? 'rooms.rooms' : 'rooms.what'), place],
            [t('settings.mode'), modeText(entry, t)],
          ]}
        />
      )}
      {warning && <p class="control-note warn">{warning}</p>}
      {reason && <p class="control-note">{reason}</p>}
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
            about={id}
            name={t('schedule.delete')}
            text={t(kind === 'patrol' ? 'schedule.delete_question_patrol' : 'schedule.delete_question')}
            confirm={t('schedule.delete')}
            cancel={t('schedule.cancel')}
            icon="delete"
            danger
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
