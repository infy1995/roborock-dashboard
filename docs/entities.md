# Entities

For every vacuum of the core Roborock integration (Roborock V1 protocol), four
entities are added to the vacuum's device page, and up to three more for settings of its dock. A
[wet-dry vacuum](#wet-dry-vacuums-event-and-binary-sensor) gets two of its own. Area, time and battery of the
current or last clean stay with the entities of the core integration; the four show
what the robot reports step by step, and each clean that finished with its
record. The integration keeps those records in a
[clean history](#clean-history). It changes nothing on your vacuum by itself: the
[card](card.md#controls) pauses and resumes a clean, starts one in an error, sends the
vacuum to the dock, makes it say where it is, starts a routine of the app and starts or
stops the dock's emptying, mop washing and mop drying
only when you tap a button, through the core integration's own
services, buttons and switches. Its own [control command](websocket.md#roborock_dashboardcontrol)
changes the cleaning settings (suction, water, route, passes and the mode),
only on a signed-in user's request, with the commands the Roborock app sends for
the model (these settings were checked on a real Saros 10R only), and can start a clean of chosen
rooms or of drawn zones while the robot is idle or on its dock (the card offers
zones too). It can also reset a part's counter (`reset_consumable`), in any
state of the robot; any signed-in user can send that, it cannot be undone, and
only the card asks first. On a robot that keeps a cleaning order of the rooms it
can store that order (`set_clean_sequence`) while the robot is idle or on its
dock, on a signed-in user's request. It can also start a clean of the whole home,
and during a clean skip the place the robot cleans, add an area (both on a robot
that has them) and send a robot on its way to the dock back to its clean. It can
change seven settings of the dock (when and how the mop is washed and dried, the
cleaning solution and emptying the bin) and fifteen of the vacuum: six of how it treats
carpets and nine of how it drives and cleans on floors (those of the carpets and four of
the floors not while a clean runs; tried on the simulated vacuum only), and have the dock clean its tray or drain
the vacuum's tank, on a robot and a dock that can. It can also save a [schedule](card.md#schedule) that the vacuum
keeps, turn it on or off, or delete it (tried on the simulated vacuum only), which cannot be undone; only the card asks before
a delete. Three of the dock's settings can also be changed through their
[select entities](#settings-of-the-dock-select-entities), disabled by default, by a person or
an automation. Apart from these robot controls, the integration
changes only what Home Assistant saved: any signed-in user can
add [obstacle photos](photos.md) to favorites and remove them,
[administrators can delete them](photos.md#who-can-see-and-delete-them), and
with saving on, [selecting an obstacle on the map](photos.md#a-photo-from-the-map)
saves its photo.

A wet-dry vacuum gets none of these, but [two entities of its own](#wet-dry-vacuums-event-and-binary-sensor)
for automations, and a [card](card.md#wet-dry-vacuums); the entities of the core Roborock integration stay.

If core has not registered the vacuum's device yet, the entities are added as
soon as it does.

The entities of a robot are unavailable while the vacuum is unavailable in Home Assistant
(core's entities of the vacuum show `unavailable` too, after core's updates
failed for a while). Meanwhile nothing is read from the robot. When the vacuum
is back, the entities show their last values again; a clean recorded just as
the vacuum went unavailable fires "Clean finished" then (unless Home Assistant
restarted or the integration was reloaded meanwhile), and the steps of the
clean timeline come with the first read after the return.

| Entity | Name | What it is |
| --- | --- | --- |
| `event.<vacuum>_clean_finished` | Clean finished | Fires one event for every newly recorded clean. |
| `event.<vacuum>_clean_timeline` | Clean timeline | Fires one event for every new step of the clean timeline. |
| `sensor.<vacuum>_last_clean_event` | Last clean event | The type of the latest step. |
| `sensor.<vacuum>_live_timeline_events` | Live timeline events | Diagnostic: how many steps the timeline holds. Disabled by default. |
| `select.<vacuum>_when_to_empty_the_bin` | When to empty the bin | [Setting of the dock](#settings-of-the-dock-select-entities). Disabled by default. |
| `select.<vacuum>_when_to_wash_the_mop` | When to wash the mop | Setting of the dock. Disabled by default. |
| `select.<vacuum>_water_for_washing_the_mop` | Water for washing the mop | Setting of the dock. Disabled by default. |
| `event.<vacuum>_drying_finished` | Drying finished | Wet-dry vacuums only: fires one event for every [complete drying](#wet-dry-vacuums-event-and-binary-sensor). Disabled by default. |
| `binary_sensor.<vacuum>_needs_a_self_clean` | Needs a self-clean | Wet-dry vacuums only: on when no self-clean followed the [last clean](#wet-dry-vacuums-event-and-binary-sensor). Disabled by default. |

The entity ids are shown for an English system; with another server language,
such as Polish, they can differ.

## Clean finished (event entity)

Fires once for every clean newly added to the [clean history](#clean-history).
The event type is `completed` ("Completed") when the robot's record marks the
clean as complete, and `interrupted` ("Interrupted") otherwise, also when the
record does not say. Attributes, taken from the record (empty when the robot did
not report a value):

| Attribute | Meaning |
| --- | --- |
| `record_id` | The id the record was asked for, from the robot's list of past cleans: normally the time the clean began, in seconds since 1970. |
| `begin` | When the clean began (ISO 8601, UTC). |
| `end` | When it ended (ISO 8601, UTC). |
| `duration_s` | Cleaning time in seconds. |
| `area_m2` | Cleaned area in m². |
| `cleaned_area_m2` | Area covered including repeats, in m². |
| `clean_times` | Number of passes. |
| `start_type` | What started the clean, for example `app`, `button` or `schedule`. |
| `clean_type` | The kind of clean, for example `all_zone`, `select_zone` or `draw_zone`. |
| `finish_reason` | Why it ended, for example `finished_cleaning` or `manual_interrupt`. |
| `error` | The error code of the record; 0 usually means none. |
| `raw_start_type`, `raw_clean_type`, `raw_finish_reason` | The codes behind the three names, also for a code that reads `unknown`. |

The names in `start_type`, `clean_type` and `finish_reason` are those of the
`python-roborock` library; a code it does not know reads `unknown`.

When it fires:

- On a robot with the [live timeline](#robot-support), the record is read as
  soon as the timeline reports the end of the task (`task_end`) after the clean,
  also while the dock still works. The event then usually comes within about
  half a minute of the end of the clean, depending on how often the core
  integration updates the vacuum. This is observed on one model only.
- Otherwise (no live timeline, or no task end seen in it) the record is read
  after reading the timeline has ended (see
  [When the timeline is read](#when-the-timeline-is-read)), so the event comes a
  few minutes after the clean, later if the dock keeps working.
- If the next clean starts before the record was read, it is read after that
  next clean, and the two events arrive in the order of the cleans.
- The record of a new clean read while the dock was still working is
  [read once more](#clean-history) after the dock has finished. The entity keeps
  showing the record as it was first read, which is what it fired with: its
  state and attributes do not change and nothing fires again. The
  [history](websocket.md#roborock_dashboardhistory) holds the final record, so
  an event typed `interrupted` can belong to a clean the history shows as
  `completed`.
- A patrol is not a clean and fires nothing: the robot lists its patrols (video,
  pet and object) among its cleans, and they are kept in the
  [history](#clean-history) as a list of their own.
- The cleans the robot already listed when the history was first created fire
  nothing, and neither does a record that was in the history before. A vacuum
  that had never cleaned when the history was created starts with none, so its
  first clean fires. That needs the core integration to have read the vacuum's
  clean summary with no cleans listed, a count of 0 and a total cleaning time
  of 0. Otherwise (no cleans listed but a count or time above 0, for example
  after the history was deleted in the Roborock app, a summary without the
  list, or one that could not be read) that first clean counts as already there
  and fires nothing.
- A clean that finished while Home Assistant or this integration was not running
  fires when its record is read. Several such cleans are read one per update of
  the core integration, oldest first, so their events arrive in the order the
  cleans happened and afterwards the entity shows the newest.
- The exception is a record the robot fails to deliver: newer cleans are not
  held up by it, so when a retry succeeds it fires after them and the entity
  shows that older clean until the next one. The same happens when a client asks
  for a newer record over the [websocket](websocket.md#roborock_dashboardrecord)
  before its turn: it fires first. Use `begin` or `end` if the order matters.
- The entity keeps its last event across restarts and reloads. It is unknown
  until the first new clean.
- A record that arrives while the entity is not there fires nothing later: while
  it is disabled, before it exists (core has not registered the vacuum's device
  yet), or in the short moments while the integration starts, reloads or is
  unloaded. The record is still kept in the history.

## Clean timeline (event entity)

Each step fires one event with its type (see [Event types](#event-types)) and
these attributes:

| Attribute | Meaning |
| --- | --- |
| `time` | When the step happened, as reported by the robot (ISO 8601, UTC). |
| `segment_id` | The room (segment) number, if the step names one. |
| `battery` | Battery level in percent, if the step carries it. |
| `raw_type` | The type number the robot sent. |
| `values` | The raw integer fields the robot sent with the step, keyed by field number (see [Raw fields](#raw-fields)). |

## Last clean event (sensor)

The state is the type of the latest step of the timeline. It is unknown while
the timeline is empty. Attributes:

| Attribute | Meaning |
| --- | --- |
| `event_time` | The robot's time of that step. |
| `segment_id` | The room number of that step, if any. |
| `battery` | The battery level of that step, if any. |
| `supports_live` | Whether the robot reports a live clean timeline. |
| `room_id` | The room being cleaned: the last one entered or started and not yet finished. |

## Live timeline events (sensor)

A diagnostic sensor: the number of steps the timeline holds. It is disabled by
default for vacuums added from now on; a vacuum that already has it keeps it
enabled. To enable it, open the vacuum's device page, open the entities that
are not shown ("+1 entity not shown"), select "Live timeline events" and switch
on "Enabled" (or find it in Settings > Devices & services > Entities, with the
filter showing disabled entities). It shows 0 while the timeline is empty, and is unknown on a robot without a live timeline. Its
attribute `supports_live` is the same as above.

## Settings of the dock (select entities)

Three settings of the dock from the card's [Settings tab](card.md#settings), for your
automations. Each is added only if your vacuum and dock have it: when the integration starts, or
as soon as the Roborock integration knows its value, if the vacuum was offline then. It is
disabled by default: enable it as described above. The Roborock integration of Home
Assistant has no entities for them.

| Entity | Options (as an automation writes them) |
| --- | --- |
| When to empty the bin | `never`, `after_clean`, `during_clean` (during a clean too) |
| When to wash the mop | `after_room`, `every_10_min`, `every_15_min`, `every_20_min`, `every_25_min` |
| Water for washing the mop | `automatic`, `low`, `medium`, `high` |

- An entity offers only what the card offers for your vacuum. It is unknown while the value is
  not known or is one that the integration has no name for. If your dock gives no choice, its
  value is the only option and cannot be set.
- A change is sent when somebody or an automation chooses an option, never on a restart, a
  reload or an update. It goes the way of a change in the card, also while the vacuum cleans.
- While the entity is unavailable, Home Assistant leaves it out of the action: nothing is sent
  and there is no error, only a warning in the log, and an automation goes on. Check the entity in
  a condition, as in the example.
- When a change of an available entity does not go through, the action ends with an error that
  says why, and an automation stops there: the vacuum is busy with other requests, is updating or
  reports that it is offline, or did not confirm the change. In the last case it may still have
  made it; the entity follows what the Roborock integration reads next.
- At most two changes at once: one that is being sent and one that waits for it, those from the
  card included. A third ends with the error. So change several settings one after another, in
  a sequence: a scene, or `parallel`, with all three can leave one out.
- With the [option](#options) "Who can change the settings of the vacuum" set to
  administrators only, other users are refused here too, also in a script or a scene that they
  start. A call without a user is not refused: that of an automation, whoever set it off, also by
  running it by hand, and that of HomeKit.

See [an example](automations.md#empty-the-bin-only-after-a-clean-at-night).

## Wet-dry vacuums (event and binary sensor)

A wet-dry vacuum has two entities for [automations](automations.md#wet-dry-vacuums), one whose modes the card does not know only the second. They are disabled by default: enable
them on the device page of the vacuum. They only follow what the vacuum tells and ask it nothing. Both were tried on a simulated vacuum only,
not yet on a real one.

**Drying finished** (event) fires once for every drying that ran to its end, with the event type `finished` ("Finished") and these attributes:

| Attribute | Meaning |
| --- | --- |
| `start` | When the drying began (ISO 8601, UTC). Empty when its start was missed, as after a restart of Home Assistant. |
| `end` | When it ended (ISO 8601, UTC). |
| `duration_s` | How long it took, in seconds. Empty when the start was missed. |

It fires only with a proof: the vacuum told 100% and then that the drying is over. So nothing comes for a drying that was stopped
before, also at 99%, nor for one whose end was missed, as during a restart of Home Assistant, while the vacuum was offline or without a connection to the
Roborock cloud. Only some models tell the percent, the F25 Ultra among them; on one that tells the time left instead
the event never fires.

**Needs a self-clean** (binary sensor):

| State | When |
| --- | --- |
| on ("Yes") | The last clean is over and no self-clean followed it. It turns on as the clean ends on the dock, without the three minutes that the card waits. With "Self-clean when docked" on it goes on and off within seconds, so use a `for` in automations. |
| off ("No") | A clean goes on, also paused, or a self-clean began after the last clean, also one that was stopped. |
| unknown | A clean or a self-clean may have been missed: after every restart of Home Assistant or reload of the integration, after a lost connection to the Roborock cloud, and when the vacuum went offline at work or on its dock. It is known again with the next clean or self-clean; a drying alone does not tell. It also stays unknown while the integration cannot read its file of the recorded cleans. Not every gap is noticed: after a very short loss of the connection, or of the vacuum's Wi-Fi in a pause off its dock, the state before stays, even if a self-clean was missed. |

A clean of under 30 seconds changes nothing once it is over. The attribute `schedule_on` says whether a [schedule from the Roborock
app](card.md#the-schedule-from-the-app) is on that may still start the dock: `true`, `false`, or empty while it is not known. After a schedule that runs once it can stay `true`
until the vacuum tells something new.

Both are unavailable while Home Assistant has no connection to the Roborock cloud. A vacuum that sleeps or is offline by
itself does not make them unavailable. But when that connection is lost while the vacuum sleeps, both stay unavailable
until the vacuum is heard again, also once the connection is back.

## Event types

| Type | Name in Home Assistant | Meaning |
| --- | --- | --- |
| `clean_start` | Clean start | The clean started. |
| `state_change` | State change | The robot changed its state (for example cleaning, returning, charging). |
| `clean_resume` | Clean resume | The clean was started or resumed (observed, meaning not confirmed). |
| `task_end` | Task end | The clean task ended (observed, meaning not confirmed). |
| `segment_enter` | Entering room | The robot entered a room. |
| `segment_clean_start` | Room clean start | The robot started cleaning a room. |
| `segment_clean_end` | Room clean end | The robot finished a room. |
| `segment_skipped` | Room skipped | A room was skipped. |
| `mop_wash_start` | Mop wash start | The mop wash at the dock started. |
| `mop_wash_end` | Mop wash end | The mop wash at the dock ended. |
| `dust_collection_start` | Dust collection start | The dock started emptying the dust bin. |
| `mop_attach` | Mop attached | The mop was attached. |
| `mop_detach` | Mop removed | The mop was detached. |
| `error` | Error | The robot reported an error. |

Other types the robot reports have their own names in the event list:

| Type | Name in Home Assistant |
| --- | --- |
| `parameter_set` | Parameters set |
| `parameter_change` | Parameters changed |
| `dust_collection_check` | Dust collection check |
| `mop_wash_check` | Mop wash check |
| `carpet_first` | Carpet first |
| `carpet_mop_lift` | Mop lifted on carpet |
| `carpet_chassis_lift` | Chassis lifted on carpet |
| `will_clean` | Planned cleaning |
| `return_to_self_clean` | Return to self-clean |
| `mop_change_end` | Mop change finished |
| `supplement_clean_start` | Touch-up start |
| `supplement_clean_end` | Touch-up end |
| `tidy_up` | Tidying with the arm |
| `object_move` | Object moved |
| `unknown` | Unknown |

A type this version does not know appears as `unknown` on the event entity and
as `unknown_event` ("Unknown event") on the sensor; `raw_type` still holds its
number.

An area added during a clean (`supplement_clean_start` with field 611 of 1, up
to `supplement_clean_end`) is reported like a room: its steps carry segment 36
in `segment_id`. It is no room of the map.

## Raw fields

The keys of the `values` attribute are field numbers. The ones the integration
has names for:

| Key | Field |
| --- | --- |
| `1` | Battery |
| `2` | Segment (room) number |
| `3` | Fan power |
| `4` | Water level |
| `5` | Route preference |
| `6` | Repeat |
| `7` | Action status |
| `8` | Clean sequence (1 is vacuum, then mop) |
| `111`, `112` | Old and new state |
| `113` | Source of the change |
| `211` | Source of the parameters (2 is voice) |
| `212`, `213` | Previous and new cleaning mode, packed into one number |
| `214` | The room's own cleaning mode |
| `221`, `222` | Reason of a suction or mop change |
| `251` | Start type |
| `252` | Clean type |
| `311`, `312` | Error code and sub-error code |
| `422` | Room type |
| `512` | Why the robot goes back to its dock (1 to wash the mop, 4 to empty the bin, 5 to charge) |
| `521`, `531` | Mop wash mode (12 to 14 are dock steps: draining, washing, refilling) and reason the wash ended |
| `542` | Reason for emptying the dust bin |

Other keys can appear. Values are passed on as the robot sent them; one that is
not an integer or does not fit in 64 bits (signed) is left out.

## When a clean starts

- A clean runs while the core Roborock integration reports one. At its start the
  robot sends its new state first, and the integration already takes a cleaning
  state (vacuuming or mopping, of the whole home, rooms or zones) as the start,
  usually about half a minute earlier. What the dock does before, such as taking
  the mop off, does not start a clean, except after a clean started
  from the card.
- A clean of rooms, zones or the whole home started from the card with the
  integration's own command (and accepted by the robot) is followed from the
  robot's first new state, also while the dock prepares it
  (attaching or washing the mop before it leaves), so those steps are read
  too. Until the core integration or a cleaning state shows the clean, this
  lasts at most two minutes, checked when core updates the vacuum. If the robot
  goes back to idle, charging or an error in that time (for example when it
  refuses to start), the steps shown before come back. Until then another such
  start from the card is refused as "robot busy". The start of the core
  integration, the Roborock app and the vacuum's own button work as before.
- Until the core integration reports the clean, it ends when the robot stops
  cleaning; paused or in error it is kept for up to two minutes, checked when
  core updates the vacuum. Its area and duration are not known yet.
- A clean the core integration has ended is not started again by a state that
  still reads cleaning; the robot has to report another state first.

## When the timeline is read

- The timeline is read when the core Roborock integration updates the vacuum,
  while a clean runs. The integration has no repeating timers of its own.
- Reads follow core's updates, at least 15 seconds apart per vacuum (give or
  take a second; core updates a cleaning
  vacuum every 15 seconds on a local connection and every 30 on a cloud one),
  plus one right after a clean and one when reading stops. A long timeline can
  take several requests in one read.
- When core shows a new state of the robot (returning, washing the mop,
  emptying the bin, back to cleaning…), the timeline is read at the update from
  core that shows the new state instead of waiting for the 15 seconds, so its
  steps come sooner. Only a state that is the same as at the previous read
  waits 5 seconds after it. Such a read made before the 15 seconds are over
  does not delay the next one of them, which also goes at least 5 seconds after it.
- Around an action during a clean it is read out of turn: just before a skip, and
  2 seconds after a skip, an added area or the way back to the clean. If the robot
  is between two places then, once more, at least 5 seconds later.
- After the clean it keeps reading while the dock finishes (emptying, mop
  handling), until the robot has shown no dock activity (including the way back
  to the dock) for two minutes, and for 15 minutes after the end of the clean
  at most. Because this is checked when core updates the vacuum, reading ends at
  the first update after that.
- A task end counts for [reading the record](#clean-finished-event-entity) only
  if a read made after the clean shows it, it was not already in the timeline
  when that clean started, and the timeline shows no cleaning resumed after it.
- A dock action started on its own, outside a clean, is not read.
- A failed read keeps the old state.
- Because the integration follows the core Roborock updates, core keeps polling
  the vacuum even if all entities of the core integration are disabled.

A step appears in Home Assistant a little after it happened: the `time`
attribute is the time reported by the robot, while Home Assistant's history
shows when the step was read.

## Between cleans, restarts and limitations

These are about the timeline entities; for finished cleans see
[Clean finished](#clean-finished-event-entity).

- After a clean the entities keep showing it until the next clean starts. That
  resets the sensors: "Last clean event" becomes unknown and "Live timeline
  events" goes back to 0. The event entity keeps its last event until a new one
  fires.
- The timeline is held in memory. After a restart of Home Assistant, or a
  reload of this integration (for example after changing the options), while no
  clean runs, "Last clean event" is unknown and "Live timeline events" shows 0
  until the next clean.
- If Home Assistant starts in the middle of a clean, the steps already taken
  are not fired again.
- If Home Assistant starts after a clean ended but while the dock is still
  working, nothing is read.
- While the vacuum is unavailable in Home Assistant the timeline is not read.
  If it comes back during the clean or the dock work, reading goes on; steps
  that happened meanwhile are fired then, as one batch. If it comes back later,
  one read takes the end of the clean, unless a new clean has started by then.
- The "Clean timeline" entity does not repeat steps when the robot briefly ends
  and resumes a clean, or still reports the previous clean when the next one
  starts. Right after a [start](#when-a-clean-starts) the robot may still answer
  with the previous timeline; it is then not shown as the new one.
- This memory does not survive a restart of Home Assistant or of this
  integration. After one, a previous timeline answered at a start seen from the
  state is recognised if its task is finished: its steps are neither shown nor
  fired. Otherwise, for example if the core integration reports the clean first,
  old steps can be fired once more. If the first such clean after a restart is
  already over when its timeline is first read, its steps are taken for old ones
  too.
- If the next clean starts before the last steps of the previous one were read
  (for example the end of the dock work, or all that happened since the last
  read), those steps are normally lost for the timeline entities: the robot
  moves on to the timeline of the new clean. The record of the previous clean is
  not affected.
- A short dock activity between two core updates can go unnoticed, so reading
  after a clean can end early. Steps already in the timeline are picked up by
  any later read of the same clean.

## Clean history

The integration keeps the records of finished cleans of every vacuum, on a robot
that [supports it](#robot-support) each with the timeline of its steps. The
[Clean finished](#clean-finished-event-entity) entity announces the new ones and
the [websocket API](websocket.md#roborock_dashboardhistory) lists them, and the
[dashboard card](card.md#history) shows them.

The robot lists its patrols (video, pet and object) among its cleans. Their
records and timelines are read and kept the same way, but a patrol is not a
clean: the history gives them as a list of their own, they fire no
"Clean finished", and [its map](#clean-history) is kept without the marks of earlier cleans. The length of
the history set in the [options](#options) is for cleans and patrols together.

How the history is filled:

- The robot's list of past cleans comes from the core Roborock integration. Each
  record the history lacks is asked from the robot: first the new cleans, oldest
  first, then those of the first fill (and others that are not new), newest
  first.
- At most one record or timeline is asked per vacuum for every update from the
  core integration. While a clean runs, only older, finished cleans are asked,
  so in a routine each clean is stored, with its steps, while the next one
  runs; the clean in progress is asked only after it ended. Which cleans are
  older is known from the live timeline of the clean in progress, which gives
  the time it began: the id of a record is the time its clean began (seen on the
  Saros 10R and assumed for other models). Until that read has given it (also
  after a restart in the middle of a clean), and on a robot without the live
  timeline, nothing is asked while a clean runs. After a clean it also
  waits until reading the timeline has ended (see
  [When the timeline is read](#when-the-timeline-is-read)), unless the live
  timeline has already reported the end of the task. A record may be asked right
  after a timeline read, without waiting for the next update.
  Nothing is asked when the last update of the core integration failed.
  A request of the history still waiting for its answer goes on when a clean
  starts, and a read of the live timeline waits for it. Only a request that has
  run for more than 30 seconds when the live timeline is due (a long timeline
  with many pages) is abandoned for it; that clean is then not asked again in
  the background until the robot is idle after the clean or routine, so its
  timeline can come a little after the clean.
- A client of the [websocket API](websocket.md#roborock_dashboardrecord) can ask
  for a listed record that is not stored yet, or for a stored one whose timeline
  is missing. What is missing is then read at once, under the same conditions and
  never beside another request.
- The record of a new clean asked while reading after a clean had not ended (by
  the history or by a client) may have been taken before the robot finished it.
  It is asked once more after the dock work, at the time the record would have
  been read without the live timeline. Records that are not new, such as those of
  the first fill, are not. Missing records that are due go first (one that waits
  for its retry or is given up does not hold the second read back), and the
  second read counts as one of the requests above. The stored record is replaced
  without announcing a new clean. If that request fails, the stored record is
  kept and the request is retried like any other. If a new clean starts first, it
  is made during that clean, once its live timeline gave the time it began. It
  survives a restart, and is dropped if the record is no longer
  kept or the robot no longer lists it. After a restart or reload while the dock
  still works, that work is not recognised, so a pending second read runs at
  once and can be as early as the first one.
- The first fill therefore takes a while: a robot keeps about 20 cleans, which
  is about 10 to 20 minutes of idle time, about twice that with timelines.
- The timeline of a past clean is asked once and then kept with the record. That
  of a new clean comes right after its record, before further records; during
  the first fill, records and timelines are asked in turns, newest first. A
  timeline is never asked while the dock still works after a clean, so for a
  clean whose record was read then, it follows once that work is over, before
  the second read of the record. After an update of the integration, the
  timelines of the records already stored are filled in the same way, behind new
  cleans and second reads, without any event. Only cleans the robot still lists
  get one.
- For the clean that just ended, its steps do not wait for this: until the next
  clean or a restart, a client that opens it gets those the integration already
  holds from [reading the timeline](#when-the-timeline-is-read), in memory only.
- A timeline is kept only as a whole. One without steps is kept too and not
  asked again.
- A request that fails while reading after a clean has not ended is not
  counted. That record is not asked again until the dock work is over, and then
  without waiting.
- A record the robot fails to deliver is asked again after 30 minutes at the
  earliest, three more times. After that it is asked every 6 hours while the
  robot lists it. The same applies to a timeline, counted apart: the record
  stays as it is. Opening a clean on the card asks its missing steps sooner,
  and a client that asks for a record by its id asks for that record: at most
  every 30 minutes, never for the clean in progress, and for steps not while
  the dock still works after a clean.
- The history tells cleans that are new from those that are not. The ones the
  robot already listed when the history was first created are not new; a clean
  that finishes later is, also if it finished while Home Assistant was not
  running. Only new ones fire the
  [Clean finished](#clean-finished-event-entity) event.

How it is stored:

- Each vacuum has its own file in the `.storage` folder of the Home Assistant
  configuration, named `roborock_dashboard.history.<hash>`. The hash is made from
  the vacuum id, so the id itself is not in the file name or in Home Assistant's
  messages about the file. The integration's debug log names the file of each
  vacuum when it loads its history.
- It holds the newest records, with their timelines, as many as the option
  "Cleans to keep per vacuum" says. This can be more than the robot keeps:
  records the robot has dropped stay until newer ones push them out. Lowering the
  option deletes the oldest ones.
- Changes are written a few seconds after they happen. When the integration is
  unloaded or reloaded, a history that changed since its start is written once
  more before the unload ends.
- Removing the integration deletes the histories. Removing a vacuum from the
  core integration does not.
- A file whose content is not a history is replaced: the history of that vacuum
  starts empty and is filled again.
- A file that cannot be read (for example a disk error, or a file written by a
  newer version of the integration) is left as it is. The history of that vacuum
  then starts empty, and nothing of it is saved until a later start can read the
  file.
- Home Assistant keeps a copy of a file it cannot parse, with `.corrupt` and the
  time added to its name, and starts a new one. Removing the integration does not
  delete that copy.

Maps of past cleans:

- With the option "Keep maps of past cleans" on (the default), the integration
  also keeps the map of each finished clean: the floor plan as the robot drew it
  then, with the cleaned path and the obstacle pins. It asks the robot for the
  maps of the cleans in the history that the robot still lists and that have none
  yet, newest first, once a clean's record was read for good, as the last request of an update
  from the core integration (one map per vacuum and update, never while a clean
  or the dock works, and after the timeline, the photos and the history). So
  after a restart, an update or a first installation the missing maps come in the
  background, one at a time; it does not need the steps of a clean. A clean the robot no longer lists gets no map (one already kept stays). Only the read-only
  `get_clean_record_map` is sent. A
  client may also ask for the map of a clean it opens
  ([`record_map`](websocket.md#roborock_dashboardrecord_map)); the card does so
  once for a clean you select in History whose record, as first read, reports its
  map as `pending`, not for one that reports `unavailable`, as with the option
  off, and shows
  [the map of the clean](card.md#map-of-the-clean) above its details. For a
  clean that just ended this works also while the dock works, once the
  integration has read the end of its task: an earlier open is refused, and the
  clean has to be opened again.
- The map of a patrol is read the same way, after those of the cleans (but for one that got no answer twice), and
  never while the robot patrols. Its picture with the route is kept, and from 0.22.0 on its layers (below), without the
  obstacles, the dirt and the zones, which would be of earlier cleans. If the robot took photos, a small file
  beside the picture, also in the backups, keeps the robot's number of the patrol, the places on the map where it took them and
  how many at each, but not the photos. A patrol whose map gets no
  answer is given up alone, after three requests without one at the latest. If no photo and no new map of the vacuum
  came between them, it is asked once more when one comes (a failure in Home Assistant itself does not count); after that
  not until Home Assistant restarts.
- A map the robot does not answer for is asked again later, after a pause when several requests in a row get no answer
  ([When the robot does not answer](photos.md#when-the-robot-does-not-answer)),
  and after its second time behind the other cleans, so that it does not hold
  their maps back.
  A clean's map is given up when its request times out a second time and the
  cloud connection was seen working in between (a photo came, or Home
  Assistant got a new map of the vacuum), for a vacuum that has kept or received
  other maps; one with none gets no more map requests then, until Home
  Assistant restarts. (With the installed library an error answer of the robot
  to a map request, also that it does not know it, arrives as no answer.) A restart or a reload of the integration (any change of
  the options) between a clean and the read of its map does not lose it: the
  map still comes in the background while the robot lists the clean.
- A map is a picture of your home. The pictures are in the `roborock_dashboard`
  folder of the Home Assistant configuration (`maps/<hash>/<id>.png`, the hash
  made from the vacuum id), listed in `.storage/roborock_dashboard.maps.<hash>`
  with the places of the obstacle pins, so they are in its backups. They go with
  the record of their clean when the history drops it (at the next start or
  reload) and when the integration is removed. Turning the option off stops the
  reading and keeps what is kept, which is still shown.
- Beside each map the integration keeps, from the same answer, the layers of
  that clean: the robot's route, the floor grid, where it mopped and found dirt, the dock
  and the rooms and zones it was asked to clean (no obstacles, and no name of a photo), which gives the
  [statistics](card.md#statistics) the size of each room. From 0.22.0 on they hold the whole plan too: the
  vacuum's place, the no-go zones and walls, carpets, furniture and what the floors are made of. With it the card
  [draws the map](card.md#map-of-the-clean); maps and layers that were kept before stay as they are, so those maps
  stay pictures, while an older clean whose map or layers are read only after the update is drawn too. They lie in `layers/<hash>/<id>.v1.map.gz` of the same
  folder, one file per clean, so they are in the backups too, and go with the
  map. The map of a clean kept before 0.13.0 has none: for each such clean that
  the robot still lists, the robot is asked once more, in the background, as the
  last request of an update (with the same rules as a map). An answer, even an
  error or an empty one, or no answer three times, leaves a file, so it is not
  asked again, also after a restart; a robot that does not know the request gets
  no more such requests until Home Assistant restarts. The kept picture is not
  changed. If you go back to an older version and then remove the
  integration, that version does not know the folder: delete
  `roborock_dashboard/layers` by hand.
- Besides, one small row of figures is kept per finished clean, for the
  [statistics](card.md#statistics) of the card: the numbers of its record (times, areas,
  passes, how it started and ended, errors), how many times the mop was washed
  and the bin emptied, how long each room took (only the time in which the robot
  cleaned, without pauses and trips to the dock; for cleans that had already left
  the history before version 0.21.0, all the time between the start and the end of the
  room) and whether it was finished, how many
  obstacles of each kind
  the map showed and how many cells each room has. A room number above 31 in a
  row is no room (an added area is 36). A row holds no room names,
  photos, positions or the vacuum's id, and is built from what Home Assistant
  already has, so the robot is never asked for it. Unlike maps, rows are kept
  for good: they stay when the history drops the clean and when "Keep maps of
  past cleans" is off (at most 10 000 per vacuum), and are deleted only when the
  integration is removed. They are in `.storage/roborock_dashboard.cleans.<hash>`,
  so in the backups. An older version does not know these files either: after going
  back to one and removing the integration, delete them by hand.
  The same goes for `.storage/roborock_dashboard.wet_dry_sessions.<hash>`, the cleans,
  self-cleans and dryings of a wet-dry vacuum.

## Robot support

The live timeline needs a robot that reports the "clean timeline" feature
(feature bit 91). It is verified only on a Roborock Saros 10R. On other robots
the timeline entities stay empty (`supports_live` is false) and no live
timeline requests are sent. The clean history and the "Clean finished" entity do
not depend on that feature.

The timelines of past cleans in the [clean history](#clean-history) need either
the "clean timeline" feature (`is_clean_time_line_supported` in
`python-roborock`) or the robot's history timeline feature
(`is_clean_history_time_line_supported`). A robot with neither gets records
only.

## Options

Choose Configure on the integration (Settings > Devices & services > Roborock
Dashboard). Changing an option reloads the integration.

| Option | Range | Default | What it does |
| --- | --- | --- | --- |
| Cleans to keep per vacuum | 10 to 1000 cleans | 30 | Number of past cleans kept in the [clean history](#clean-history) of each vacuum. |
| Save obstacle photos | on or off | off | Keeps the photos your vacuum takes of obstacles and pets on this Home Assistant, also in its backups. They are camera pictures of your home. Only the photos of the map in use are saved, one at a time, after the timeline and before the clean history and maps; turning it off keeps what was saved until it expires. A photo you [select on the map](photos.md#a-photo-from-the-map) is asked for and shown also with this off, but not saved. See [Obstacle photos](photos.md). |
| Keep photos for | 1 to 90 days | 7 | Days until a saved photo is deleted. At most 500 photos outside [favorites](photos.md#favorites-and-delete) per vacuum are kept; favorites do not expire. Removing the integration deletes all of them. |
| Keep maps of past cleans | on or off | on | Keeps the map of each finished clean and patrol with the robot's route and the obstacles, and the data of the dirt and of where it mopped (of a patrol the picture with the route and, where the robot took photos, its number, the places and how many photos, not the photos themselves). All of it is saved in Home Assistant and in its backups. Off: nothing is read or stored; maps already kept stay and go with their cleans and patrols. See [Maps of past cleans](#clean-history). |
| Who can change the settings of the vacuum | All users, or Administrators only | All users | Covers the [Settings tab](card.md#settings) of the card: dock, carpets, floors and vacuum, and the schedule: adding or changing a clean, turning it on or off and deleting it, and the settings and the dock program of a wet-dry vacuum. Turning on a patrol, which drives through your home with the camera, also needs the right to change the settings of the camera. With "Administrators only" the integration refuses a change by anybody else, also one that does not come from the card, and the card shows them the values, dimmed. The [entities of the dock's settings](#settings-of-the-dock-select-entities) follow it too, but automations and other calls without a user, such as those of HomeKit, can always change them. Anyone can still clean, change the cleaning settings and those of the rooms (deleting them all is for administrators only, whatever this option says), reset a part's counter and start the jobs of the dock, and of a wet-dry vacuum change the suction and the water, and start and stop its self-clean and drying. It does not cover the entities and actions of Home Assistant's own Roborock integration, which any user can use, nor the Roborock app. |
| Who can change the settings of the camera | All users, or Administrators only | Administrators only | Covers the group Camera in the Settings tab: recognition, fill light and taking photos. Also covers [deleting saved photos](photos.md#who-can-see-and-delete-them), and removing a favorite that would be deleted at once; anyone can view them, add favorites and select an obstacle on the map. Turning on a patrol in the [schedule](card.md#schedule) needs this right too, besides that to change the settings of the vacuum; turning one off or deleting it does not. The integration refuses anybody else, also when the request does not come from the card. It does not cover the Roborock app. |

Neither of the two options for who can change settings, nor the rule that only administrators delete the settings of all rooms, limits what a user can do in Home Assistant itself. Whoever may control
the vacuum there can send it any command with the action `vacuum.send_command`. By default
every user may; Home Assistant's own permissions of its users decide it, not this integration.
