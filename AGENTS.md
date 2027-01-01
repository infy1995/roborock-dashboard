# Project rules

Rules for everyone who changes or reviews this repository, people and coding
agents alike. Read this file and [ARCHITECTURE.md](ARCHITECTURE.md) first, and
for the card [FRONTEND.md](FRONTEND.md).
Commands for development, changelog entries and releases are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## Keep these files up to date

`AGENTS.md`, `ARCHITECTURE.md` and `FRONTEND.md` are living files. A pull
request that adds, removes or repurposes a module, changes the data flow or
changes a rule updates them in the same pull request, and the reviewer checks
it. A new lasting rule goes into this file, and a new lasting rule of the card
into `FRONTEND.md`.

A change in `card/` or of what the card shows reads
[FRONTEND.md](FRONTEND.md) first and keeps it: its layout, look, content, states,
interaction and checks. A change of what the card shows starts on the boards of
`docs/design/card/`, which the owner approves before the change is planned, and
is compared with the boards of the tabs and widths it touches (the table of
their README): the differences that it introduces or leaves in what it changes
are fixed or named in the pull request. Where no board shows the changed state,
one is drawn or the pull request says that none exists; a fix that changes no
state of a board says so (FRONTEND rule 10).

## Scope and safety

- The integration changes something on a vacuum (a wet-dry vacuum has rules of its own, below) only on request: a signed-in user's
  (the card's `roborock_dashboard/control`) or, for three settings of the dock, a call of an
  action on their select entities, also by an automation of the user (below); nothing by
  itself, and only through the
  allowlist of `control.py` (settings of the cleaning, of the vacuum (carpets,
  floors, its own and its camera) and of the dock, passes, rooms and
  zones, both also with settings of their own, a part's counter, the order and the settings of the rooms (changed, or all of them deleted), the whole home, two jobs of the
  dock: clean its tray and drain the vacuum's tank, a schedule that the vacuum keeps:
  on, off, deleted or saved, and during a
  clean: skip the place, add an area, go back to the clean):
  never on an update, a timer, a reconnect, a reload or a retry, one control at a time per
  vacuum, and with one read-back after success, also a partial one (the first
  of two or three commands went through); in one case also when nothing was sent
  (back to the clean, below), after a timeout of a start with settings of its own
  (below) too, and for the settings of the rooms and a setting of the vacuum
  or the dock that core does not have, or of the camera, or a schedule, also after a timeout or a failure, with our own reads. Any signed-in client can send the request, so the integration checks the robot's state itself and does not
  rely on what the card disables, nor on it for who the user is (below). A control may wait a few seconds for a
  request of ours in flight, and for the rest of the 2 s after the last control:
  a wait on the user's request, not a timer. One change of a setting, of the cleaning,
  the rooms, the vacuum or the dock, may also wait
  for a control in flight, within the same 5 s from its arrival (up to about 7 s, as the 2 s
  after that control, once begun, are kept in full); every other
  control, and a second one that would wait, is `busy` at once. The card keeps the
  further changes of settings, in memory only, and sends the next one once the one
  before it is answered, never one of an earlier connection, of another vacuum or tapped more than 60 s ago.
  A change of the settings of the rooms that waits goes only while the robot's table, as
  last read, still holds for its rooms what it was built on or what the write before it
  left; else it is dropped and the user is told. The settings of drawn zones are kept in
  the card's memory only, by vacuum, gone when the page is loaded again: choosing them
  sends nothing, and they go only with the start of the zones. The
  card may call core's `vacuum.start`, `vacuum.pause`,
  `vacuum.return_to_base`, `vacuum.locate`, `button.press` on a routine button of
  the vacuum's device (the ones core makes of the app's routines) and core's dock
  switches (`dust_emptying`, `mop_washing`, `mop_drying`) on a user's tap, and
  nothing else of core that writes; a dock button that reads Stop only ever turns its
  switch off, and one that starts only ever turns it on; during a clean only the emptying and washing
  switches of the dock. `mop_washing` turned off (`app_stop_wash`) stops the two jobs
  of the dock too (compared with the app plugin, not yet tried on a robot). Its `vacuum.start` is Resume, and Clean in an
  error; never the start of the whole home (that is our `whole_home`), and never
  for a robot on its way to the dock with an open clean, also when it was paused
  on that way, where core's start would send it to the dock and end the clean:
  paused on the way, and docked and at rest while core still counts it as returning,
  the card sends `back_to_clean`; idle, or docked in any other state, while bound for
  the dock its Resume is off. While the card knows the clean is over (its own
  End, or the timeline's end of the task) it offers neither. About 5 s after a call of either path went
  through (a button, a routine, a station action, rooms, zones, the whole home,
  back to the clean or a job of the dock, also a partial answer of them, not a setting, a part's
  counter, the order of the rooms, a skip, an added area or Find the vacuum),
  while that call still waits for core's state (a job of the dock: while it is not
  known which job the dock does), the card may send
  `roborock_dashboard/refresh` once, from a timer of the card; the integration
  then runs core's own refresh of the vacuum (`async_refresh`), at most one per
  vacuum every 10 s from the start of the one that ran, answered or not, and
  on its own once per clean: at the first core update that shows the robot on
  its dock right after dock work (washing the mop, emptying the bin) while core
  still reports the clean, in the vacuum's request slot after live reads and
  before the map refresh after a clean, waiting for a control or a request of
  ours, under the same 10 s and every-map gates (within the 10 s it waits for
  a later core update or the end of a request of ours; without every map it is
  not asked); core then reschedules its own next poll from this one. Core's
  refresh may read the map at a change of state, and
  its `update_map` could then switch the robot's maps (`load_multi_map`), so the
  refresh is run only while core holds every map of the robot (else it answers
  `unavailable`); the remaining case is the same as for the map refresh after a
  clean: the persisted copy of core's maps that is empty or unreadable while
  the one in memory is full (see the map refresh after a clean, below).
- Who may change: every signed-in user, with three exceptions, two of them options. The settings
  of all rooms (`reset_room_settings`) are deleted only for administrators, whatever the options say: the
  integration refuses anybody else (`admins_only`) before the control, so nothing is asked or sent, and the live
  payload says `can_reset_rooms` per connection. With the option "Who can change
  the settings of the vacuum" (`change_device_settings`) set to administrators only, the
  integration refuses `set_device_setting` of anybody else (`admins_only`), whatever the
  group but that of the camera, and every change of a schedule (turning on, turning off,
  deleting and saving, `SCHEDULE_ACTIONS`). It asks the user of the connection first of all, before the control: no slot, no
  wait, no read, nothing sent; the log names no user. The default, and what a damaged value
  counts as, is everybody. The live payload gives the rows that reason per connection
  (`locked_groups`), at every push, and says `can_change` of the schedules. Everything else stays for everybody: cleaning and its
  settings, those of the rooms (but deleting all of them), a part's counter, the jobs of the dock, the reads, seeing
  photos, starring them, and history. Of a wet-dry vacuum the option covers its settings and the program of its dock (below).
  The option does not cover the entities and actions of core's Roborock integration
  nor the app: its description says so.
- Three settings of the dock are also select entities (`select.py`): when the bin is emptied,
  when the mop is washed and with how much water (`dust_collection_switch`, `smart_wash`, `wash_towel_mode`),
  disabled by default. A call of an action of Home Assistant changes them too, by a person or an
  automation: a request like that of the card, through the same `set_device_setting` with its
  allowlist, slot, waits, checks and read-back, never on an update, a start, a reload or
  a restored state. The rights go by the user of that very call: with administrators only
  anybody else is refused, as is always a user that Home Assistant does not know, before the
  control. A call without a user goes through: that of an automation or HomeKit,
  which an administrator set up; the option's description says so. A select whose value
  core did not have at the start is added when it comes, without a request.
  A further setting gets one only with the owner's yes: core has an
  entity for some, and one that core does not poll would be unknown after every restart.
- The option "Who can change the settings of the camera" (`change_camera_settings`) does the
  same for the group `camera`, for deleting saved photos and, together with the option above,
  for turning on what starts no clean, as a patrol (`can_turn_on_other`, below). Its default, and what a missing
  or damaged value counts as, is administrators only. The integration refuses `photo_delete` of
  anybody else (`admins_only`) before it touches anything, and a `photo_update` that takes the
  star that alone keeps a photo, as the next pruning would delete it: that is judged by the
  store's own rule of the pruning, in the turn of the change, never by the card. Seeing the
  photos, adding a star, taking one while the photo stays, the tap on an obstacle and the
  deletion after the days set stay as they are for everybody. The live payload says
  `can_delete_photos` per connection, at every push. A new way to delete a photo or take a
  star asks the same (`locked_groups`).
- Neither option, nor the rule of the deletion of all rooms' settings, holds back Home Assistant's own action `vacuum.send_command`: whoever may
  control the vacuum there can send it any command. The description of the camera's option
  and docs/entities.md say so.
- Besides that, the integration changes only what Home Assistant saved:
  obstacle photos can be added to favorites and removed from them by any signed-in
  user and deleted by those who may (above), and with saving on a user's tap on an obstacle of the map
  saves its photo; and with the option "Keep maps of past cleans" on (the
  default) the map of each finished clean is kept.
- The photo view and the past map view keep `requires_auth = False` and check
  the signed-in flag themselves, answering 404, so that an old link never counts
  as a failed login. No photo uid, record id or link goes into a log line of
  them, and the past map view serves a map only while the history still holds
  its record.
