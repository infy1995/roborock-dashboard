# Websocket API

Commands of the Home Assistant websocket API serve the live clean, the
[clean history](entities.md#clean-history) and the saved
[obstacle photos](photos.md) of a vacuum. They exist for the
[dashboard card](card.md). The API is unstable while the integration is at
version 0.x. Like other websocket commands they need an authenticated
connection. Five commands are for a wet-dry vacuum:
[`subscribe_wet_dry`](#roborock_dashboardsubscribe_wet_dry) gives its state and its last cleans,
[`wet_dry_history`](#roborock_dashboardwet_dry_history) its recorded cleans, [`wet_dry_statistics`](#roborock_dashboardwet_dry_statistics) their figures,
[`wet_dry_control`](#roborock_dashboardwet_dry_control) starts and stops the work of its dock, sets the suction and the water, the dock's program and the settings of the vacuum and resets the counters of its parts, and
[`wet_dry_devices`](#roborock_dashboardwet_dry_devices) lists these vacuums. None needs an administrator, with three exceptions: a
[`reset_room_settings`](#reset_room_settings) of anybody else is always refused (`admins_only`); with the option
"Who can change the settings of the vacuum" set to administrators only, the
integration refuses a [`set_device_setting`](#set_device_setting), a [`switch_schedule`](#switch_schedule),
a [`delete_schedule`](#delete_schedule), a [`save_schedule`](#save_schedule) and a change of the dock program or of a setting of a wet-dry vacuum (`set_program` and `set_setting` of
[`wet_dry_control`](#roborock_dashboardwet_dry_control)) of anybody else
(`admins_only`), and unless "Who can change the settings of the camera" is set to
all users, one of the group `camera`, turning on a schedule that starts no clean,
a [`photo_delete`](#roborock_dashboardphoto_delete) of anybody else and
some of [`photo_update`](#roborock_dashboardphoto_update). Most commands only read. Pause,
resume (but for a clean that stayed on the dock), a start in an error, the way to the dock, Find the vacuum, the routines and
the dock's emptying, mop washing and drying shown by the card use core's Home Assistant services instead of this websocket API. `photo_update` and `photo_delete`
change the photos saved in Home Assistant, `obstacle_photo` may ask the robot
for a photo and, with saving on, saves it, and `record_map` may ask the robot
for the map of a past clean and, with "Keep maps of past cleans" on, keeps it.
`patrol_photos` may ask it for the photos of a recorded patrol, which are not saved.
[`control`](#roborock_dashboardcontrol) is the direct websocket control path; it
may change only what its allowlist holds: the cleaning settings and passes, the
settings of the vacuum (carpets, floors, its own and its camera) and of the dock, a clean of chosen rooms, of drawn zones or of the whole home, the reset of a part's
counter, the cleaning order of the rooms and their settings, two jobs of the dock (cleaning its tray,
draining the vacuum's tank), a schedule that the vacuum keeps (on, off, deleted or saved), and during a clean the skip of the place,
one more area and the way back to the clean.
[`read_cleaning`](#roborock_dashboardread_cleaning) asks the robot only for its
cleaning sequence, which it reads and changes nothing, and
[`clean_order`](#roborock_dashboardclean_order) only for its cleaning order of
the rooms, [`room_settings`](#roborock_dashboardroom_settings) for the settings of each
room and, once, for the robot's region. [`room_advice`](#roborock_dashboardroom_advice) suggests
settings for each room and asks the robot nothing. [`device_settings`](#roborock_dashboarddevice_settings) starts the reads of
the settings of the vacuum and the dock that core does not have, and changes nothing.
So does [`schedules`](#roborock_dashboardschedules) for the schedules that the vacuum keeps, and it says what one may be set to.
[`refresh`](#roborock_dashboardrefresh) asks core to read the vacuum once more:
it sends no command, and is only run while core holds every map of the robot, so
that the read cannot switch the maps.

| Command | What it returns |
| --- | --- |
| [`roborock_dashboard/live`](#roborock_dashboardlive) | The live clean, once. |
| [`roborock_dashboard/subscribe_live`](#roborock_dashboardsubscribe_live) | The live clean, on every change. |
| [`roborock_dashboard/history`](#roborock_dashboardhistory) | The finished cleans, in short. |
| [`roborock_dashboard/subscribe_history`](#roborock_dashboardsubscribe_history) | The finished cleans, on every change. |
| [`roborock_dashboard/subscribe_statistics`](#roborock_dashboardsubscribe_statistics) | The figures of the cleans: weeks, months, rooms, obstacles and errors, on every change. |
| [`roborock_dashboard/record`](#roborock_dashboardrecord) | One finished clean, in full. |
| [`roborock_dashboard/record_map`](#roborock_dashboardrecord_map) | Where the map of a finished clean stands, and the link to it. |
| [`roborock_dashboard/record_drawing`](#roborock_dashboardrecord_drawing) | The kept map of a past clean or patrol for a client that draws it itself. |
| [`roborock_dashboard/photos`](#roborock_dashboardphotos) | The saved obstacle photos, once. |
| [`roborock_dashboard/subscribe_photos`](#roborock_dashboardsubscribe_photos) | The saved obstacle photos, on every change. |
| [`roborock_dashboard/photo_update`](#roborock_dashboardphoto_update) | Nothing; it stars or unstars a photo (adds it to favorites or removes it). |
| [`roborock_dashboard/photo_delete`](#roborock_dashboardphoto_delete) | Nothing; it deletes a photo. |
| [`roborock_dashboard/obstacle_photo`](#roborock_dashboardobstacle_photo) | A link to the photo of an obstacle on the map. |
| [`roborock_dashboard/patrol_photos`](#roborock_dashboardpatrol_photos) | Links to the photos of a patrol at one place of its map. |
| [`roborock_dashboard/control`](#roborock_dashboardcontrol) | The answer to a control of the vacuum: a cleaning setting or the passes, a setting of the vacuum or the dock, a clean of rooms or zones, the reset of a part's counter, the order of the rooms, the settings of some rooms, a job of the dock, a schedule turned on or off, deleted or saved, an action during a clean. |
| [`roborock_dashboard/read_cleaning`](#roborock_dashboardread_cleaning) | The cleaning settings, once the robot's cleaning sequence is read. |
| [`roborock_dashboard/clean_order`](#roborock_dashboardclean_order) | The cleaning order of the rooms of the current map. |
| [`roborock_dashboard/room_settings`](#roborock_dashboardroom_settings) | The settings of each room of the current map, and what a room may be set to. |
| [`roborock_dashboard/room_advice`](#roborock_dashboardroom_advice) | Suggested settings for each room of the current map, with the reasons and the time of each room. |
| [`roborock_dashboard/device_settings`](#roborock_dashboarddevice_settings) | A code only; it starts the reads of the settings of the vacuum or the dock that core does not have. |
| [`roborock_dashboard/schedules`](#roborock_dashboardschedules) | A code only; it starts the reads of the schedules that the vacuum keeps. |
| [`roborock_dashboard/map_rooms`](#roborock_dashboardmap_rooms) | The room of each cell of the current map and the frame of its picture. |
| [`roborock_dashboard/map_drawing`](#roborock_dashboardmap_drawing) | The whole current map for a client that draws it itself: floors, walls, route, robot, dock, zones and pins. |
| [`roborock_dashboard/refresh`](#roborock_dashboardrefresh) | A code only; it has core read the vacuum once more. |
| [`roborock_dashboard/wet_dry_devices`](#roborock_dashboardwet_dry_devices) | The devices of the wet-dry vacuums. |
| [`roborock_dashboard/subscribe_wet_dry`](#roborock_dashboardsubscribe_wet_dry) | The state and the last cleans of a wet-dry vacuum, on every change. |
| [`roborock_dashboard/wet_dry_history`](#roborock_dashboardwet_dry_history) | The recorded cleans of a wet-dry vacuum, with what its dock did after each. |
| [`roborock_dashboard/wet_dry_statistics`](#roborock_dashboardwet_dry_statistics) | The figures of the recorded cleans of a wet-dry vacuum. |
| [`roborock_dashboard/wet_dry_control`](#roborock_dashboardwet_dry_control) | The answer to a request to the dock of a wet-dry vacuum: a self-clean, a drying, the dock program, the suction, the water, a setting or the counter of a part. |

## Input

Every command but the five for wet-dry vacuums takes an `entity_id`: normally the vacuum entity of the core
Roborock integration. Any entity on the same vacuum device works, including the
entities of this integration.

```json
{"id": 1, "type": "roborock_dashboard/live", "entity_id": "vacuum.my_vacuum"}
```

## `roborock_dashboard/live`

Returns the current payload once, as the result of the command.

## `roborock_dashboard/subscribe_live`

```json
{"id": 2, "type": "roborock_dashboard/subscribe_live", "entity_id": "vacuum.my_vacuum"}
```

The command first returns an empty result, then sends an event message with the
current payload, and another one after every successful read of the timeline,
every change of the status fields, every change of the obstacles on the map, every change of the version of its
rooms or of its drawing (`map_drawing`, so also as the route grows), every change of the settings of the vacuum or the dock, every change of its schedules, every change of the saved photos, every
change of the robot's answer whether it takes obstacle photos, and when a photo
request of this vacuum finds that the library cannot ask for photos (for
`has_photos_tab`). Each message carries the whole payload, not a difference. End it with the standard `unsubscribe_events` command, passing the
`id` of the subscription.

## Live payload

| Field | Type | Meaning |
| --- | --- | --- |
| `has_photos_tab` | boolean | Whether there are obstacle photos to show, or they can come: at least one saved photo has its file, or the vacuum supports them (`supported` of the [photos](#roborock_dashboardphotos)) and either the list of saved photos cannot be read, or "Save obstacle photos" is on and they are not known to be off in the Roborock app (`capture_off`). |
| `can_reset_rooms` | boolean | Whether the user of this connection may delete the settings of all rooms: administrators only, whatever the options say. Without it [`reset_room_settings`](#reset_room_settings) is refused. |
| `can_delete_photos` | boolean | Whether the user of this connection may delete saved photos: an administrator, or anybody with the [option](entities.md#options) "Who can change the settings of the camera" set to all users. Without it [`photo_delete`](#roborock_dashboardphoto_delete) is refused, and `photo_update` where only its star keeps the photo. Worked out at each payload, as `admins_only` of the rows. |
| `supports_live` | boolean | Whether the robot reports a live clean timeline. |
| `active` | boolean | Whether a clean is in progress (see [When a clean starts](entities.md#when-a-clean-starts)). |
| `state` | string or null | The robot state as core reports it, for example `cleaning`. |
| `battery` | integer or null | Battery level in percent. |
| `area_m2` | number or null | Cleaned area in square metres, one decimal. |
| `duration_s` | integer or null | Clean time in seconds. |
| `begin` | integer or null | Start of the clean in the timeline (Unix time); null while the timeline is empty. |
| `room_id` | integer or null | The room being cleaned: the last one entered or started and not yet finished. |
| `rooms` | object | Room names from the current map, keyed by room number as a string (e.g. `{"16": "Kitchen"}`); empty if there are none. |
| `map_entity` | string or null | The entity id of core's image entity of the current map, for example `image.saros_10r_downstairs`; null when it is unknown: no current map, a map core has no record of, or an image entity that is not registered (a renamed map), disabled, not loaded or that of another map (see [troubleshooting](troubleshooting.md#log-messages-to-look-for)). While `state` is `patrol` the robot does not tell its map: then, and after the patrol until the robot tells its map (at most 120 s, judged at core's updates and not by a timer, so it goes with the first update after them), it is the entity of the last map it told since Home Assistant started (null when it told none), whose picture does not show where the robot is, and `obstacles`, `map_rooms_version` and the names of the rooms stay those of no map (`map_drawing` holds the plan of the same map). |
| `map_before_patrol` | boolean | Whether `map_entity` is only that last map from before a patrol, kept on patrol and after it, and not the one the robot tells now; the card says so under the picture. False without `map_entity`, and on patrol as long as core still holds the map told before (its next poll takes it away). Missing in an older integration, which keeps no such map: false. |
| `obstacles` | object or null | The obstacles on the current map, placed on its picture, see below, also when `map_entity` is null (a disabled image entity); null when they cannot be placed: no current map, no data or picture of it in core, a rotated map, or they cannot be read. A failed read of the same map as before sends the previous obstacles again instead, so a value does not prove that the latest read succeeded. |
| `map_rooms_version` | string or null | The version of the rooms of the current map, to compare with the `version` of [`map_rooms`](#roborock_dashboardmap_rooms): it changes with the rooms, the frame or the map, not with the robot's path. Null when there are none to give: a rotated map, no map or no bytes of it, or bytes that are no usable map. The grid itself is never in the live payload. |
| `task_rooms` | list of integers or null | The rooms the robot reports for the room clean that runs, by room number, sorted. Read from block 11 of the current map's bytes, the same bytes as the rooms of `map_rooms_version`, and treated as a set, not the order in which the robot cleans them (not yet checked on a live robot). Given only while core's status says a room clean runs (`in_cleaning` 3, also while it is paused or recharging during it); rooms that the current map does not have are left out. Null for a whole-home, zone or spot clean, no clean, no rooms of the map (`map_rooms_version` null), or a map without that block. It comes with core's map updates, so it may come a little after the start. While the list is not empty the card draws no choice of rooms on the map, and it draws these rooms only when it also has the room grid of the map (`map_rooms`; none with the card option `controls: false`). |
| `map_limits` | object or null | The no-go zones, the no-mop zones and the virtual walls of the current map, to show only: no command takes them. `no_go` and `no_mop` are lists of zones, each its four corners `[x, y]` in order around it (a zone may be turned); `walls` is a list of walls, each its two ends. The places are fractions of the picture's width and height from its top left corner, with four decimals, and may lie outside it (below 0 or above 1). A list is empty when the map has none. Null when they are not known, which is not the same as none: no current map (also during a patrol) or no bytes of it, a rotated map, a map without a readable grid of the rooms, a map that is cut off, one with more than 100 of them, or one where all three kinds are missing or damaged. When only some are, each of these is null (`"no_mop": null`) and the others are given; a model without no-mop zones may never tell them. Read from the same bytes as the rooms, without a request; `map_rooms_version` does not follow them. |
| `map_drawing` | object or null | Which drawing of the map there is: `{version, map}`, the `version` to compare with that of [`map_drawing`](#roborock_dashboardmap_drawing) and the flag of the map. The version is that of the whole answer: another one after any change of the map that core holds, also as the route grows, of the obstacles, of the names of the rooms or of the rooms of the task, so during a clean it changes with nearly every read of the map. Null when there is none to give (the command then says why). On patrol, and after it as long as for `map_entity`, it is that of the last map told, with a version of its own, also without an image entity. The drawing itself is never in the live payload. Missing in an older integration. |
| `clean_open` | boolean | Whether core reports a clean that is not finished, also while the robot recharges on its dock or is in an error: core's `vacuum.start` then continues it, except a clean of a kind the library does not name (a map build), for which core sends a plain start. Unlike `active`, it stays false for a clean that only the robot's state or a room start of the card shows so far. |
| `returning` | boolean | Whether core reports that the robot is on its way back to the dock (also when it stopped there in an error): core's `vacuum.start` then sends it to the dock instead of cleaning. |
| `unknown_errors` | list of strings | Whose current error has a code the library does not know: `vacuum`, `dock`, both or none (empty). Core's error sensors read `unknown` then, as they do before the first status, when this list is empty. |
| `dock_tray` | boolean | Whether the dock has a cleaning tray (the library's features of the dock; false until it knows the dock). The card names the dock strainer a cleaning tray then. Missing in an older integration: false. |
| `back_type` | integer or null | Why the robot goes to its dock, from core's status: 1 to wash the mop, 2 to put it on, 3 to take it off, 4 to empty the bin, 5 to charge, 6 to change the mop; any other value, such as 0 or -1, gives no reason: in the state `going_to_wash_the_mop` the card then says only that it goes to the dock, in `back_to_dock_washing_duster` that it goes to wash the mop; null when not reported, and the card says the latter in both states. It comes with core's polls. The step `return_to_self_clean` of `events` says the same sooner, in field 512. Missing in an older integration: null. |
| `control_features` | object | Which actions the robot has, by the library's features, each a boolean: `order`, a cleaning order of the rooms ([`clean_order`](#roborock_dashboardclean_order) and the control [`order`](#order)); `skip`, during a clean it can leave the place it cleans ([`skip`](#skip)); `add_area`, it takes one more area then ([`add_area`](#add_area)); `room_settings`, it keeps settings of each room ([`room_settings`](#roborock_dashboardroom_settings) and the control [`set_room_settings`](#set_room_settings)); `custom_start`, chosen rooms and zones can be started with settings of their own ([`custom_rooms`](#custom_rooms), [`custom_zones`](#custom_zones)). Missing in an older integration: none of them. |
| `events` | list | The steps of the timeline, in the order the robot sends them. |
| `cleaning` | object or null | The cleaning settings as the Roborock app offers them, see [below](#cleaning-settings); null until core reports the robot's suction. |
| `device_settings` | object or null | The settings of the vacuum and the dock and the jobs the dock can be told to do, see [below](#settings-of-the-vacuum-and-the-dock); null for a robot without any of both. Missing in an older integration: null. |
| `schedules` | object or null | The cleans that the vacuum starts by itself, see [below](#schedules-of-the-vacuum); null for a robot without a list of them. Missing in an older integration: null. |
| `notes` | object | What the vacuum says that is no fault, see [below](#notes). Missing in an older integration: nothing is said. |
| `dock_task` | string or null | The job of its own that the dock does while `state` says that the mop is washed: `clean_tray`, it cleans its tray, or `drain_tank`, it drains the vacuum's tank. Null for a wash of the mop, for anything else, and while it is not known which: core reads it only with its polls, so it may come later than `state`. When core had read the same number before the state changed, of this job or of one of the same kind before it, it comes only after a [`refresh`](#roborock_dashboardrefresh), or once core reads another number, or not at all. After a reload of the integration in the middle of a second job it can name the job before it, until core's next poll. Missing in an older integration: null. |

`obstacles`:

| Field | Type | Meaning |
| --- | --- | --- |
| `width`, `height` | integer | The size in pixels of the map picture the positions are for. A client should draw nothing on a picture of another size. |
| `items` | list | The obstacles; may be empty. |

They are those of the map's list of obstacles with photos or, on a map without
that list, of its plain list. Left out: those ignored in the Roborock app, those
within 300 of the robot's map units of the dock (600 where core reports a dock
other than the plain charging one), those outside the picture and repeats of a
`key`.

Each item of `items`:

| Field | Type | Meaning |
| --- | --- | --- |
| `key` | string | Names the obstacle from one payload to the next: `id` if it has one, else a hash of its place and type. |
| `id` | string or null | The photo's id in this integration (the `uid` of a saved photo), for [`obstacle_photo`](#roborock_dashboardobstacle_photo); null without a photo. A photo need not be saved to have one. |
| `type` | string | The kind of obstacle, as in the [photos](#roborock_dashboardphotos). |
| `code` | integer or null | The obstacle type code of the robot's map. |
| `accuracy` | integer or null | How sure the robot was, in percent. |
| `x`, `y` | number | The place on the picture, as fractions of its width and height from its top left corner (0 to 1, four decimals). |

Each item of `events`:

| Field | Type | Meaning |
| --- | --- | --- |
| `time` | integer | The robot's time of the step (Unix time). |
| `type` | string | An [event type](entities.md#event-types); `unknown` for a type this version does not know. |
| `raw_type` | integer | The type number the robot sent. |
| `values` | object | The integer [raw fields](entities.md#raw-fields), keyed by field number as a string. Battery (`"1"`) and room number (`"2"`) are here. |

### Notes

`notes` is worked out from what the core Roborock integration holds, without a request. A fact
that is not known, or that the vacuum does not report, says nothing. While core does not
reach the vacuum `pause_minutes` is null and `off_peak` false; the other two stay as last known.

| Field | Type | Meaning |
| --- | --- | --- |
| `pause_minutes` | number or null | In about how many whole minutes the vacuum may end the paused clean; 0: in less than one. Null: the vacuum is not paused in a clean, or does not tell. |
| `quiet_hours` | list of two strings, or null | The start and the end of do not disturb (`["22:00", "07:00"]`), in which the vacuum may not go on with an unfinished clean by itself. Null: do not disturb is off or not known, it lets a clean go on, or the vacuum keeps several such periods. |
| `map` | string or null | `dock_moved`: the vacuum reports that the dock is not where its map shows it. `map_changed`: it reports that the map has changed a lot. |
| `off_peak` | boolean | Whether the vacuum waits for its off-peak hours to charge to full. |
| `off_peak_from` | string or null | When those hours begin (`22:00`); null when that is not known, or `off_peak` is false. |

### Cleaning settings

`cleaning`, as the Roborock app shows the settings of a clean (compared with the
app plugin). Every value is the robot's own code; the card names them.

| Field | Type | Meaning |
| --- | --- | --- |
| `mode` | string or null | The mode the robot is in: `custom`, `smart_mode` (SmartPlan), `vac_then_mop`, `vacuum`, `mop` or `vac_and_mop`; null when it cannot be told. On a robot with vac then mop that is every mode but SmartPlan and custom, until its cleaning sequence is read (see [`read_cleaning`](#roborock_dashboardread_cleaning)). |
| `modes` | list | The modes the robot offers, in the order of the app's tabs: `smart_mode`, `vac_then_mop`, `vac_and_mop`, `mop`, `vacuum`, `custom`; empty on a robot without a mop. The card shows them as sent. |
| `settings` | list | The settings that can be changed in `mode`, each `{key, current, options}`; empty in SmartPlan and custom, which set them themselves. While `mode` is null on a robot with vac then mop and its values are those of Vac & Mop, the rows of Vac & Mop are sent for display only (the robot is in Vac & Mop or in vac then mop, its sequence not read yet): suction, water and route with their options, and the passes with no options. A [control](#roborock_dashboardcontrol) for a setting reads the cleaning sequence first; once the sequence is known, a value the setting does not offer is `not_offered`; if the sequence is still missing after that read, the control answers `refused` with `robot_busy`. On a robot with a mop, any other null mode has no rows; a vacuum-only robot may have a null mode with rows (fan and passes). |
| `passes_stored` | boolean | Whether the robot keeps the passes. Where it does not, the card keeps them and sends them with a room or zone clean. |
| `editable` | boolean | Whether a [control](#roborock_dashboardcontrol) may change them: true on every model, which goes by its own rules (the options above): the single settings as the app sends them on the Saros 10R, the mode buttons by the app's and the library's rules. Only the Saros 10R was checked on a real robot; other models are unverified live. |
| `rooms_take_passes` | boolean | Whether a clean of chosen [rooms](#rooms) takes passes (robot feature 114). Without it the robot cleans each room once. |
| `room_settings_withheld` | boolean | Whether the robot is or may be in SmartPlan, where it does not tell the user's settings of each room: [`room_settings`](#roborock_dashboardroom_settings) is `unavailable` then. It can be true for a moment while `mode` is `custom` already. When it turns false, ask once. |

Each item of `settings`:

| Field | Type | Meaning |
| --- | --- | --- |
| `key` | string | `fan` (suction), `water`, `route` or `passes`, in this order. |
| `current` | integer or null | The robot's code now: suction 101 to 110, water 200 to 250, route 300 to 306, or the passes; null for passes the robot does not keep. |
| `options` | list | The codes the mode offers, in the app's order; empty means the setting cannot be changed now (the passes while the mode is null). Water on a robot with the water slider is its 30 steps, 221 to 250. |

The payload holds no device ids and no raw device data. `state`, `battery`,
`area_m2` and `duration_s` come from the status core holds; for a robot without
a live timeline `events` stays empty. At the start of a clean, while the core
integration does not report it yet, `area_m2` and `duration_s` are null
although `active` is true.

### Settings of the vacuum and the dock

`device_settings` holds the settings that this robot has, by group: `dock`, those of
the dock, `carpet`, how the vacuum treats carpets, `floor`, how it drives and
cleans on floors, `robot`, the vacuum's own settings, and `camera`, what its camera does. A group the robot has nothing of is missing. Each has its `rows` in the order to show them, and in `actions` the jobs
the dock can be told to do (only in `dock`). Either list may be empty:

```json
{"dock": {"rows": [{"key": "dry_status", "status": "ready", "value": "2", "options": ["0", "1", "2"], "time": "07:05", "blocked": null}], "actions": [{"key": "clean_tray", "blocked": null}, {"key": "drain_tank", "blocked": "dirty_tank"}]}}
```

Each item of `rows`:

| Field | Type | Meaning |
| --- | --- | --- |
| `key` | string | The setting, see below. |
| `status` | string | Where its value stands: `ready`; `reading`, asked and none known yet; `unread`, the read failed or found no turn; `unasked`, no client asked for it since the start (see [`device_settings`](#roborock_dashboarddevice_settings)). Those that core has are always `ready`. A known value stays `ready` while it is read again. |
| `value` | string or null | The robot's code as a text; null while it is not known. |
| `options` | list of strings | What may be chosen now. Empty when the value is not known, is none the model is known to take, or when the robot does not let it be changed: then show the value without a choice. |
| `time` | string or null | With `dry_status` the time of day of the stored schedule (`07:05`), also while it is not used; null without one, or when it is not one time a day. With `off_peak` and `dnd` a period (`22:00-07:00`, over midnight when it ends earlier than it starts): of `off_peak` only while it is on, of `dnd` also while it is off. Null for every other row. |
| `blocked` | string or null | Why it cannot be changed now, while its value still shows: `map_not_saved` (the vacuum saves no map), `recognition_off` (it does not recognize obstacles), `task_running` (a clean is on, also paused or just started by the integration), `app_only` (what it could be changed to can be chosen only in the Roborock app), `camera_busy`, `pet_care_off` or `photos_off` (only of `camera`, see its rows) or `admins_only` (the user of this connection may not change it, by the [option](entities.md#options) "Who can change the settings of the vacuum", or for `camera` "Who can change the settings of the camera"; then every row of these groups has it, in place of any other reason, but one that only shows its value, without `options`); null when nothing is known against it, which is else so for every setting of `dock` and of `robot` but `voice_assistant`: that one is `app_only` while it is off. Every row of `carpet` may have `map_not_saved` or `task_running`; of `floor`, `gap_clean`, `mop_again`, `heavy_dirt` and `pet_things` may have `task_running`, `collision` `recognition_off`, and the other four are never blocked. The reason of a row that is on or off belongs to the direction its switch could go: one that is on tells why it cannot be turned off. Missing in an older integration: null. |

The rows of `dock`:

| `key` | Its values |
| --- | --- |
| `smart_wash` | When the mop is washed: `room` after each room, else the interval in seconds (`600`, `900`, `1200`, `1500`). |
| `wash_towel_mode` | The water for washing: `10` smart, `0` light, `1` balanced, `2` deep. |
| `wash_water_temperature` | `0` not heated, `1` warm, `2` hot. |
| `cleaning_fluid` | The cleaning solution: `0` none, `1` standard, `3` more. |
| `dust_collection_switch` | When the bin is emptied: `0` never, `1` after a clean, `2` also during it. |
| `dust_collection_mode` | How: `0` smart, `1` light, `2` balanced, `4` max. |
| `dry_status` | When the mop is dried: `0` by hand, `1` after washing, `2` at a set time. |
| `dry_time` | How long, in seconds (`7200`, `10800`, `14400`). |

The rows of `carpet`:

| `key` | Its values |
| --- | --- |
| `carpet_mode` | What the vacuum does on carpets: `vacuum` vacuums them only, `mop` mops them too, `cross` only crosses them, `avoid` goes round them. `mode_<n>` is a code that is none of these: shown without a choice. |
| `carpet_first` | Whether carpets are cleaned first: `0` no, `1` yes. |
| `carpet_boost` | More suction on carpets: `0` no, `1` yes. |
| `carpet_deep_clean` | A deep clean of carpets: `0` no, `1` yes. |
| `carpet_side_brush` | The side brush on carpets: `0` lifted, `1` stays down. |
| `carpet_wires` | Looking for wires near carpets: `0` no, `1` yes. |

All but `carpet_mode` are there only while `carpet_mode` is `vacuum`.

The rows of `floor`:

| `key` | Its values |
| --- | --- |
| `clean_direction` | The driving direction: `0` automatic, along the longer side of each room, `1` along the floorboards (the floor direction set in the Roborock app), `2` crosswise, at right angles to the clean before. |
| `remove_mop` | Whether the mops are left at the dock before a clean that only vacuums or starts with carpets: `0` no, `1` yes. |
| `side_brush_reach` | The side brush extends into corners: `0` no, `1` yes. |
| `mop_reach` | The mop extends to mop closer to walls: `0` no, `1` yes. |
| `gap_clean` | The side brush reaches into narrow gaps: `0` no, `1` yes. |
| `mop_again` | A dirty place is mopped once more with a washed mop: `0` no, `1` yes. |
| `heavy_dirt` | A more thorough clean where the vacuum sees heavy dirt: `0` no, `1` yes. |
| `pet_things` | Stronger suction around pet things on the map: `0` no, `1` yes. |
| `collision` | Fewer collisions: `0` off, `1` balanced, `2` careful. A robot with two levels offers only `1` (closer to furniture) and `2`; a `0` it still has is shown without a choice. |

The rows of `robot`:

| `key` | Its values |
| --- | --- |
| `volume` | The volume of the voice in percent, in steps of 5; the ends depend on the model. One in between, set elsewhere, is shown as it is. |
| `voice_assistant` | The voice assistant of the vacuum: `0` off, `1` on. It can only be turned off here (`app_only`). |
| `assistant_light` | The light of its microphone: `0` off, `1` on. |
| `child_lock` | The buttons are locked: `0` no, `1` yes. |
| `button_light` | The lights of the buttons: `0` off, `1` on. |
| `status_light` | The status light: `0` off, `1` on. |
| `off_peak` | Charging in off-peak hours only: `0` no, `1` in the period of `time`, at least 6 hours. |
| `offline_map` | The map without a connection: `0` no, `1` yes. `unread` also when the robot's answer lacks it. |
| `dnd` | Do not disturb: `0` off, `1` every day in the period of `time`. |
| `dnd_vol` | In that time the full volume of the voice is suppressed: `0` no, `1` yes. |
| `dnd_led` | The lights: `0` as always, `1` suppressed. |
| `dnd_dust` | Emptying the bin: `0` as always, `1` suppressed. Only with a dock that empties it. |
| `dnd_dry` | Drying the mop: `0` as always, `1` suppressed. Only with a dock that dries it. |
| `dnd_resume` | Going on with a clean after charging: `0` as always, `1` suppressed. |

The rows of `camera`, each `0` off or `1` on:

| `key` | What it is | Why it may be blocked |
| --- | --- | --- |
| `obstacle_recognition` | The vacuum recognizes obstacles with its camera. | To turn it on `app_only`, when a photo option was left on that may not be turned on (as below). To turn it off `app_only` while the robot explores, which only the app ends. |
| `pet_care` | It is careful around pets. | To turn it on `recognition_off`, or `app_only` as above. |
| `fill_light` | A light that comes on by itself in the dark. | Only `camera_busy`. |
| `obstacle_photos` | It takes photos of obstacles. | To turn it on `recognition_off`, or `app_only`: the robot has no consent to photos, is shared with the account by somebody else, or is a model where the consent cannot be told. |
| `pet_photos` | It takes photos of pets. | To turn it on `recognition_off`, `pet_care_off`, `photos_off` (those options are off), or `app_only` as for `obstacle_photos`. |

Every row is `camera_busy` while live video waits for a press of a button on the robot, and
all but `fill_light` are `task_running` during a clean, in both directions. A change to what
the robot's own answers show already is still `ok` ([`set_device_setting`](#set_device_setting)). The reasons
come in this order: `camera_busy`, `task_running`, then those of the row. A robot has only the rows of what its model can do.
On a model whose app does not set these options this way the rows have no `options`, and only show their value.

`1` of a `dnd_` row always means suppressed, as in the robot's command. These rows are
there only on a robot that has them and while `dnd` is `1`; one that the robot did not tell
is missing, and then the others have no options. Nor have they on a dock that is not known,
when the robot told `dust` or `dry`: a command without them could undo them. A change made
elsewhere, such as in the Roborock app, shows with the next read. A robot that keeps several periods of do
not disturb has no `dnd` row at all.

Core has the values of `camera`, and of `collision`, `volume`, `child_lock`, `status_light` and `off_peak`;
the others are read by the integration.

The options depend on the model and the dock, for carpets also on the robot's region
(`vacuum` is not offered before it is known), and a value may be another one than
these. Which are offered is compared with the app plugin; the carpets, the floors and
the rows of `robot` and `camera` were tried on the simulated vacuum only.

`blocked` goes by what core and the integration know, while a change of a row
that a clean blocks also asks the robot, so the two may differ. After a clean these rows
stay `task_running` until core's next poll (about 30 seconds, up to 1 minute after a failed one), and after a change
that was refused by the robot's own answer the row may show null until then. `recognition_off` goes by
core's status alone, also for the change: when the obstacle recognition is turned off or
on in the Roborock app, both follow with core's next poll (about 30 seconds on a local
connection, 1 minute over the cloud). The rows of `camera` do too. Around a change of one of
them the robot itself tells the options: that answer is shown, and counts for `collision`
and the photos too, until core has it or a new one, or until core's first successful update 2 minutes or more after it. An option changed
back in the app meanwhile can show that much later. `admins_only` is worked out for each connection
at each payload: two subscribers may get different ones, and a user whose rights changed
gets the new one with the next payload, while a change is judged by the rights at the moment it arrives.
The `actions` never have it.

Each item of `actions`, only for a job that the robot and its dock have:

| Field | Type | Meaning |
| --- | --- | --- |
| `key` | string | The control that starts it: [`clean_tray`](#clean_tray) or [`drain_tank`](#drain_tank). |
| `blocked` | string or null | Why not now: `not_docked`, `dock_busy` or `dirty_tank`, as the control would refuse it; null when nothing is known against it. |

`blocked` goes by core's status, which may be a poll old, while the control asks the
robot, so the two may differ. After a job was started it is `dock_busy` until core shows
the job, for 60 seconds; when core never does, it may stay so until core's next update
(30 seconds apart on a local connection, 60 over the cloud) or a control request. It
does not tell a clean that was just started, and an update or an offline robot only as
`not_docked`: the control then answers `robot_busy`.

### Schedules of the vacuum

`schedules` holds what the vacuum itself starts at a set time, as it was last read. Every
time, day and date in it is the vacuum's wall time, in its own `zone`, never converted:

```json
{"status": "ready",
 "next": {"id": "1766570000000", "date": "2026-12-25", "time": "17:30", "days_ahead": 1},
 "uncounted": 0, "zone": "Europe/Warsaw", "zone_differs": false,
 "can_change": true, "can_turn_on_other": false,
 "entries": [{"id": "1766570000000", "version": "0123456789abcdef", "state": "on", "kind": "clean",
   "time": "17:30", "days": [1, 2, 3, 4, 5], "date": null, "map": 0, "map_name": "Ground floor",
   "rooms": [{"id": 16, "name": "Kitchen", "on_map": true}],
   "values": {"mode": "vac_and_mop", "fan": 102, "water": 235, "route": 300, "passes": 1}, "edit": "all", "blocked": null}]}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `status` | string | `unasked`: to be asked for with [`schedules`](#roborock_dashboardschedules), as no client did since the start, the next clean passed, the last read is 6 hours old, or an hour passed since a read that failed. `reading`: asked. `ready`: read in full. `unread`: not read in full, so nothing of them is known, never that there are none. `app`: the vacuum does not keep them itself, they are in the Roborock app. |
| `next` | object or null | The clean that the vacuum starts next: the `id` of its entry, its `date` and `time`, and `days_ahead`, 0 for today and 1 for tomorrow by the vacuum's clock. Only of the entries that are on, start a clean and have a time that can be read, within 7 days; one that runs once counts only today, tomorrow and the day after, as its date has no year. Null without one, while a clean runs or is not finished, while the zone is not known, and while core lost the vacuum. In the hour that a clock change skips or repeats it is the time as written. |
| `uncounted` | integer | How many more entries may start by themselves at a time that is not known, so that `next` leaves them out: say so, also when `next` is null. 0 while `next` is not told at all (a clean, no zone, a lost vacuum). |
| `zone` | string or null | The time zone of the vacuum; null when it was not read or Home Assistant does not know it. |
| `zone_differs` | boolean | Whether the clock of that zone differs from Home Assistant's now or at noon of one of the next 7 days. Zones of other names with the same clock do not differ. |
| `can_change` | boolean | Whether the user of this connection may change the schedules: an administrator, or anybody unless the [option](entities.md#options) "Who can change the settings of the vacuum" is set to administrators only. Without it [`switch_schedule`](#switch_schedule), [`delete_schedule`](#delete_schedule) and [`save_schedule`](#save_schedule) are refused with `admins_only`. Worked out at each payload. |
| `can_turn_on_other` | boolean | Whether that user may also turn on a schedule that starts no clean, such as a patrol: with `can_change`, and as an administrator or with the option "Who can change the settings of the camera" set to all users. |
| `entries` | list | The schedules, in the vacuum's order. They stay while they are read again and while `status` is `unasked` after a read; empty with `unread` and `app`. |

Each item of `entries`:

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | The vacuum's id of the schedule. |
| `version` | string | 16 hexadecimal digits that change with anything in the schedule, also with `state`; empty when `state` is null. |
| `state` | string or null | `on`, `off`, or `disable`: the vacuum does not accept it any more, after a change of its map. Null for a schedule in a shape that the integration does not know; then nothing else of it is known. |
| `kind` | string | What it starts: `clean`, `patrol` or `other`. |
| `time` | string or null | `17:30`; null for a time that cannot be read. |
| `days` | list of integers or null | The days of the week, rising, 0 is Sunday; null for one that runs once and when the time cannot be read. |
| `date` | string or null | The month and the day (`12-24`) of one that runs once: the vacuum keeps no year. |
| `map`, `map_name` | integer or null, string or null | The map of its rooms and its name; null for the whole home and when it is not told, the name also when core does not know that map. |
| `rooms` | list or null | Its rooms in the order of the schedule, by the names of their own map; empty for the whole home, null when what it cleans is not understood. `name` is null when it is not known. `on_map` tells whether the room is still on the current map; null on another map, or when its rooms are not known. |
| `values` | object or null | The cleaning settings, as those of a room in [`room_settings`](#roborock_dashboardroom_settings); null when they are not understood. |
| `edit` | string | How much of it can be written anew without losing anything: `all`, `time` (only the time and the days) or `none`: a patrol or something else than a clean, a time that cannot be read, something in it that is not known, rooms on another map, or SmartPlan or custom with rooms or with more than one pass. |
| `blocked` | string or null | Why it cannot be turned on, the first that applies: `disable` (the `state` of that name), `rooms_gone` (one of its rooms is gone from the current map), `zone_unknown` (it runs once, and `zone` is null), `time_passed` (it runs once, and its time is less than 2 minutes away, passed, or on another day than today, tomorrow and the day after) or `admins_only` (its `kind` is not `clean`, and `can_turn_on_other` is false). Null when nothing is known against it, for one that is on and when `state` is null. It says nothing of turning it off or deleting it, nor of `can_change`. As known at the last payload; [`switch_schedule`](#switch_schedule) judges anew. |

## `roborock_dashboard/history`

```json
{"id": 3, "type": "roborock_dashboard/history", "entity_id": "vacuum.my_vacuum", "limit": 20}
```

Returns the finished cleans stored in the
[clean history](entities.md#clean-history), and the patrols as a list of their
own. It sends nothing to the robot.
`limit` is optional: 1 to 1000, 50 if left out.

| Field | Type | Meaning |
| --- | --- | --- |
| `records` | list | At most `limit` summaries of cleans, the clean that began last first. |
| `total` | integer | Number of stored cleans, also those beyond `limit`. Without the patrols. |
| `complete` | boolean | False while the first fill is unfinished: the robot's list of past cleans has not been seen yet (an empty list counts as seen only when core's clean summary was read and says the robot has never cleaned), or a clean of that fill is still to be read. Records given up on after repeated failures do not count. A new clean that is not read yet does not make it false. |
| `patrols` | object | The stored patrols, which the robot lists among its cleans (`raw_clean_type` 5, 6 or 10): their own `records`, at most `limit` summaries, the newest first, and their `total`. |

Each summary has `record_id` and the other
[attributes of the "Clean finished" event](entities.md#clean-finished-event-entity);
one the robot did not report is null. It also has `result`: `completed` or
`interrupted`, the event type of that entity (`interrupted` also when the record
does not say). Do not confuse it with the `complete` of the whole response, which
is about the first fill. `patrol` tells whether the record is of a patrol; the
entity fires nothing for one. These are the values of the first read of the record,
which the event keeps; a
[second read](entities.md#clean-finished-event-entity) can change them here.

```json
{
  "record_id": 1700000000,
  "begin": "2023-11-14T22:13:20+00:00",
  "end": "2023-11-14T22:23:20+00:00",
  "duration_s": 540,
  "area_m2": 12.3,
  "cleaned_area_m2": 20.0,
  "clean_times": 2,
  "start_type": "app",
  "clean_type": "all_zone",
  "finish_reason": "finished_cleaning",
  "error": 0,
  "raw_start_type": 2,
  "raw_clean_type": 1,
  "raw_finish_reason": 52,
  "result": "completed",
  "patrol": false
}
```

## `roborock_dashboard/subscribe_history`

```json
{"id": 4, "type": "roborock_dashboard/subscribe_history", "entity_id": "vacuum.my_vacuum", "limit": 20}
```

Returns an empty result, then sends an event message with the same payload as
`roborock_dashboard/history`, at once and whenever the cached cleans or
`complete` change. The arrival of a clean's timeline sends it too, though the
payload reads the same. A change of a cached record counts also when no field of
its summary differs: a client that shows a [record](#roborock_dashboardrecord) listed
in the message can read it again, with `"fetch": false` to have it answered from
the history alone. The subscription sends nothing to the robot. End it with
`unsubscribe_events`.

## `roborock_dashboard/subscribe_statistics`

```json
{"id": 5, "type": "roborock_dashboard/subscribe_statistics", "entity_id": "vacuum.my_vacuum"}
```

Returns an empty result, then sends an event message with the figures below, at once
and whenever the [rows of figures kept per clean](entities.md#clean-history) change.
They are worked out of those rows: nothing is asked of the robot. Nothing is sent when
only something else changes: the day turns, the vacuum goes to another map, the grid of
the current map changes, or a room or a map gets another name. That shows in the next
event, so a client that stays open subscribes again on a new day.
`unavailable` refuses the subscription when the figures cannot be worked out now. End it
with `unsubscribe_events`.

`null` means "not known" and is never 0. A day is one of Home Assistant's time zone, as
`2026-12-25`, a clean belongs to the day it began and never to one after `today`, and a
week starts on Monday. A patrol is no clean: only the two fields `patrols` count it.

| Field | Type | Meaning |
| --- | --- | --- |
| `readable` | bool | Whether the kept rows could be read. If not, there are no figures. |
| `today` | string | The day the figures are of. |
| `since` | string or null | The day of the oldest clean. `null` without any clean: then the lists are empty and the other figures but `patrols` are `null`. |
| `recent_days` | int | How many days, today included, the figures of the last days cover (30). |
| `weeks`, `months` | list | The newest periods up to the current one, oldest first and none left out: 8, or fewer when the one that holds `since` is newer. |
| `maps` | list | The maps Home Assistant knows, the current one first. |
| `obstacles` | object or null | `{cleans, unnamed, kinds}`: the most frequent kinds of obstacle of the last days, 5 at most, each `{kind, type, cleans}`: its code, its name as in the [photos](#roborock_dashboardphotos) and the number of cleans that met it. Codes of one name count together, under the lowest; those of a plain obstacle (`obstacle`) count as `unnamed`. `cleans` is how many cleans told their obstacles, `unnamed` how many of them met one of an unknown kind. `null` when fewer than 3 told them. |
| `errors` | object or null | `{cleans, unnamed, codes}`: the same for the errors, each `{code, cleans}`. A clean counts to `cleans` when its timeline is known or its record has an error, and its errors are those of both, each once. An error step without a code counts as `unnamed`. An empty `codes` means that there was no error only when `unnamed` is 0 too. |
| `patrols` | object or null | `{count, duration, since, partial}`: all the kept patrols, also those before the oldest clean: how many, their seconds (`null` when none told its time), the day of the oldest, and whether some did not tell their time, so that `duration` is a minimum. A patrol without a usable date is not counted. `null` without one that is. The vacuum's own count of its patrols is another number, which is not read. |
| `pace` | int or null | Seconds of cleaning per day over the last 56 days; a minimum when the duration of some cleans is not known. Over the days since the oldest clean when there are fewer. `null` when these are less than 28 days, with less than 5 cleans in the 56 days, when the last clean is 28 days ago or more, when more than half of these cleans have no known duration, or when it rounds to 0. |

A period:

| Field | Type | Meaning |
| --- | --- | --- |
| `start`, `end` | string | Its first and last day. |
| `cleans` | int | How many cleans began in it. |
| `interrupted` | int or null | How many of them did not complete. One whose end the vacuum did not tell is not among them. |
| `area` | float or null | The cleaned area in m². |
| `duration` | int or null | Seconds of cleaning. |
| `mop_washes`, `emptyings`, `avoided` | int or null | Mop washes, emptyings of the bin and avoided obstacles. |
| `patrols` | int | Patrols, counted from the day `since` on. |
| `partial` | list | Which of the six figures from `interrupted` to `avoided` some clean does not tell: the number is then a minimum. |

A map:

| Field | Type | Meaning |
| --- | --- | --- |
| `map`, `name`, `current` | int, string, bool | Its flag, its name and whether the vacuum is on it. |
| `untold` | int | How many cleans of the last days do not tell which rooms they cleaned; one whose map is not known counts on every map. |
| `untold_last`, `untold_last_day` | string or null | When the last such clean began, of all kept ones, and its day. Any room may have been cleaned then. |
| `zones` | object | `{times, last, last_day}`: the cleans of zones of the last days, and the last of all. They count for no room. |
| `rooms` | list | The rooms with a name, and on the current map those of its grid, by number. |

A room:

| Field | Type | Meaning |
| --- | --- | --- |
| `room`, `name` | int, string or null | Its number, and its name when it has one. |
| `since` | string or null | The first day that counts for it: that of the first clean that shows the room or cleaned it. `null` when that day is not known. |
| `restarted` | bool | Whether the count began anew, as the room was split or merged, its number is new on the map, or a room that still has a name is gone from it (then without a day). |
| `last`, `last_day` | string or null | When the last clean of the room began, and its day. `null`: none is known, which is "not cleaned since `since`" only when `since` is known and `untold_last` is `null`. |
| `times` | int | How often it was cleaned in the last days. |
| `seconds` | int or null | The median time of these cleans in the room, from 3 known times on. |
| `cells` | int or null | Its size in cells of the map (5 cm by 5 cm). |

A split or a merge is seen by the size of the rooms, which comes with the
[maps of past cleans](#the-map-of-a-past-clean). With "Keep maps of past cleans" turned
off after a split that only the current map shows, `since` of its rooms stays `null`.

## `roborock_dashboard/record`

```json
{"id": 4, "type": "roborock_dashboard/record", "entity_id": "vacuum.my_vacuum", "record_id": 1700000000}
```

`fetch` is optional, true if left out. With `"fetch": false` the command sends
nothing to the robot and answers from the history alone.

Returns one clean: the fields of its summary, its [timeline](#timeline-of-a-record),
plus the other fields of the robot's record, as it reported them (integers, or
null):

| Fields | Meaning |
| --- | --- |
| `complete` | 1 if the record marks the clean as complete. |
| `raw_start_type`, `raw_clean_type`, `raw_finish_reason` | The codes behind the three names, also for a code that reads `unknown`. In a summary too. |
| `area_ids` | A list of integers the record carries under this name, or null. |
| `dust_count_supported` | True if `dust_collection_status` is the number of dust emptyings on this vacuum; otherwise a value above 0 only means that the dust bin was emptied. Read from the vacuum's features when asked, without a request; not part of the stored record. |
| `avoid_count`, `wash_count`, `wash_time`, `clean_mop`, `dust_collection_status`, `map_flag`, `manual_replenish`, `dirty_replenish`, `is_replenish`, `has_omission`, `task_id`, `extra_time`, `sub_source` | Further values of the record, passed on without interpretation. |

### Timeline of a record

| Field | Type | Meaning |
| --- | --- | --- |
| `timeline_status` | string | What there is of the steps of this clean, see below. |
| `events` | list | The steps, in the order the robot sends them, each like an item of the [live payload](#live-payload); empty unless the status is `ready`. |
| `rooms` | object | Room names of the map the clean was made on (`map_flag`), keyed by room number as a string, from the maps core holds, with the names that map has now; empty if the record names no map, the map is unknown or has no names, or they cannot be read. The names of the current map are never used instead. |
| `map_entity` | string or null | The entity id of core's image entity of the map the clean was made on (`map_flag`), never that of the current map instead; null when it is unknown: the record names no map, core has no such map, or its image entity is not registered (a renamed map), disabled, not loaded or that of another map (see [troubleshooting](troubleshooting.md#log-messages-to-look-for)). The card does not show it in place of a missing [map of the clean](#the-map-of-a-past-clean). |
| `past_map` | object | The map of this clean as the robot drew it then, see [below](#the-map-of-a-past-clean). Read from what is kept, without a request to the robot, whatever `fetch` says. |

| `timeline_status` | Meaning |
| --- | --- |
| `ready` | The timeline was read. It may have no steps. |
| `pending` | Not read yet. Also while the robot's list of past cleans is empty or cannot be read. |
| `unavailable` | It will not be read, as the record is not kept in the history or the robot's list no longer holds it; or not soon, as reading it failed four times in a row: it is asked again 6 hours after the last failure, or when a client opens the record with `fetch`. |
| `unsupported` | The robot reports no [timelines of past cleans](entities.md#robot-support). |

The timeline of a past clean is not read while the dock still works. So that the
clean that just ended has its steps at once, a record without a stored timeline
gets the [live](#live-payload) ones while no clean is in progress and the live
timeline, held in memory, is that of this clean: it is `ready` with those
`events`, also when reading the timeline was given up. Nothing is stored; the
stored timeline replaces them once it is read, and before the last live read
they may lack the last steps of the dock. This holds until the next clean or a
restart of Home Assistant or the integration.

A stored timeline stays `ready`, whatever the robot lists or supports now. A
`pending` one is filled in by the [history](entities.md#clean-history) or by a
later request; its arrival sends a message to
[`subscribe_history`](#roborock_dashboardsubscribe_history), after which the
record can be read again. A failed attempt sends none, also the last one.

### What is read from the robot

A stored record that has its timeline, or will not get one, is answered from the
history, without a request to the robot, whatever the robot is doing. The record
of a new clean read while the dock was still working is
[read once more](entities.md#clean-history) later, so its values can change.

Otherwise, unless `fetch` is false, what is missing is read from the robot, if
the robot's list of past cleans holds the id, and the answer waits for that:

- a record that is not stored, with one request. It is then stored, unless it is
  older than the cleans the history keeps. If it is stored and the robot reports
  history timelines, its timeline is read right after;
- the timeline of a stored record, with all its pages.

A record is answered also if reading its timeline fails or is abandoned; the
status says what there is.

Nothing is requested while:

- a clean is running and its live timeline has not given the time it began yet,
  or always during a clean on a robot without the live timeline (see
  [Clean history](entities.md#clean-history));
- the record is that of the clean in progress (its id, the time a clean began,
  is not before the begin of the clean that runs now): it is read after the
  clean ended. Older records and their timelines are read also during a clean;
- reading after the last clean has not ended (see
  [When the timeline is read](entities.md#when-the-timeline-is-read)) and the
  live timeline has not yet reported the end of the task;
- for a timeline: reading after the last clean has not ended, also once the task
  ended;
- another request to this vacuum is in flight: a live timeline read, or a record
  or past timeline, whether asked by the history or by a client;
- the last update of the core Roborock integration failed;
- the record, or the timeline, failed before and its retry is not due (30
  minutes after the last failure; records and timelines are counted apart;
  one given up after four failed attempts in a row is asked here too, without
  the 6 hours after which the integration asks it again by itself);
- the integration is starting or stopping.

A stored record is then answered as it is. For one that is not stored, the
command answers `unavailable`, as it does with `"fetch": false`. It answers
`unavailable` too when the request for the record fails, which counts as one of
those attempts (except while the dock still works: such a record then stays
`unavailable` until that work is over), or is abandoned because the live timeline
is due and the request has run for more than 30 seconds (a live read due earlier
waits for it), or the integration stops. A clean that starts does not abandon it.
Requests are not queued, so ask again later.

### The map of a past clean

`past_map` has a `status`:

| `status` | Meaning | Other fields |
| --- | --- | --- |
| `ready` | The map is kept. | `url`, `obstacles` |
| `pending` | None is kept yet; the integration may still fetch it (in the background for the cleans the robot lists, or on [`record_map`](#roborock_dashboardrecord_map)). | none |
| `unavailable` | None is kept and none will be fetched now: the robot or the library cannot read it, the robot does not list the clean, reading it was given up or the maps of the vacuum were stopped in this run, the index of kept maps or the history is unreadable, the record is not in the history, the integration is stopping, or the option is off. | `reason`, only `saving off` (the option "Keep maps of past cleans" is off); left out for every other cause |

A map that is kept is shown whatever the option says, for as long as its record
is in the history. A card that gets `pending` may ask
[`record_map`](#roborock_dashboardrecord_map). `unavailable` is mostly final for
the run (given up, stopped, unsupported, the option off; the run is Home
Assistant's, so a reload of the integration keeps it), but it can be temporary:
an empty or unreadable list of the robot's cleans gives `unavailable` (the robot
does not list the clean), and a map left unstored because its record was read
again or left the history is asked again later. A card asks again after the next
push.

| Field | Type | Meaning |
| --- | --- | --- |
| `url` | string | A signed link to the PNG picture of the map, made like those of the [photos](#roborock_dashboardphotos). The map and its link are served only to a signed-in user, and only while the history holds the record. One connection gets the same link on every read until half of its life is over, so a picture the card shows is not loaded again. The picture itself never goes over the websocket. |
| `obstacles` | object or null | The obstacles on this map, as in the [live payload](#live-payload) (`width`, `height`, `items`), placed on the picture of `url`; null when they could not be placed (a rotated map), and for a patrol, on whose map the robot shows those of earlier cleans. |
| `photos` | array of integers | Only for a patrol that took photos: how many photos each place on its map has, for [`patrol_photos`](#roborock_dashboardpatrol_photos). Left out for any other map, for one kept by an older integration, and for a robot whose photos of patrols cannot be read. |

An item of `obstacles` has the fields of the [live payload](#live-payload) with
these differences: `id` is always null, since the card asks the robot for no
photo here, and `photo_url` is a signed link to the photo this integration saved
of that obstacle, or null when none is saved (the photo may have been deleted or
may not have been saved). `photo_uid` is our uid of the obstacle's photo, as in the
[photos](#roborock_dashboardphotos) payload. It is set whenever a uid is stored
for the pin, whether or not the photo is saved, and is null only when none is
stored (an older integration leaves it out); `photo_url` is null unless the photo
is saved. The card decides "saved" live from the photos list, so a photo saved
after the record was read is found. "Saved" means listed in the photo store. A photo file removed from disk by hand is noticed only when the
store loads again (at a restart or a reload of the integration, as any change
of the options), so until then it still counts as saved. A starred photo whose file is
missing stays in the store's index (an unstarred one is dropped), but it is left
out of the [photos](#roborock_dashboardphotos) list and its `photo_url` here is
null. No id
of the robot is in the payload. There is no floor
field: the map is that of the clean.

## `roborock_dashboard/record_map`

```json
{"id": 5, "type": "roborock_dashboard/record_map", "entity_id": "vacuum.my_vacuum", "record_id": 1700000000}
```

`fetch` is optional, true if left out; the card sends the command for a clean the user
opened, once, and on each tap on the button that asks for its map again, and leaves it out (a record it reads again is read with
`record`, which asks nothing). The result is the [`past_map`](#the-map-of-a-past-clean) of the
clean, so with `status` `ready`, `pending` or `unavailable`:

```json
{"status": "ready", "url": "/api/roborock_dashboard/past_map/0123456789abcdef/1700000000?authSig=example", "obstacles": null}
```

A map that is kept is answered at once. With `"fetch": false` nothing is sent to
the robot and the answer is the current status of the map: the checks of what
follows come first (option off, no past maps, maps stopped, given up:
all `unavailable`), and `pending` is only for a map that is missing but could be
fetched. Otherwise the robot is
asked for the map of this one clean (the read-only `get_clean_record_map`, for
the begin of the clean), the answer waits for it and the map is kept, when:

- for a record of a patrol: the vacuum is not on patrol now, and the record is read for
  good (else `busy`);
- the option "Keep maps of past cleans" is on, the robot and the library can
  read past maps, the history is readable, the robot lists the clean, and
  reading its map was not given up or stopped in this run (otherwise the status
  is `unavailable`);
- the clean is read for good, or its record waits for a second read after the
  dock work and the clean has ended: no clean is in progress and the live
  timeline holds its steps with the end of its task and no cleaning after it.
  The map is then asked also while the dock still works, and kept if it comes;
- no photo or past map request of any vacuum is in flight, and no live timeline
  read, record or past timeline of this vacuum;
- the last update of the core Roborock integration did not fail, and the
  conditions of a [record asked on demand](#what-is-read-from-the-robot) hold
  (a clean whose begin is not known yet, the record of the clean in progress and
  the dock work until the task has ended stop it, as for a record);
- the vacuum's photo and map requests are not paused after the robot left
  several unanswered, or this request is the one probe of the pause's step
  ([Obstacle photos](photos.md#when-the-robot-does-not-answer)). A paused map is
  still `pending`, as it may come later.

A map asked before the record's second read that does not come (the robot
answers with no map or not at all, the request fails, or the map cannot be kept)
is answered `busy` with `no map before the record's second read`: nothing is
given up, no timeout is counted, and the integration asks again by itself once
the clean is read for good. An error or empty answer still counts as an answer
of the robot: it breaks the row of unanswered requests and ends a pause. Two
cases differ: a request abandoned by a live read or a stop is `busy` with
`the request was abandoned`, and a robot that does not know the command stops
the vacuum's maps, with the status `unavailable`.

Requests are not queued, and a request in flight is never abandoned for this
one, so ask again later. A request for the same clean that is already in flight
is waited for.

| Code | When |
| --- | --- |
| `busy` | A request is in the way, see above, the request was abandoned, or it got no answer: the robot did not answer in time, or the request failed in Home Assistant or the library. The integration asks again by itself (its background maps); a client may send `record_map` again later. |
| `not_found` | The history does not hold this `record_id` ("Record not found"). |
| `unavailable` | The vacuum is not loaded or `entity_id` matches none ("Vacuum not found"). A map that will not come is not an error: it is the status `unavailable`. |

The message of a `busy` error is `No map of this clean now: <reason>`, with a
reason of the [`Past map`](troubleshooting.md#log-messages-to-look-for) log
lines.

## `roborock_dashboard/record_drawing`

```json
{"id": 30, "type": "roborock_dashboard/record_drawing", "entity_id": "vacuum.my_vacuum", "record_id": 1700000000}
```

The kept map of a past clean or patrol for a client that draws it itself, beside the picture of
[`record_map`](#roborock_dashboardrecord_map). Read-only, for every signed-in user, out of the files of Home
Assistant: the robot is never asked. It exists for a record whose `past_map` is `ready` and whose map was kept by
version 0.22.0 or later. A drawing never changes, so a client asks for it once; `no_data` may still turn into one.

The answer is that of [`map_drawing`](#roborock_dashboardmap_drawing), but for these:

| Field | Here |
| --- | --- |
| `map`, `map_rooms_version` | null: nothing on this map can be sent to the robot. |
| `held` | false. |
| `robot` | Where the robot was as the map was read, mostly its dock. |
| `route` | The whole way of the clean or patrol. |
| `pins` | Those of the kept map, with the keys of `obstacles`; empty for a patrol. |
| `task_rooms` | The rooms of a clean of rooms, else null. |
| `task_zones` | The zones of a clean of zones, else null. |
| `target` | null. |
| `dirty` | Null for a patrol. |

Without a drawing the answer is `{"code": "none", "reason": "no_data"}`, and the client shows the picture:

| `reason` | When |
| --- | --- |
| `no_data` | No picture is kept, or no file with the whole plan: the map is from before 0.22.0, or its layers were not kept. |
| `rotated` | The map was rotated in the Roborock app. |
| `unreadable` | The file holds no usable grid, or reading it failed. |

| Error | When |
| --- | --- |
| `not_found` ("Record not found") | The history does not hold this record. |
| `unavailable` | The vacuum is not loaded or `entity_id` matches none ("Vacuum not found"). |

## `roborock_dashboard/photos`

```json
{"id": 5, "type": "roborock_dashboard/photos", "entity_id": "vacuum.my_vacuum"}
```

Returns the saved [obstacle photos](photos.md) of the vacuum. This command,
`subscribe_photos`, `photo_update` and `photo_delete` send nothing to the robot;
only [`obstacle_photo`](#roborock_dashboardobstacle_photo) may.

| Field | Type | Meaning |
| --- | --- | --- |
| `supported` | boolean | Whether the vacuum supports obstacle photos, and the installed Roborock library can ask for them. |
| `saving` | boolean | Whether the option "Save obstacle photos" is on. |
| `capture_off` | boolean | Whether the robot takes no obstacle photos, the setting `obstacle_photos` of [`camera`](#settings-of-the-vacuum-and-the-dock). It is read from the status that core's Roborock integration already has (bit 10 of its camera status), with each of its updates, also with saving off, and at a change of a [`camera` setting](#set_device_setting) from what the robot told then; with no such status the robot is asked, only with saving on. False until it is known. A question that fails leaves the last answer. |
| `readable` | boolean | False if the list of saved photos cannot be used; `photos` is then empty. |
| `keep_days` | integer | The option "Keep photos for": unstarred photos older than this many days are deleted. |
| `max_unstarred` | integer | The most unstarred photos kept (500); the oldest go first. |
| `photos` | list | The saved photos that have their file, newest first. |

Each item of `photos`:

| Field | Type | Meaning |
| --- | --- | --- |
| `uid` | string | The photo's id in this integration: 20 hexadecimal digits, a hash. |
| `type` | string | The kind of obstacle, for example `pet` or `plastic_bag`; `obstacle` without a code, `unknown` for a code this version does not know. |
| `code` | integer or null | The obstacle type code of the robot's map. |
| `seen` | integer | When Home Assistant first saved the photo (Unix time). |
| `accuracy` | integer or null | How sure the robot was, in percent. |
| `starred` | boolean | Whether the photo is starred. |
| `url` | string | A signed path to the picture. |

```json
{
  "uid": "00000000000000000001",
  "type": "pet",
  "code": 49,
  "seen": 1800003600,
  "accuracy": 86,
  "starred": false,
  "url": "/api/roborock_dashboard/photo/0123456789abcdef/00000000000000000001?authSig=example"
}
```

The `url` is signed for the login that asked and works for 24 hours, at most
until Home Assistant restarts. After that, or without a valid signature or token,
the picture is answered with 404, which is not counted as a failed login. Each
`photos` command signs new links.

## `roborock_dashboard/subscribe_photos`

```json
{"id": 6, "type": "roborock_dashboard/subscribe_photos", "entity_id": "vacuum.my_vacuum"}
```

Returns an empty result, then sends an event message with the same payload as
`roborock_dashboard/photos`, at once and whenever the saved photos change: one is
saved, expires, is starred, unstarred or deleted, or a load of the list finds it
changed; and when `capture_off` changes, or a photo request of this vacuum
finds that the library cannot ask for photos (`supported`). Within a subscription a photo keeps its link for 12 hours after it was
signed, so that a message does not make a client load every picture again; a
message sent later carries a new one. No message is sent only because a link gets
old: subscribe again for new links. End it with `unsubscribe_events`.

## `roborock_dashboard/photo_update`

```json
{"id": 7, "type": "roborock_dashboard/photo_update", "entity_id": "vacuum.my_vacuum", "uid": "00000000000000000001", "starred": true}
```

Stars (`"starred": true`) or unstars a photo. The result is null. Setting the
value a photo already has succeeds and changes nothing. An unstarred photo that
is [due](photos.md#favorites-and-delete) is deleted with the next deletion of old
photos. So to unstar such a photo is to delete it: a user who may not
(`can_delete_photos`) is refused with `admins_only`. The integration judges that by
its own clock and rule as the change is made.

## `roborock_dashboard/photo_delete`

```json
{"id": 8, "type": "roborock_dashboard/photo_delete", "entity_id": "vacuum.my_vacuum", "uid": "00000000000000000001"}
```

Deletes a photo for good; it is not saved again while it is among the last 2000
deleted photos of the vacuum. The result is null. A user who may not delete photos
(`can_delete_photos`) is refused with `admins_only`, by the rights at the moment the
request arrives and before anything else is looked at.

## `roborock_dashboard/obstacle_photo`

```json
{"id": 9, "type": "roborock_dashboard/obstacle_photo", "entity_id": "vacuum.my_vacuum", "uid": "00000000000000000001"}
```

For a user who selected an obstacle on the map. `uid` is the `id` of an item of
[`obstacles`](#live-payload) (the field is not called `id`, which is the number
of the websocket message). The result is a link to the picture:

```json
{"url": "/api/roborock_dashboard/photo/0123456789abcdef/00000000000000000001?authSig=example"}
```

A saved photo, or one still held in memory, is answered at once, without a
request. Otherwise the obstacle has to be on the current map, and the robot is
asked for that one photo; the answer waits for it. It is asked also with "Save
obstacle photos" off and while the vacuum cleans. With saving on the photo is
saved; otherwise (or if it was deleted before or cannot be written) it is served
from memory for 60 seconds, at most 4 for each vacuum, and written to no file.
After that it is dropped from memory the next time memory is used for an
unsaved photo (this command or a picture request for one without a saved file,
or another picture put there), or at a reload; not by a timer.
The link is signed like those of the [photos](#roborock_dashboardphotos), but
one to a picture in memory works only as long as it is served, 60 seconds, so
load it at once.
The picture itself never goes over the websocket.

Requests are not queued. The command answers `busy` while a live timeline read,
a record or timeline asked on demand or another photo request of this vacuum is
in flight, while a due live read waits for a request of the history in flight,
or while a photo request of another vacuum is in flight or has the next turn. A
request for the same photo that is already in flight is waited for. Any other
background request of the history is abandoned for it; the one a live read waits
for is not. A due live read waits until the robot answered the request itself (not
for the picture to be saved), which is abandoned (its answer is `busy`) only for
a forced read or a record or timeline asked on demand.

| Code | When |
| --- | --- |
| `not_found` | No obstacle of the current map has a photo with this `uid`. |
| `busy` | Another request is in the way, see above; the request got no answer (the robot did not answer in time, or it failed in Home Assistant or the library: with "Save obstacle photos" on the integration asks again by itself, otherwise ask again); or the vacuum's photo and map requests are paused and this step's one probe went. |
| `no_photo` | The robot gave no picture or answered with an error (one of 3 tries: a later request may still get it), it has none of this photo, or this photo failed 3 times and is not asked again in this run. |
| `unavailable` | It cannot be asked now: the vacuum is not loaded or `entity_id` matches none ("Vacuum not found"), the last update of the core Roborock integration failed, the robot or the library has no obstacle photos, the map cannot be read, or the integration is stopping. |

The message of an error is `No photo of this obstacle now: <reason>`, with a
reason of the [`Obstacle photo tap`](troubleshooting.md#log-messages-to-look-for)
log lines.

## `roborock_dashboard/patrol_photos`

```json
{"id": 10, "type": "roborock_dashboard/patrol_photos", "entity_id": "vacuum.my_vacuum", "record": 1700090000, "point": 0}
```

For a user who asked for the photos of a recorded patrol. `record` is its `record_id`, `point`
the position of a place in `photos` of its [map](#roborock_dashboardrecord). The result has the links to
the photos taken at that place:

```json
{"urls": ["/api/roborock_dashboard/photo/0123456789abcdef/00000000000000000001?authSig=example"]}
```

The robot is asked once for each command, for that one place, and never by itself. Photos still in
memory are answered at once. They are written to no file: Home Assistant serves them from memory for 10
minutes, only those of the patrol asked last (at most 100 photos or 8 MB; those that came first go first), until a reload.
So a link works only that long. After that the command asks the robot again.

A client that asks for one place after another should stop after two in a row of `no_photo` or `not_sent`, as the
card does. On a real robot one small photo of one search for pets was tried, everything else on a
simulated one.

What can be in the way is that of [`obstacle_photo`](#roborock_dashboardobstacle_photo), and nothing is
queued.

| Code | When |
| --- | --- |
| `not_found` | The record is not in the history or no patrol, no map of it is kept, or its map has no such place. |
| `busy` | Another request is in the way; the robot did not answer in time, or the request failed in Home Assistant or the library; or the vacuum's photo and map requests are paused and this step's one probe went. |
| `no_photo` | The robot answered with an error (whichever), or with no picture that can be read. Mostly it no longer has the photos, but a robot that does not know the command answers so too. |
| `not_sent` | The robot confirmed the request, but the photos did not come, or not whole, in time. It does not say that they are gone: another request may get them. |
| `unavailable` | It cannot be asked now: the vacuum is not loaded or `entity_id` matches none ("Vacuum not found"), the last update of the core Roborock integration failed, the robot or the library has no photos of patrols, the robot gave no key for them, or the integration is stopping. |

The message of an error is `No photos of this patrol now: <reason>`, with a reason of the
[`Patrol photos`](troubleshooting.md#log-messages-to-look-for) log lines.

## `roborock_dashboard/control`

```json
{"id": 10, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "rooms", "map": 0, "map_rooms_version": "208732d03d5584ab", "segments": [17, 16], "repeat": 1}
```

A user's control of the vacuum: settings, also of the vacuum itself and the dock, passes, rooms, zones, the whole home,
the reset of a part's counter, the order and the settings of the rooms, two jobs of the dock, turning a schedule on or off, deleting or saving it, and the
actions during a clean. Core's own start, pause,
resume (but for a clean that stayed on the dock: [`back_to_clean`](#back_to_clean)), the way to the dock, the station's actions, Find the vacuum and the
app's routines are not here: the card calls the core Roborock integration's own
services and buttons for them. The integration
checks each control itself against its allowlist, as any signed-in client can
send one, and sends only the robot commands of the allowlist's row. The
allowlist holds `set_setting`, `set_device_setting`, `rooms`, `zones`, `reset_part`,
`order`, `set_room_settings`, `reset_room_settings`, `custom_rooms`, `custom_zones`, `whole_home`, `skip`, `add_area`, `back_to_clean`,
`clean_tray`, `drain_tank`, `switch_schedule`, `delete_schedule` and `save_schedule`.

| `action` | Its other fields |
| --- | --- |
| `set_setting` | `setting`: `mode`, `fan`, `water`, `route` or `passes`; `option`: a text of 1 to 64 characters; `last`: optional, for `mode` only, the suction, water and route that the card kept from the last time the user chose them (`{"fan": 103, "water": 230, "route": 304}`, each optional: suction 101 to 110, water 200 to 250, route 300 to 306). |
| `set_device_setting` | `group`: `dock`, `carpet`, `floor`, `robot` or `camera`; `setting`: the `key` of a row of that group of the [settings](#settings-of-the-vacuum-and-the-dock); `option`: a text of 1 to 64 characters; `time`: only with `dry_status` `2`, `off_peak` `1` and `dnd` `1`, and required there: a time of day from `00:00` to `23:59` (`07:05`), for the last two a period (`22:00-07:00`). |
| `rooms` | `map`: the map flag, an integer from 0 to 62 (63 is the robot's "no map"); `map_rooms_version`: the `version` of the [`map_rooms`](#roborock_dashboardmap_rooms) the rooms were chosen on, 16 lowercase hexadecimal digits; `segments`: 1 to 32 room ids, each from 1 to 32, each once, as chosen (tap order, as the app sends them); `repeat`: the passes, 1 to 3. |
| `zones` | `map` and `map_rooms_version`: as for `rooms` (the grid and frame the zones were drawn on); `zones`: 1 to 5 zones, each `[x1, y1, x2, y2]` as fractions from 0 to 1 of the map's picture; `repeat`: as for `rooms`. |
| `reset_part` | `part`: `filter`, `main_brush`, `side_brush`, `sensor`, `strainer` or `dock_brush`. |
| `order` | `map` and `map_rooms_version`: as for `rooms`; `segments`: 0 to 16 room ids, each from 1 to 32, each once, in their order; none clears the order. |
| `set_room_settings` | `map` and `map_rooms_version`: as for `rooms`; `settings_version`: the `version` of [`room_settings`](#roborock_dashboardroom_settings), 16 lowercase hexadecimal digits; `rooms`: 1 to 32 objects, each with `id` (1 to 32), `mode` (a string of 1 to 64 characters), `fan`, `water`, `route` (or null) and `passes`, integers. |
| `reset_room_settings` | `map` and `map_rooms_version`: as for `rooms`; `settings_version`: as for `set_room_settings`. |
| `custom_rooms` | `map` and `map_rooms_version`: as for `rooms`; `settings_version`: as for `set_room_settings`; `segments`: as for `rooms`, in the order to send them. |
| `custom_zones` | `map`, `map_rooms_version` and `zones`: as for `zones`; `settings`: one object for all the zones, with `mode`, `fan`, `water`, `route` and `passes` as for a room of `set_room_settings`. |
| `whole_home` | None. |
| `skip` | `place`: the place the user saw the robot at, the `room_id` of the [live payload](#live-payload), an integer from 1 to 255. |
| `add_area` | `map`: as for `rooms`; `area`: `[x1, y1, x2, y2]` in the robot's millimetres, integers and multiples of 50, `x1` below `x2` and `y1` below `y2`. |
| `back_to_clean` | None. |
| `clean_tray`, `drain_tank` | None. |
| `switch_schedule` | `schedule`: the `id` of a [schedule](#schedules-of-the-vacuum), a string of 1 to 64 characters; `on`: true or false; `version`: the `version` of the schedule as shown, 16 lowercase hexadecimal digits or empty; required also to turn it off, where it is not looked at. |
| `delete_schedule` | `schedule`: as for `switch_schedule`. |
| `save_schedule` | `schedule`: as for `switch_schedule`, for a new one an id of 13 digits, the time in milliseconds; `version`: the `version` of the schedule as shown, 16 lowercase hexadecimal digits, or null for a new one; `time`: a time of day from `00:00` to `23:59`; either `days`: 1 to 7 days of the week, 0 (Sunday) to 6, or `date`: the one date (`2026-12-08`) of a schedule that runs once, never both; `place`: `{"kind": "whole_home"}`, or `{"kind": "rooms"}` with `map` and `map_rooms_version` as for `rooms` and `segments`, 1 to 32 room ids from 1 to 32; `values`: one object with `mode`, `fan`, `water`, `route` and `passes` as for a room of `set_room_settings`. |

A field of another action, or one out of these bounds, is `invalid_format`.
The schema does not judge a zone's geometry: the order of its corners, its size
and whether it lies inside the map are left to the allowlist's rows of `zones` and
`custom_zones`.

### `set_setting`

```json
{"id": 11, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "set_setting", "setting": "mode", "option": "vac_and_mop", "last": {"fan": 103, "water": 230, "route": 304}}
```

The settings go as the Roborock app sends them (compared with the app plugin).
`option` is a code of `options` of the setting in the [live
payload](#cleaning-settings) (`"103"`), the passes (`"2"`), or for `mode` one
of `modes` (`"vacuum"`).

| `setting` | What the robot gets |
| --- | --- |
| `fan` | `set_custom_mode` with the code. |
| `water` | `set_water_box_custom_mode` with the code. |
| `route` | `set_mop_mode` with the code. |
| `passes` | `set_clean_repeat_times` with the passes; only on a robot that keeps them. |
| `mode` | The mode's suction, water and route at once: SmartPlan's and custom's own codes; for the others the `last` values, else the current ones, where the mode offers them, else its defaults (balanced, the middle water, standard); on a robot with the water slider an older water level is carried as its step (225, 235, 245, 250) and the custom water flow is kept where the model has it. A robot with the shake mop gets `set_clean_motor_mode` with all three, one with the newer motor command `set_clean_motor_mode` with suction and water and then `set_mop_mode`, any other `set_custom_mode`, `set_water_box_custom_mode` and `set_mop_mode`. Entering or leaving vac then mop sends only `app_set_clean_sequence_type`, with the sequence, the three values and, into vac then mop, one pass. |

A control on a robot with vac then mop first reads its cleaning sequence (one
`get_status`, read-only) unless it was read in the last 10 seconds; when that
read gets no answer the control is `unavailable` and sends nothing. The
integration asks that `get_status` at most once per vacuum in 10 seconds,
answered or not: a control that needs it sooner after a read that brought none
is `busy`. The mode and the values a control goes by are those of the newest
source: that answer until core's next successful update or a control's send, else core's
status. The `cleaning` of the live payload shows the values of the newest of
three: that answer, core's last successful update, and the values a control
just set. It has no 10 seconds limit. Once a control's commands went through
(also the ones of a `partial` answer), `cleaning` shows the values they set at
once, in one push with the sequence. Each of them stays until our next answer,
until core shows a new value of that setting, or at the latest until core's
second update after the send: normally its read-back, or core's next poll (30 s
to 1 min) when no push came before the read-back. The first update, a push
that changed only another setting, keeps it. A setting whose new value core
showed after its command went (also a single setting, before the command's
answer) shows core's value. If the second update comes before
a delayed read-back, a value the robot did take can show core's old one until
that read-back arrives. `read_cleaning` answers the same
`cleaning` that the push carries. A robot with the water slider pushes an old water level (201-203,
208) after a change of any setting, in every mode with water, which core
keeps until its next status read: `cleaning` then keeps the water shown before
(no water row and no mode if none was seen, or if it was off: the level says
the water is on now), and a mode button first reads
the robot's status (as for the sequence, within the same 10 seconds limit).
This goes when Home Assistant ships python-roborock 7.29.1, which drops such a
push. The vac then mop button answers `ok` and sends
nothing, with no read-back, when that answer (not core's status) shows the
robot in vac then mop already, as the app does; every other mode button always
sends, also for the mode the robot seems to be in. The commands
of one control go one after the other, each only after the robot answered the
one before.

It is `refused` with these reasons, and sends nothing:

| `reason` | When |
| --- | --- |
| `robot_busy` | The robot updates, builds a map, is in error, offline, shutting down, locked, on patrol, driven by hand or by remote, going to a spot, in a voice call, stopping the air drying, in its egg state, dancing, tidying up, having its arm steered or drawn in, or being located, its state is unknown (also one the library does not know), core or the robot's answer has no suction of it, or its cleaning sequence cannot be told. |
| `not_offered` | The option is not one of those the current mode offers, the mode is not offered, the setting is not changed in this mode (all in SmartPlan and custom, more than one pass in vac then mop), or the robot does not keep the passes. |

A setting may change during a clean, a pause and the station's work, as in the
app.

### `set_device_setting`

```json
{"id": 21, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "set_device_setting", "group": "dock", "setting": "dry_status", "option": "2", "time": "07:05"}
```

Changes one setting of the vacuum or the dock as the Roborock app does (compared with
the app plugin; the carpets, the floors and the rows of `robot` and `camera` were tried on the simulated vacuum only). `option` is one of the `options` of the row in the [live
payload](#settings-of-the-vacuum-and-the-dock).

| `setting` | What the robot gets |
| --- | --- |
| `smart_wash` | `set_smart_wash_params`: `{"smart_wash": 0, "wash_interval": <option>}`, or for `room` `{"smart_wash": 1, "wash_interval": <the interval the robot has, 1200 when it is not known>}`; for 60 seconds after such a change that was not answered, the interval sent then. |
| `wash_towel_mode` | `set_wash_towel_mode` with `{"wash_mode": <option>}`. |
| `wash_water_temperature` | `set_wash_water_temperature` with `{"values": <option>}`. |
| `cleaning_fluid` | `set_auto_delivery_cleaning_fluid` with `{"status": <option>}`. |
| `dust_collection_switch` | `set_dust_collection_switch_status` with `{"status": <option>}`. |
| `dust_collection_mode` | `set_dust_collection_mode` with `{"mode": <option>}`. |
| `carpet_mode` | `set_carpet_clean_mode` with `{"carpet_clean_mode": <code>}` (`vacuum` 3 or 1 by the region and the model, `mop` 2, `avoid` 0), then, on a robot that can cross carpets, `app_set_cross_carpet_cleaning_status` with `{"status": 0}`; for `cross` only the latter, with `{"status": 1}`. |
| `carpet_first` | `app_set_priority_carpet_cleaning_status` with `{"status": <option>}`. |
| `carpet_boost` | `set_carpet_mode` with `[{"enable": <option>}]`. |
| `carpet_deep_clean` | `app_set_carpet_deep_clean_status` with `{"status": <option>}`. |
| `carpet_side_brush`, `carpet_wires` | `app_set_robot_setting` with `{"name": "disable_sidebrush_lift_status", "status": <option>}`, or the name `nearbycarpet_detecting_wire_status`. |
| `clean_direction`, `remove_mop` | `app_set_robot_setting` with `{"name": "clean_direction_status", "status": <option>}`, or the name `enable_remove_mop_status`. |
| `side_brush_reach` | `set_right_brush_stretch_status` with `{"status": <option>}`. |
| `mop_reach` | `set_stretch_tag_status` with `{"status": <option>}`. |
| `gap_clean` | `set_gap_deep_clean_status` with `{"status": <option>}`. |
| `mop_again` | `app_set_dirty_replenish_clean_status` with `{"status": <option>}`. |
| `heavy_dirt` | `set_dirty_object_detect_status` with `{"status": <option>}`. |
| `pet_things` | `set_pet_supplies_deep_clean_status` with `{"status": <option>}`. |
| `collision` | `set_collision_avoid_status` with `{"status": <option>}`. |
| `volume` | `change_sound_volume` with `[<option>]`. |
| `voice_assistant` | `set_voice_service_switch` with `{"data": 0}`; `1` is refused (`app_only`). On some vacuums the app also turns off the continued conversation of the assistant; the integration does not. |
| `assistant_light` | `set_ap_mic_led_status` with `{"status": <option>}`. |
| `child_lock` | `set_child_lock_status` with `{"lock_status": <option>}`. |
| `button_light` | `set_led_status` with `[<option>]`. |
| `status_light` | `set_flow_led_status` with `{"status": <option>}`. |
| `off_peak` | `set_valley_electricity_timer` with `[<hour>, <minute>, <hour>, <minute>]` of `time`; for `0` `close_valley_electricity_timer` with `[]`. |
| `offline_map` | `set_offline_map_status` with `{"status": <option>}`. |
| `dnd` | `set_dnd_timer` with the four numbers of `time`; for `0` `close_dnd_timer` with `[]`. |
| `dnd_vol`, `dnd_led`, `dnd_dust`, `dnd_dry`, `dnd_resume` | `set_dnd_timer_actions` with all of them that the robot has, `{"resume": 1, "vol": 1, "led": 0, "dust": 1, "dry": 0}`: one from the request, the others as the robot has them. |
| `dry_status`, `dry_time` | `app_set_dryer_setting` with `{"on": {"dry_time": <seconds>}, "status": <0, 1 or 2>, "cron": "5 7 * * *"}`: one half from the request, the other as the robot has it; `cron` only if the robot has a schedule or `time` sets one. |
| The rows of `camera` | `set_camera_status` with `[<number>]`, the robot's options of the camera as one number: the bits of the row changed, the others as the robot has them. Turned off, `obstacle_recognition` takes both photo options with it, `pet_care` and `obstacle_photos` take `pet_photos`; turning on changes nothing else. |

Before each change of the drying the integration reads it from the robot (one
`app_get_dryer_setting`, read-only), and judges the option by that answer. Without a
complete one the control is `unavailable` and sends nothing. A stored schedule that
is not one time a day goes back as it was read and is never overwritten or switched
on.

A `dnd_` row is changed the same way: the integration reads do not disturb first (one
`get_dnd_timer`), and builds the command from that answer alone. When do not disturb was
turned off meanwhile, or the robot does not tell one of them, the change is `not_offered`
and nothing goes.

`time` is a period with `off_peak` `1` and `dnd` `1`, and is always needed there: the
command sets both ends and turns the setting on.

Before each change of a `camera` row the integration reads the options twice: with the
robot's status (one `get_prop` with `get_status`) and with one `get_camera_status`. When
an answer is missing, or the two differ, as one is old then, the control is `unavailable` and
sends nothing. When by both nothing in the options would change it is `ok`, also during a clean or
with another reason against a change, and nothing is sent either. What refuses before
the reads, by what core reports, still does.
The number goes once; 2 seconds later one more `get_camera_status` decides: `ok` with the
option as asked, whatever the robot answered to the change, else `timeout`; without that
answer the one to the change counts. Another option that was changed elsewhere meanwhile is
left as it is. When the local connection fails or the robot answers with an error, the same
number goes once more over the cloud, and would undo such a change.
Live video and the consents of the app are never changed.

A clean holds back every `carpet` row, of `floor` `gap_clean`, `mop_again`,
`heavy_dirt` and `pet_things`, and every `camera` row but `fill_light`. The other rows, those of `dock` and `robot` too, change also while a
clean runs, and but for `fill_light` the robot's status is not read before. Turning `obstacle_photos` or
`pet_photos` off goes by the robot's own answers alone, not by what core reports.

Before each change of a row that a clean holds back and nothing known already refuses, the
integration reads the robot's own status (one `get_prop` with `get_status`,
read-only). Without an answer the control is `unavailable` and sends nothing; one that
tells of a clean (a cleaning state, an open clean, or an `in_fresh_state` other than 1),
or does not tell whether one is open, refuses the change. A clean that
starts after that answer is not seen. The two commands of `carpet_mode` go one right
after the other; when only the first went through the answer is `partial`.

It is `refused`, and sends nothing, with one of these reasons:

| `reason` | When |
| --- | --- |
| `admins_only` | The user is no administrator, and the [option](entities.md#options) "Who can change the settings of the vacuum", or for `camera` "Who can change the settings of the camera", lets only administrators change them. It is judged first, as the request arrives: nothing is read, and it waits for nothing. |
| `robot_busy` | The robot's state is not known, it updates, or it is offline. A clean, a pause, an error and the dock's work do not hold a change back, except a clean and its pause that of the rows above (`task_running`). |
| `task_running` | A row that a clean holds back (above) while a clean runs or is paused, also right after a start by the integration, by what core reports (a cleaning state, an open clean or an `in_fresh_state` other than 1) or by the robot's own answer. Not for an option of `camera` that the robot's answers show as asked already (`ok`). |
| `map_not_saved` | A `carpet` row while the robot saves no map. |
| `app_only` | `voice_assistant` `1`, whatever its value, before any read: the app asks there for a consent to collect voice data, which the integration never gives. Of `camera` see [its rows](#settings-of-the-vacuum-and-the-dock). |
| `camera_busy`, `pet_care_off`, `photos_off` | Only rows of `camera`, see [there](#settings-of-the-vacuum-and-the-dock). |
| `recognition_off` | `collision` while the robot does not recognize obstacles, by the camera status that core has from its last poll, or that the robot told at a change of the camera since. A robot that does not tell it is not refused. Also `1` of `pet_care`, `obstacle_photos` and `pet_photos` while the recognition is off. |
| `not_offered` | The robot does not have the row, or the option is not one it offers now; `time` is missing with `dry_status` `2`, `off_peak` `1` or `dnd` `1`, or given with anything else; it has the other form (a period for a time of day); or the period is one the robot does not take (equal ends, for `off_peak` less than 6 hours). |

After `ok` the live payload shows the value that was sent. One that core has stays
until core shows a new value, or until core's first update after 30 seconds (of
`camera` its first successful one after 2 minutes). The
ones that core does not have (`wash_water_temperature`, `cleaning_fluid`, the
drying, the rows of `carpet`, those of `floor` but `collision`, and of `robot` the voice
assistant and its light, the lights of the buttons, the offline map and do not disturb) are read back by the integration once, also after
`timeout`, `failed` and `partial`, and
core is not asked; after `carpet_mode` the side brush and the wires are read back too,
as they may change with it. After `partial` the row keeps the value it had until then. After a `smart_wash` that got no answer its interval is not shown,
but is sent along with the next `room` for up to 60 seconds, unless core shows a new
one before.

### `rooms`

```json
{"id": 12, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "rooms", "map": 0, "map_rooms_version": "208732d03d5584ab", "segments": [17, 16], "repeat": 2}
```

A clean of the chosen rooms of the current map, started as the Roborock app's
home screen starts one (compared with the app plugin). `map` is the `map` of
[`map_rooms`](#roborock_dashboardmap_rooms), `map_rooms_version` its
`version`, `segments` room ids of its `labels` as chosen (tap order, as the
app sends them: the order of the taps does not count, as in the Roborock app,
which sends the same command), `repeat` the passes.

| Robot | What it gets |
| --- | --- |
| With the room clean that takes passes (robot feature 114) | `app_segment_clean` with one entry: the room ids as given, the passes, `clean_mop` 0 and `clean_order_mode` 0. |
| Without it | `app_segment_clean` with the bare list of ids; the robot takes no passes with it, so `repeat` is 1. |

`repeat` is what the app sends: 1 or 2 on a robot that keeps its passes as a
setting (`passes_stored` of the live `cleaning`), 1 to 3 on another, and 1 in
vac then mop when the integration knows the robot is in it (its cleaning
sequence was read in the last 10 seconds; nothing is read for a room clean).
Nothing is read from the robot first. The passes are the clean's: the passes
setting of the live `cleaning` does not change with them. Rooms chosen on an
older grid of the same map (its rooms divided or merged in the app since) are
not sent: `map_rooms_version` must be the version of the grid the integration
holds now. It is
`refused` with these reasons, and sends nothing:

| `reason` | When |
| --- | --- |
| `robot_busy` | The robot is neither idle nor on its dock charging or charged (also off its dock with the charger disconnected): it cleans, is paused, returns, docks, empties the bin, washes the mop or goes to wash it, updates, builds a map, is in error, or its state is unknown; or a clean is still open (also on the dock in the middle of one), a clean started by this command (rooms, zones or the whole home) went through less than 120 s ago and neither core nor the robot's state shows it yet (the robot may prepare on its dock), a job of the dock was started by [`clean_tray`](#clean_tray) or [`drain_tank`](#drain_tank) less than 60 s ago and core does not show it yet, the robot is being located, or core or the robot's answer has no suction of it. |
| `map_changed` | `map` is not the robot's current map, or the integration holds no rooms of it (`map_rooms` answers `null`, or the map changed since core's last update), or `map_rooms_version` is not the version of the rooms it holds now (the rooms or the frame changed since the client's `map_rooms`). Ask `map_rooms` again. |
| `not_offered` | An id that is no room of the map, a room twice, `repeat` out of 1 to 2 on a robot that keeps its passes or out of 1 to 3 on another, or more than one pass on a robot whose room clean takes no passes (no feature 114) or in vac then mop. |
| `custom_per_room` | The robot is in custom mode (any of its suction, water and route is custom's) and has the exact custom mode: the app then cleans each room with that room's own settings, by another command. Use [`custom_rooms`](#custom_rooms), or choose another mode first. |

After `timeout` the robot may have begun, and the integration does not watch for it: while
core still shows the robot on its dock, a second start goes and begins the clean anew. This
is so for `zones`, `custom_rooms` and `custom_zones` too.

### `zones`

```json
{"id": 13, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "zones", "map": 0, "map_rooms_version": "5f0c3a9e81d2b467", "zones": [[0.1, 0.2, 0.4, 0.5], [0.5, 0.5, 1, 1]], "repeat": 1}
```

A clean of zones drawn on the current map, started as the Roborock app's home
screen starts one (compared with the app plugin). `map` and
`map_rooms_version` are those of [`map_rooms`](#roborock_dashboardmap_rooms),
each zone two opposite corners on its picture as fractions of its width and
height from its top left corner (in any order), `repeat` the passes.

The example is drawn on a map of 8 by 6 metres (the [`map_rooms`](#roborock_dashboardmap_rooms)
example below is a tiny grid of 0.4 by 0.3 metres, on which no zone reaches
the minimum of 500 mm), whose `frame` is
`{"a": 8000.0, "b": 0.0, "c": 20000.0, "d": 0.0, "e": -6000.0, "f": 28450.0}`
and whose rooms cover both zones. The robot gets
`app_zoned_clean [[20800, 25500, 23200, 27300, 1], [24000, 22500, 28000, 25500, 1]]`.

The robot gets `app_zoned_clean` with one `[x1, y1, x2, y2, repeat]` for each
zone, in its millimetres: the corners through the `frame` of `map_rooms`, with
the robot's y growing upwards (the picture's downwards), each edge on the edge
of the robot's 50 mm cells as the app's map plugin computes it (one cell above
the frame's place of a cell, which is that cell's lower edge), rounded to a
whole cell half away from zero, so multiples of 50, the lower left corner
first. That formula is the older map plugin's; what the Saros app sends from
its newer map view was not compared. `repeat` is as
for [`rooms`](#rooms): 1 or 2 on a robot that keeps its passes, 1 to 3 on
another, 1 in vac then mop when that is known. Nothing is read from the robot
first. A `zones` that is no list of 1 to 5 zones, or a zone that is not four
numbers from 0 to 1, is `invalid_format` (the [schema](#roborock_dashboardcontrol)
above), before the control runs. It is `refused` with these reasons, and sends
nothing:

| `reason` | When |
| --- | --- |
| `robot_busy` | As for `rooms`: the robot is neither idle nor on its dock charging or charged (also off its dock with the charger disconnected), a clean is still open, a clean or a job of the dock started by this command is still watched, it is being located, or there is no suction of it. |
| `map_changed` | As for `rooms`: not the current map, no rooms (and so no frame) of it, or another `map_rooms_version` (the grid and its frame changed since the zones were drawn). Ask `map_rooms` again. |
| `not_offered` | `repeat` is out of range for the robot as for `rooms` (3 on a robot that keeps its passes), or more than one pass in vac then mop. |
| `too_small` | A zone narrower or lower than 500 mm after the rounding. The app has no minimum; this one is the integration's. |
| `outside_map` | On a map with rooms, a zone that holds no cell of a room (only the outside, walls or floor of no room). This is stricter than the app, which would clean floor that belongs to no room: a zone that works in the app can be refused here. On a map without rooms any zone on the picture goes. |
| `custom_per_room` | As for `rooms`: custom mode on a robot with the exact custom mode, where the app cleans each zone with its own settings by another command. Use [`custom_zones`](#custom_zones), or choose another mode first. |

### `reset_part`

```json
{"id": 14, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "reset_part", "part": "main_brush"}
```

Starts the counter of one part again, as the Roborock app does (compared with
the app plugin). It cannot be undone, so ask the user first, as the card does.
The robot gets `reset_consumable` with that part's counter:

| `part` | The counter |
| --- | --- |
| `filter` | `filter_work_time` |
| `main_brush` | `main_brush_work_time` |
| `side_brush` | `side_brush_work_time` |
| `sensor` | `sensor_dirty_time` |
| `strainer` | `strainer_work_times` (the dock's strainer or cleaning tray) |
| `dock_brush` | `cleaning_brush_work_times` |

It is `refused` with `not_offered`, and sends nothing, when the core Roborock
integration gives no counter of that part. The robot's state is not checked, as
in the app: it goes also during a clean or in an error. The new value comes
with core's sensors of the part, not in this answer.

### `order`

```json
{"id": 15, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "order", "map": 0, "map_rooms_version": "208732d03d5584ab", "segments": [2, 1, 3]}
```

Stores the order in which the robot cleans the rooms of the current map, as the
Roborock app does (compared with the app plugin): the robot gets
`set_clean_sequence` with the ids, and keeps the order for the cleans to come. An
empty list clears it. The robot usually does not confirm it over the local connection, so it goes
over the cloud at once; the answer usually takes about a second. Another control meanwhile is `busy` (a `set_setting`, `set_device_setting` or `set_room_settings` after about 5 seconds).

It is `refused`, and sends nothing, with one of these reasons, the first that
applies:

| `reason` | When |
| --- | --- |
| `not_offered` | The robot keeps no order (`control_features.order` of the [live payload](#live-payload) is false). |
| `robot_busy` | As for `rooms`, except that a missing suction and a job of the dock that was just started do not matter: the robot is not idle or on its dock, a clean is open or was just started, or it is being located. |
| `map_changed` | As for `rooms`, also for an empty list. |
| `not_offered` | A room is not on the map, there more than once, or there are more than 16. |

A robot that refuses the order itself is `failed`. After `timeout` or `failed` ask
[`clean_order`](#roborock_dashboardclean_order) for what the robot holds.

### `set_room_settings`

```json
{"id": 25, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "set_room_settings", "map": 0, "map_rooms_version": "208732d03d5584ab", "settings_version": "124f0f3c4b17af30", "rooms": [{"id": 3, "mode": "vac_and_mop", "fan": 104, "water": 203, "route": 300, "passes": 2}]}
```

Changes the settings of the given rooms (1 to 32, each once), which the robot uses in the mode
Customize, as the Roborock app does (compared with the app plugin, tried on a Saros
10R). `map`, `map_rooms_version` and `settings_version` are the `map`,
`map_rooms_version` and `version` of [`room_settings`](#roborock_dashboardroom_settings).
Each room comes with all its settings: a `mode` and values of its `modes`; `route` is
null on a robot without routes.

The robot takes only the settings of all rooms at once. So the integration first reads
them from the robot, every time, and without an answer the control is `unavailable` and
sends nothing. Then it sends `set_customize_clean_mode` with the whole table: the
entries of the other rooms as they were read, and the changed ones after them. The robot
must be in Customize, and the mode does not change.

It is `refused`, and sends nothing, with one of these reasons, the first that
applies; those before `settings_changed` before the robot is asked, too:

| `reason` | When |
| --- | --- |
| `not_offered` | The robot keeps no settings of each room (`control_features.room_settings` of the [live payload](#live-payload) is false). |
| `robot_busy` | As for [`order`](#order). |
| `map_changed` | As for `rooms`. |
| `not_offered` | A room is not on the map, or is given twice. |
| `not_custom` | The robot is not in Customize, as far as the integration knows, or it is not sure of it: a change of the mode got no answer, or its suction or water is SmartPlan's. |
| `settings_changed` | The settings the robot has now are not those of `settings_version`: they were changed elsewhere, or the robot answered with others. |
| `not_offered` | A mode the robot does not offer for a room, or a value that is neither one of its `options` (without options: its `default`) nor the one the room has already in that mode. |
| `too_many` | More than 16 rooms would have settings of their own, on a robot that keeps no more (without feature 77). |

After the write the integration reads the settings again, and that read decides: `ok` when they are
as asked, whatever the robot answered to the write; `timeout` when the robot
confirmed the write but they are not. Without an answer to that read, or when the current
map or its rooms changed meanwhile, the answer to the write counts. The control may take up to about a minute when the robot is slow to answer, longer when the cloud connection itself hangs.
On a robot that keeps no passes for a room (its `passes` has no `options`) the passes are not
written: a number the robot has for the room all the same stays, and `room_settings` shows it.

The answer holds `room_settings`, with any `code`, when the integration knows the settings after the
control for the rooms as they are now: the same object as the answer `ok` of
[`room_settings`](#roborock_dashboardroom_settings). When SmartPlan shows while the settings
are read, the control is `unavailable`. SmartPlan chosen in the Roborock app that core has not read yet is not
seen: the robot then answers with SmartPlan's plan, and a change of settings read in that same time stores the
plan for the other rooms. The same can happen after a change to SmartPlan without an answer: the doubt ends with
the second successful update of core, also when that told something else. After `settings_changed` these are the settings to go on
with. It is missing when they are not known.

```json
{"code": "refused", "reason": "settings_changed", "room_settings": {"code": "ok", "map": 0, "map_rooms_version": "208732d03d5584ab", "version": "0f3c4b17af30124f", "rooms": [], "modes": []}}
```

(`rooms` and `modes` are left empty here only to keep the example short.)

### `reset_room_settings`

```json
{"id": 26, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "reset_room_settings", "map": 0, "map_rooms_version": "208732d03d5584ab", "settings_version": "124f0f3c4b17af30"}
```

Deletes the settings of all rooms, which cannot be undone (compared with the app plugin, the command
tried on a Saros 10R): the robot gets `set_customize_clean_mode` with an empty list, over the cloud and in no case twice. Without
a connection to the cloud nothing is sent, and the control is a `timeout`. Ask the
user before you send it. The fields are those of [`set_room_settings`](#set_room_settings).

Only an administrator may do it, whatever the options say (`can_reset_rooms` of the
[live payload](#live-payload)); anybody else is `refused` with `admins_only`. It is judged first, as the request
arrives: nothing is read, and it waits for nothing.

The robot must have left the mode Customize: change the mode with [`set_setting`](#set_setting) first, and send this
only after its `ok`. The integration counts that change at once, also while core still shows Customize.
It reads the settings from the robot before the write, as for `set_room_settings`; without an answer the
control is `unavailable`, and when no room has any it is `ok`. Both send nothing.

It is `refused`, and sends nothing, with `not_offered`, `robot_busy`, `map_changed` and `settings_changed` as
`set_room_settings` is, but for what is said there of single rooms, and with `not_offered` while the robot is in
Customize or SmartPlan or the integration is not sure that it left it (the change of the mode got no answer).

After the write the integration reads the settings again. The control is `ok` only when no room has any
then, whatever the robot answered. With settings still there, or without that read, or when the current map or its
rooms changed meanwhile, it is `failed` when the robot refused the write, else `timeout`: they may be
gone all the same. The answer holds `room_settings` as that of `set_room_settings` does.

### `custom_rooms`

```json
{"id": 27, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "custom_rooms", "map": 0, "map_rooms_version": "208732d03d5584ab", "settings_version": "124f0f3c4b17af30", "segments": [3, 2]}
```

A clean of the chosen rooms in the mode Customize, each with its own settings, as the
Roborock app starts one (compared with the app plugin, tried on a Saros 10R). `settings_version` is the `version` of the
[`room_settings`](#roborock_dashboardroom_settings) the user saw.

The integration first reads the settings of all rooms from the robot, every time, and
without an answer the control is `unavailable` and sends nothing. Then the robot gets
`app_segment_clean_subdivision` with one object: `data` holds the rooms in the order of
`segments`, each with its settings as they were read. A room without settings of its own goes
with the defaults of vacuuming and mopping, the values that `room_settings` shows for it.

```json
{"auto_dustCollection": 1, "auto_dry": 1, "is_new_clean": 1, "clean_order_mode": 1, "repeat": 1, "data": [{"fan_power": 103, "water_box_mode": 235, "mop_mode": 300, "repeat": 2, "seq_type": 0, "id": 3, "need_wash": 1, "wash_mode": 2}]}
```

`clean_order_mode` is 0 only when the integration knows that the robot is of the US region.
The outer `repeat` is the robot's own passes, 1 on a robot that keeps none; each room
has its own. The rule of one pass in vac then mop of `rooms` does not apply.

It is `refused`, and sends nothing, with one of these reasons, the first that applies;
those before `settings_changed` before the robot is asked, too:

| `reason` | When |
| --- | --- |
| `robot_busy` | As for `rooms`. |
| `not_offered` | The robot has no such start (`control_features.custom_start` of the [live payload](#live-payload) is false): there `rooms` goes in Customize too. |
| `not_custom` | The robot is not in Customize, as far as the integration knows, or it is not sure of it: a change of the mode got no answer. |
| `map_changed` | As for `rooms`. |
| `not_offered` | A room is not on the map. |
| `settings_changed` | As for [`set_room_settings`](#set_room_settings). |

The mode is core's, with what the controls before it set. So a mode changed in the
Roborock app that core has not read yet is not seen, nor is a change out of Customize that
got no answer when no other control had just set the mode. The start then goes, and the
rooms still have their own settings.

The start is sent once. After `timeout` core is asked to read the vacuum again, once, so that
the live payload soon shows whether the clean began. The answer holds
`room_settings` as that of `set_room_settings` does.

### `custom_zones`

```json
{"id": 28, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "custom_zones", "map": 0, "map_rooms_version": "5f0c3a9e81d2b467", "zones": [[0.1, 0.2, 0.4, 0.5]], "settings": {"mode": "vac_and_mop", "fan": 104, "water": 203, "route": 300, "passes": 2}}
```

A clean of drawn zones in the mode Customize, all with the same `settings`, as the
Roborock app starts one (compared with the app plugin, tried on the simulated vacuum
only). `zones` are those of [`zones`](#zones); `settings` a `mode` and values of the
`modes` of [`room_settings`](#roborock_dashboardroom_settings). The robot keeps no settings of
zones, so nothing is read first.

The robot gets `app_zoned_clean_subdivision` with the same outer object as for
`custom_rooms`. Each zone is its four corners in the robot's millimetres (upper left, upper
right, lower right, lower left) and a number from 41 up, which the live payload then gives as
`room_id`, as in a plain clean of zones:

```json
{"zones": [20800, 27300, 23200, 27300, 23200, 25500, 20800, 25500], "id": 41, "need_wash": 1, "wash_mode": 2, "repeat": 2, "seq_type": 0, "fan_power": 104, "water_box_mode": 203, "mop_mode": 300, "mop_type": -1, "mop_power": -1}
```

It is `refused`, and sends nothing, as `custom_rooms` is (`robot_busy`, `not_offered`,
`not_custom`, `map_changed`), and with these reasons:

| `reason` | When |
| --- | --- |
| `not_offered` | A mode the robot does not offer for a room, or a value that is not one of its `options` (without options: its `default`). |
| `too_small`, `outside_map` | As for `zones`. |

It is sent once, and after `timeout` core is asked as for `custom_rooms`.

### `whole_home`

```json
{"id": 17, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "whole_home"}
```

Starts a clean of the whole home as the Roborock app does (compared with the app
plugin): the robot gets `app_start` with `[{"clean_mop": 0}]`, in every mode,
Customize too. The robot would go on with an open clean on the same command, so it
is `refused` (`robot_busy`) and sends nothing while a clean is open or was just
started, while a job of the dock was just started (as for `rooms`), while the robot is
being located, and in any state but idle, on its dock
(charging or charged) and asleep off its dock.

### `skip`

```json
{"id": 18, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "skip", "place": 16}
```

The robot leaves the place it cleans, a room or an added area, and goes on with the
next one, as with the app's button (compared with the app plugin): it gets
`app_skip_current_cleaning_area` with `{"source": 2}`. That command names no
place, so the integration first reads the robot's live timeline and sends it only
if the robot is still at `place`. Without an answer to that read, or with one cut
short, the answer is `unavailable`. The live payload has the place of that read.

It is `refused`, and sends nothing, with one of these reasons, the first that
applies; the first two before the robot is asked, too:

| `reason` | When |
| --- | --- |
| `not_offered` | The robot does not have it (`control_features.skip` of the [live payload](#live-payload) is false). |
| `robot_busy` | The robot does not clean right now: no clean is open, or it is paused, on its way to the dock, at the dock's work or being located. |
| `place_changed` | The robot is at another place by now, or at none (on its way between two). |

### `add_area`

```json
{"id": 19, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "add_area", "map": 0, "area": [25000, 24000, 25800, 24800]}
```

Adds one area to the clean that runs, as the Roborock app does (compared with the
app plugin): the robot gets `app_start_replenish_clean_area` with its four corners.
The area is in the robot's millimetres (the `frame` of
[`map_rooms`](#roborock_dashboardmap_rooms) turns a place on the picture into
them), since the grid changes while the robot cleans.

It is `refused`, and sends nothing, with one of these reasons, the first that
applies:

| `reason` | When |
| --- | --- |
| `not_offered` | The robot does not have it (`control_features.add_area` of the [live payload](#live-payload) is false). |
| `robot_busy` | As for `skip`. |
| `map_changed` | `map` is not the robot's current map, or its rooms are not known now. A grid that changed since does not matter. |
| `too_small` | A side is under 500 mm. |
| `outside_map` | The area reaches past the edge of the map's picture, or on a map with rooms holds no cell of a room. |

### `back_to_clean`

```json
{"id": 20, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "back_to_clean"}
```

A robot on its way to the dock goes on with its open clean, as with the app's
button (compared with the app plugin). The integration first asks the robot for its
status and goes by that answer alone: `resume_segment_clean` for a clean of rooms,
`resume_zoned_clean` for one of zones (both with `[]`), `app_start` with
`[{"clean_mop": 0}]` for one of the whole home. A robot that stayed on its dock in the
middle of a clean gets `app_resume` with `{}`, whatever that clean is: it charges, is full
or has a charging problem, still counts as returning (`in_returning` 1) and its clean
is open. It may empty the bin once more before it goes on (tried on a simulated vacuum
only). Without an answer it is `unavailable`. If the robot already cleans (vacuums or mops, in any
cleaning state), the answer is `ok` and nothing is sent.

It is `refused`, and sends nothing, with one of these reasons:

| `reason` | When |
| --- | --- |
| `robot_busy` | The robot is being located, or is not on its way to the dock (nor docking, going to wash the mop, paused on that way, or left on its dock on it, as above). |
| `nothing_to_resume` | The robot has no clean open any more, whatever core's status still says. |

When nothing is sent after the robot's answer, core is asked to read the vacuum
again, once, only while its status still shows what that answer denies: a robot on
its way to the dock or left on it so, or an open clean.

### `clean_tray`

```json
{"id": 23, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "clean_tray"}
```

The dock cleans its tray, as when the Roborock app starts it (compared with the app
plugin, not yet tried on a robot): the robot gets `app_amethyst_self_check` with `[]`.
The integration first asks the robot for its status, every time, and goes by that
answer alone; without one, or with one that names no state, the answer is
`unavailable`. The robot's state is that of a wash of the mop then; `dock_task` of the
[live payload](#live-payload) names the job. Core's switch of the mop washing turned
off stops it too (compared with the app plugin, not yet tried on a robot).

It is `refused`, and sends nothing, with one of these reasons, the first that
applies; those up to the update before the robot is asked:

| `reason` | When |
| --- | --- |
| `not_offered` | The robot or its dock does not have it (it is not among `actions` of the [settings](#settings-of-the-vacuum-and-the-dock)). |
| `robot_busy` | A clean started by this command went through less than 120 s ago and neither core nor the robot's state shows it yet. |
| `dock_busy` | One of the two jobs was started less than 60 s ago, also when it was not answered, and core does not show it yet. |
| `robot_busy` | The robot updates or is offline. |
| `not_docked` | A clean is open, also on the dock in the middle of one, or the robot does not tell. |
| `dock_busy` | The dock empties the bin or washes the mop, or the robot is on its way to a wash. |
| `not_docked` | The robot does not charge on its dock, nor is it charged there. A charging problem does not matter for this job. |

After `ok` or `timeout` the integration starts no second job and no clean until core
shows the job, for at most 60 seconds. It does not know of what others start: a clean
or a job started by core, a routine, the app or another dashboard, or a clean of its
own that was answered `timeout`, is seen only in the robot's status before the job. After
`failed` the job may run all the same, when only the library's second send, over the
cloud, was refused; nothing holds the next control back then. A reload of the
integration forgets a job it started. Changes of the settings of the vacuum or the dock and of the order
of the rooms are never held back by a job.

### `drain_tank`

```json
{"id": 24, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "drain_tank"}
```

The vacuum drains its own water tank into the dock: `app_empty_inbuilt_water_tank` with
`[]`. All is as for [`clean_tray`](#clean_tray), except:

| `reason` | When |
| --- | --- |
| `not_docked` | Also with a charging problem. |
| `dirty_tank` | The last check: the dock's dirty water tank is full or missing, or the robot's answer has no status of the dock. |

### `switch_schedule`

```json
{"id": 25, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "switch_schedule", "schedule": "1766570000001", "on": false, "version": "208732d03d5584ab"}
```

Turns a [schedule](#schedules-of-the-vacuum) that the vacuum keeps on or off: `upd_timer` with
`[id, "on"]` or `[id, "off"]`. The schedule is read first (`get_timer_detail`), and for turning
on one that runs once the vacuum's time zone too; without an answer the control is `unavailable`
and nothing is sent. One that is so already is `ok` with nothing sent. A clean does not hold it back.

After the command the schedule is read again, 1 second after an answer of the robot and 5 seconds
after none, and once more 5 seconds later when it does not show the change. That read decides, not the
robot's answer: `ok` with the change there, else `timeout`, or `failed` when the robot refused the
command. The [live payload](#live-payload) shows what these reads found, also after a refusal; after a
`timeout` or `failed` its `status` is `unasked`, unless there was no list yet or its last read failed.

| `reason` | When |
| --- | --- |
| `robot_busy` | The robot's state is not known, or it updates or is offline. |
| `not_offered` | The vacuum has no list of schedules, or did not tell that it keeps them itself; or the schedule is in a shape that the integration does not know. To turn it on also: its `state` is `disable`, one of its rooms is gone from the current map, or it runs once and the vacuum's time zone is not known. |
| `settings_changed` | The schedule is gone. To turn it on also: it is another than the `version`. |
| `time_passed` | To turn it on: it runs once, and its time is less than 2 minutes away, passed, or on another day than today, tomorrow and the day after. |
| `admins_only` | The user may not change the schedules (`can_change`): judged first, as the request arrives; nothing is read, and it waits for nothing. To turn it on also: it starts something else than a clean, such as a patrol, and the user may not turn that on (`can_turn_on_other`); judged by the schedule just read. |

### `delete_schedule`

```json
{"id": 26, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "delete_schedule", "schedule": "1766570000001"}
```

Deletes a schedule that the vacuum keeps, of any kind and state: `del_timer` with `[id]`. All is as
for [`switch_schedule`](#switch_schedule), except that the read after it is that of the list
(`get_timer_summary`), that one that is gone already is `ok`, and that the only reasons are `robot_busy`,
`not_offered` (no list of schedules on the vacuum) and `admins_only` (without `can_change`).

### `save_schedule`

```json
{"id": 27, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "save_schedule", "schedule": "1766570000001", "version": "208732d03d5584ab", "time": "17:30", "days": [1, 2, 3, 4, 5], "place": {"kind": "whole_home"}, "values": {"mode": "vac_and_mop", "fan": 102, "water": 202, "route": 300, "passes": 1}}
```

Makes a schedule that cleans on days of the week or once, or replaces all of one: `set_timer` with the one
entry. It is on afterwards. What it may be set to is in the answer of
[`schedules`](#roborock_dashboardschedules). Before it the schedule is read (`get_timer_detail`), for a
new one the list (`get_timer_summary`); without an answer the control is `unavailable` and nothing is
sent. One that is as asked already, also a new one whose `id` is there, is not stored again: it is only
turned on when it is off (`upd_timer`, `ok` once it is read back on), and `ok` with nothing sent when it
is on. One whose `state` is `disable` is stored again when it is edited; for a new one it is `ok` with nothing sent.
A clean does not hold a save back.

With `date` in place of `days` the schedule runs once. It has to be the first date on which the vacuum's
clock shows that time at least 2 minutes from now; otherwise it is refused with `time_passed`,
and no other date is stored instead. So the vacuum's time zone is read too (`get_timezone`); without an
answer the control is `unavailable`. One that is on as asked already is `ok` whatever its date.

```json
{"id": 28, "type": "roborock_dashboard/control", "entity_id": "vacuum.my_vacuum", "action": "save_schedule", "schedule": "1766570000009", "version": null, "time": "15:00", "date": "2026-12-08", "place": {"kind": "whole_home"}, "values": {"mode": "vac_and_mop", "fan": 102, "water": 202, "route": 300, "passes": 1}}
```

The schedule is read again as after a [`switch_schedule`](#switch_schedule), and that read decides:

| What the vacuum has then | What follows | `code` |
| --- | --- | --- |
| What was asked | One that is off is turned on (`upd_timer`). | `ok`, also when it stays off or its `state` is `disable`: see `schedule`. |
| Another time, other days or another date, another place, or a shape that the integration does not know | One that is on is turned off at once (`upd_timer`), so that it does not start where nobody expects it, also when it shows so only after it was turned on. | `saved_differently` with `differs` `time_or_place`; `schedule` tells whether it is still on. |
| Only other settings of the cleaning | Nothing, it keeps the `state` that the vacuum gave it. | `saved_differently` with `differs` `settings`. |
| What it had before, but on, while it was not on before | The save arrived, but the vacuum kept the old content. With another time or place it is turned off at once (`upd_timer`); with only other settings nothing. | `saved_differently` with `differs` `time_or_place` or `settings`. |
| What it had before otherwise, or none | Nothing. | `timeout`, or `failed` when the vacuum refused it. |
| No answer | Nothing. | `timeout` |

After a save without a known end (not one that only turned a schedule on) the integration remembers it, until a read shows what became of it
or Home Assistant restarts. If the vacuum then has the schedule on at another time or place, the next
`save_schedule` of it only tries to turn that off and answers `saved_differently`; send it again to save. One
that names the `version` of that very entry replaces it at once. A reload of the integration right after the command can leave such a schedule on until then.

With every `code` the answer has `schedule`, the entry as it was read last in this control, in the
form of [`entries`](#schedules-of-the-vacuum); null when that read found none. It is missing when
nothing was read of it, and when it could not be worked out. Unless the `code` is `ok` or
`saved_differently`, that read may be from before the write: null with `timeout` or `failed` does not
say that a new schedule was not stored. So never save it again with a new `id`, which could make a second
one: send it with the same `id`.

```json
{"code": "saved_differently", "differs": "settings", "schedule": {"id": "1766570000001", "version": "1d9adb61dd3cd23f", "state": "on", "...": "..."}}
```

The control may take up to a minute when the vacuum is slow to answer, and up to about 95 seconds when a
wrong schedule is turned off at the end.

| `reason` | When |
| --- | --- |
| `robot_busy`, `admins_only` | As for `switch_schedule`; `admins_only` only without `can_change`. |
| `not_offered` | The vacuum has no list of schedules, did not tell that it keeps them itself, or takes none with settings (feature 114); rooms on a vacuum whose schedules name no map, a room that is not on the map, a day or a room twice, a setting that the mode does not offer, more than one pass on a vacuum that does not keep the passes as a setting (unless the schedule has them already), `smart_mode` for rooms, or `custom` anywhere but in a schedule of the whole home that has it; an `id` of a new one that is not 13 digits; a `date` that does not exist, or any while Home Assistant does not know the vacuum's time zone; or the schedule cannot be changed so far (`edit`). |
| `time_passed` | The `date` is not the first on which the vacuum's clock shows that `time` at least 2 minutes from now. |
| `map_changed` | The rooms are not of the current map, or were chosen on an older version of it. |
| `settings_changed` | The schedule is gone or another than the `version`; or a new one has an `id` that is taken by another schedule than this very one. |
| `too_many` | The vacuum has 10 schedules, known patrols not counted. |

### Answers

Every answer is a result with a `code`, also a refusal, so that it needs no
message:

```json
{"code": "refused", "reason": "robot_busy"}
```

| `code` | When |
| --- | --- |
| `ok` | All the commands of the control went through, or the robot already is as asked and nothing was sent (the vac then mop button, `back_to_clean`). Core is asked to read the vacuum again, once, except after the vac then mop button that sent nothing; after a `back_to_clean` that sent nothing only [while its status is old](#back_to_clean), and after a [setting of the vacuum or the dock](#set_device_setting) that core does not have, a [`set_room_settings`](#set_room_settings), a [`reset_room_settings`](#reset_room_settings) or a change of a [schedule](#switch_schedule), the integration reads it itself. A [`save_schedule`](#save_schedule) that was stored as asked is `ok` also when it stays off. |
| `not_allowed` | The action is not in the allowlist, or its row built no command it may send (a mistake of the row). Nothing was sent. |
| `refused` | The allowlist's row refused it, or the user may not do it (`admins_only`); `reason` says why: `map_changed`, `not_offered`, `custom_per_room`, `robot_busy`, `too_many`, `too_small`, `outside_map`, `place_changed`, `nothing_to_resume`, `not_docked`, `dock_busy`, `dirty_tank`, `map_not_saved`, `recognition_off`, `task_running`, `settings_changed`, `not_custom`, `admins_only` or `time_passed` (those of each action above). Nothing was sent. |
| `busy` | Another control of this vacuum is in flight (a `set_setting`, `set_device_setting` or `set_room_settings` waits for it first, below), a read of the integration (a live timeline read, core's refresh after dock work, the refresh of the map after a clean, a photo, a past map, a record asked on demand, or a read for a client: the cleaning sequence, the cleaning order, the settings of the rooms or a setting of the vacuum or the dock) was still in flight after 5 seconds (these include the wait for another control and the one after the last control, below), or the control needs the cleaning sequence, which was asked less than 10 seconds ago and is not known (no answer, none in it, or a sequence command that did not go through). Nothing was sent. |
| `unavailable` | The vacuum is not loaded or `entity_id` matches none, the last update of the core Roborock integration failed (also while the control waited, and while it read the cleaning sequence), the robot's features or its cleaning sequence cannot be read, the read before a `skip`, a `back_to_clean`, a `clean_tray`, a `drain_tank`, a `set_room_settings`, a `reset_room_settings`, a `custom_rooms`, a `switch_schedule`, a `delete_schedule`, a `save_schedule`, a change of the dock's drying or of a [setting that a clean holds back](#set_device_setting) got no answer (for `skip` also none to its end, for the drying also no complete one, for the jobs of the dock also none with a state, for `set_room_settings`, `reset_room_settings` and `custom_rooms` also none with settings of rooms of the map, or SmartPlan showed meanwhile), or the integration is stopping or failed before anything was sent. |
| `timeout` | A command was not answered in time, or the library could not tell whether it reached the robot (a publish that failed, say), or the integration stopped after it was sent, or the settings read after a `set_room_settings` are not as asked, or a `reset_room_settings` was not seen to have deleted them all, or the change of a schedule was not seen: it may have been carried out. It is not sent again. Core is asked to read the vacuum again, once, only after `custom_rooms` and `custom_zones`. `whole_home`, `reset_room_settings`, `custom_rooms`, `custom_zones`, `skip`, `add_area`, `back_to_clean`, `clean_tray`, `drain_tank`, `switch_schedule`, `delete_schedule`, `save_schedule` and each command of a change of the dock's drying or of a [setting that a clean holds back](#set_device_setting) are given up after 9 seconds without an answer, before the library would send them a second time over the cloud. |
| `partial` | The first of two or three commands went through and a later one was not confirmed. Core is asked to read the vacuum again, once. The answer also holds `applied` and `unconfirmed`: the settings (`fan`, `water`, `route`) the commands that went through wrote, and those of the one that was not confirmed (it failed or timed out, and may still have been carried out) and of the ones not sent. They come from what each command carries, so a route that the button does not send is never named: `{"code": "partial", "applied": ["fan"], "unconfirmed": ["water", "route"]}`. For a `set_device_setting` (`carpet_mode` only) `applied` is empty and `unconfirmed` holds its `key`, `{"code": "partial", "applied": [], "unconfirmed": ["carpet_mode"]}`, and the integration reads the setting back itself instead of core. |
| `failed` | The robot answered with an error. |
| `saved_differently` | Only of [`save_schedule`](#save_schedule): the vacuum stored the schedule otherwise than asked, or had done so with an earlier save. `differs` says how: `time_or_place` or `settings`. |

A control that comes less than 2 seconds after the last one of the vacuum ended
is not refused: it waits for the rest of them, then is checked and sent. One
that comes while another is in flight, or waits so, is `busy`, except a
`set_setting`, `set_device_setting` or `set_room_settings`: one of them may wait until that control ended, and goes next. All its waiting
together (for the other control, the 2 seconds after it, and a read of the
integration) is at most about 5 seconds from its arrival, else it is `busy`; only the
2 seconds after the other control, once begun, are kept in full, so it can be up to about 7; a second one that
would wait is `busy` at once. The mode and values it is checked against
are core's, with those that the controls before it set and core does not show
yet.

While a control is in flight the integration starts no request of its own for
that vacuum: a background request of the history is abandoned for it (and the
control goes only once that request is cancelled; nothing else is asked before that either), the
reads named under `busy` are waited for, and a record or a past map asked on
demand, or a photo asked for an obstacle on the map, is refused meanwhile (`unavailable`,
`busy` and `busy`). Nothing of a control counts towards the pause of photo and
map requests, and a pause does not hold it back. A control is never sent again
by itself, on an update, a reconnect or a reload.

## `roborock_dashboard/read_cleaning`

```json
{"id": 12, "type": "roborock_dashboard/read_cleaning", "entity_id": "vacuum.my_vacuum"}
```

Asks for the cleaning settings with the robot's cleaning sequence (vac then
mop or not), which core's status does not hold. The card sends it on a robot
with vac then mop only, while it shows the settings: when they come on screen,
on a change of the settings or when core's vacuum turns to cleaning (also on a
resume from a pause, with one more read after a read in flight), and on a
user's tap on the mode it does not know yet, never while
a control of its own is pending and never two at once: a change seen while one
is in flight is dropped, not read after it (the next change reads again), and a
tap then waits for it and asks once if it told no mode. On a robot with vac then mop the integration reads it with one
`get_status` (read-only), unless it was asked in the last 10 seconds, answered
or not; it waits
for a request of its own in flight, like a control, but abandons none and is
not counted in the 2 seconds between controls. A change is also pushed to the
live subscribers.

```json
{"read": "ok", "cleaning": {"mode": "smart_mode", "modes": ["smart_mode", "vac_then_mop", "vac_and_mop", "mop", "vacuum", "custom"], "settings": [], "passes_stored": true, "editable": true, "rooms_take_passes": true}}
```

`cleaning` is as in the [live payload](#cleaning-settings); `read` is one of:

| `read` | When |
| --- | --- |
| `ok` | The status request was answered. Its answer may hold no sequence: then a later control that needs it may answer `busy` until 10 seconds passed. |
| `fresh` | It was asked in the last 10 seconds, answered or not; nothing was asked now. |
| `not_needed` | The robot has no vac then mop; nothing was asked. |
| `busy` | A control was in flight, or a request of the integration or another read for a client (the cleaning order, the settings of the rooms or [of the vacuum or the dock](#roborock_dashboarddevice_settings), or the [schedules](#roborock_dashboardschedules)) still was after 5 seconds. Nothing was asked. |
| `unavailable` | The vacuum is not loaded or `entity_id` matches none, the last update of the core Roborock integration failed, its features cannot be read, or the integration is stopping. |
| `timeout` | The robot did not answer. |
| `failed` | The robot answered with an error, or the request failed. |

## `roborock_dashboard/clean_order`

```json
{"id": 16, "type": "roborock_dashboard/clean_order", "entity_id": "vacuum.my_vacuum"}
```

Asks for the order in which the robot cleans the rooms of the current map. One
`get_clean_sequence` (read-only) goes to the robot, unless the order was read in
the last 10 seconds (from the end of that read), answered or not, or stored by the control [`order`](#order)
in them: then the answer comes from memory. It waits for a request of the
integration in flight, like a control, but abandons none and is not counted in
the 2 seconds between controls. Nothing is read without a request, and nothing is
kept through a reload. The integration does not push the order.

```json
{"code": "ok", "map": 0, "map_rooms_version": "208732d03d5584ab", "segments": [2, 1, 3]}
```

`map`, `map_rooms_version` and `segments` come only with `ok`: the map flag and
the version of its rooms (as in [`map_rooms`](#roborock_dashboardmap_rooms)) the
order belongs to, and its room ids, without those that are no room of the map. A client with rooms of another
version does not take the order for them. An empty list means that
the robot itself stores no order; every other code means that the order is not
known.

| `code` | When |
| --- | --- |
| `ok` | The order was read, or is known from the last 10 seconds for this map and this version of its rooms. |
| `unsupported` | The robot keeps no order. Nothing was asked. |
| `busy` | A control was in flight, or a request of the integration or another read for a client (the cleaning sequence, the settings of the rooms or [of the vacuum or the dock](#roborock_dashboarddevice_settings), or the [schedules](#roborock_dashboardschedules)) still was after 5 seconds; or the robot was asked less than 10 seconds ago and gave no order for the map and rooms as they are now. Nothing was asked. |
| `timeout` | The robot did not answer. |
| `failed` | The robot answered with an error or with no list of rooms, or the request failed. |
| `unavailable` | The vacuum is not loaded or `entity_id` matches none, the last update of the core Roborock integration failed, its features cannot be read, there are no rooms of the current map (see [`map_rooms`](#roborock_dashboardmap_rooms)), the map or its rooms changed during the read, the robot's order names rooms but none of the current map, or the integration is stopping. |

## `roborock_dashboard/room_settings`

```json
{"id": 26, "type": "roborock_dashboard/room_settings", "entity_id": "vacuum.my_vacuum"}
```

Asks for the settings that the robot uses for each room in the mode Customize. One
`get_customize_clean_mode` (read-only) goes to the robot, unless it was read in the last
10 seconds (from the end of that read, also one of the controls
[`set_room_settings`](#set_room_settings) and [`custom_rooms`](#custom_rooms)), answered or not: then the answer comes from memory. It waits
and is kept as the read of [`clean_order`](#roborock_dashboardclean_order), and is not pushed either.
After the first read that succeeds since Home Assistant started, on a robot with
`control_features.custom_start`, the robot's region is asked once
(`app_get_init_status`, read-only), unless it was asked already; the answer does not wait for it.

In SmartPlan the robot answers with a plan of SmartPlan's own instead of the user's settings. So while it
is or may be in SmartPlan nothing is asked, the settings read before are forgotten and the answer is
`unavailable`. The first request after that asks the robot at once.

```json
{"code": "ok", "map": 0, "map_rooms_version": "208732d03d5584ab", "version": "124f0f3c4b17af30",
 "free_rooms": 14,
 "rooms": [{"id": 1, "own": true, "mode": "vacuum", "fan": 105, "water": 200, "route": 300, "passes": 1},
           {"id": 2, "own": false, "mode": "vac_and_mop", "fan": 102, "water": 202, "route": 300, "passes": 1}],
 "modes": [{"mode": "vacuum", "settings": [
   {"key": "fan", "options": [101, 102, 103, 104, 108], "default": 102},
   {"key": "water", "options": [], "default": 200},
   {"key": "route", "options": [304, 300], "default": 300},
   {"key": "passes", "options": [1, 2], "default": 1}]}]}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `map`, `map_rooms_version` | integer, string | The map and the version of its rooms (as in [`map_rooms`](#roborock_dashboardmap_rooms)) the settings belong to. Only with `ok`. |
| `version` | string | The version of the settings of all rooms, also of those that are not on this map: 16 hexadecimal digits that change with any of them. `set_room_settings`, `reset_room_settings` and `custom_rooms` take it as `settings_version`. Only with `ok`. |
| `free_rooms` | integer or null | How many more rooms may get settings of their own, those of other maps counted; with more `set_room_settings` answers `too_many`. Null on a robot without that limit. Only with `ok`. |
| `rooms` | list | Every room of the map, by id; only with `ok`. `own` is false for a room without settings of its own: its values are then the defaults of vacuuming and mopping. `mode` is null when the values are of no mode the integration knows, `route` null on a robot without routes. The values are the robot's codes. |
| `modes` | list | The modes a room may have, each with its four `settings` (`fan`, `water`, `route`, `passes`): the `options` offered and the `default`. Without `options` there is no choice in that mode, and the `default` (null for the route of a robot without routes) is what is sent; for `passes` without `options`, `set_room_settings` writes none to the robot, `custom_zones` always sends a number for each zone, and `custom_rooms` sends the settings a room has as they were read and 1 for a room without any. It comes with every code but `unsupported`, unless the vacuum is not loaded or its features cannot be read. |

An answer without `ok` means that the settings are not known, never that no room has
any.

| `code` | When |
| --- | --- |
| `ok` | The settings were read, or are known from the last 10 seconds for this map and this version of its rooms. |
| `unsupported` | The robot keeps no settings of each room. Nothing was asked. |
| `busy` | As for `clean_order`, also behind a read of the order. |
| `timeout` | The robot did not answer. |
| `failed` | The robot answered with an error or with anything else than settings of rooms, or the request failed. |
| `unavailable` | As for `clean_order`: also when the robot has settings, but none of a room of the current map, and while it is or may be in SmartPlan. |

## `roborock_dashboard/room_advice`

```json
{"id": 27, "type": "roborock_dashboard/room_advice", "entity_id": "vacuum.my_vacuum"}
```

Asks for settings to suggest for each room of the current map. The integration works them
out of what it holds: the finished cleans of the history, the figures of the cleans, core's
map and the settings of the rooms as last read. Nothing goes to the robot, nothing is
stored and no control waits for it. Every signed-in user may ask. To use a suggestion,
send it with [`set_room_settings`](#set_room_settings). It is not pushed.

```json
{"code": "ok", "map": 0, "map_rooms_version": "208732d03d5584ab", "settings_version": "124f0f3c4b17af30",
 "usual": {"fan": 104, "water": 203, "route": 300, "passes": 1},
 "rooms": [{"id": 2, "kind": "bedroom", "floor": "wood",
   "goals": {
     "quick": {"mode": "vac_and_mop", "fan": 103, "water": 201, "route": 300, "passes": 1,
               "reasons": [{"code": "kind", "fan": 103, "water": 201}]},
     "usual": {"mode": "vac_and_mop", "fan": 103, "water": 201, "route": 300, "passes": 2,
               "reasons": [{"code": "kind", "fan": 103, "water": 201}, {"code": "often", "passes": 2, "days": 7}]},
     "thorough": {"mode": "vac_and_mop", "fan": 103, "water": 201, "route": 300, "passes": 2,
                  "reasons": [{"code": "kind", "fan": 103, "water": 201}]}},
   "seconds": {"dry": null, "wet": [250, 400]}}]}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `map`, `map_rooms_version`, `settings_version` | integer, string, string | The map, the version of its rooms and the version of the settings of the rooms (`version` of [`room_settings`](#roborock_dashboardroom_settings)) that the suggestion belongs to. |
| `usual` | object | What the home is usually cleaned with, as the past cleans tell it: `fan`, `water`, `route` and `passes`, each only when they agree on one. Tiles and other floors have their `water` apart in the suggestion; here is one value, by all the cleans. The values are the robot's codes. |
| `rooms` | list | Every room of the map, by id. |
| `rooms[].kind` | string or null | The type set for the room in the app when it moves a setting: `bedroom`, `hall`, `dining`, `kitchen` or `bathroom`; else null. |
| `rooms[].floor` | string or null | `wood` or `tile`, or null when the map does not tell. |
| `rooms[].goals` | object | The settings for the goals `quick`, `usual` and `thorough`: `mode`, `fan`, `water`, `route` (null on a robot without routes) and `passes`, as for a room of `set_room_settings`. The goals differ only in the passes. |
| `rooms[].goals.*.reasons` | list | Why, in the order of the table below. A setting that the reason decided is in it by its name; of `usual` those that are as the past cleans tell. A setting without a reason is one that only the settings of the other rooms agree on, the default beside other reasons, or the nearest suggested to what the room has stored (Max for Max+, a step for a place of the water slider). The list is empty when nothing else is to be said. |
| `rooms[].seconds` | object | How long the room takes, `dry` (without water) and `wet`: seconds in one pass and in two. The median of its own cleans, else worked out from the pace of the other rooms; null while the past cleans tell too little, which may be so for only one of the two and for only some rooms. For the time of a suggestion take `dry` for a room with `mode` `vacuum` or `water` 200 (off) and `wet` for the others, by its `passes`. With one of these null there is no sum of the rooms, nor with a room in `vac_then_mop`, which the vacuum goes over twice. |

| Reason | Meaning |
| --- | --- |
| `dry` | The cleans held tell of no water in the room, or of none since it was split or merged, so it is only vacuumed. |
| `kind` | The kind of the room moved the `fan`, the `water` or both. |
| `floor` | The `water` is lower than it would be: a floor that is not known to be tiles gets no high level, also when the room has it stored. |
| `often` | The room is cleaned rarely, every `days` days on average, so it gets two `passes`. Only with the goal `usual`. |
| `own` | The settings named are exactly those that the room has stored. The `passes`, only with the goal `usual`: they are not the usual ones, or the past cleans do not tell these. The `fan`, `water` or `route`, with every goal: the past cleans do not tell what is usual, or the room keeps its own against that, as no clean held tells of the room any more, or of the rooms that could tell what is usual. Beside `dry`, `kind`, `floor` or `often` only those kept so are named, and the `passes`. |
| `usual` | No kind, floor or gap moved a setting: those named are what the home is usually cleaned with. One that is not named is not known from the past cleans, or is of the goal or of `own`, or is only the nearest to what the room has. |
| `basic` | At least one of `fan`, `water` and `route` is the default of the mode and not what the room has stored, and none of the settings suggested here, but for those of `own`, is as usual. It names none. Never beside `usual` or a reason that moved a setting, but it may stand beside `own`. |

| `code` | When |
| --- | --- |
| `ok` | There is a suggestion. |
| `unsupported` | The robot keeps no settings of each room. |
| `unavailable` | The vacuum is not loaded or `entity_id` matches none, its features cannot be read, the rooms of the current map are not known, their settings were not read for this map and this version of its rooms (ask [`room_settings`](#roborock_dashboardroom_settings) first), the robot is or may be in SmartPlan, or a clean is open. |

## `roborock_dashboard/device_settings`

```json
{"id": 22, "type": "roborock_dashboard/device_settings", "entity_id": "vacuum.my_vacuum", "group": "dock"}
```

Has the integration read the [settings](#settings-of-the-vacuum-and-the-dock) of one group
(`dock`, `carpet`, `floor` or `robot`; of `camera` core has all, so nothing is read) that core does not have, each only if the robot has the setting,
all read-only. Of `dock`: `get_wash_water_temperature`,
`get_auto_delivery_cleaning_fluid` and `app_get_dryer_setting`. Of `carpet`:
`get_carpet_clean_mode`, `get_prop` with `get_status`, `get_carpet_mode`,
`app_get_carpet_deep_clean_status` and `app_get_robot_setting` (twice, by name), and
`app_get_init_status` for the robot's region, until it told it once since Home
Assistant started (also after a read of the [`room_settings`](#roborock_dashboardroom_settings)). Of `floor`: `app_get_robot_setting` (twice, by name),
`get_right_brush_stretch_status`, `get_stretch_tag_status`, `get_gap_deep_clean_status`,
`get_prop` with `get_status`, `get_dirty_object_detect_status` and
`get_pet_supplies_deep_clean_status`. Of `robot`: `get_voice_service_switch`,
`get_ap_mic_led_status`, `get_led_status`, `get_offline_map_status` and `get_dnd_timer`. The `get_prop` serves `carpet` and `floor` alike:
asked for one group, it is not asked again for the other within 10 seconds. The
answer comes before the reads and holds no values: these come with the live payload,
row by row. `row`, optional, is the `key` of one row (a text of 1 to 64 characters):
then only its read goes, and only if it has no value.

The reads go one by one, each right after the one before. Controls and live timeline
reads that are due go between them; a read that waits holds no control back and abandons
nothing. What the integration asks in the background (photos, the history, maps of past
cleans) waits until all of them are over. One that finds no turn within 60 seconds is
given up (`unread`). Nothing is read without a request, except around a change
([`set_device_setting`](#set_device_setting)), and of the answers only the region is
kept through a reload.

```json
{"code": "ok"}
```

| `code` | When |
| --- | --- |
| `ok` | The reads start, or run already; or none is needed: the last series of that group ended less than 10 seconds ago (also one cut short, whose rows stay `unread`), that row has a value, or none of the values of the group or the row needs a read of ours (core has them, or does not know them, and then their rows are left out). |
| `busy` | With `row` only: it has no value and was read less than 10 seconds ago. |
| `not_offered` | The robot has no such setting, or none of the group. |
| `unavailable` | The vacuum is not loaded or `entity_id` matches none, the last update of the core Roborock integration failed, what the vacuum and the dock can do cannot be read, or the integration is stopping. |

## `roborock_dashboard/schedules`

```json
{"id": 23, "type": "roborock_dashboard/schedules", "entity_id": "vacuum.my_vacuum", "panel": "schedule"}
```

Has the integration read the [schedules](#schedules-of-the-vacuum) that the vacuum keeps, all
read-only: `get_timezone`, `get_timer_summary` and one `get_timer_detail` per schedule, and
before them `app_get_init_status` until it told once, since Home Assistant started, where the
vacuum keeps its schedules. The answer comes before the reads: a code, and what a schedule may be set to. The
schedules come with the live payload. `panel` is the part of the card that shows them:
`schedule`, for which they are read again 10 seconds after the last reads ended, or `now`, the
next clean, 10 minutes after. With the `status` `unasked` they are read at once for both.

The reads go one by one, as those of [`device_settings`](#roborock_dashboarddevice_settings): controls and
live timeline reads that are due go between them, and the background waits until all are over.
A read that finds no turn within 60 seconds ends them; the time that a control or another read
of the card takes does not count. A schedule or the zone without an answer is asked once more.
A [change of a schedule](#switch_schedule) reads it by itself, whenever the last reads were.
When a schedule stays silent, or anything but the zone cannot be read, all of them are `unread`;
so they are with more than 20 schedules. Nothing is read without a request, and only where the vacuum keeps them is remembered
through a reload.

```json
{"code": "ok", "can_save": true, "takes_rooms": true,
 "modes": [{"mode": "smart_mode", "settings": [
   {"key": "fan", "options": [], "default": 110},
   {"key": "water", "options": [], "default": 209},
   {"key": "route", "options": [], "default": 306},
   {"key": "passes", "options": [], "default": 1}]}]}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `can_save` | boolean | Whether the vacuum takes a [`save_schedule`](#save_schedule), whoever asks: `can_change` of the live payload is about the user. True also while the vacuum did not tell yet where it keeps its schedules; the `status` `app` or `unread` tells then that there is nothing to save to. |
| `takes_rooms` | boolean | Whether a schedule may be of chosen rooms, not only of the whole home. |
| `modes` | list | The modes a schedule may have, as those of [`room_settings`](#roborock_dashboardroom_settings); `smart_mode` only for the whole home. Without `options` the `default` is what is sent, but for the passes: `passes` has no `options` on a vacuum that does not keep the passes as a setting (`passes_stored` of the live `cleaning`), and a schedule that has 2 there may keep them, so a form sends the passes that the entry has (in `vac_then_mop` and `smart_mode` always the `default`). |

These three come with `ok` and `busy`, unless what the vacuum can do cannot be read.

| `code` | When |
| --- | --- |
| `ok` | The reads start, or run already; or none is needed, as they ended too short a time ago for this `panel`, or the vacuum is known not to keep its schedules itself (`app`). |
| `busy` | They were not read (`unread`), and asked too short a time ago. |
| `not_offered` | The vacuum has no list of its schedules. |
| `unavailable` | The vacuum is not loaded or `entity_id` matches none, the last update of the core Roborock integration failed, what the vacuum can do cannot be read, or the integration is stopping. |

## `roborock_dashboard/refresh`

```json
{"id": 14, "type": "roborock_dashboard/refresh", "entity_id": "vacuum.my_vacuum"}
```

Has core's own refresh of the vacuum run once, so that its state shows what the
robot did after a call. The card sends it about 5 seconds after a call of its
own went through (a button, an action of the dock, a clean of rooms or zones, a job of
the dock ([`clean_tray`](#clean_tray), [`drain_tank`](#drain_tank)); not a setting), if
the call still waits for core's state. After a job of the dock it goes unless `dock_task`
of the [live payload](#live-payload) names one already, as it reads which job the dock
does. The integration runs it
on its own only once per clean, when the dock is done (see
[Live clean](../ARCHITECTURE.md#live-clean)); that one counts for the
10 seconds too, and while it runs this answer is `busy`. It is core's poll
brought forward (about 13 reads of the robot
through core's own objects), not a request of the integration: it takes none of
its slots and sends no command. It is read-only only while core holds every map
of the robot: at a change of state core reads the current map, and with a map
missing it would discover the home again and switch the robot's maps one after
the other. So without every map the answer is `unavailable`, not `busy`, and
nothing is run (the case of the persisted copy of core's maps that is empty or
unreadable while the one in memory is full is the one the map refresh after a
clean names, see [Live clean](../ARCHITECTURE.md#live-clean)). At most one per
vacuum every 10 seconds from the start of the one that ran, answered or not; if
core's own poll runs, this refresh follows it.

```json
{"code": "ok"}
```

| `code` | When |
| --- | --- |
| `ok` | Core's refresh ran (it logs its own failures). |
| `busy` | One runs, or one was run less than 10 seconds ago. Nothing was run. |
| `unavailable` | The vacuum is not loaded or `entity_id` matches none, the last update of the core Roborock integration failed, core does not hold every map of the robot, or the integration is stopping. Nothing was run. |

## `roborock_dashboard/map_rooms`

```json
{"id": 13, "type": "roborock_dashboard/map_rooms", "entity_id": "vacuum.my_vacuum"}
```

The room of each cell of the current map and the frame of its picture. The card
asks when `map_rooms_version` of the [live payload](#live-payload)
changes; it is never pushed. While the integration comes up, as after a reload,
the answer can be `null` or the error `not_found`: ask again, a few times at most,
when a later live payload still names a version. Read-only: it answers from the bytes of the map core already
holds for the current map (never those of another floor), as of the last update
of core, and sends nothing to the robot. Cells the robot marks as removed count
as no room.

```json
{"map": 0, "version": "208732d03d5584ab", "width": 8, "height": 6, "cells": "a13d2a2b3aca3b3ac2a2b3ac2a9", "labels": [{"id": 1, "x": 0.3125, "y": 0.5833}, {"id": 2, "x": 0.6875, "y": 0.5833}, {"id": 3, "x": 0.6875, "y": 0.25}], "frame": {"a": 400.0, "b": 0.0, "c": 250.0, "d": 0.0, "e": -300.0, "f": 400.0}}
```

The answer is `null` for a rotated map and without the bytes of the map (no
current map, or core holds none), and for bytes that are no usable map.

| Field | Type | Meaning |
| --- | --- | --- |
| `map` | integer | The flag of the map, as `control` takes it. |
| `version` | string | As `map_rooms_version` of the live payload. |
| `width`, `height` | integer | The size of the grid in cells. |
| `cells` | string | The room of each cell, left to right and top to bottom (the picture's own order), as runs: a letter and, when more than one cell, its count in digits. The letters are `abcdefghijklmnopqrstuvwxyzABCDEF` for no room (`a`) and for room 1, 2, 3 and so on (`b`, `c`, `d`...). A run goes on across the end of a line, and the runs add up to `width * height` cells. |
| `labels` | list | One place for each room's name, `{id, x, y}`: the middle of the cell of that room farthest from its edge, the room's most inner point (so strictly inside the picture and never outside the room, and in the middle of an L-shaped or irregular room, not at its edge; ties go to the cell nearest the middle of the room, then to the left one, then to the higher one), as fractions of the width and the height of the picture from its top left corner. |
| `frame` | object | `{a, b, c, d, e, f}`, the map from the picture to the robot's millimetres: `x_mm = a * x + b * y + c` and `y_mm = d * x + e * y + f` for a place `(x, y)` in fractions of the picture, from its top left corner. It is the inverse of how the obstacles are placed, so a pin, a room and a point sent back to the robot agree. |

## `roborock_dashboard/map_drawing`

```json
{"id": 29, "type": "roborock_dashboard/map_drawing", "entity_id": "vacuum.my_vacuum"}
```

The whole current map for a client that draws it itself, without core's picture or its
image entity. The client asks when `map_drawing` of the
[live payload](#live-payload) changes; it is never pushed. Read-only, for every
signed-in user as the rest of the live payload: it answers from the bytes of the map that
core holds, as of core's last update, and sends nothing to the robot. The error
`not_found` is that of `map_rooms`.

All of an answer is of one update of core, never of two maps. The answer may be newer than
the live payload last sent, with another `version` than the one it names (an update that
failed after the map was read sends no payload): it is the one to show, and the next
payload names it or a later one.

The layout of the home and the route of the vacuum go over the websocket with this
command. The integration never logs them, but with debug logging of Home Assistant's
own `websocket_api` they would be in its log, as every message is.

```json
{"code": "ok", "version": "3b1f0c5a7d9e2468", "map": 0, "held": false, "map_rooms_version": "208732d03d5584ab",
 "top": 100, "left": 200, "width": 10, "height": 6, "cells": "eNpj...",
 "labels": [{"id": 16, "x": 0.35, "y": 0.5833}],
 "frame": {"a": 500.0, "b": 0.0, "c": 10000.0, "d": 0.0, "e": -300.0, "f": 5250.0},
 "robot": {"x": 10350, "y": 5100, "angle": -45}, "dock": {"x": 10050, "y": 5200, "angle": 90},
 "route": {"points": "eNrb...", "flags": null},
 "limits": {"no_go": [], "no_mop": null, "walls": [[[10050, 5100], [10200, 5150]]], "thresholds": [], "no_carpet": null},
 "floors": {"16": {"kind": "wood", "angle": 90}},
 "carpets": {"areas": [[[10100, 5050], [10350, 5050], [10350, 5200], [10100, 5200]]], "cells": null, "cells_known": true},
 "furniture": [{"kind": 45, "points": [[10300, 5050], [10450, 5050], [10450, 5150], [10300, 5150]]}],
 "dirty": [{"kind": "wet", "points": [[10050, 5050], [10100, 5050], [10100, 5100], [10050, 5100]]}],
 "pins": [{"key": "0123456789abcdef", "x": 0.25, "y": 0.75}], "task_rooms": [16], "task_zones": null, "target": null}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | string | As `map_drawing.version` of the live payload: one version for everything in the answer. Two answers of one version are the same. |
| `map` | integer | The flag of the map. |
| `held` | boolean | Whether this is only the plan of the last map told, kept on patrol and for a while after it (see `map_entity` of the [live payload](#live-payload)). Then only the grid, the frame, the dock, `floors`, `carpets` and `furniture` are given: `labels` and `pins` are empty, and `map_rooms_version`, `robot`, `route`, `limits`, `dirty`, `task_rooms`, `task_zones` and `target` are null. No command may take a place on it. |
| `map_rooms_version` | string or null | The version of the rooms of the same map, as the live payload has it: what `control` takes for a place on this drawing. |
| `top`, `left` | integer | The place of the grid in cells of 50 mm of the robot's frame: `left` its first column, `top` its lowest row. `frame` says the same in millimetres. |
| `width`, `height` | integer | The size of the grid in cells. |
| `cells` | string | One byte for each cell, left to right and the top row first, `room << 3 \| kind`, packed (below). The room is 0 for none. The kinds: 0 outside, 1 a wall, 2 something the laser saw (also inside a room), or a value not known, 3 the scan, 4 inside but in no room, 7 the floor of the room. Cells the robot marks as removed are outside. |
| `labels` | list | As in [`map_rooms`](#roborock_dashboardmap_rooms). |
| `frame` | object | As in [`map_rooms`](#roborock_dashboardmap_rooms): from fractions of the grid to the robot's millimetres. |
| `robot`, `dock` | object or null | `{x, y, angle}` in the robot's millimetres; the angle in degrees as the robot tells it, null when it does not. Null when the map does not tell the place. |
| `route` | object or null | The way driven. `points`, packed: the steps from point to point in millimetres, the first one from (0, 0), as numbers `dx`, `dy` in base 128, the lowest 7 bits first, the bit 128 for "another byte follows", with the sign in the lowest bit (0, -1, 1, -2 as 0, 1, 2, 3). `flags`, packed: the robot's own byte for each point; null without them. Null when the map holds no route, not one that can be read, or `held`. |
| `limits` | object or null | `no_go`, `no_mop`, `walls`, `thresholds` and `no_carpet` (zones in which a carpet is not treated as one) in the robot's millimetres: a zone and a threshold as four corners `[x, y]`, a wall as its two ends. Each is null when it is not known, which is not the same as none, by the rules of `map_limits` of the live payload, but `thresholds` and `no_carpet` count for themselves (100 each). |
| `floors` | object or null | By the id of a room what its floor is made of: `kind` is `wood` or `tile`, and `angle` says how planks lie, 0 along x and 90 along y (0 also when the vacuum does not say). A room with another floor, or one that is not told, is left out. |
| `carpets` | object or null | `areas`: the carpets as four corners each, which the user drew or the vacuum found, each once and without specks under 0.25 m²; null when they are not known. The map keeps the two in lists of their own: when one of them is damaged, those of the other are given, so some may be missing. `cells`: one byte for each cell as in `cells` above, packed, 1 for a carpet, without groups of fewer than 40 cells; null when there is none or they are not known, which `cells_known` tells. A carpet may be in both. |
| `furniture` | list or null | `{kind, points}`: the vacuum's own number of what it is (45 a bed, 46 a sofa; a client must expect others) and its four corners, which may be turned. |
| `dirty` | list or null | The places that the vacuum found dirty, `{kind, points}`: `dry` or `wet`, and four corners. Not yet seen on a real robot: compared with the app plugin only. |
| `pins` | list | `{key, x, y}` of the obstacles of the live payload, in fractions of the grid; empty when they are not known too, also when this update could not read them and the live payload keeps the earlier ones. |
| `task_rooms` | list of integers or null | As in the live payload. |
| `task_zones` | list or null | The zones of the clean, four corners each, only while a clean of zones runs, also paused; else null, and when not all of them are known. |
| `target` | list or null | The place `[x, y]` that the vacuum was sent to, only while it is on its way there. |

All of `limits`, `floors`, `carpets`, `furniture`, `dirty`, `task_zones` and `target` are in the robot's millimetres. A part is null when the map does not tell it, holds more than 100 of it or has it damaged, and an empty list when there is none.

A packed text is base64 of zlib-deflated bytes.

Without a drawing:

```json
{"code": "none", "reason": "no_map"}
```

| `reason` | When |
| --- | --- |
| `rotated` | The map is rotated in the Roborock app. |
| `no_map` | No current map, or core holds no bytes of it. Also after a restart of Home Assistant during a patrol. |
| `no_grid` | The map holds no usable grid. |
| `unreadable` | The bytes are no map file, or reading them failed. |

## `roborock_dashboard/wet_dry_devices`

```json
{"id": 31, "type": "roborock_dashboard/wet_dry_devices"}
```

Returns `{"devices": [...]}`: the ids that Home Assistant gave to the devices of the wet-dry vacuums which the
integration follows now, for a card added from the card picker. The list is empty while the integration is not loaded or when there are none.

## `roborock_dashboard/subscribe_wet_dry`

```json
{"id": 32, "type": "roborock_dashboard/subscribe_wet_dry", "device_id": "0123456789abcdef0123456789abcdef"}
```

`device_id` is the device in Home Assistant's registry. The command first returns an empty result, then sends an event
message with the state, and another one at every change of it (about every 3 s during a drying). Each message
carries the whole state. Nothing is asked of the vacuum: it tells its changes by itself.

`{"state": "waiting"}` comes while there is nothing to show: the core Roborock integration has not set the vacuum up (yet), or
the integration is being loaded again. The subscription stays, and the state follows by itself. Errors:
`not_found`, there is no such device or it is none of the core Roborock integration; `not_wet_dry`, it is another
kind of vacuum, a washing machine or the dock of a robot. While core has not set the device up its kind is not known,
so a wrong choice may be told as `waiting` until the client subscribes again.

Times are Unix times in seconds, by the clock of Home Assistant. What is not known is null. `state` is `ready` with:

| Field | Type | Meaning |
| --- | --- | --- |
| `now` | integer | The time at which this was sent. A client counts from it, not from its own clock, which may be wrong: the time now is `now` plus what passed since the message came. |
| `model` | object | What the model has, each a boolean: `basic`, a model that the integration does not know or the app does not offer, so without a mode, a program and the settings of its sessions; `adjustable`, suction and water can be chosen (else there is nothing to say of them); `eco_suction`, suction 2 is called "eco", else "gentle"; `program`, it has settings of the self-clean and the drying. |
| `connection` | string | What the vacuum last told of its own connection: `online`, `offline`, or `unknown` until it spoke since the start. |
| `last_seen` | integer or null | When the last message of the vacuum came, also before the start. |
| `fresh` | boolean | Whether `phase` is that of now. False from a gap, in which messages may have been missed (a start, `offline`, or a lost connection of Home Assistant to the cloud), and while the vacuum sleeps off its dock, which is no gap, until the vacuum tells its state again. Then `phase` and `code` are the last known ones, and `session` and `run` are null, but for a vacuum asleep in a pause (see `session`). |
| `gap` | boolean | Whether there was a gap after the clean of `last`, so there may have been a newer one that nobody saw. |
| `phase` | string or null | What the vacuum does: `docked`, `cleaning`, `off_dock`, `self_cleaning`, `self_clean_paused`, `drying`, `scheduled`, `handheld`, `combo` or `unknown`. Null after a start until it tells. |
| `code` | integer or null | The code of the last state it told, to show with `unknown`. |
| `phase_since` | integer or null | Since when it is in `phase` without a gap or a sleep; null while not `fresh`. |
| `battery` | object or null | `level` in percent, and `at`, when that came; null for a value that core had at the start. |
| `error` | object or null | `code`, 0 for none, and `at`, when that came. |
| `mode` | object or null | The mode set for cleaning: `mode` (1 auto, 2 max, 3 sponge, 4 eco, 5 hot water, 6 steam, any other is unknown), `suction` and `water`, see the codes below. Null suction or water: not known, or not to be chosen in this mode (only auto has both, and sponge a suction). Null for a `basic` model. |
| `program` | object or null | The stored settings of the dock, for the next runs: `temperature` and `intensity` of the self-clean, see the codes below, and `drying`, see there too. |
| `controls` | object or null | What may be asked of the dock and of the vacuum now with [`wet_dry_control`](#roborock_dashboardwet_dry_control), see below; null for a `basic` model. |
| `run` | object or null | The self-clean or the drying that goes on, also a paused one, see below. |
| `dry` | object or null | How the last drying ended: `kind` and `at`. `dried`: complete, and on the dock since. `last_complete`: complete, but not all that came after it was seen. `stopped`: seen to stop before that, at `percent` (null in the others). `until`: it is over, nobody knows whether it was complete, as always when the vacuum did not say by the end of that drying that it tells the percent. Null without one, during a drying or a self-clean, and when a complete one was followed by something that wets the brush. |
| `self_clean` | object or null | That the last clean had no self-clean: `kind` is `none`, or `unseen` when there may have been one in a gap. To be said only from the time `from` on, which may lie ahead for `none`; `unseen` is said at once, without a look at `from`, which is the time of the gap. `planned` is the time at which the dock may still start by the schedule of the app: the first one after the vacuum was docked, if that is at most 24 hours later. `from` is then at least 10 minutes after it. Null without one, and with `unseen`. |
| `schedule` | object or null | The schedule of the self-clean that the Roborock app keeps on the vacuum, as the vacuum last told it: `on`, `time` as "HH:MM", and either `days` (0 is Sunday) or `date` as "MM-DD" for one that runs once; the others are null. All but `on` are null when it is off, when there is none and when one that runs once has passed. Null as a whole when it is not known. The time is as written in the schedule; the vacuum does not tell its time zone, so it is taken as that of Home Assistant. The vacuum runs it only if it was used before, and a change in the app shows only once the vacuum tells it. It cannot be changed here. |
| `parts` | list | The parts that wear, those whose use is known: `key` (`filter`, `brush`), `left_hours` of `life_hours`, and `percent` left. Both are rounded up. |
| `session` | object or null | The clean, self-clean or drying that goes on, as below, with a null `end`. A clean that is off the dock is paused, however long that takes: it goes on when the vacuum cleans again and is over once it does anything else, as on its dock, or after a gap. It is an open clean with the `phase` `off_dock` until then. That also holds when the vacuum falls asleep in the pause (`offline` about 5 minutes after its last use): `session` stays, with `fresh` false, and the next state tells what became of the clean. That state may come a minute after the vacuum woke up, so a short stay on the dock in between may pass unseen and two cleans be told as one. |
| `last` | object or null | The last clean that is over: `clean`, and `steps`, the self-cleans and dryings that belong to it, the oldest first; the last of them may still go on. Null while a clean goes on. |
| `earlier` | list | The cleans before that one, at most 3, the newest first, each as `last`. While a clean goes on they begin with the last one that is over. |

`drying` is how a drying is called: `kind` is `fast`, `quiet`, `turbo`, `deep`, or `minutes` with the number in `minutes`
(else null). It is null when the code is not known, and for a `basic` model.

The other codes, for every place in which they stand (compared with the app plugin; an unknown one is given as it came):

| Field | Codes |
| --- | --- |
| `suction` | 2 gentle, or eco with `eco_suction`; 3 standard; 4 turbo. The vacuum's own list goes from 1 to 6, but the app offers only these three. |
| `water` | 1 off, 2 low, 3 medium, 4 high. |
| `temperature` | 1 room temperature, 2 warm, 3 high, 4 steam. Which of them can be chosen depends on the model. |
| `intensity` | 1 standard, 2 deep, 3 smart (the vacuum chooses by the dirt). |

`controls`:

```json
{
  "buttons": [
    {"action": "start_self_clean", "blocked": "battery", "needs": 15},
    {"action": "start_drying", "blocked": null, "needs": null}
  ],
  "program": {
    "choices": {
      "temperature": [3, 4],
      "intensity": [3, 1, 2],
      "drying": [{"kind": "fast", "minutes": null}, {"kind": "quiet", "minutes": null}]
    },
    "editable": ["temperature", "intensity", "drying"],
    "locked": false,
    "next_time": false
  },
  "parts": true,
  "cleaning": {
    "mode": 1,
    "suction": {"value": 3, "choices": [2, 3, 4]},
    "water": {"value": null, "choices": [2, 3, 4]},
    "editable": ["suction", "water"]
  },
  "settings": {
    "rows": [
      {"key": "solution", "value": 2, "choices": [0, 1, 2, 3], "known": true},
      {"key": "volume", "value": null, "choices": null, "known": false},
      {"key": "screen_off", "value": {"on": true, "from": 1320, "to": 420}, "choices": null, "known": true}
    ],
    "editable": true,
    "locked": false
  }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `buttons` | list | The actions that fit what the dock does, in their order: `start_self_clean` and `start_drying` while `docked`, `pause_self_clean` (not on every model) and `stop_self_clean` during a self-clean, `resume_self_clean` and `stop_self_clean` while it is paused, `stop_drying` during a drying. Empty in any other state and in one that is not of now (`fresh` false or no connection). `blocked` is null, or why the battery holds a start back: `battery`, with the level it needs in `needs` (else null), `battery_vacuum` or `battery_unknown`, see the reasons of the command. |
| `program.choices` | object | The values to choose from for each setting, in the order of the app: `temperature` and `intensity` as codes, `drying` by its names. A setting without a choice on this model is missing, as is `drying` where it goes by the type of the dock while that is not known. The value set now is in `program` of the state, and may be none of these. |
| `program.editable` | list | The settings that may be changed now. During a self-clean `temperature` and `intensity` only on a vacuum that keeps them for the next one; none during a drying, off the dock or in a state that is not of now. |
| `program.locked` | boolean | Whether the user of this connection may not change the program: no administrator, with the [option](entities.md#options) "Who can change the settings of the vacuum" set to administrators only. Worked out at each payload. `editable` does not look at it. |
| `program.next_time` | boolean | Whether a self-clean is on or paused, so that a change of the program is for the next one. |
| `parts` | boolean | Whether the counter of a part may be reset: the vacuum is connected and its state is known and of now. |
| `cleaning` | object or null | The suction and the water of the cleaning mode that is on: `mode`, its code, `suction` and `water`, each with the `value` that is held and the `choices` (codes as in the table above), and `editable`. Null on a model on which they cannot be chosen, while the mode is not told and in a mode in which nothing is chosen. `water` is null in the sponge mode. A `value` is null when it is not known or is none of the choices. |
| `cleaning.editable` | list | `suction` and `water`, those that may be tried now: the vacuum is `docked` or `off_dock`, its state is of now, and it has told the value at some time. A change may still be refused, as with `not_known`. |
| `settings.rows` | list | The settings of what the vacuum does by itself that the model has, see below, also while none can be changed. |
| `settings.editable` | boolean | Whether they may be changed now: the vacuum is connected and its state is known and of now. |
| `settings.locked` | boolean | As `program.locked`: the user of this connection may not change them. |

A row of `settings.rows`: `key`, the `value` that is held, the `choices` to take it from (null for `volume` and `screen_off`), and `known`,
whether a value is held (else `value` is null). Any number counts, also one that is none of the `choices`, such as a `solution` of 99; only the
hours of `screen_off` have to be ones that the integration understands. A value from before a gap is held, so `known` is true. A change of
`screen_off` is then refused as `not_known`, as it is after a change of its three values that was not confirmed; the others go by the value held.

| `key` | `value` |
| --- | --- |
| `self_clean_docked`, `auto_dry`, `dirt_light`, `start_unlocked` | 0 off, 1 on: the self-clean as the vacuum is docked, the drying after a self-clean, the light that shows dirt, and the start of a clean as the handle is tilted (unlocked). On a model with a third choice of the light, `dirt_light` also has 2. |
| `solution` | The amount of cleaning solution, 0 to 3, 0 is off. |
| `wheel_assist` | How much the wheels help, 1 to 3. |
| `volume` | 0 to 100. |
| `screen_off` | `{"on": true, "from": 1320, "to": 420}`: whether the screen turns off in these hours, `from` and `to` in minutes after midnight, 0 to 1439. |

A model has only some of them, and a later integration may add keys and fields: a client leaves out a row that it does not know.

`run`:

| Field | Type | Meaning |
| --- | --- | --- |
| `kind` | string | `self_clean` or `drying`. |
| `percent` | integer or null | How far it is. Of a drying only when the vacuum says that it tells the percent. No self-clean of the vacuum this was tried on (an F25 Ultra) told one. |
| `minutes_left` | integer or null | How long a drying still takes; `estimate` says whether that is worked out from the percent (only for a fast drying of some models) and not told by the vacuum. |
| `estimate` | boolean | See `minutes_left`; false without one. |
| `at` | integer or null | When the message came that `percent` and `minutes_left` rest on; null without both. |
| `drying` | object or null | The mode of this drying, which may differ from the one in `program` after a change meanwhile. When the vacuum did not tell the mode of the run, it is the stored setting at its start. |

`minutes_left` is that of the time `at`, not of this message. It may also appear, vanish or change its source, with another `at` and `estimate`, when the
vacuum tells whether it gives the percent or the time (after a start that may come some seconds into the drying). So
take the two from the same message, always the newest. To show how long it still takes, count on from there:
`minutes_left` less the whole minutes in (the time now, counted from `now`) - `at`, never less than 1 while the drying goes on. `percent` is not
counted on.

A session (`session`, `clean` and each of `steps`):

| Field | Type | Meaning |
| --- | --- | --- |
| `kind` | string | `clean`, `self_clean` or `drying`. |
| `start`, `end` | integer | When it began and ended; `end` is null while it goes on. |
| `seconds` | integer | The time worked, without the pauses, up to the last message. |
| `start_unknown`, `end_unknown` | boolean | Its start or end was not seen, so it took at least `seconds`. |
| `lifted` | integer or null | Of a clean: when the vacuum was seen to leave its dock before it, never later than `start`. Null when that was not seen or it cleaned at once. |
| `pauses` | list | Of a clean: its pauses off the dock, each with `start` and `end`, the oldest first and none before `start`; empty for a self-clean and a drying. `end` is null only in the last one of an open clean that is paused now. The time between the last cleaning and the dock is no pause: `end` of the clean is the last time it stopped cleaning. |
| `mode`, `suction`, `water` | integer or null | Of a clean, as in `mode` above. |
| `temperature`, `intensity` | integer or null | Of a self-clean, as in `program`. |
| `drying` | object or null | Of a drying, as in `run`: also here it may be the stored setting. |
| `percent` | integer or null | Of a drying: the last percent it told; null unless the vacuum said, by the end of that drying, that it tells the percent. |
| `complete` | boolean or null | Of a drying: whether it went to its end; null while it goes on and when nobody can tell. |

To show the time worked of a `session` that goes on, add the time since the last message, but only while it works:

- while `phase` is `cleaning`, `self_cleaning` or `drying`: `seconds` + (the time now, counted from `now`) - `last_seen`, never less than `seconds`;
- while it is paused (`off_dock` or `self_clean_paused`): `seconds`.

Do not count from `start` or `phase_since`: the first has the pauses in it, the second only the time since the last one.
A session shorter than 30 seconds is stored but not given in `last` and `earlier` when both its start and its end were seen. With
`start_unknown` or `end_unknown` it is given, as it may have taken longer.

When the stored sessions cannot be read, the state looks like that of a vacuum without sessions (`last` null and `earlier` empty), and no new one
is stored. Only the debug log tells (`file unreadable, left as it is`).

## `roborock_dashboard/wet_dry_history`

```json
{"id": 33, "type": "roborock_dashboard/wet_dry_history", "device_id": "0123456789abcdef0123456789abcdef"}
{"id": 34, "type": "roborock_dashboard/wet_dry_history", "device_id": "0123456789abcdef0123456789abcdef", "before": "1796676000-clean"}
```

Returns the recorded cleans of a wet-dry vacuum with what its dock did after each, the newest first, 50 at a time. `before` (optional, at
most 40 characters) is the `key` of the last entry that the client has: the answer goes on after it. Nothing is asked of the vacuum, which keeps no history:
this is what Home Assistant recorded since version 0.23.0 of the integration. Errors, and `{"state": "waiting"}`, are as for
[`subscribe_wet_dry`](#roborock_dashboardsubscribe_wet_dry); a client that got `waiting` asks again. Otherwise `state` is `ready` with:

| Field | Type | Meaning |
| --- | --- | --- |
| `readable` | boolean | False when the stored sessions cannot be read. Then there are no entries, which does not say that there were no cleans. |
| `since` | integer or null | The start of the oldest entry of the whole history: nothing is known of the time before. Null without one, or when no clock was right. |
| `older` | boolean | Whether more entries follow the last one given. |
| `entries` | list | See below. Empty, with `older` false, also for a `before` that is not there any more: the client reads the list anew. |

A clean that goes on is no entry. A clean shorter than 30 seconds is left out as in `last` of the state, and its self-clean belongs to the clean before it.
An entry:

| Field | Type | Meaning |
| --- | --- | --- |
| `key` | string | What tells the entry from the others of this vacuum. |
| `clean` | object or null | The clean. Null for a self-clean or a drying that belongs to no clean, for example one started by hand, or whose clean is not recorded: it was missed, or it was the oldest of 10 000 sessions, the most that are kept, and went. |
| `steps` | list | The self-cleans and dryings of the clean, or those that ran alone, the oldest first. The last one may still go on. |
| `self_clean`, `drying` | string or null | What is known of the self-clean and of the drying after the clean, see below; null without a clean. |
| `waits_until` | integer or null | With `waiting`: from then on it is `none`, without a new answer. The same time as `from` of `self_clean` in the state, so it also waits for the schedule of the app. Null when nobody knows, also while a self-clean or a drying goes on. |

| `self_clean`, `drying` | Meaning |
| --- | --- |
| `done` | It ran, also when nobody can tell whether to its end, or whether it belongs to this clean (after the clock was set back). |
| `stopped` | It was seen to stop before its end. |
| `later` | It ran before the next clean, but began more than 2 hours after this one. |
| `waiting` | It goes on, also a paused one, or it is too early to say that there is none. A further run that goes on changes nothing of what an earlier one has given; the last one that is over within the 2 hours counts. |
| `none` | There was none, and nothing is known to have been missed. One limit: the vacuum tells a lost Wi-Fi in a pause off its dock like falling asleep, so a self-clean that it did until it came back is missed without a word of it. |
| `unknown` | None was seen, but messages may have been missed. Always so instead of `none` for a clean of a version before 0.26.0. |

A session here has the fields of [those of the state](#roborock_dashboardsubscribe_wet_dry) and:

| Field | Type | Meaning |
| --- | --- | --- |
| `changed` | boolean | Of a clean: the mode, the suction or the water was changed meanwhile; `mode`, `suction` and `water` are the last ones. |
| `error` | integer or null | The first error that came in it; null for none. |
| `battery_start`, `battery_end` | integer or null | The battery level in percent. |
| `stopped` | boolean | Of a self-clean: it ended without the drying that was set to follow. False also when that is not known, as in a session of a version before 0.26.0. |

## `roborock_dashboard/wet_dry_statistics`

```json
{"id": 35, "type": "roborock_dashboard/wet_dry_statistics", "device_id": "0123456789abcdef0123456789abcdef"}
```

Returns the figures of the same history, on the days of Home Assistant's time zone. Errors and `waiting` are as above. What is not known is null and in no
figure. A clean counts to the day it began. `state` is `ready` with:

| Field | Type | Meaning |
| --- | --- | --- |
| `readable` | boolean | As above. When false, `since`, `recent` and `total` are null and the lists empty. |
| `today` | string | The day of these figures, as `2026-12-25`. |
| `since` | string or null | The day of the oldest entry. |
| `recent_days` | integer | How many days `recent` covers, today included: 30. |
| `weeks`, `months` | list | The last weeks (from Monday) and months, the oldest first and the current one last, none before `since`. Each has `start` and `end` (its first and last day), `cleans`, `seconds` (the time of cleaning, without the pauses) and `partial`: a start or an end was not seen, so `seconds` is a minimum, or, with `cleans` 0, nobody knows whether there was a clean: messages may have been missed, or one that began in it still goes on. As nobody knows when a clean was missed, a gap makes every empty week and month between the sessions around it partial, not only the one in which it was; one after the last session does so up to now. A row of a version before 0.26.0 cannot tell that nothing was missed before it. |
| `recent` | object or null | `cleans`, `average` (the seconds of a clean whose start and end were seen; null without one), `without` (after how many no self-clean followed), `known` (of how many that is known, the ones `without` included) and `unknown`. A clean whose self-clean is awaited or goes on is in neither of the last two. |
| `total` | object or null | All that is recorded: `cleans`, `seconds`, `partial` and `self_cleans`, those that are over, also stopped ones and those that belong to no clean. |

## `roborock_dashboard/wet_dry_control`

```json
{"id": 36, "type": "roborock_dashboard/wet_dry_control", "device_id": "0123456789abcdef0123456789abcdef", "action": "start_self_clean"}
{"id": 37, "type": "roborock_dashboard/wet_dry_control", "device_id": "0123456789abcdef0123456789abcdef", "action": "set_program", "setting": "drying", "value": {"kind": "quiet", "minutes": null}, "seen": {"kind": "fast", "minutes": null}}
{"id": 38, "type": "roborock_dashboard/wet_dry_control", "device_id": "0123456789abcdef0123456789abcdef", "action": "reset_part", "part": "brush"}
{"id": 39, "type": "roborock_dashboard/wet_dry_control", "device_id": "0123456789abcdef0123456789abcdef", "action": "set_cleaning", "setting": "suction", "value": 4, "seen": 3, "mode": 1}
{"id": 40, "type": "roborock_dashboard/wet_dry_control", "device_id": "0123456789abcdef0123456789abcdef", "action": "set_setting", "setting": "solution", "value": 2, "seen": 1}
{"id": 41, "type": "roborock_dashboard/wet_dry_control", "device_id": "0123456789abcdef0123456789abcdef", "action": "set_setting", "setting": "screen_off", "value": {"on": true, "from": 1320, "to": 420}, "seen": {"on": false, "from": 1320, "to": 420}}
```

A user's request to the dock or the vacuum. It sends the vacuum one message, once, and nothing is ever sent again, also after silence. A client must not repeat it by itself either.

| `action` | Fields | What it does |
| --- | --- | --- |
| `start_self_clean`, `pause_self_clean`, `resume_self_clean`, `stop_self_clean` | none | The self-clean. Each goes only in the state that it needs (`buttons` of `controls`), so a tap on an old picture does nothing else. |
| `start_drying`, `stop_drying` | none | The drying, in the stored mode. |
| `set_program` | `setting`, `value`, `seen` | Stores one setting of the dock program, also used when the dock starts by itself. `setting` is `temperature`, `intensity` or `drying`, `value` one of its `choices`, and `seen` the value of `program` that the user saw, null when that was null: integers, and for `drying` the object with `kind` and `minutes`. |
| `set_cleaning` | `setting`, `value`, `seen`, `mode` | The `suction` or the `water` of the mode that is on. `value` is one of the `choices` of `cleaning`, `seen` the `value` that the user saw (null when it was null) and `mode` the `cleaning.mode` that the user saw: integers. Goes while the vacuum is `docked` or `off_dock`. |
| `set_setting` | `setting`, `value`, `seen` | One setting of what the vacuum does by itself: `setting` is the `key` of a row, `value` a new one, one of its `choices` (0 to 100 for `volume`), and `seen` the `value` of the row, null when it was null. For `screen_off` both are the object with `on`, `from` and `to`; `from` and `to` must differ while `on` is true, and switching it off takes the hours that are held. |
| `reset_part` | `part` | The counter of the `filter` or the `brush` starts again. That cannot be undone. |

The answer comes once the vacuum confirmed the request by what it tells, at most 10 s after the send. After a pause or a stop of a self-clean it
comes 3 s later than that, while the dock still collects dirty water; the new state is in the subscription before. It is a result with a `code`:

| `code` | Meaning |
| --- | --- |
| `ok` | The vacuum did it, or the setting was so already (then nothing was sent). Of a change of a setting, every value of the message that had to change came back. |
| `refused` | Nothing was sent, for the `reason` below. |
| `busy` | Another request to this vacuum is under way. Nothing was sent, and it does not wait for its turn. |
| `timeout` | The vacuum did not confirm. It may have done it all the same: the subscription tells, also later. |
| `unavailable` | Nothing was sent: the vacuum is not set up (yet), Home Assistant has no connection to the Roborock cloud, or, for a stop, the last status of the vacuum is older than 150 s. A vacuum that is offline itself is `state_changed`. |

They are judged in this order: a vacuum that is not set up (`unavailable`), `admins_only`, for an offered value of `set_program` a `seen` that is not the stored
setting (`settings_changed`), `busy`, no connection (`unavailable`), then the other reasons, and last the age of the status. The reasons of
`set_cleaning` come in this order: `not_offered` for a model without it, `state_changed`, `not_known` for the mode, `settings_changed` for the mode,
`not_offered` for the mode or the value, `not_known`, `settings_changed`. Those of `set_setting`: `not_offered` for a setting that the model lacks,
`state_changed`, `not_known`, `not_offered` for the new value, `settings_changed`, and last `not_offered` for switching the hours of the screen off with
other hours.

| `reason` | Meaning |
| --- | --- |
| `admins_only` | `set_program` and `set_setting` only: the user may not change it (`locked`). The suction and the water are for every user. |
| `state_changed` | The vacuum does something else than the action needs, or its state is not of now. |
| `battery` | The battery is below the level that this start needs, which is in `needs`: `{"code": "refused", "reason": "battery", "needs": 15}`. |
| `battery_vacuum` | The vacuum itself says that it may not start yet. |
| `battery_unknown` | The battery level, or whether the vacuum lets it start, is not known. |
| `not_offered` | The model does not have this action, setting, value or part, or the mode that is on does not. |
| `settings_changed` | The setting is not the one in `seen` any more, or the mode is not the one in `mode`. |
| `not_known` | The vacuum has not told what the change needs: the value, or since the last gap the mode (`set_cleaning`) or the hours of the screen (`screen_off`). The three values of the screen are also not told after a change of them that was not confirmed. The integration then asks the vacuum for it, under the limits of that query. Nothing was sent and nothing waits: the user may try again once the state shows the answer. |
| `next_time_only` | During a self-clean: this vacuum would have to end it for the change. |

Errors are `not_found` and `not_wet_dry`, as for [`subscribe_wet_dry`](#roborock_dashboardsubscribe_wet_dry), and `invalid_format` for a malformed request, such as
a field that is not of its action or a number that is no integer.

## Errors

| Code | When |
| --- | --- |
| `not_found` ("Vacuum not found") | The entity does not exist, has no device, or its device is not a vacuum this integration currently manages (for example while the integration is not loaded). `photo_update`, `photo_delete`, `obstacle_photo` and `record_map` answer `unavailable` instead (for a photo change `not_found` says only that the photo is gone), and the last two have codes of their own ([`obstacle_photo`](#roborock_dashboardobstacle_photo), [`record_map`](#roborock_dashboardrecord_map)). |
| `not_found` ("Vacuum not found"), `not_wet_dry` ("Not a wet-dry vacuum") | `subscribe_wet_dry`, `wet_dry_history`, `wet_dry_statistics` and `wet_dry_control` only, see [there](#roborock_dashboardsubscribe_wet_dry). |
| `not_found` ("Record not found") | `record` only: the id is neither stored nor in the robot's list of past cleans. |
| `unavailable` ("Record not available now; try again later") | `record` only: the record is not stored and cannot be read now, or `fetch` is false (see above). |
| `unavailable` ("Not available now") | `subscribe_statistics` only: the first payload could not be worked out. The client may subscribe again. |
| `admins_only` ("only an administrator may delete photos") | `photo_update` and `photo_delete` only: the user may not delete photos (`can_delete_photos`), and the request would delete one or take the star that alone keeps it. Nothing was changed. |
| `not_found` ("no such photo") | `photo_update` and `photo_delete` only: there is no saved photo with this `uid`. |
| `unavailable` ("the index is unreadable", "the index was not written" or "Vacuum not found") | `photo_update` and `photo_delete` only: the list of saved photos cannot be used or written, or the vacuum is not loaded or `entity_id` matches none. Nothing was changed. |
| `invalid_format` | The request is malformed, for example `entity_id` is missing or not an entity id (Home Assistant's standard check), `limit` is out of range, `record_id` is not an integer, `fetch` or `starred` is not a boolean, `uid` is not 20 lowercase hexadecimal digits, or a [`control`](#roborock_dashboardcontrol) has another `action` or fields outside those of its action (so has [`wet_dry_control`](#roborock_dashboardwet_dry_control)). |

`record_map` has its own [codes](#roborock_dashboardrecord_map): it answers
`unavailable` for a vacuum that is not loaded, like `obstacle_photo`,
`photo_update` and `photo_delete`. `map_rooms` answers `null` for what it cannot give, `map_drawing` the code `none`, and both `not_found` for an unknown vacuum. `control`, `read_cleaning`, `clean_order`, `room_settings`, `room_advice`, `device_settings`, `schedules` and `refresh` answer with a
result for every outcome, also for a vacuum that is not loaded; only
`invalid_format` is an error of them.

The [debug log](troubleshooting.md#log-messages-to-look-for) says why a record
or its timeline was not read, and why a photo change was refused.

The history, statistics, record and photo results hold no device ids, nor do the state, the history and the statistics of a wet-dry vacuum;
`wet_dry_devices` gives only those of Home Assistant.

## Reloads

A subscription survives a reload of the integration (for example after changing
the options, or after the core Roborock integration reloads): it moves to the
new manager of the same vacuum and sends its payload.

The card of a wet-dry vacuum is told in between that it waits (`{"state": "waiting"}`), also when the vacuum does not come back.
The limitation below is not one of `subscribe_wet_dry`.

Limitation: a manager that stops and is never replaced (for example when the
integration is removed or disabled, or the vacuum does not come back) does not
notify subscribers. They keep the last payload until they subscribe again, so a
client should resubscribe when the connection drops.