- `python-roborock` is the copy core ships. Reads are read-only
  commands (`get_*`, `app_get_dryer_setting` for the drying of the dock, and for the
  floors and the carpets `app_get_robot_setting`, for the carpets also
  `app_get_carpet_deep_clean_status`, and for them and after a read of the settings of
  the rooms `app_get_init_status`, for the schedules also `get_timezone`,
  `get_timer_summary` and `get_timer_detail`), among
  them `get_clean_record_map` with a record's start time, which
  reads the map of a past clean and changes nothing of core's own map, and, when
  the card shows the cleaning settings: as they come on screen, on a change of
  the settings or when core's vacuum turns to cleaning (also on a resume from a
  pause; one more read after a read in flight when that clean started), on a user's tap on the
  mode not read yet, and while a user's tap waits for it, our own `get_status`
  for the cleaning
  sequence (`seq_type`, vac then mop), which core's status lacks: no timer, at
  most one per vacuum every 10 s, answered or not, in the control slot, and
  gone once core ships a `python-roborock` that reads it. The same read, by the same rules,
  goes before a mode button on a model with the water slider, with vac then mop or
  not: such a robot pushes a level that the library drops, so core shows the old step until
  it reads the status about 1 s later, or only by its next poll when that read fails. Within
  the 10 s the water of that read counts, or what a control of ours set since, until core
  shows another. Known limit: the water changed in the app within the 10 s after our
  read is not seen before core's own read, or for the rest of the 10 s when core then shows
  the same step as at our read, so a mode button then sends the step of
  before, and a single setting is judged by the old water too. The cleaning order
  of the rooms (`get_clean_sequence`) is read when the card shows Rooms or Order and when the rooms of the map change while it does,
  on a robot that keeps one: on a client's request only, no timer, in the control
  slot, at most one per vacuum every 10 s from its end, answered or not (within them the
  answer comes from memory; only after an order of ours that did not go through,
  or whose map or rooms changed meanwhile, may the next read go sooner). It is
  kept in memory only, with the map and the version of its rooms it was read or
  stored for, and never given for another; a read that failed is told as failed,
  never as no order. The settings of each room (`get_customize_clean_mode`, for
  `roborock_dashboard/room_settings`) are read by the same rules, on a robot with the mode
  custom, and around a change of them and before a start with them (below) without the 10 s. In SmartPlan the robot
  answers with a plan of SmartPlan's own, so while it is or may be in it (the suction or the water is
  SmartPlan's, by core's status with what our controls set, also an unsure one or one of a command to SmartPlan
  without an answer; the route, which the robot does not push, counts only where one of the two is not known) nothing is asked, an answer
  that came meanwhile is dropped, a table kept from before is forgotten, and all that needs it (also the suggestions)
  is `unavailable`; the live payload says so (`room_settings_withheld`), and the card asks once when that ends. An answer that is no
  table of rooms, or names none of the map, is told as such, never as rooms
  without settings. The card's reads of the sequence, of the order and of the settings of
  the rooms wait within their 5 s for each other and for a read of the settings of the
  vacuum or the dock or of the schedules (below); while a control holds the slot they are `busy`. Writes are only the
  allowlisted commands of `control.py`, each pinned with its builder in
  `tests/integration/test_control.py` (the settings of the vacuum and the dock in
  `test_control_device_settings.py`, those of the camera in `test_control_camera.py`, more of the settings of the rooms in
  `test_control_room_settings.py` and of the schedules in `test_control_schedules.py`) and `tests/sim/commands.py`. A new write
  command or a new action needs the owner's yes on its row and its
  confirmation before it is implemented.
- Three settings of the dock are not in core: the water temperature
  (`get_wash_water_temperature`), the cleaning solution
  (`get_auto_delivery_cleaning_fluid`) and the drying (`app_get_dryer_setting`). They
  are read on a client's request only (`roborock_dashboard/device_settings`), each
  only on a robot that has the setting, one by one in the control slot: a series of
  the reads of one group of settings (`dock`, `carpet`, `floor`, `robot`) at most once per
  vacuum and group every 10 s from its end, without the reads that ended less than
  10 s ago or are asked for already; the read of a single row without a value at most
  every 10 s from its own end. The reads of a series follow
  one another at once, but the slot is free between them, so a control, a live read
  that is due and the card's other reads that wait go first. A read that waits for
  its turn holds and abandons nothing; the background photos, the history and the
  background past maps wait until the whole series is over, as a chain of them would
  never let it in. One that
  found no turn 60 s after it was asked for is given up, and all that wait are when
  core loses the vacuum. Two reads belong to a change of such a setting: the drying
  and what do not disturb suppresses are read right before each write of them (below), and the setting that was changed
  once after the write, also after a timeout or a failure (the robot may have taken
  it), in its turn but without the 10 s. The answers are kept in memory only; a read
  that failed forgets the value before it and is told as not read.
- The settings of the carpets and of the floors are not in core either, but for the
  level of fewer collisions (`collision_avoid_status` of core's status, never read by
  us), and are read by the same rules, as the groups `carpet` and `floor`. Of `carpet`:
  `get_carpet_clean_mode`, the status (`get_prop` with `get_status`,
  for its `switch_status`), `get_carpet_mode`, `app_get_carpet_deep_clean_status` and
  `app_get_robot_setting` for the side brush and for the wires. Of `floor`:
  `app_get_robot_setting` for the driving direction and for leaving the mops at the dock,
  `get_right_brush_stretch_status`, `get_stretch_tag_status`,
  `get_gap_deep_clean_status`, the same status, `get_dirty_object_detect_status` and
  `get_pet_supplies_deep_clean_status`. The bits of `switch_status` belong to settings
  of both groups: one read serves both, and a change of one bit keeps the others. The
  robot's region, which decides the code of "vacuum only", comes from
  `app_get_init_status`: read with
  the group `carpet` or the schedules (below) until it told it, and after a read of the settings of the rooms on a
  robot that can start rooms with them, there only while no such read was sent, answered or
  not, since the start of Home Assistant. It is kept in memory by the
  vacuum's hash, also through a reload. After a change of what the robot does on
  carpets four are read back (the mode, the status, the side brush and the wires,
  those the robot has), after the others their own; also after `partial`. After a change
  of the collisions core is asked for its refresh, as for the dock's settings that core
  has. The status is
  read right before each write that a clean holds back (below), at once and in that
  control; that answer is also the read of the status for both groups, so its 10 s begin, but
  without one nothing read before is forgotten.
- Of the vacuum's own settings (the group `robot`) core has the volume, the child lock,
  the status light and off-peak charging, which we never read. Ours, by the same rules:
  `get_voice_service_switch`, `get_ap_mic_led_status`, `get_led_status`,
  `get_offline_map_status` and `get_dnd_timer`. Core polls the last one too, but a change
  of it is built from an answer of now, so all of its rows come from our own answer, never
  from core's.
  The one exception is the note on Now that do not disturb may hold back a clean: it
  asks for nothing, so it takes core's hours, and whether a clean is held back from our
  own answer when one was read. After a change of ours our answer gives the hours too,
  until core has new data. A robot that keeps several periods of do not disturb has none of its
  rows, as other commands set them: when the library's
  `is_support_multiple_dnd_time_periods_supported` or the feature text of the account
  (bit `SUPPORT_MULTIPLE_DND_TIME_PERIODS`) says so, as the library keeps its features
  over a firmware update and the account's text is fresh at each start.
- The schedules stored on the vacuum are read on a client's request only
  (`roborock_dashboard/schedules`), on a robot with feature 122, never from a timer:
  `get_timezone`, `get_timer_summary`, then one `get_timer_detail` per schedule, and once
  per run `app_get_init_status` for where the robot keeps them, until it told. The tab
  asks as it comes on screen, at most every 10 s per vacuum from the end of the last
  series. Now asks as it comes on screen or reconnects when the last read is more than 10
  minutes old, and while it stays on screen once the shown clean has passed or 6 h after
  the last read, and once an hour after a read that failed; else the answer comes from
  memory. The slot is free between the requests, and they wait as the reads of the
  settings do, but the time that others hold the slot does not count to the 60 s. A
  detail or the zone without an answer is asked once more in a series. Around a change
  of a schedule (below) its own reads go without the 10 s and the 10 minutes. After any failure
  but that of the zone (also no turn in time, a lost core, or a robot that does not tell
  where it keeps them) the schedules are told as not read, never as none. Kept in memory
  only.
- The next clean is the first wall time after the robot's wall time now, within 7 days,
  of the schedules that are on, start a clean and have a time we can read. A "once"
  is still to come when its date is today, with its time not passed, tomorrow or the day
  after; any other date has passed, as the robot keeps no year. Wall times are compared as
  they stand.
  In the hour that a clock change skips or repeats we show the time as written and
  promise nothing.
- The three writes of a schedule (the third, a save, below), approved and compared with
  the app plugin, but tried on the simulated vacuum only: on or off with `upd_timer` (`[id, "on"]` or `[id, "off"]`)
  and delete with `del_timer` (`[id]`, one id, never an empty list). Only on a robot with
  feature 122 that told that it keeps its schedules itself (`not_offered`), not while its
  state is not known, during an update or offline (`robot_busy`); a clean holds none
  back. The schedule is read right before, in that very control: without an answer nothing
  is sent (`unavailable`), and what is so already sends nothing. An error answer to that
  read has the list read once: an id not in it is gone.
- Off and delete go whatever the schedule became since the user saw it; one that is gone
  cannot be turned off (`settings_changed`), nor one in a shape we do not know (`not_offered`).
  On goes only for the version the user saw (`settings_changed`), and not for one the robot
  does not accept any more, with a room that is gone from the current map, or that runs
  once in a zone nobody knows (`not_offered`), nor for one that runs once and is due in
  less than 2 minutes or not still to come (`time_passed`): for that one the
  zone is read too, and without its answer nothing is sent. What starts no clean, as a
  patrol, is turned on only by who may change both the vacuum's settings and the camera's
  (above), else `admins_only`: the integration adds that right to the request, never
  the client, and the fresh read tells what the schedule is. The live payload gives the
  reason against turning on each schedule (`blocked`) by the same rule (`turn_on_block`),
  and `can_turn_on_other` per connection.
- Each of the two goes once (below) and is read back in the same control, 1 s after the robot's answer
  or 5 s after its silence, and once more 5 s later when the change does not show: a
  switch by its detail, a delete by the list. That read decides: `ok` with the change
  there, whatever the robot answered, else `timeout`, or `failed` when it refused the
  write. An `ok` of the robot alone proves nothing. No request of the read-back starts 60 s
  after the change began, and nothing is written again. What these reads tell is shown at once, also
  while a series runs: the later answer counts. After a change that was not seen, or when
  the list holds other ids than we know, the schedules are in doubt (`unasked`) and the
  next request of a client reads them.
- Saving a schedule makes a new one or replaces all of one: `set_timer` with one entry
  (`[[id, [cron, ["start_clean", {...}]]]]`), its time on days of the week or on one date, on a
  robot as above that also has feature 114. The whole home is said in so many words, never by
  leaving the rooms out; rooms go only with feature 4096, for the current map and grid
  (`map_changed`). The settings are only what their mode offers (`not_offered`), SmartPlan
  only for the whole home, and custom only where the entry has it already, as 2 passes on a
  robot that does not keep the passes as a setting.
- A save has either `days` or `date`, never both. A date is stored only when it is the
  first on which that time comes at least 2 minutes from now in the robot's zone
  (`time_passed`). Another one is never put in its place. The zone is read for
  it in that control, last: without its answer nothing is sent (`unavailable`), nor for a zone
  nobody knows (`not_offered`). Turning on a stored one that runs once goes by the same. Only
  one that is as asked and on already is `ok` without that check, as nothing is sent. A zone
  other than the one the clients were told puts the schedules in doubt.
- An edit goes only for the version the user saw (`settings_changed`) and only for an entry
  we understand in full (`edit_of`), as it writes all of it anew. A new one needs a free id
  (`settings_changed`, unless the entry there is as asked: the same request again), and at
  most 10 are made, known patrols not counted (`too_many`). A saved schedule is on: one that
  is as asked already, also a new one, is not stored again, only turned on when it is off;
  but an edit stores one the robot does not accept any more.
- The read-back of a save compares what we sent (`made_of`) and decides as above, so `ok`
  goes only with one. A save sends at most one `set_timer`, one `upd_timer` on and one off,
  in this order and never an on after an off, all in the same control. Stored as
  asked but off, it is turned on (`ok` also when that does not show; where nothing was stored
  and it was only turned on, `ok` needs it on). On at another time or
  place, or in a shape we do not know, it is turned off at once, also when only the read
  after the turning on shows that. That and other settings, with which it keeps the status
  the robot gave it, are `saved_differently`, and `differs` says which. The answer
  has the entry as last read (`schedule`).
- A save holds the slot for up to 60 s, and up to about 95 s when it turns a wrong one off
  last (`SCHEDULE_OFF_SECONDS`); live reads wait meanwhile.
- A save that no read confirmed is remembered (`unsure_saves`, in memory, also through a
  reload). When the robot made something of it that is on at another time or place, the next
  save of that id only turns that off (`saved_differently`), unless the user saw that very
  entry or it is as asked now. Only a save does so: a read
  alone never writes.
- Known limits of a save. The robot does not give `clean_mop` back, so an edit sends 1. A
  reload cancels a control as a stop does: after one right behind the write, or two silent
  read-backs, a wrong entry may stay on until the next save of it, and a restart forgets
  that. After an edit that never arrived, a save with an old version turns off an entry that
  the user changed in the app meanwhile. And when the local connection fails or the robot
  answers with an error, the library sends the same command once more over the cloud at
  once, which could undo a change made in between.
- The writes the owner approved, sent as the Roborock app sends them (compared
  with the app plugin): one setting with its own command, on every model
  (`set_custom_mode` suction, `set_water_box_custom_mode` water, `set_mop_mode`
  route, `set_clean_repeat_times` passes); a mode button with the whole set
  (`set_clean_motor_mode`, on a model that does not take it `set_custom_mode`
  then `set_water_box_custom_mode`, and the route with `set_mop_mode` where
  the shake mop does not carry it), except that entering or leaving vac then
  mop sends only `app_set_clean_sequence_type`; rooms with `app_segment_clean`
  and zones with `app_zoned_clean`; `reset_consumable` with one part's field,
  on a user's tap confirmed in the card, only for a part whose counter core
  gives, without a check of the robot's state (as the app);
  `set_clean_sequence` with the room ids in their order (`[]` clears it), only
  on a robot with feature 123 that waits idle or on its dock without an open
  clean, for rooms of the current map and grid; the whole home with `app_start` and
  `[{"clean_mop": 0}]`, also in custom mode, only while the robot waits idle, on its dock or asleep off it,
  without an open clean (the same command would resume it) or a start watched;
  during a clean `app_skip_current_cleaning_area` with `{"source": 2}`, only on a
  robot with that feature, while it cleans and is still at the place the user saw;
  `app_start_replenish_clean_area` with one area as its four corners in mm and
  `source` 2, only on a robot with that feature, while it cleans, for an area on
  the current map; and back to the clean for a robot on its way to the dock:
  `resume_segment_clean` or `resume_zoned_clean` with `[]`, or `app_start` as
  above, by the kind of its open clean.
- Back to the clean for a robot that stayed on its dock in the middle of a clean, approved
  and compared the same way, but tried on the simulated vacuum only: `app_resume` with
  `{}`, whatever the kind of the clean, only when the robot's own `get_status` read right
  before shows a state of charging, a charging problem or charged (8, 9, 100) with
  `in_returning` 1 and an open clean. Without `in_returning` 1 it is `robot_busy` (core's
  start goes on with that clean), without an open clean `nothing_to_resume`, and nothing is
  sent. The robot may empty the bin once more before it goes on. The library would send `[]` for the
  empty object, so `source.py` keeps it one (`_EmptyObject`).
- The settings of each room, approved and compared the same way, and tried on a robot (a
  Saros 10R): `set_customize_clean_mode`, only on a robot with the mode custom
  that waits idle or on its dock without an open clean, for rooms of the current map and
  grid. The robot replaces its whole table, so it is read right before, in that very
  control: without an answer nothing is sent, nor when its version is not the one the user saw
  (`settings_changed`). The other entries go back as read, also fields we do not know
  and rooms that are not on the map; a changed room gets only values its mode offers or
  it has already (`not_offered`), never the codes of custom or SmartPlan. At most 16 rooms
  have settings on a robot without feature 77 (`too_many`). They are changed only
  while the robot is surely in custom mode (`not_custom`), judged as for a start with them (below), and not
  while it may be in SmartPlan. The mode is never switched for it, and no `start_edit_map` is sent. The table is read back in
  the same control, and that decides: `ok` with the change there, whatever the robot
  answered to the write, `timeout` when it said ok without it; without a read-back of
  the same map and rooms the answer to the write counts, and the next request of a client reads them without the 10 s. The three may hold the slot for up to about a minute,
  longer when the MQTT connection itself hangs. Known limit: SmartPlan chosen in the app is not known here
  until core shows it (usually a push within seconds, else its next poll). When both the user's read and that of the change fall in that time, the versions agree and
  SmartPlan's plan of the other rooms is saved as the user's. Closing it needs one more read of the
  status before each change, which is left out. A second one: after a change to SmartPlan without an answer the
  doubt ends with core's second successful update, also when pushes of something else (the battery) made them. If
  the robot did take the change, its plan can pass for the user's settings until core reads the mode.
- The order and the settings of the rooms (`set_clean_sequence` and
  `set_customize_clean_mode`) go over MQTT at once, on the library's public MQTT-only
  channel (`maps.rpc_channel`), as the vacuum usually does not answer these two over the
  local connection. There the library sends nothing a second time. Only when surely nothing
  was sent (the library gives no such channel, or a failure before the publish, as no
  connection: `_NOT_SENT_TEXTS` of `source.py`) the command goes once more, the library's
  usual way, but never the deletion of all rooms' settings (below), as that way may use both connections. Silence is `timeout`, the robot's error answer `failed`, and any other failure
  `timeout`: nothing is sent again. Known limit: a vacuum that is itself off the cloud while
  Home Assistant's connection to it works gives no answer, so these two end in `timeout`.
  They are not sent again over the local connection, as a second send after silence could
  undo a newer change.
- Deleting the settings of all rooms (`reset_room_settings`), approved and compared the same
  way, and tried on a robot (a Saros 10R), also with the Delete button of the card:
  `set_customize_clean_mode` with `[]`, only on an administrator's (above)
  tap confirmed in the card on a page of its own. It goes by the rules of a change of them (the
  robot waits, current map and grid, the table read right before is the one the user saw),
  and is refused while the robot is in custom mode or SmartPlan or may be (`not_offered`), judged by core's
  status with what our controls set, as in a start with them. A table that is empty already sends nothing (`ok`).
  It goes out over MQTT alone (above) and once (below), in no case twice: when it could not go over MQTT it is
  not sent at all, so without the cloud it does not work. It never waits for another control. It is `ok` only when the table read back in the
  same control is empty: else, also without that read, `timeout`, or `failed` when the robot refused it.
  The card first leaves custom mode for vacuuming, by the change of the mode, and sends this one only
  on its `ok`, right then, for the same vacuum, connection, map, grid and page: never later, never
  from the queue and never again. When it did not go through, or is not known to have, the card says so,
  after one more read of the settings where no answer told what is left (after a read-back that failed
  it asks the robot without the 10 s). One race stays open: a change made in the app between the read
  and the write is deleted with the rest.
  The order is the reverse of the app's, so that a second step that fails leaves the table whole.
- The two starts with settings of their own, approved and compared the same way: rooms with
  `app_segment_clean_subdivision` (tried on a robot, a Saros 10R) and
  zones with `app_zoned_clean_subdivision` (tried on the simulated vacuum only), each one object (not in a list), only on a
  robot with the mode custom and the exact custom mode (`not_offered`) that waits as for
  a plain clean of rooms (`robot_busy` goes first), on the current map and grid. They go only while the
  robot is surely in custom mode (`not_custom`): by core's status with what our controls
  set, and where a change of ours is unsure by both values. There the plain starts stay
  refused (`custom_per_room`). Each room goes with its entry of the
  robot's table as read, also fields we do not know, or with the defaults of vacuuming
  and mopping, in the order of the request; the table is read right before, in that
  very control: without an answer nothing is sent, nor when its version is not the one
  the user saw (`settings_changed`). All zones go with the one set of settings of the
  request, only values their mode offers (`not_offered`), numbered from 41, and are else judged as
  those of a plain clean. `clean_order_mode` is 0 only when the
  robot's region is known to be the US, else 1. They go out once
  (below); after a timeout core is asked for its read-back, nothing else.
- Known limits of the starts. The mode can be another than we know: changed in the app
  and not read by core yet (custom mode left in the app: about 1 s, as the route and a
  water level of the slider do not come with the push, or until core's next poll when that
  read fails), or by a change of ours out of custom mode without an
  answer when none of ours was held before it. A start with settings of its own then
  goes, and the rooms and zones still carry their own settings. And any start without an answer
  (rooms, zones, either way) is not watched, so while core still shows the
  robot on its dock a second one is let through; if the robot took the
  first, it begins the clean anew. Nor is a clean begun elsewhere seen before core shows
  it, so a start then goes too. (A start of the whole home goes on with
  the clean in both cases instead.)
- The seven settings of the dock, approved and compared the same way, each with one
  command and only with a value that `parsing/device_settings.py` offers for the
  robot: when the mop is washed with `set_smart_wash_params` (`smart_wash` 1 after
  each room, with the `wash_interval` the robot has, or for 60 s after a change that
  was not answered the one sent then, 1200 when none is known; or 0 with the interval
  chosen), the water with `set_wash_towel_mode` (`wash_mode`), its
  temperature with `set_wash_water_temperature` (`values`), the cleaning solution with
  `set_auto_delivery_cleaning_fluid` (`status`), when the bin is emptied with
  `set_dust_collection_switch_status` (`status`) and how with
  `set_dust_collection_mode` (`mode`), and the drying with `app_set_dryer_setting`
  (`on` with `dry_time`, `status`, and `cron` when the robot has a schedule or the
  change sets one). They are refused while the robot's state is not known, during an
  update and while the robot is offline (`robot_busy`), and for a row, a value or a
  time of day it does not offer (`not_offered`); a clean, an error or the dock's work
  does not hold them back. The command of the drying carries when and how long, so it
  is built from a read right before it, every time: the half that the user did not
  change goes back as read, without a complete answer nothing is sent, and a stored
  schedule that the card cannot show (not one time a day) is never overwritten or
  switched on.
- The six settings of the carpets and the nine of the floors, approved and compared the
  same way, but tried on the simulated vacuum only, each only with a value that
  `parsing/device_settings.py` offers. Of the carpets: what the robot does on
  them with `set_carpet_clean_mode`
  (`carpet_clean_mode`: 3 or 1 by region and model for vacuum only, 2 mop, 0 avoid) and
  then, on a robot that has it, `app_set_cross_carpet_cleaning_status` (`status` 0), and
  for crossing them only the second with `status` 1; carpets first with
  `app_set_priority_carpet_cleaning_status` (`status`); more suction with
  `set_carpet_mode` (`[{"enable"}]`); the deep clean with
  `app_set_carpet_deep_clean_status` (`status`); the side brush and the wires with
  `app_set_robot_setting` (`name` `disable_sidebrush_lift_status` or
  `nearbycarpet_detecting_wire_status`, `status`). The last five only while the robot
  vacuums carpets only (`not_offered`). The second command of the pair follows the
  first at once, without another read or judgement, and not when the first did not go
  through; a second one not confirmed is `partial`, and nothing is shown as changed
  before the read-back.
  Of the floors, each one command with `status`: the driving direction and leaving the
  mops at the dock with `app_set_robot_setting` (`name` `clean_direction_status` or
  `enable_remove_mop_status`), the extending side brush with
  `set_right_brush_stretch_status`, the extending mop with `set_stretch_tag_status`,
  narrow gaps with `set_gap_deep_clean_status`, mopping dirty places again with
  `app_set_dirty_replenish_clean_status`, heavy dirt with
  `set_dirty_object_detect_status`, the places around pet things with
  `set_pet_supplies_deep_clean_status` and fewer collisions with
  `set_collision_avoid_status`.
- The ten settings of the vacuum itself, approved and compared the same way, and also
  tried on the simulated vacuum only: the volume with `change_sound_volume` (never
  `test_sound_volume`), the voice assistant with `set_voice_service_switch` (`data`, only
  ever 0, below), its
  light with `set_ap_mic_led_status`, the child lock with `set_child_lock_status`
  (`lock_status`), the lights of the buttons with `set_led_status`, the status light with
  `set_flow_led_status`, the offline map with `set_offline_map_status`, off-peak charging
  with `set_valley_electricity_timer` or `close_valley_electricity_timer`, do not disturb
  with `set_dnd_timer` or `close_dnd_timer`, and what it suppresses with
  `set_dnd_timer_actions`. A clean holds none of them back.
- A consent stays in the app: we never give one or take one back. The app ties turning
  the voice assistant on to a consent to collect voice data, so here it can only be
  turned off: no command with `data` 1 can be built (`DeviceSetting.off_only`), and
  turning it on is refused with `app_only` before any read, also when its value is not
  known. While it is off its row is blocked with the same reason, by the same rule
  (`blocked`). Turning it off is never refused for this, and its light goes both ways.
- Quiet hours and periods. A period goes with "on" in one request and one command, both
  ends together (`22:00-07:00`, also over midnight), as the command always turns the
  setting on: there is no change of the hours alone. Equal ends are refused, and less than
  6 hours of off-peak charging; no end is ever moved. `set_dnd_timer_actions` replaces all
  the actions (`resume`, `vol`, `led`, `dust`, `dry`), so it is built only from the
  answer of a `get_dnd_timer` of that very control: one is changed and the others go back
  as read. When that answer lacks one that the robot has, nothing is sent (`not_offered`),
  and never a 0 in its place. `dust` and `dry` belong to a dock that empties the bin or
  dries the mop: only on a dock that is known and has no such job the command has no such
  key. On a dock core does not report or the library does not know
  (`DeviceFacts.is_dock_known`) a robot that told one of them gets no change of the
  actions (`not_offered`), as leaving it out could bring the work back at night; off and
  the hours carry no actions and still go. 1 means suppressed, in the
  command, the payload and the card alike. An answer remembered from an earlier read
  never makes a write whose row reads first (`DeviceSetting.fresh`; the drying too).
- All of them are refused as the dock's are. Those of the carpets are refused also when the robot saves no map
  (`map_not_saved`), and the collisions when it does not recognize obstacles
  (`recognition_off`, by the camera status of core's status); while core does not tell
  one of these two, it blocks nothing. The camera status comes only
  with core's polls, and we ask the robot for it only around a change of the camera (below), so after the user
  turned the recognition off in the app a change can still go until core's next poll
  (about 30 s on a local connection, 1 min over the cloud).
- A clean holds back all the settings of the carpets, those of the camera but the fill light, and four of the floors (narrow gaps,
  mopping again, heavy dirt, pet things). The other five of the floors (the direction, the mops at the
  dock, the extending side brush and mop, the collisions) go also while a clean runs, as
  the dock's do, without a read before. The signs of a clean, which refuse with
  `task_running`: a start of ours that is watched, the clean that is followed, also
  paused, or core's status with a cleaning state, an open clean or an `in_fresh_state`
  other than 1 (the robot could not begin a new clean). What is known already asks nothing;
  otherwise the robot's own status is read right before the write: without an answer
  nothing is sent (`unavailable`), the same signs refuse, and an answer with neither
  `in_fresh_state` nor the open clean counts as a clean. One gap remains: a clean that starts after that answer.
- The two jobs of the dock, approved and compared the same way: `clean_tray` with
  `app_amethyst_self_check` and `drain_tank` with `app_empty_inbuilt_water_tank`, both
  with `[]`, only on a robot with that feature (`not_offered`). They go only by our own
  `get_status` read right before (below), the first that applies: a clean that is open or
  not told is `not_docked`; emptying the bin, washing the mop or the way to a wash
  `dock_busy`; any other state than charging or charged, for the tray also a charging
  problem, `not_docked`; and for the tank a dirty water tank of the dock that is full
  or missing, or an answer without the dock's status, `dirty_tank` (`parsing/dock_task.py`). Before that read a start of
  ours that is watched, an update and a robot offline refuse them (`robot_busy`).
  What the dock does (`dock_task`) is never named from a `wash_status` that may be of an
  earlier job: null when it is not sure.
- A job of the dock is watched from right before it is sent, also when it was not
  answered, not when the robot refused it, until core shows a washing state that cannot be an
  older one, at most `DOCK_WATCH_SECONDS` (60 s), judged at core's updates or a
  request, no timer. Meanwhile both jobs are `dock_busy` and rooms, zones and the whole
  home `robot_busy`; the order of the rooms and the settings of the rooms, the vacuum and the
  dock are not held back.
  The watch is in memory only (a reload forgets it) and knows only our own jobs: a start
  by core, a routine, the app or another dashboard, a start of ours that timed out, and
  a job that went although the answer was `failed` are seen only by the `get_status`
  before the next job.
- The library sends a command over the local connection and, after 10 s without an
  answer, again over the cloud. The whole home, the two starts with settings of their own, a skip, an added area, back to
  the clean and the two jobs of the dock would do more than asked when carried out twice, a late second send of
  the deletion of the rooms' settings would delete newer ones, one of
  the dock's drying or of what do not disturb suppresses or of an option of the camera or of a schedule could undo a newer change, and one of a setting that a clean holds
  back (above) could fall into a clean, so these go out once
  (`CommandRule.once`): we stop waiting after `SEND_ONCE_SECONDS` (9 s) and answer
  `timeout` (the log says `given up before a second send`). Only silence is cut
  off: after a local connection that fails at once, an error answer or one the
  library cannot take for a result, it still asks over the cloud, but for the deletion of the rooms' settings,
  which has MQTT alone. The other settings of
  the dock, the five of the floors that go during a clean and those of the vacuum itself
  (the volume, the voice assistant, the lights, the child lock, off-peak charging, the
  offline map and do not disturb with its hours) may go twice, and so may the order and
  a change of the settings of the rooms, but only when they could not go over MQTT (above): each command
  carries the whole value (that of the rooms the whole table), so the second changes nothing, unless the same setting was
  changed again meanwhile: then it could undo that change.
- A skip, back to the clean and the two jobs of the dock, as the dock's drying, what do not disturb
  suppresses, the settings of the rooms (changed or deleted), a start of rooms with them, the options of the camera, a schedule and those that a clean holds back (above), read the robot first, in
  the control slot, and send nothing without an answer to that very read: a skip reads
  the live timeline to its end
  (an answer cut short is shown, but sends nothing; the command names no
  place, so the robot must still be at the place the user saw, else
  `place_changed`), back to the clean reads our own `get_status`, also within the
  10 s after the previous one, and goes by that answer alone, never by core's
  status (without an open clean `app_start` would start a new one, so
  `nothing_to_resume`), and so does each job of the dock (an answer without a state is
  none). What core's status refuses already asks nothing for a skip.
  When back to the clean sends nothing after that answer, core is asked for its
  read-back only while core's status still shows what the answer denies: a way to
  the dock, a stay on it or an open clean (`CommandRule.read_back_unsent`). Core's own limit of
  one asked refresh every 10 s bounds it.
- The five options of the camera are bits of one word (`set_camera_status`), approved and
  compared the same way, but tried on the simulated vacuum only. The word also holds live
  video and the consents, so it is built only from the one that two reads of that very
  control gave alike (`get_prop` with `get_status`, then `get_camera_status`), never from
  core's or a remembered one; else nothing is sent (`unavailable`). `changed_word` makes
  each word and `may_become` checks it (`parsing/camera_status.py`): live video, a consent
  and all else that is no option of ours are never changed. Another option changes only
  where one is turned off that it needs: it goes off too (`with_off`), and stays off.
- What makes the vacuum take photos is turned on only with the consent that this very read
  shows, and not on a shared vacuum, and only on a product of `PHOTO_CONSENT_PRODUCTS`, where that
  consent is enough (else `app_only`): on some the app has a second version of it, which the word
  does not tell. The products known since `python-roborock` 7.26.1 are in it because photos could already be
  turned on there, not because all were compared; the seven new ones were. A product that the library learns later is not in that list by
  itself: it is added once it was compared with the app plugin. Turning photos off needs no consent and no other option, and goes by the
  two reads alone for a clean and a wait of live video, not by core's status or a start of ours that is watched. While live
  video waits for a press on the robot nothing changes (`camera_busy`). A word that is none as we
  know it, or of a model whose app does not ask for it, is shown and never written.
- The word goes once and is read back once, 2 s later (`CAMERA_READ_BACK_SECONDS`), in the
  same control, and that read decides; what else it shows differently is logged, never
  repaired. Each of these requests is given up after 9 s. Known limit: when the
  local connection fails or the robot answers with an error, the library sends the same
  word once more over the cloud at once, which would undo what the app changed in between.
- The word the robot told is shown and used in place of core's until core has it or a new
  one, or until core's first successful update 120 s (`CAMERA_HOLD_SECONDS`) or more after it, in memory only. A word the robot
  confirmed is held also when a stop cuts off its read-back; after a write that nobody
  confirmed core's counts at once. `get_camera_status` is never read for the
  card; besides these reads it is only the question whether the robot takes photos (below).
- No second connection and no account or credentials of our own: reads and
  writes go over the core Roborock integration's objects.
- A wet-dry vacuum is listened to (`WetDryManager` of `wet_dry_manager.py`), on the channel of core's `DyadApi` (`WetDrySource` of
  `source.py`), over the MQTT connection that the robots of the account share. Two things are ever sent to it: a command
  on a user's request (below), and a query for data points, only those that the product has and none above
  9999 (details of the network and the account), with one named exception: the schedule that the app keeps on the vacuum (10002),
  which is only read. The type of the dock (243) is asked only of the models whose drying goes by it,
  and what the vacuum lets start (276) only of a product that lists it.
- The query of a wet-dry vacuum goes at the first message of the vacuum after a start,
  after Home Assistant lost its connection to the cloud and after a change of the dock program, the suction, the water or a
  setting that was not confirmed. It goes also when a user's request is refused as `not_known` (below): then at once, without a
  message of the vacuum, and the refused change is never sent later. An offline notice of the vacuum (core's next poll brings
  its state) or an opened card alone asks nothing, and a model whose modes we do not know is never asked. Without an answer it goes again at a later message,
  3 tries in all, and no query goes less than 10 minutes after the one before, whatever the reason:
  one that is due waits for a later message or such a request. A reload counts as a start and begins anew, also these 10 minutes. One that is not confirmed as sent is a try too,
  as it may have gone out.
- The first try also asks for the settings that the model has by our table, for the second value of a paired suction and for the
  schedule of the app. The second asks for the same without the schedule, so that this cannot cost the settings, and the third only
  for the rest, as a vacuum may leave a longer one without an answer. The schedule alone is no answer, and no reason to ask: not for a card, a
  command or an entity, nor when it is not known. An answer never proves that a model has
  a setting: only the table does. The answer is told by data points that the vacuum does not send by itself (212, 213 and 235),
  less those that a command of ours has written since the query became due, or by the change that made it due, as they come back as its echo.
- The query is published and not waited for, as an answer that
  does not come would else count as a timeout, three of which restart that connection. No listener is
  added to core's coordinator, as that would make core poll the vacuum: the states of core's entities are
  followed instead, to see a lost connection. No value of a data point goes into the log but the code of a
  state that we do not know, and none above 9999 but the schedule is passed on.
- The schedule of the app is kept in memory only, for the run: forgotten at a start and with a lost connection of Home Assistant,
  kept through the vacuum's own offline notice, taken from an answer and from what the vacuum tells after a change in the app. A
  value that we do not understand in full is told as not known, never as none and never as the one before. It is never written. No log line,
  diagnostics or error of ours has its time, its days or its content, only whether it is on. Known limits: the library logs
  each message whole at debug level, so also the schedule with its time and days, and may log a value that it cannot convert at other levels too;
  core's own diagnostics may hold it; the vacuum's own time zone lies above 9999 and is never asked, so that of
  Home Assistant is taken for it.
- Every signed-in user gets the state and the sessions of a wet-dry vacuum (`roborock_dashboard/subscribe_wet_dry`),
  the list of these vacuums (`roborock_dashboard/wet_dry_devices`), its recorded cleans (`roborock_dashboard/wet_dry_history`)
  and their figures (`roborock_dashboard/wet_dry_statistics`), whatever the options say. These four only read what
  Home Assistant holds: a request has the limits judged (`WetDryManager.look`: a lost connection that it finds counts as any other) and asks the vacuum nothing.
  The payload has facts and codes, never the number of a data point, a device id of Roborock, a name or a link,
  and what is not known is null. A change in it may come from inside a callback of the library, so the
  subscription never raises, stops the manager or lets go of the vacuum there.
- The writes to a wet-dry vacuum, approved by the owner and compared with the app plugin: start, pause, resume and stop a
  self-clean, start and stop a drying, change one setting of the dock program (the water, the intensity, the drying),
  reset the counter of the filter or the brush, and change the suction, the water or a setting (next rule). `parsing/wet_dry_commands.py` builds every message, only out of the data
  points in `WRITABLE` and only with values that the model offers, and `wet_dry_control.py` sends it, only on a signed-in
  user's `roborock_dashboard/wet_dry_control`: never on an update, a timer, a start, a reload, a reconnect or a retry. A
  request is one message, published once: nothing is sent again after silence, nothing waits in a queue, and a second
  request to the same vacuum meanwhile is `busy` at once. A model that we do not know gets none (`not_offered`). A new
  write needs the owner's yes, as for a robot.
- The suction, the water of a clean and the settings of a wet-dry vacuum, approved with the roadmap of this stage, compared
  with the app plugin, tried on the simulated vacuum only. `set_cleaning` changes the suction (2 to 4) or the water (2 to 4)
  stored for the mode auto, or the suction of the sponge mode; every other mode is fixed. On the models whose suction goes with
  a second value both go in one message, always as a pair of the app. `set_setting` changes one of: the self-clean when docked
  and the drying after it (on or off), the solution (0 to 3), the help of the wheels (1 to 3), the light that shows dirt (on or
  off, on one model a third choice), the start of a clean as the handle is tilted (unlocked; on or off), the volume (0 to 100), and the hours in which the
  screen turns off. These hours are three values (on or off, from, to), always in one message; turning them off changes neither end.
  Which model has which setting is in `parsing/wet_dry_models.py`; the start when unlocked also needs the vacuum to say that its
  data point means that (bit 3 of 235 is 0). The mode (205) and the vacuum's own schedule are never written.
- None of these messages holds a start or a stop, but whether turning on the self-clean when docked (212 = 1) starts the
  dock at once, on a vacuum that was docked without a self-clean, is not known. The app also turns its schedule off at a
  change of that setting; we do not.
- A change of the suction, the water or a setting goes only for the value that the user saw, and one of the suction or the
  water only for the mode that the user saw and while the vacuum is on its dock or off it at rest (`settings_changed`,
  `state_changed`). What the message or its check needs must have been told: the mode and the three values of the screen since the last gap or
  offline notice, those three of the screen also since a change of them that was not confirmed, any other value at any time. Else it is `not_known`, nothing is sent, and the vacuum is asked (above). An unknown value is
  never guessed and never written over. The state offers what is held, also from before a gap (`known`, `editable`), so that
  the user can tap. `websocket_wet_dry.py` decides only the right (below), never `not_known` or `settings_changed` of these two, as no query would go then.
- The integration judges the state itself, right as it sends, and does not rely on what the card disables. An action names
  the state that it needs (`stop_self_clean`, not "stop") and goes only in it, a reset and a setting in any state that we know, and only by a
  state of now: told since the last gap, by a vacuum that is not offline, with Home Assistant connected (else
  `state_changed`, or `unavailable` without that connection). The stop of the dock is the message that ends a clean of the
  floor too, so it also needs a status not older than 150 s (`WET_DRY_STOP_STATUS_SECONDS`; core's poll brings one every
  minute), else `unavailable`. A message that still waits for the connection is cancelled by the message of the vacuum that
  tells a state in which it may not go, a suction or a water also by one that tells another mode, right in that callback.
- A start needs the battery level of the app's limits, by the highest one where a setting that decides it is not known, or the
  vacuum's own yes where it tells one. A change of the program, the suction, the water or a setting sends nothing when it is so already. One of the program goes only for the
  value that the user saw (`settings_changed`) and is refused during a self-clean where it would have to end it
  (`next_time_only`), and in every other work of the dock.
- Only what the vacuum tells after the send confirms a request, within 10 s (`WET_DRY_ANSWER_SECONDS`): the state that it
  asked for, the values of a setting, any value of the data point of a reset. Of a suction, a water or a setting every value that had to
  change, or was not told since the last gap, must come back; one that had not to change may be left out. Else it is `timeout`, as it may have been done all
  the same. The message is published and not waited for in the library, as the query, so that silence never restarts the
  connection of the robots. A confirmed pause or stop of a self-clean holds the vacuum's turn 3 s more
  (`WET_DRY_SETTLE_SECONDS`), while the dock collects dirty water.
- The program of the dock and the settings of a wet-dry vacuum are for who may change the settings of the vacuum (`change_device_settings`, above): anybody else is
  refused (`admins_only`) before the request takes its turn, and the state says so per connection, at every push (`locked`). The
  suction, the water of a clean, the self-cleans, the dryings and the counters are for every signed-in user.
- Known limits of these writes. A stop can reach a vacuum that was lifted when the message of the lift was lost, for up to
  150 s after its last status, and the up to 10 s more that its message may wait for the connection. A stop is refused when core does not poll the vacuum, as with all its entities disabled. A lost
  connection to the cloud is seen only at a message, a change of core's entities or a request, so a message that waits through a
  short one can still go within its 10 s, and one that was handed to the MQTT client may be out although it was cancelled. A
  firmware update, which the app checks, is not seen, as only a data point above 9999 tells it.
- Known limits of what we know of its settings. A change made in the app shows only when the vacuum tells it. After an unconfirmed
  change of the drying after a self-clean the battery limit goes by the value told last. A vacuum that leaves the first query
  without an answer gets its mode, its program and its settings at least 10 minutes later, and its schedule stays unknown until
  the vacuum tells it. One that leaves the second without an answer too gets the mode and the program 10 minutes after that, and the settings that only the
  first two ask for stay unknown as well. A request that finds a query whose second try got no answer gets the third, without the settings but the self-clean
  when docked and the drying after it (and so without the hours of the screen). A setting that our table gives the model but
  whose data point the product does not list is never asked for, so it stays unknown. Hours that we do not understand stay `not_known`, and each tap may ask again, at most every
  10 minutes. A fixed mode held from before an offline notice gives no suction to tap until the vacuum tells its mode.
- Known limits of the changes. A mode changed after the message was published may give `ok` for the new mode. A vacuum that tells
  only what changed does not confirm a pair of which one half was not told since the last gap. A
  request whose waiting message is ended by a message of the vacuum that already tells the asked values is `ok`, although nothing was sent.
- Tried by hand on one F25 Ultra: the water (both values), the intensity (smart and deep), and the start, the pause and the
  resume of a self-clean. All else was tried on the simulated vacuum only: the intensity standard, the drying setting, every
  stop, the start of a drying, the resets, the suction, the water of a clean, the settings, and every other model.
- There is one card (`custom:roborock-dashboard-card`). It takes a robot by `entity` or any vacuum by `device`
  (`entity` wins), and shows a device as a robot only when core has a vacuum entity on it, decided from the registry
  alone, without a request. Of a wet-dry vacuum it reads with the four commands that read and sends, on a user's tap only,
  `roborock_dashboard/wet_dry_control` with the writes above, which are the owner's yes: one request per tap, never again
  after silence, and none with `controls: false`, which has no tab Settings either. It calls no service, and any other control on it needs a yes of its own.
- The cleans, self-cleans and dryings of a wet-dry vacuum are kept for good,
  at most 10 000 per vacuum, those recorded first going
  (`roborock_dashboard.wet_dry_sessions.<hash>`), worked out of its messages, as it keeps none itself,
  and deleted only with the integration.
  One clean goes on while the vacuum is off its dock, however long its pauses are, and ends at its last exit
  from cleaning once the vacuum does anything else. Its row keeps the pauses and when the vacuum was seen to
  leave the dock; its time is that of the cleaning alone. Lifted and put back without cleaning stores nothing.
  What may have been missed is told as not known: after a start, a lost connection or an offline
  notice at work or on the dock (a gap) the open one ends with an unknown end, but for a clean off the dock, whose last exit from
  cleaning was seen and is its end; what goes on after a gap is a new one with an unknown start, unless that
  start was seen. The vacuum's own offline notice while it is off its dock and not at work is no gap: it fell asleep
  (after 5 minutes unused), and using or docking it wakes it. The clean stays open, the state is not sure until the next
  status, and that one tells whether it goes on or ended at its last exit. Nothing is asked for it. A lost
  connection of Home Assistant, a start or a reload in that sleep is a gap as ever. Known limit: the status after the sleep
  may come a minute late (with core's poll), so docked and lifted again within it may go unseen: two cleans are then one.
  A second one: a lost Wi-Fi in a pause sends the same notice as the sleep, so what the vacuum did until it came back (a
  self-clean, a drying, another clean) is missed without a word of it, and a self-clean may be said to be missing.
- What the history of a wet-dry vacuum says of a self-clean or a drying after a clean is only what was seen, by one rule
  (`parsing/wet_dry_history.py`): "none" needs the proof that nothing was missed up to the next clean, else it is not known. The proof is a field of each
  row, whether a gap lay before it (`gap_before`); rows stored before 0.26.0 lack it, so of their cleans "none" is never said, and no file is
  changed for it. The second new field, `stopped`, is a self-clean that ended without the drying that was set to follow; it is told only where that setting was known, so
  old rows, and those after a gap in which it was not told again, may be stopped ones that nobody knows of. A word that was given does not go back as the vacuum is
  lifted, and while it cleans itself its last clean waits, unless an earlier run has given the word. A pause of a self-clean whose start was not seen is a gap too. The clean that a self-clean belongs to is the last one that is shown: a short one takes no step from the one before.
  A week or month without a clean in which messages may have been missed is told as such (`partial`), never as a plain 0.
- A wet-dry vacuum has two entities, for automations and disabled by default: the event `drying_finished` (not of a basic model) and the
  binary sensor `needs_self_clean`. They only follow what the manager hears: no request, no timer, nothing stored by us, and none of
  them changes anything. The event fires once for a drying whose end was seen and whose percent proves that it is complete, else
  not at all, never by a guess. The sensor is on as soon as a clean is over without a self-clean, also when the schedule of the app may
  still start one (its attribute `schedule_on`), off while a clean goes on and after any self-clean, and unknown, never off, once one may
  have been missed: after every gap, so also after every restart, until the next clean or self-clean (a drying alone proves nothing),
  and while the file of the sessions cannot be read. Both are unavailable only while we cannot hear the vacuum (`reachable`), not
  while it sleeps. Known limit: the event goes by the last percent told in the run, so one that is stopped after the vacuum told 100%
  counts as complete, and one whose 100% was lost fires nothing.
- Nothing of a wet-dry vacuum may stop or fail the setup, the entities, the unload or the removal of the robots, and a
  home with only a wet-dry vacuum works without one: what the setup does for a robot may not assume that there is one.
- No polling timers of our own: work is triggered by core's updates (the
  exceptions are single waits: one after a user's action, below, the 2 s before the
  read-back of a change of the camera, the 1 s or 5 s before that of a schedule and the
  5 s before its second one, above, the `QUIET_REPLY_SECONDS` (60 s) after a request for the
  photos of a patrol until the filter of the library's log goes, which sends nothing and
  outlives an unload, for a wet-dry vacuum the 10 s of a request and the 3 s after a pause or stop, above, and 1 s before a
  read of the settings of the vacuum or the dock or of the schedules that a client set off is tried again, when it gave way
  to a live read that then did not start). During a
  clean and its dock tail the live timeline is read at core's updates at least
  15 s apart, and, when core shows a new state of the robot, at the first core
  update (or as a request of ours that held it back ends), a read of the same
  state as the previous read only at least 5 s after it. A read for a new state
  made before the 15 s are over does not move their rhythm, and the next read of
  that rhythm goes at least 5 s after it. After a read that failed the next one
  of that rhythm waits 30 s. The reads around a user's action are the exception to
  the 15 s and the 5 s, and do not move that rhythm (only one after an action that
  goes when the interval's read is due takes its place, so that one request serves
  both): the one before a skip (above),
  and after a skip, an added area or back to the clean that went through or was not
  answered one read 2 s later (`ACTION_READ_DELAY_SECONDS`: one wait per action,
  never repeated, replaced by the next action, dropped at the end of the clean, at
  a new one and on a stop), which waits for what holds the slot; when it finds no
  place while the clean runs, one more goes at the first core update at least 5 s
  after it. A room, zone or whole home start
  that the card's control sent and that went through opens the watch at the
  robot's next state, so its preparation is read (also one a core update
  showed while the command went; none when such an update already showed the
  clean); until core or the robot's state shows the clean, it is dropped at the
  first core update 120 s or more after the start, and a stop in between
  restores what was shown. A repeat start of these is refused while the
  watch lasts, and is let through 120 s after the start also when no core
  update came, judged at the request. A
  user-initiated websocket request may also fetch one missing record, its
  missing timeline (all its pages) and the map of a past clean on demand, under
  the same gates as background reads (the map: see its rules below; a record or
  timeline given up after repeated failures is asked without the six hours the
  background waits for it). Our own `get_status` for the cleaning sequence
  or the water before a mode button (above), the cleaning order, the settings of the rooms (also around a change of them and before a
  start with them) and the reads
  of the settings of the vacuum and the dock (above;
  for those that a clean holds back also the status before a change), those of the
  schedules (above), the reads around a
  change of the camera or of a schedule, those around an
  action during a clean, the `get_status` before a job of the dock, the one before back to
  the clean and core's read-back when that sent nothing (above) and core's refresh of
  the vacuum (`roborock_dashboard/refresh`, above) are the other reads a client may set off; the refresh is a full poll
  of core's (about 13 reads), which any signed-in client can bring forward at
  most once per vacuum every 10 s, and which the integration brings forward
  itself once per clean when the dock is done (above), at a core update, not
  from a timer. Once per clean, at least 20 s
  after core showed the robot charging after the clean (at the first core
  update then, or as a request of ours that held it back ends), the
  integration asks core for one refresh of the current map (`update_map`:
  `get_multi_maps_list`, `get_map_v1`, `get_room_mapping`; it replaces core's
  map with the robot's newest, as core's refresh at a change of state does),
  only while core holds every map of the robot (so that the library does not
  cycle the maps with `load_multi_map`; it still would when core's copy in
  memory is full while its persisted copy is empty or cannot be parsed) and
  not when core read the map itself after that. It takes the vacuum's one
  request slot after live reads and core's refresh when the dock is done, and
  before photos, the history and past maps,
  abandons nothing (a control waits for it within its 5 s, a tap or an open is
  told `busy`), and is not asked again after a failure. Requests to a robot
  stay few, and a vacuum has at most one in flight.
- The same refresh goes after the vacuum told that it saved its map (it pushes 128 = 4 over MQTT: after a
  change of the zones or walls in the app, a write of ours to the settings of the rooms and as the drying
  starts), as core reads no map of a robot that rests. The push only notes the time; there is no timer: the
  refresh goes at the first core update, or the end of a request of ours that held it back, at least 10 s
  after the last such push and 30 s after the previous refresh of this kind began, with the same request,
  slot, order and every-map rule. A series of saves gives one refresh. It is dropped while a clean is open or
  the robot patrols, and without every map. The refresh after a clean goes first, and replaces it only when it
  began 10 s or more after the last push; core's own time of its last read never does, as it is the end of
  that read. While core has no connection it stays due. It is not asked again after a failure and is kept in
  memory only. Known limits: a save that the vacuum does not tell, or while Home Assistant is off the cloud,
  shows with core's next read of the map as before.
- A user's tap on an obstacle of the map may ask for that one photo, also during
  a clean and with saving off, and without the question whether the robot takes
  photos. It keeps the one-request-per-vacuum gate and the one photo request of
  all vacuums, is not queued, during a pause goes only as its probe (below), and
  may abandon a background history request, never a live read or a record on
  demand. A history request that a control abandoned keeps the vacuum's one request
  until it has ended. A picture that is not saved is held in
  memory only, for a short time, never written to disk or a store, and served by
  the photo view over a signed link; picture bytes never go over the websocket. (The
  photos of a patrol are the other ones a tap may ask for, below.)
- The room grid and frame of the current map (`roborock_dashboard/map_rooms`)
  are worked out from the raw bytes of the parsed content of the current map
  that core already holds (`home_map_content[flag]`, the content the map picture
  and the obstacles come from, never the last map core fetched, which may be
  another floor's): no request to the robot, no timer, nothing written. The live
  push carries only their version; the card takes the grid out of the drawing of the map (below), and asks for it only where there is no
  drawing: when it first
  shows the controls (also when they turn on), on every reconnect and when the
  version changes, and again, three times in all, when a later live payload still names a version that was
  answered with none or `not_found`, as after a reload; never on a timer. A rotated map or no such bytes give none.
  The rooms of a room clean that runs (`task_rooms` of the live push) come from
  the same bytes in the same way (block 11, a set, not an order), only while
  core's status says a room clean runs.
- The whole current map for the card to draw (`roborock_dashboard/map_drawing`: floors and what they are made of, carpets, furniture,
  walls, route, robot, dock, zones, thresholds, dirty places, pins) is read from the same bytes by the same rule: no
  request to the robot, no timer, nothing written. The live push carries only its version and
  map; the card asks for it when that changes, while the card is seen and shows the map or needs its rooms, and else shows what it has. Core's picture of the map is shown
  only when there is surely no drawing. One answer has one version, which moves with
  anything in it, and is built out of one core update, never out of the live state. It is there also without core's image entity of
  the map, as the obstacles are. The zones of a clean and the place that the robot was sent to stay in the map after the job, so they
  are told only while core's status says that it runs. A block that holds something we do not draw is named with its count. The layout of a home and the route go over the websocket, for
  every signed-in user, and never into the log or the diagnostics: those hold counts, block
  numbers, unknown kinds of cells (never the whole value, which may name a room) and reasons,
  and the log also the version.
- The kept map of a past clean or patrol is drawn by the card too (`roborock_dashboard/record_drawing`), out of the
  layers beside its picture: for every signed-in user, asked once per opening when the map of a record is there and the card does not hold its drawing, and never of
  the robot. Only a file that holds the place of the robot (block 8, kept since 0.22.0) is drawn; every other record keeps
  its picture, and no older map is read again for it. The zones and rooms of the job are told only of a clean of zones
  or of rooms, a target never. The log holds counts, the version and reasons, no record id.
- The no-go zones, the no-mop zones and the walls (`map_limits` of the live push) come from the
  same bytes too (blocks 9, 12 and 10): no request, no timer, nothing stored. They are only
  shown: nothing here changes or sends one. Unknown is never told as none: a block that is
  missing or damaged makes its kind null, and the others are given; with no kind known, a file
  that is cut off or more than 100 in all, all of it is null. The log
  holds counts and the reason, never a place, and the diagnostics only which of these blocks are missing or damaged.
- On patrol the robot tells a map without its number, so there is no current map: no
  rooms, no obstacles, no names, and every control that needs the map refuses. Only the
  picture of the last map it told stays (`map_entity` of the live push, with `map_before_patrol`), kept in memory, also
  after the patrol until the robot tells its map, at most 120 s (judged at core's updates, no
  timer): nothing may be placed on it. The drawing of that map is held for the same time, under
  a version of its own: the plan with its floors, carpets, furniture and the dock only, without the robot, the route, names, pins,
  limits, dirty places and zones of a job. A patrol, a drive by hand and one by remote are no clean,
  begin no start of ours, and hold back every change of the cleaning's settings.
- While a clean runs the history may read older, finished cleans; the clean in
  progress is read only after it ended.
- On its own (without a tap), the integration may read obstacle photos while a
  clean runs, one at a time, only with the option to save them on. They go after
  live reads, core's refresh when the dock is done and the map refresh after
  a clean or a save of the map, and before the history and
  the past maps (while a series of reads of the settings of the vacuum or the dock or of
  the schedules is under way, all three wait for its end): the robot serves only the
  photos of its newest clean, while records, timelines and maps stay readable as
  long as it lists the clean. A photo that got an answer lets the next one go at
  once, one without an answer waits for core's next update, and a live read
  waits for the robot's answer for a photo instead of abandoning the request
  (not for the picture to be saved). The same
  holds for the question whether the robot takes photos (a setting of the
  Roborock app). That is read first, without a request and whatever the
  option, from the camera status of core's own status, or the one held after a change of
  the camera (above) (bit 10), at the start
  and with every core update. With no such status the question is the
  fallback, asked only with saving on, at most every 10 minutes: before photos
  are fetched, and also when it alone decides the card's Photos tab (no photo
  saved, none to fetch). While the status answers, no question goes, and a
  question already in flight never replaces it.
- Photo and map requests that the robot leaves unanswered pause, per vacuum,
  instead of stopping: after 3 timeouts in a row of requests over MQTT (a photo,
  a past map; the capture question, a fallback, only when both of its paths
  failed) with no answer between them, that vacuum's photo and map requests wait 5, then 10, 20
  and at most 30 minutes, with one probe when a step ends: answered, all is
  normal again (any answer of the robot, an error answer too); timed out, the
  next step; failed on our side (no answer), the same step again. A tap or an
  opened clean (or a tap under its map's line) may be the
  probe of a step, once; else it is told `busy`. A new map of core's from the
  robot ends a step at once, once until a request is answered. The map
  refresh after a clean or after a save of the map (above) is neither held back by the pause nor counted
  towards it, but its new map is one of core's (it ends a step and is a sign
  that MQTT works). Without timeouts nothing waits. The pause is checked on core's updates and a client's requests
  only (no timer), is kept through a reload and cleared by a restart.
- An answer of the robot is final: a photo that came is saved, one it has none
  of (an empty answer) is given up at once, an error answer (any answer that came
  from the robot, never a failure of the library or the connection) breaks the
  row of timeouts and is asked at most 3
  times, as is a picture that came and could not be written. A photo without an
  answer (a timeout, or a failure of ours such as no connection) is asked again, after the pause's steps, while
  it is on the current map; only a timeout counts towards the pause.
- The map of a finished clean is read with `get_clean_record_map` (the record's
  start time; read-only) and kept as a PNG with the placement of its obstacle
  pins (our photo uid, never the robot's), under a hash of the vacuum and with
  no device id, in Home Assistant's storage and so in its backups. It is read
  only with the option "Keep maps of past cleans" on (default on); off, nothing
  is fetched or stored, in the background or on a user's open or tap, and the maps
  already kept stay, are served and are pruned with their records. A map that
  its record no longer has is not served. Beside its picture the integration
  keeps, from the same answer and written just before the picture (a file whose picture did not come is no kept map), the map file's
  blocks of the path, the grid, the mopped flags, the dock, the asked zones and
  rooms and the dirt rectangles, and since 0.22.0 of the whole plan (the robot, the limits, the thresholds, the
  carpets, the floors, the furniture and the dirty places; no obstacle block, and the name of a photo that a
  dirty place carries is zeroed, and that block dropped when its form is not the known one: `LAYER_BLOCKS`), gzip, one file per clean
  under `layers/<hash>`, pruned and deleted with the picture. For a picture
  kept without them (before 0.13.0, or a cut that failed) the robot is asked
  once more (`get_clean_record_map`), as the last job, in the map's slot and
  under its gates; a map, an error, empty or unreadable answer, a cut that
  failed (also a cut-off answer), three timeouts, or a timeout after a sign
  that MQTT works since the record's previous timeout leaves a file, so it is
  not asked again; `unknown_method` or no map channel leaves none and stops the
  back-reads for the run.
- The robot lists its patrols among its cleans, and a patrol is no clean. One rule
  tells them apart, `is_patrol` in `parsing/record.py` (the raw types 5, 6 and 10).
  The history gives patrols as a list of their own, "Clean finished" fires nothing
  for them. Their records and
  timelines are read as those of cleans, under the one length of the history, and
  they get a row of figures with their type.
- The map of a patrol is read as that of a clean, with the same command, option and gates:
  in the background after the maps of all cleans that are due, the newest first (a clean
  whose map got no answer twice waits behind the patrols), or on a
  user's open, and never early nor while the robot patrols (then an open still gets that of a
  clean, the background asks for none). Its picture and its layers are kept without the
  obstacles, the mop path, the dirty places and the asked zones and rooms, which are of earlier cleans. It has no pins (nor has
  one that an older version kept), its layers come with the map only, never by a back-read, and it gives nothing
  to its row of figures. A timeout of it counts towards the pause as any, but gives up at
  most that record (after a sign since its previous timeout, or at the third; after the third the next
  sign that MQTT works has it asked once more (a failure on our side does not count), and its silence is then final for the run) and never
  stops the maps of the vacuum, and it is no sign for or against them.
- The photos of a recorded patrol are asked only on a user's tap ("Show photos" under the
  map of the patrol, `roborock_dashboard/patrol_photos`), for one place per command, with
  `get_random_pkey` and `get_patrol_photo` (small size only, `type` 1), under the gates of a
  tap on an obstacle: never in the background, on an update or on an open, and never again
  without another tap. One tap has the card ask for the places one after another. A place the robot
  has no photos of any more (`no_photo`) is dropped and the same tap goes on; two of them in
  a row end it, so that a robot without the command does not get a request for each place.
  An "ok" of the robot without a whole answer in time (`not_sent`) does not say that the photos are gone:
  the tap goes on too and counts it as one of the two, but the place stays for another tap, and
  the card never says that the vacuum has them no more. Any other refusal ends it at once, as does closing the patrol. An answer that cannot be read,
  to either command, and an "ok" alone are answers, not silence. Silence counts towards the pause as any photo request
  does; neither an answer nor silence gives anything up of the photos of obstacles or the maps by itself.
  Photos that came, and an answer that there are none, are signs that MQTT works (see the maps below); an "ok" alone is none.
- They are kept in memory only, those of one patrol, for 10 minutes, and are never saved,
  starred, deleted or listed among the saved photos. Beside the kept map of a patrol lie its
  places with photos: the robot's number of the task, the place and how many photos, never
  the robot's names of the files. A map read before the integration kept them has none. A
  client is told only how many each place has. No key, nonce, number of the task, place, name or link goes into a
  log line, the diagnostics or an error of ours. The library's device logs every message it
  gets at debug level: the replies to these two requests and every frame of a picture or a
  map are kept out of its log while a request runs and for `QUIET_REPLY_SECONDS` (60 s) after it.
  An answer that comes later still is logged as any message.
- Tried on a robot: one small photo of one search for pets. Everything else about the photos of
  a patrol was tried on the simulated vacuum only.
- The integration keeps one row of figures per finished clean
  (`roborock_dashboard.cleans.<hash>`): the record's raw codes and numbers,
  counts from its timeline, the obstacles of its kept map by kind and the cells
  per room of its layer file; no names, photo ids, positions or device id. Rows
  are built from what the history holds, never asked of the robot, kept for good
  whatever the option and the history's length, at most 10 000, and deleted only
  with the integration. The time of a room and whether it was finished come from one
  rule, `room_passes` in `parsing/room_passes.py`: only the states of cleaning are time,
  and a room that the clean may have been ended in is not finished.
- The statistics of the card (`roborock_dashboard/subscribe_statistics`) are worked out
  of these rows only, on a client's subscription and at a change of the rows: no
  request to the robot, no timer, nothing written, for every signed-in user, on the days
  of Home Assistant's time zone. Patrols count apart and give nothing to a figure of the
  cleans. What is not known is told as not known: never as 0, as no error or as "long
  ago". The log and the diagnostics hold only how many rows, weeks and months there are.
  The layer When cleaned of Now's map goes by the same figures, subscribed only while it is on. Of the map's
  layers the switches are stored, in the browser, but for that of When cleaned. By map the browser keeps the zoom and the proportions of its
  picture (two numbers), never of the map of a past clean or patrol.
- The settings suggested for each room (`roborock_dashboard/room_advice`) are worked out
  of what is in memory, on a client's request only, for every signed-in user: no request
  to the robot, no slot, nothing stored or sent. Only the user's own `set_room_settings`
  saves one. A room that is kept dry, by its settings or by the cleans held, is never
  suggested water, and high water only goes on a floor known to be tiles. The rule does not feed on itself: a suggestion for the goal
  usual that was saved for all rooms is suggested again, once the cleans from before it have
  left the history, but for two passes of a room that
  is cleaned rarely by now, and until a room is cleaned for the first time, or for the first
  time since no clean held told of it. So two passes count as the user's own only from before a room was
  first cleaned rarely, by all the rows, a room keeps the passes that it has, and its
  suction, water and route too once no clean held tells of it, or of any room that could
  tell the usual. A room moved for its kind or floor never sets the usual, and `usual`
  is never the reason of passes that the past did not tell. The limits are in
  ARCHITECTURE.md (Suggested settings of each room). The dirt flags of a map are not
  used. The log holds counts and reason codes only, no room, kind or day.
- In the background the map is the last job of a core update, after live reads,
  core's refresh when the dock is done, the map refresh after a clean or a save, the
  photos and the history, and only when nothing else is due, with no clean,
  patrol or dock work on, one request per update: for any record the history holds
  (not only news of this run) that is read for good, is listed by the robot,
  has no map kept and is not given up, newest first, the patrols after the cleans (above), also after a restart. It takes the run's one
  photo or map claim shared with the photos (`queue=False`) and never abandons
  another request. A user's open of a record may ask for its map once, and each
  tap on the button under its line again, with `fetch`, for a record the history holds and the robot lists; it waits for a
  map request of the same record, is told `busy` instead of abandoning
  anything, and with `fetch: false` asks nothing; during a pause the map stays
  `pending` and the open or tap may be the probe.
- A user's open or tap may ask for the map also before a record's second read (while
  the dock works, or after it), for a record whose clean has ended: the live timeline holds its steps with a
  task end of its own and no cleaning after it. That request is `early`, decided
  when it starts: its map is kept, also if a new clean started while it ran. One
  that brings no map to keep leaves no trace: no timeout counted towards the
  pause (a probe starts its step again), no retry, nothing given up, no maps
  stopped on a sign; the open is told `busy`, and the background asks once the
  record is read for good. An error, empty or unreadable answer still counts as
  an answer of the robot: it breaks the row of timeouts and ends a pause. Only
  `unknown_method` still stops the maps. The
  rules below on answers and silence are for requests that are not early.
- A map answer is final: none (an error
  answer, an empty or unreadable map) gives up that record, `unknown_method`
  stops the maps of that vacuum for the run (python-roborock 7.41.0 delivers
  neither on the map channel: they come as silence, and the stop on a sign
  covers a robot without past maps); a map request that failed on our
  side gives nothing up and is asked again. A map request without an answer is
  asked again on the same steps as a photo; a timeout counts towards the pause,
  unless a sign that MQTT works (a
  photo answered, a new core map) came after the previous map timeout: then a
  vacuum with past maps (one kept or received in this run) gives up that record
  and one without any stops its maps for the run (the map of a patrol neither
  counts here nor is judged so, above). A record without an answer
  twice goes behind the others.
- The card's own re-reads (after a history push, or a repeat of a read that the
  integration answered) send `fetch: false`; only opening a record, or a tap on Try again
  or Load the map under the line of its map (one request per tap), may let the
  integration ask the robot, also when that read is repeated because the
  integration never answered it. The card asks for the photo of an obstacle only
  when the user selects or steps to it, once; the strip of the photo viewer, the
  saved state of a pin and the Photos tab ask the robot for nothing. The card
  offers star and delete only on a photo Home Assistant saved (in the list of
  saved photos), from Photos and from a pin alike, dims what deletes one where
  the integration says that this user may not, and logs no photo uid, record
  id or link.
- Do not put device ids into anything persisted (store keys and contents, entry
  data); use a hash. The one existing exception is the entity `unique_id`, which
  contains the full device id (`duid`) and must not be changed.
- The diagnostics download holds counts, flags and states only (the model, the
  version, the robot's state, the kind of job in flight; of the schedules how many
  there are and whether they and their zone were read; of a wet-dry vacuum whether we hear it, whether it is
  online, its state, whether the schedule of the app is on and how many queries were sent and sessions kept): no device ids (vacuums
  by hash prefix and `short_id`), record ids or times, names, photo uids, links
  or bytes, and no id, time, day, room or zone of a schedule; an error only by its
  type. The log keeps to the same for the schedules.

## Code

- All code and comments are English, in the whole repository: identifiers
  (variables, functions, props, types, CSS classes, data attributes, test
  names), comments and docstrings. Polish stays only in user-facing translations
  (`card/src/i18n/pl.json`), in test data that checks the Polish texts and in
  the demo texts that stand for Polish users' data.
- Fix what ruff reports; a `noqa` or a new ignored rule needs a written reason.
- Code in `custom_components` and `scripts` passes mypy strict. A
  `type: ignore` names the error code and the reason; where Home Assistant moved
  an API (schemas are `probatio`, not `voluptuous`), use the current one.
- `parsing/` is shaped like a module of `python-roborock`: it imports nothing
  from Home Assistant, follows the library's naming and types, and never logs or
  echoes payloads.
- Private attributes of `python-roborock` are touched only in `source.py`, each
  pinned in `test_core_compat.py`. There are three kinds now: those for the large photo
  go once the library joins its frames (its issue 991), and `_add_dps_listener` of its
  `PropertiesApi`, which tells of a save of the map, goes once the library hands out that push
  publicly; without it the map is refreshed as before. The third, `_channel` of its `DyadApi`, on which
  the source hears, asks and commands a wet-dry vacuum, goes once core ships a library that gives the
  state of these vacuums. The map of a past clean is read through public attributes only.
- Private members of `roborock.testing` (the library's simulator) are used only
  in `tests/sim/`, without pins: `test_simulated_setup.py` fails naming the
  member or seam a library update removed.
- Entities sit on the vacuum device that core registered and do not duplicate
  what core's entities already show.
- Never raise into core: a failure in a core callback is caught and logged, and
  the old state is kept.
- Follow the current Home Assistant. When a Home Assistant or `python-roborock`
  change breaks the integration, or it needs something only a newer release has,
  raise the minimum instead of adding a compatibility workaround: move
  `hacs.json`, the README requirement and the pins in `requirements_test.txt`
  (with its `--constraint` line) and `dev/compose.yaml` together
  (`python-roborock` is the version that release's core roborock manifest
  requires), remove old workarounds, and say in the changelog which version
  older installations stay on.
- The copies of the Roborock app's setting rules in `parsing/clean_modes.py` (the
  modes, the options per mode, the command each model takes),
  `parsing/device_settings.py` (which robot has a setting of the vacuum or the dock, its values and
  its command) and, for wet-dry vacuums, `parsing/wet_dry_models.py` with `parsing/wet_dry_commands.py` (what each has, the
  battery limits of its starts, and the commands to it and its dock) are the
  three exceptions to "raise the minimum instead of a workaround": each goes when core
  ships a `python-roborock` with its rules, the last one with these models.
- `quality_scale.yaml` records the integration against Home Assistant's
  quality scale. A pull request that changes how a rule is met updates it; a
  rule is `exempt` only with a reason.

## Debuggable by log

A change that adds behaviour must be understandable from a debug log.

- Add debug logging for its decisions and failures: what happened, and why
  something was skipped.
- Use lazy `%s` formatting, not f-strings.
- No tokens, account data, full device ids (use `short_id`) or payload contents.
  Log an error by its type when its message could hold such data.
- Log on change, not on every update.
- Test the messages with `caplog`, and list the key ones in
  [docs/troubleshooting.md](docs/troubleshooting.md).

## Tests

- Tests, linters and builds run on Linux; on Windows use WSL. Either run
  `scripts/wsl_test.sh` through `wsl -- bash -l`, or install
  `requirements_test.txt`, run `pytest --cov --cov-report=json` and then
  `python scripts/check_coverage.py`.
- Coverage has minimums, not a target: Python 85% of lines and 80% of
  branches, the card 85% of lines and 80% of branches, each measured on its own;
  the critical modules have more, file by file (95% or 100%). The numbers and
  the list are in `pyproject.toml` and `card/vite.config.ts`, the reasons in
  [Coverage](CONTRIBUTING.md#coverage). A pull request does not lower the
  coverage of a module without saying why, and never adds a test only to reach
  a number, nor a `pragma: no cover` or `v8 ignore` without a written reason.
- What the integration sends and what the card sends and expects are pinned by
  the examples in `tests/fixtures/websocket/`, which both sides test against. A
  change of a command, a payload or a refusal code changes them.
- The scenario snapshots in `card/demo/scenarios/` are what the integration
  sends on the simulated vacuum. They are generated, never edited: a change that
  alters them regenerates them with `scripts/wsl_snapshots.sh` in the same pull
  request.
- `ruff check .`, `ruff format --check .`, `mypy`,
  `python scripts/check_versions.py` and `python scripts/check_coverage.py`
  pass, and for the card `npm run verify` in `card/` (in WSL:
  `scripts/wsl_card.sh`). CI runs all of them;
  `scripts/wsl_test.sh` runs only the Python tests, from a copy of the working
  tree outside the repository. The pre-commit hooks (in WSL:
  `scripts/wsl_precommit.sh`) run the Python checks; they are optional.
- The browser tests live with the card, in `card/e2e/`; the `e2e` job of CI runs
  them on Chromium and the `webkit` job those of the phone on WebKit, the engine of
  the iPhone (in WSL: `scripts/wsl_e2e.sh`, see
  [Browser tests](CONTRIBUTING.md#browser-tests)). A pull request that changes
  what the card shows or does adds or updates a spec in `card/e2e/` (the
  `no-e2e` label only when there is nothing to see). Behaviour that needs a real
  browser (layout, scrolling, focus) gets a spec there.
- Browser tests are few and slow: a spec is only for what needs a real browser
  (the geometry of the layout, which element a click or touch hits, real focus,
  scrolling, touch). Each condition, branch and state that a unit test can pin
  stays in the unit tests, which are fast. One spec per behaviour, not one per
  width or per condition; it is parametrised only where the layout really differs
  (card view and panel view, a narrow and a wide map). Neither a builder nor a
  reviewer adds a spec for a case a unit test already covers.
- A new browser test is shown to fail with the behaviour broken before it is
  trusted.
- The Python tests run in several processes at once, in any order: a test shares
  nothing with another one (no fixed port or path, files only under `tmp_path`)
  and waits for what happens, not for a number of turns of the loop, where a
  thread or a timer is involved.
- `scripts/wsl_test.sh` and `scripts/wsl_card.sh` each build in one folder
  shared by all checkouts and worktrees: never run two of the same at once.
  After a change of the pins run `wsl_test.sh` with `REFRESH=1`.
- The built card bundle is never committed; CI and the release workflow build it.
- Fixtures hold no real data; see
  [tests/fixtures/README.md](tests/fixtures/README.md).
- Never commit private data (tokens, account email, maps, device ids).

## Branches and releases

- Work happens on `develop`: branches start from it and pull requests, also
  Dependabot's, target it.
- A new clone or worktree may start on `main`, the default branch: before new
  work check its base and start from `origin/develop`.
- `main` holds only releases and stays the default branch. A release is the only
  way into `main`: nothing is committed to it directly or merged into it from
  another branch than `develop`, and it is not merged back.
- Pull requests into `develop` are squash-merged: the title becomes the commit,
  with an empty body.
- A release is first a pull request into `develop` that only bumps the version
  and tidies the release's changelog entries for users, titled
  `chore(release): X.Y.Z`, then a pull request from `develop` into `main`,
  titled `chore(release): publish X.Y.Z` so that `main` does not show two
  identical lines. The one into `main` is merged with a merge commit, never
  squashed or rebased. See
  [Releasing](CONTRIBUTING.md#releasing).

## Pull requests and commits

- `CHANGELOG.md` is only for users. A pull request adds an entry under
  `## [Unreleased]` for what a user notices or needs to know, also a technical
  change that reaches them, such as a new minimum Home Assistant version or a
  library update that fixes a bug. Everything else (CI, tests, refactors,
  tooling, branches, contributor docs) gets the `no-changelog` label and no
  entry. See [Changelog entries](CONTRIBUTING.md#changelog-entries).
- The pull request from `develop` into `main` carries the entries of the release
  and adds none. A fix for a release that failed before it was published puts
  its entry, if users need one, into that version's section (see
  [Releasing](CONTRIBUTING.md#releasing)).
- User-visible behaviour is documented in the same pull request: the matching
  page in `docs/`, and the README only for what is needed before and right after
  installing. Developer notes go into `CONTRIBUTING.md` or `ARCHITECTURE.md`.
- Commits and pull request titles follow
  [Conventional Commits](https://www.conventionalcommits.org/). Titles contain
  no HTML. The `pr-title` check of CI fails a pull request whose title is not
  such a line or contains `<` or `>`.
- The description follows `.github/pull_request_template.md` (summary and
  checklist).
- No attribution lines (such as `Co-Authored-By` or "Generated with") in commits
  or pull request descriptions.

## Review

Besides correctness, a review checks that the pull request keeps the rules
above, in particular: tests and coverage, a spec in `card/e2e/` for a change of
what the card shows or does (otherwise the `no-e2e` label), debug logging, a
changelog entry where users need one (otherwise the `no-changelog` label and no
entry), documentation, an up-to-date `quality_scale.yaml`, and up-to-date
`AGENTS.md`, `ARCHITECTURE.md` and `FRONTEND.md`. A change of what the card
shows is checked against [FRONTEND.md](FRONTEND.md) and compared with the
boards of the tabs and widths it touches in `docs/design/card/` (FRONTEND rule
10). A missing one is an important finding, and so is a missing comparison with
those boards, a difference that the change introduces or leaves in what it
changes and does not name, or a board left unchanged where the card deliberately differs from it.

Markup, logic or CSS that a panel repeats from another panel or from a shared
block of the card (FRONTEND rule 12) is an important finding.

Every reviewer, person or agent, reads
the review checklist in `.claude/skills/review-checklist/SKILL.md` before
reviewing, goes through all of its checks and ends the report with its table. A
report that leaves a check unanswered is not a finished review. Whoever asks
for a review names the checklist in the request and sends back a report without
the table.
