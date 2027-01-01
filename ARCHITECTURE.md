# Architecture

What each part does and how data moves. The rules are in
[AGENTS.md](AGENTS.md). Keep this file up to date: a pull request that changes
modules or data flow changes it too. `tests/repo/test_architecture.py` checks that
every module of the integration is named here and that the named files exist.
What users see is described in [docs/](docs/README.md). `docs/design/` is
contributor material, the card's mockups
([docs/design/card](docs/design/card/README.md)), not user documentation.

## The integration

Paths are relative to `custom_components/roborock_dashboard/`.

| Module | What it does |
| --- | --- |
| `__init__.py` | Setup and unload. Registers the card, the websocket commands and the photo and past map views once, attaches a manager to every V1 coordinator and to every one of a wet-dry vacuum of every core Roborock entry (existing and announced later; see [Attaching](#attaching)) and stops it with the entry, also when the setup fails or is cancelled (`async_on_unload`), retries while no core entry is loaded (and shows a repair issue while none is set up or all are disabled), reloads when a core entry unloads or the options change, loads and prunes the saved photos of every vacuum it noted and loads its past map and layer stores, and deletes the histories, photos, maps, layers, clean rows and wet-dry sessions when the integration is removed. |
| `manager.py` | `VacuumManager`, one per vacuum: follows core's coordinator, schedules timeline, record and photo requests, including those a user asks for (a record, or the photo of an obstacle on the map, `async_obstacle_photo`), asks core once after a clean, and after the vacuum saved its map, for a refresh of its current map (see [Live clean](#live-clean)), runs core's own refresh of the vacuum on a client's request (`async_refresh_state`, see [Writes to the vacuum](#writes-to-the-vacuum)) and once per clean when the dock is done (`_schedule_core_refresh`, see [Live clean](#live-clean)), and notifies its listeners of the live state. It also reads and keeps the map of each finished clean, in the background and for a user's open of a record (`async_past_map`, see [Maps of past cleans](#maps-of-past-cleans)). It holds the vacuum's `PastMapStore` (`past_maps`) and `LayerStore` (`layers`): it prunes both to the history's records at the start, keeps the layers of a kept map from the same answer and reads them back once for a map kept without them, and flushes both and tells the history's change listeners of a kept map. It also holds the vacuum's `CleanRowStore` (`clean_rows`) and keeps it up in the background (`_request_rows_sync`, see [Clean rows storage](#clean-rows-storage)). It also reads the settings of the vacuum and the dock that core does not have, for a client (`async_read_device_settings`), holds what our controls set of them, tells whether a clean runs (`task_running`) and keeps what is learned of a robot once per run (`ROBOT_RUNS`; see [Settings of the vacuum and the dock](#settings-of-the-vacuum-and-the-dock)). It reads the schedules of the vacuum for a client (`async_read_schedules`) and around a control of one (`async_find_timer`, `async_timer_ids`, `async_robot_now`), and takes what a control found (`note_timer`, `note_timer_ids`, `doubt_schedules`, for a save also `note_save` and `forget_save`; `schedule_entry` shows it in the answer; see [Schedules of the vacuum](#schedules-of-the-vacuum)). It says which job of its own the dock does (`_follow_dock_task`, see [Live clean](#live-clean)) and watches one that we started (`note_dock_action`, see [Jobs of the dock](#jobs-of-the-dock)). |
| `photos.py` | `PhotoCollector`, one per vacuum: which obstacle photo of the current map is asked next (`next_job`, sending nothing), running that one request and keeping the answer (`async_run`), the request of a tap (`async_tap`), the pictures held in memory, expiring old photos, the photo failures counted for the Home Assistant run, and the vacuum's pause of photo and map requests as the requests and core's map show it (`may_send`, `note_timeout`, `note_answer`, `observe_core_map`). |
| `patrol_photos.py` | `PatrolPhotos`, one per vacuum: the request for the photos of one place of a recorded patrol, its failures, and the pictures in memory, those of one patrol ([The photos of a patrol](#the-photos-of-a-patrol)). |
| `quiet_replies.py` | `QuietReplies`: a filter that keeps the answers about the photos of a patrol out of the log of the library's device, while a request runs and a while after ([The photos of a patrol](#the-photos-of-a-patrol)). |
| `request_pause.py` | `RequestPause`, one per vacuum in `PhotoRun`: the row of timeouts, the steps of the pause and its probe, the signs that MQTT works, the map timeouts per record and the photos asked again after a timeout (`retry_delay`). Pure state with the time passed in; it sends and logs nothing. |
| `activity.py` | Clean activity from core's status trait: `is_clean_open` (what core reports), and `CleanActivity` with the start and end of a clean (also one seen from the state before core reports it), the dock tail and the history gate, `DockMapRefresh`, when the one map refresh after a clean is due (`is_on_dock`), and `SavedMapRefresh`, when the one after a save of the map is. It sends nothing and does not log. |
| `live.py` | `LiveClean`, the state the listeners receive: its fields from the status trait, the current room, the obstacles of the map, the version of its rooms (`map_rooms_version`), the rooms of a room clean that runs (`task_rooms`), the no-go zones, no-mop zones and walls of the map (`map_limits`), which drawing of the whole map there is (`map_drawing`, a `DrawnMap`: its version and map), what the card's buttons and warnings need of core's status (`clean_open`, core's open clean, which `active` may run ahead of; `returning`; `unknown_errors`; `dock_tray`, whether the dock has a cleaning tray, from the library's dock features on `source.py`'s `dock_has_tray`; `back_type`, why the robot goes to its dock; `control_features`, which actions the robot has), the rows of the settings of the vacuum and the dock (`DeviceRow`, which the manager fills), the job the dock does (`dock_task`) and those it can be told to do (`DockAction`, both from the manager), the schedules of the vacuum with the clean it starts next (`ScheduleView`, from `schedules.py`), and which timeline events are new. |
| `notes.py` | `StatusNotes`, what Now says that is no fault (when a paused clean may end, the hours of do not disturb, what the robot reports of its map, the wait for off-peak hours), and `status_notes`, which works it out from core's status trait and what `source.py` tells of core's timers; pure, a fact that is not known gives none. |
| `schedules.py` | `ScheduleBook`, the schedules of one vacuum as last read, in memory only: whether a client's request may have them read (`may_ask`), what a series of reads brought (`begin`, `expect`, `add`, then `read`, `in_app` or `failed`), what a control read of one meanwhile (`note`, `gone`), when they are in doubt (`observe`, `doubt`), the ids of the patrols (`patrols`), and what the card shows of them with the next clean (`view`) or of one (`entry`). No request, no Home Assistant import |
| `map_bound.py` | `MapBound`, a value of the robot kept in memory for one map and the version of its rooms (the cleaning order, the settings of each room): what answers a client without a request within `MAP_READ_FRESH_SECONDS`, the one read that keeps or drops an answer, what a control stored, and a reason not to trust the robot's answer now (`withheld`), with which nothing is asked, kept or given. No Home Assistant import |
| `map_view.py` | `record_view`, which makes one out of the kept layers of a record (`record_drawing`), and `MapView`, what the answer of `map_drawing` is made of, all of one core update: the drawing (or `MapDrawingNone` with the reason why there is none), whether it is only held for a patrol, the rooms with their names, the pins, the rooms of the task, and its zones or its target while that job runs, and one `version` for all of it; `drawn` is the `DrawnMap` of the live payload. The manager replaces it in one go. |
| `options.py` | The options of the options flow as the integration reads them: the numbers with their defaults and limits, the switch "Save obstacle photos", on only when it is true, the switch "Keep maps of past cleans", on unless it is false, and who may change the settings of the vacuum (`change_device_settings`), everybody unless it is set to administrators, and those of the camera with deleting photos (`change_camera_settings`), administrators unless it is set to all; `may_change` takes the one of the group, and `async_user_may_change` asks it for the user of a call of an action: a call without a user (an automation, HomeKit) may, and a user that is not found may not. |
| `source.py` | `CleanDataSource`, the protocol for where clean data comes from, and `RawCommandSource`, which implements it with core's properties and command channel; also the one door for a control's commands (`async_send`) and the features the controls depend on (`features`), and for the settings of each room the read of their table (`room_settings`), and for the settings of the vacuum and the dock what the two can do (`device_facts`), the values core has (`core_device_values`) and our own reads of the others (`async_read_device`) and of the robot's status before a change (`async_robot_status`), and the reads of the schedules the robot keeps (`async_robot_init`, where it keeps them, `async_timezone`, `async_timer_ids`, `async_timer`), with `RobotRun`, what is read once per run of Home Assistant (the robot's region, and whether it was asked, and from the same answer whether the robot itself keeps its schedules, `schedules_on_robot`). Also `WetDrySource`, which listens to a wet-dry vacuum and sends it a query or a command (see [Listening to a wet-dry vacuum](#listening-to-a-wet-dry-vacuum)). |
| `control.py` | The control command of the second path of the writes: the allowlist `RULES`, that is `COMMANDS` (the rows by action: `set_setting`, the cleaning settings and the passes, `rooms`, a clean of the chosen rooms, `zones`, a clean of drawn zones, `reset_part`, a part's counter, `order`, the cleaning order of the rooms, `set_room_settings` and `reset_room_settings`, the settings of some rooms, or of all of them deleted, `custom_rooms` and `custom_zones`, a clean of rooms or zones with settings of their own, `whole_home`, a clean of the whole home, `clean_tray` and `drain_tank`, the jobs of the dock, `switch_schedule`, `delete_schedule` and `save_schedule`, a schedule that the vacuum keeps, and during a clean `skip`, `add_area` and `back_to_clean`) and `DEVICE_RULES` (a row for each setting of the vacuum and the dock, for the action `set_device_setting`), its rows (`CommandRule`, found by `rule_of`), what a row checks against (`ControlContext`), the answers (`ControlResult`) and `async_control`, which builds and sends in the manager's control slot. |
| `history.py` | `CleanHistory`, the history of finished cleans of one vacuum: sending one request at a time (a record or its timeline), by the fill or on demand, second reads of early records and notifying listeners. |
| `history_jobs.py` | The order of the requests: which record or timeline comes next. |
| `history_cache.py` | `HistoryCache`, the records, their timelines, silent ids and second reads held in memory: which ids belong in it, the request order of missing records and pruning. |
| `history_timelines.py` | `HistoryTimelines`: which cached records still lack their timeline, and the failed reads of those. |
| `history_entry.py` | `HistoryEntry`: the summary and the result (completed or interrupted) of a cached record, which the "Clean finished" event and the websocket share, and whether it is of a patrol. |
| `history_file.py` | The persistence of a history: the store key, loading with validation, saving and removal of the `Store`. |
| `photo_store.py` | `PhotoStore`, the saved obstacle photos of one vacuum: their files, the index of them and of the deleted ones, pruning, and the deletion of all of a vacuum's photos. |
| `past_map_store.py` | `PastMapStore`, the kept maps of past cleans of one vacuum: the PNG of each and an index with its obstacles, retention by the records the history holds, and the deletion of all of a vacuum's maps. Beside the map of a patrol a small file with its places that have photos. |
| `clean_rows.py` | One row of figures per finished clean (`CleanRow`): `build_row` works it out of a record, its timeline, its kept map and its layer file, `merge_rows` fills a known row in without losing a value, `to_json` and `from_json` store it, and `CleanRowStore` keeps the rows of one vacuum for good in a `RowStore` (see [Clean rows storage](#clean-rows-storage)). |
| `row_store.py` | `RowStore`, rows with a key in one file of a Home Assistant store: the load that leaves a file it cannot read as it is, the upsert with a limit, the delayed save, the flush that reads the file back, and the change listeners. What a row is, and how it is written, read and merged, its caller gives; the check of a stored number (`is_int`) and of a row that the load would refuse (`why_unloadable`) are there for them. |
| `wet_dry_store.py` | `WetDrySessionStore`, the cleans, self-cleans and dryings of one wet-dry vacuum kept for good in a `RowStore`, and `async_delete_wet_dry_sessions` (see [Wet-dry sessions storage](#wet-dry-sessions-storage)). |
| `wet_dry_manager.py` | `WetDryManager`, one per wet-dry vacuum: its state out of its messages (the last value of each data point with the time it came, the phase and since when, the values of the current run), the gaps in which messages may have been missed, the sessions that it hands to the store, the one query with its tries, the first with the settings of the vacuum and the others without them, also asked at once when a user's change needs what was not told since the last gap (see [Following a wet-dry vacuum](#following-a-wet-dry-vacuum)), and what a user's request needs of it (see [Writing to a wet-dry vacuum](#writing-to-a-wet-dry-vacuum)). Also `async_get_wet_dry_managers`, the managers of the loaded entries (all are in `WET_DRY_MANAGERS` of `const.py`, by the id of our entry), and `is_wet_dry`, whether a coordinator of core is of such a vacuum. |
| `wet_dry_control.py` | `async_wet_dry_control`, a user's request to a wet-dry vacuum or its dock: one at a time, judged by `parsing/wet_dry_commands.py`, sent once, cancelled while it still waits for the connection when the state or the cleaning mode that it needs is over, and confirmed only by what the vacuum tells after it, and its answer `WetDryResult` (see [Writing to a wet-dry vacuum](#writing-to-a-wet-dry-vacuum)). One refused as `not_known` has the manager ask the vacuum, and is never sent later. |
| `wet_dry_statistics.py` | The figures of a wet-dry vacuum out of the entries of its history, as pure functions (`wet_dry_statistics`): its weeks and months by `periods.py`, how many of the last 30 days' cleans no self-clean followed, out of those of which that is known, and the totals. A period without a clean in which messages may have been missed, by the gaps between the sessions, is `partial`. What is not known is `None` or in no share, never 0. |
| `periods.py` | The days, weeks and months that the statistics of the robots and of the wet-dry vacuums both count by, as pure functions: the day of a time in the zone the caller names (`day_of`, `counted_day`, never after today), whether a time can be one at all (`has_day`), the last 30 days (`is_recent`) and the starts of the newest weeks or months (`period_starts`). |
| `statistics.py` | What the rows come to, as pure functions: the weeks and months (`periods`, by `periods.py`), the most frequent obstacles and errors of the last 30 days (`ranked_obstacles`, `ranked_errors`), the cleaning per day (`pace`) and per map how often and when each room was cleaned (`map_stats`, see [Statistics of the rooms](#statistics-of-the-rooms)). The days of each room of the current map come from the same rules (`room_past`, for `room_advice.py`). `statistics_view` puts them all together for one day (`StatisticsView`). A day is one of the zone the caller names; what is not known is `None`, never 0. No request, no Home Assistant import |
| `room_advice.py` | The settings suggested for each room, as pure functions: `past_clean` takes from a record and its timeline what the rule needs, `room_advice` gives for each room the settings of three goals with their reasons, and its time (see [Suggested settings of each room](#suggested-settings-of-each-room)). No request, no log, no Home Assistant import |
| `layer_store.py` | `LayerStore`, the layers kept of the past cleans of one vacuum and patrols (the plan, the route and where it mopped, see `parsing/map_layers.py`): one gzip file per record, no index, never overwritten, files that an interrupted write left deleted at the load, pruning by the records the history holds, and the deletion of all of a vacuum's layers. |
| `past_map_view.py` | `PastMapView`, the HTTP view that serves the picture of one kept map of a past clean to a signed-in user, for a record the history still holds, and `past_map_url`, its path. |
| `links.py` | `SignedLinks`, the signed links one websocket connection gets to pictures that Home Assistant serves (photos and maps), kept until half their life is over, and `connection_links`, which keeps them with the connection. |
| `photo_view.py` | `PhotoView`, the HTTP view that serves one picture, saved or held in memory, to a signed-in user, and `photo_url`, its path. |
| `websocket_wet_dry.py` | The commands for wet-dry vacuums, for every signed-in user: `subscribe_wet_dry`, the state, the settings, the parts, the last cleans and what may be asked of one and its dock, `wet_dry_history` and `wet_dry_statistics`, its recorded cleans and their figures, `wet_dry_control`, a user's request to it, and `wet_dry_devices`, the Home Assistant devices of all of them for a card added from the card picker ([docs/websocket.md](docs/websocket.md), see [What the card of a wet-dry vacuum gets](#what-the-card-of-a-wet-dry-vacuum-gets)). |
| `websocket_photos.py` | The commands that list, star and delete the saved photos and give the photo of an obstacle on the map, with the signed links of their pictures ([docs/websocket.md](docs/websocket.md)). And `patrol_photos`, the photos of a patrol at one place. |
| `media_source.py` | The media source of the saved photos: their folders in Home Assistant's Media panel and the link a photo resolves to. |
| `record_retries.py` | The failed requests, of records and of timelines apart: the retry delay and limit, the long wait of a given-up id (`resting`), and records that wait for the end of the dock work. |
| `history_progress.py` | The log lines about how far a history is, written on change. |
| `entity.py` | `DashboardEntity`, the base of the entities, linked to the vacuum device core registered, available exactly when the vacuum is (writing its state on a change), and `LiveDashboardEntity` for those following the live clean; `WetDryEntity`, the base of those of a wet-dry vacuum, disabled by default and available while the vacuum can be heard. Adds the entities of each manager once that device exists (`async_add_manager_entities`, `async_add_wet_dry_entities`). |
| `event.py` | The event entities: "Clean timeline", one event per new timeline step, and "Clean finished", one per clean newly added to the history, none for a patrol; of a wet-dry vacuum "Drying finished", one per drying that was seen to be complete. |
| `binary_sensor.py` | "Needs a self-clean" of a wet-dry vacuum, by `needs_self_clean` of `parsing/wet_dry_view.py`. |
| `sensor.py` | The "Last clean event" and "Live timeline events" sensors. |
| `select.py` | `DockSettingSelect`, one per setting of the dock that core polls without an entity of its own (`dust_collection_switch`, `smart_wash`, `wash_towel_mode`), disabled by default: value and options from the rows of `LiveClean.device_settings`, a change through `async_control`, and every other end than `ok` as a translated error. |
| `websocket.py` | The commands that serve the live clean and the clean history to the card, among them `subscribe_statistics`, the figures of the cleans, `record_map` and the `past_map` of a record, `record_drawing`, that map for the card to draw, `control` with one schema per action, `map_rooms`, the room grid and frame of the current map, `map_drawing`, that whole map for the card to draw, `clean_order`, the cleaning order of its rooms, `room_settings`, their settings and what they may be set to, `device_settings`, which starts the reads of the settings of the vacuum or the dock, `schedules`, which starts those of the schedules the vacuum keeps and says what one may be set to, and `refresh`, which has core read the vacuum once more ([docs/websocket.md](docs/websocket.md)). Also `follow_manager`, with which every subscription moves to the manager that replaces its own after a reload. |
| `card.py` | Serves the built card bundle and registers it as a dashboard resource, or as an extra JavaScript URL with YAML-mode resources. |
| `config_flow.py` | The confirm-only config flow and the options flow. |
| `const.py` | Domain, option names, defaults and limits, timing constants and signal names. |
| `util.py` | `short_id`, the form in which device ids appear in logs. |
| `diagnostics.py` | The diagnostics Home Assistant offers for download, in every state in which it offers them (also while it retries, without managers): the version, the options as `options.py` reads them, the states of core's Roborock entries and, per vacuum under the first characters of its hash (and its `short_id`), the model, the source's features and the flags and counts of the live clean, the history, the photos, the past maps and their layers, the clean rows, how many weeks and months their statistics have, how many of our reads of the settings of the vacuum and the dock have a value or failed, how many schedules there are and whether they were read, and the manager's `job_in_flight`. A wet-dry vacuum has a list of its own (`wet_dry`): the model and whether its modes are known, whether we get its messages at all (`listening`), whether it is online, its state and whether that is sure, how many queries were confirmed as sent, whether the schedule of the app is on (`on`, `off` or `unknown`, never when it runs) and how many sessions are kept. A store that cannot be read gives no count. No ids, times, names, uids, links or bytes; each part of a vacuum that fails gives only its error type, and `async_redact_data` is a second guard. |
| `parsing/__init__.py` | The public names of the parsing package, the map parser's (`split_map_file`, `decode_map` and their records) among them. |
| `parsing/enums.py` | Timeline event types, payload field numbers and change sources; unlisted codes become `unknown`. |
| `parsing/models.py` | Timeline models: `CleanTimelineEvent`, `CleanTimeline` and `TimelinePage`. |
| `parsing/converter.py` | Turns a raw timeline response into a `TimelinePage`, and an event back into its raw form. |
| `parsing/record.py` | `CleanRecordDetail` and its parser: record responses of the robot, multi-phase merging, and the dict form kept in the store. `is_patrol`, the one rule that tells a patrol from a clean by its raw type. |
| `parsing/room_passes.py` | The passes of the rooms of a clean out of its timeline (`room_passes`, a `RoomPass` each): the time in the states of cleaning, whether the room was surely finished, and the settings and the kind of the room that the robot told at the start. `CLEANING_STATES`, the states of a robot that cleans, and `ROOM_IDS`, the numbers a room can have. The one rule for the time and the end of a room (see [Clean rows storage](#clean-rows-storage)). |
| `parsing/obstacles.py` | The obstacles of the maps: those with a photo (`ObstaclePhotoRef`, `obstacle_photo_refs`), those of one map placed on its picture (`MapObstacles`, `map_obstacles`), our id of a photo (`photo_uid`) and the translation keys of the obstacle types (`OBSTACLE_KEYS`, `obstacle_type`). |
| `parsing/past_map.py` | The map of a past clean: `PastMap` (its PNG and the obstacles placed on it, none for a rotated map, and the layers that `source.py` cut from the same answer), `past_map_from_content` which builds it from the library's parsed `MapContent`, and `PastMapUnavailable` with the reasons `empty` and `unparseable`. |
| `parsing/map_file.py` | The container of the robot's map file: `split_map_file` reads its header and cuts it into `MapBlock`s with every length bounded, and keeps the blocks before any damage (`MapFile.truncated`). Only `parsing/map_rooms.py`, `parsing/map_drawing.py` and `parsing/map_layers.py` use it. |
| `parsing/map_layers.py` | The layers of a past clean's map: `cut_layers` keeps of a map file only the blocks of `LAYER_BLOCKS` (charger, grid, path, clean zones, selected rooms, carpet and mopped flags, mop path flags, dirt rectangles, and of the plan the robot, the limits, the thresholds, the carpets, the floors, the furniture and the dirty places), without those of `CLEAN_MARKS` and the rooms for a patrol, byte for byte but for the names of photos in block 45, which are zeroed (the block is dropped when its records have another size), behind a new 20-byte header (`b""` when none is there; never an obstacle or photo block), `read_layers` splits such a file again, and `has_mopped` says whether block 17 marks mopped cells (bit 4; the marks stay in the robot's map, so they say something only of a clean that mopped; without the block it is no data). Only the log of the layers uses it. `LAYERS_VERSION` names what the file holds. It logs nothing. |
| `parsing/map_blocks.py` | The blocks of the map file with a known layout, decoded into typed records in millimetres (`decode_map` gives a `MapData`): the grid with its cell kinds, room boxes and the one conversion from millimetres to cells (`MapGrid`, `classify_cell`, `to_cells`), the carpet flags, the positions, paths, zones, walls and obstacles, and the smaller blocks. A block that does not fit its layout, a repeated one that is superseded and every block without a decoder stay as raw bytes in `MapData.raw`, a misfit with a `Problem` that names a fixed reason (`length`, `header`, `size`, or `records` for more than `MAX_RECORDS` of them) and never any bytes. `parsing/map_rooms.py` and `parsing/map_drawing.py` use the decoders of single blocks; the integration does not call `decode_map`. The thresholds (block 28) have the records of the no-go zones, as seen in a map file. The dirty places (42, and 45 with the name of a photo, which is never read) were compared with the app plugin only. |
| `parsing/map_drawing.py` | The whole current map for the card to draw: `read_map_drawing` gives a `MapDrawing` out of the bytes of a map file: every cell with its room and kind (`cells`, one byte each, top row first, the cells that the robot removed outside), the robot, the dock, the route with its flags, the zones, walls and thresholds, the floors by room, the carpets (`Carpets`: areas, each once and without specks, and cells in groups of 40 or more), the furniture, the dirty places, and the rooms, the zones and the target of the task, in the robot's millimetres. `read_layers_drawing` gives the same out of the kept layers of a record (whether they hold a whole plan is for `record_view` of `map_view.py`). It shares the grid, the frame and the limits with `parsing/map_rooms.py`, so the two agree. Only the grid is needed (`MapRoomsError` without it): any other part is `None` when it is missing or damaged, with a `Problem` for the log, but for the blocks that only some models or jobs have (`_OPTIONAL`). Of most kinds at most 100 are read, judged by the length. A filled block that is neither drawn nor known (`_EXPECTED_BLOCKS`) is named there too. `version` is a hash of the bytes and the flag; `held()` is the plan with its floors, carpets, furniture and dock, for a patrol; `packed` (base64 of deflated bytes, the route as steps) is made when first asked for and kept with the drawing. No repr shows a place, and it logs nothing. |
| `parsing/map_rooms.py` | The rooms of the current map for the card: `read_map_rooms` splits the map file bytes core holds and builds `MapRooms` from the grid (`map_rooms`): the room of each cell as compact runs of letters (`ROOM_LETTERS`, top row first; `cell_letters` expands them again, for the zones of a control), one place inside each room for its name (`RoomLabel`, the cell farthest from the room's edge by a two-pass chamfer distance over the grid, ties to the cell nearest the room's centre of mass, then the leftmost, then the highest, so in the middle of an L-shaped room and never outside it), the `MapFrame` that turns a place on the picture (fractions of its width and height) into the robot's millimetres and back (the inverse of the library's `dimensions.to_img` that `parsing/obstacles.py` places pins by), and a `version` that follows the rooms, their labels, the frame and the map flag, not the robot's path. `MapRoomsError` names a file without a usable grid. `room_cells` counts the cells of each room of a split map file the same way (the removed cells outside). It logs nothing. `map_rooms` keeps the `MapRooms` of the last 4 grids it built (least recently used out first, keyed by flag, grid and removed cells), so the labels are worked out once per grid however often core refreshes the map; that cache retains those grids' cell bytes (the grid, never the map file or its path). `read_floors` gives the floor that the map tells of each room (block 24), and `read_map_limits` the no-go zones, the no-mop zones and the walls as places on the picture (`MapLimits`, each kind `None` when its block is missing or damaged), or a `MapRoomsError` that says why none of them is known. |
| `parsing/clean_modes.py` | The Roborock app's rules of the cleaning settings: the library-shaped part with the names, signatures and codes of python-roborock's pull requests 1055 and 1064 (implemented from the app's rules; it goes once core ships a python-roborock with them) and ours on top: the modes the card shows (`get_app_mode`, with vac then mop from the robot's `seq_type`), the options of each setting (`get_setting_options`), what a mode button writes (`get_mode_button_codes`, `get_mode_button_commands`), the settings of the live payload (`get_cleaning_settings`) and what we use of a `get_status` answer (`parse_clean_status`: the sequence, the settings, the state and the dock's `wash_status` and `dss`). |
| `parsing/camera_status.py` | The word of the camera's options (`get_camera_status`): its bits, the rows the card may show (`CAMERA_ROWS`), the word with one of them changed, the second look at every word before it goes (`may_become`) and why a row cannot be changed now (`camera_block`). The rows of the group `camera` are built from it. |
| `parsing/device_settings.py` | The settings of the vacuum (what it does on carpets and on floors, and its own: volume, lights, child lock, off-peak charging, offline map, do not disturb) and of the dock (when and how the mop is washed and dried, the cleaning solution, emptying the bin) as one table, `DEVICE_SETTINGS`: when a robot has the setting (`DeviceFacts`), where its value is read (core or a read of our own), the values it takes by model and dock (the app's rules), its commands, and what the robot has once it took them. `robot_settings` gives the ones the robot has, `get_device_settings` those to show, `blocked` tells why one cannot be changed now, `build_dryer` changes one half of the drying and `build_dnd_actions` one of what do not disturb suppresses, and both send the rest back as read, and the `parse_*` functions check the answers of the reads. |
| `parsing/dock_task.py` | What the dock does while the robot says it washes the mop: `dock_task` names the cleaning of its tray (`clean_tray`) or the draining of the robot's tank (`drain_tank`) from the codes of `state` and `wash_status`. How old the `wash_status` of core is, the manager judges (`_follow_dock_task`). `action_refusal` says why the dock cannot be told to do one of them now. |
| `parsing/room_settings.py` | The robot's table of the settings of each room: parsed (`parse_room_settings`), its version (`table_version`), the values, modes, options and defaults of a room, and the table a change writes (`changed_table`), with every other entry as read; what a start of rooms or zones with settings of their own sends (`room_start`, `zone_start`) |
| `parsing/timers.py` | The schedules of the vacuum as it answers them: the ids of the list (`parse_timer_summary`, at most `MAX_TIMERS`), one entry (`parse_timer_detail`: a `CleanTimer`, an `UnreadTimer` for a shape we do not know, or `None` when the robot has none), the zone of their times (`parse_timezone`), and the robot's region and where it keeps its schedules (`parse_robot_init`). What an entry means is not read here. |
| `parsing/schedules.py` | What a schedule means: when it runs (`parse_cron`: `Weekly`, `Once`, or `None` for a time we cannot read), its next run in the vacuum's wall time (`next_run`), whether it cleans or patrols (`kind_of`), what it cleans and how (`plan_of`), how far it may be edited (`edit_of`: all of it, only the time, or nothing when it holds anything we do not know), its version (`schedule_version`, also of whether it is on), why it cannot be turned on (`turn_on_block`), and whether the clocks of two zones differ within a week (`zones_differ`). Of a save: the modes and settings it may have (`schedule_modes`, `schedule_defaults`, `offered`), whether a date is the next one of its time (`once_on`), what is written (`cron_of`, `segments_text`, `schedule_params`, `set_timer_params`), how an entry differs from it (`difference`, `change_of`, `made_of`, with `same_content` and `in_full`), and what a save that nothing confirmed (`UnsureSave`) left on the robot (`is_stray`, `settles`) |
| `parsing/blob.py` | A blob decoder that joins the 300 and 301 frames of a large obstacle photo, with limits on size and on unfinished responses (`create_blob_response_decoder`). The photos of a patrol come unpacked (`unpack`). |
| `parsing/patrol_photos.py` | The photos of a patrol: the places of its map that have any (`read_patrol_points`, a `PatrolPoint` each, from one block of the map file) and the pictures of an answer (`split_patrol_photos`). What is damaged gives no places or no pictures. |
| `parsing/wet_dry_models.py` | Which wet-dry vacuum a model is (`MODELS`: its group of features and whether the app offers it, by the end of the model's name) and what it has (`features_of`: the cleaning modes, whether suction and water can be chosen and whether a suction goes with a second value, the programs, the settings of what it does by itself with their choices (`SettingKey`), the data points of the one query, and those of a longer one that also asks for the settings, for its first try; a model that is unknown or not offered is basic), what its dock can be told (whether a self-clean can be paused, the water temperatures and intensities, the battery levels for a start, `BatteryLimits`), the drying modes and times to choose from (`drying_choices`, for some by the type of the dock) and their names (`drying_name`). Our copy of what python-roborock does not tell; it goes once core ships a library that does. |
| `parsing/wet_dry.py` | What a wet-dry vacuum sends: the data points we use (`WetDryDp`), the values of a message (`clean_values`: integers and decimal strings, a bad value drops only itself), the phase of a status (`Phase`, `phase_of`), how much of the life of a part is left (`percent_left`), whether a bit of its feature word is set (`has_feature`) and whether the vacuum tells the percent of a drying (`shows_percent`). |
| `parsing/wet_dry_commands.py` | The allowlist of what may be written to a wet-dry vacuum (`WRITABLE`, `build`): the one message of a request, the phases in which it goes, the setting that the user has to have seen, the battery level of a start (`battery_block`) and what the vacuum has to tell for it to count as done (`Command`, judged by `confirmed`; of the suction, the water and the settings all that had to change, `must_come`). Any other request raises `CommandRefused` with the first reason. Also what a card may offer: the actions that fit the phase (`buttons`), the values of the program (`program_choices`), the suction and the water of the mode that is on (`cleaning`) and the settings of the vacuum (`settings`, `can_set`). It sends nothing itself. The names are those of python-roborock's `DyadApi` where it has them; it goes once core ships a library with these rules. |
| `parsing/wet_dry_sessions.py` | The cleans, self-cleans and dryings of a wet-dry vacuum (`Session`, `SessionKind`), worked out of its messages by `SessionTracker`: `message` takes the values of one, `gap` tells that messages may have been missed, so the open session ends and the next one may have begun unseen, and `sleep` that the vacuum went offline off its dock: a paused clean then stays open. `phase` is what the vacuum does; only here is it known that the start (200) alone resumes a paused self-clean. A clean goes on through its pauses off the dock (`Session.pauses`), without a limit, and knows when the vacuum left the dock before it (`lifted`); the pause that is open when it ends was its end and is dropped. Durations come from a monotonic tick, the wall clock gives only the times. Also which data point holds the suction of a mode (`suction_of`) and the intensity by the settings (`intensity_of`), for the payload too. A drying gets a percent only while the vacuum says that it tells one (235). |
| `parsing/wet_dry_schedule.py` | The schedule that the app keeps on a wet-dry vacuum: when the dock may start by itself (`schedule_of`: a `WetDrySchedule`, off for one that is off or not set, `None` for any value that is not understood; its time is read by `parse_cron` of `parsing/schedules.py`), its next run in UTC after a moment in the zone it is taken for (`next_run`), and whether one that runs once is over, by the nearer of its dates, as the vacuum keeps no year (`is_over`). |
| `parsing/wet_dry_view.py` | What a card may say of those sessions, and no more than was seen: how the last drying ended (`dry_line`, `is_complete`), the last cleans with the self-cleans and dryings that belong to them (`chains`), that a self-clean is missing or was not seen (`self_clean_line`), whether one is needed now, for automations (`needs_self_clean`), the run of the schedule of the app that is waited for before that is said (`schedule_wait`), and how long a drying still takes (`minutes_left`). A clean too short to be shown takes no step from the clean before it. The caller hands in the limits of `const.py`. |
| `parsing/wet_dry_history.py` | The history of a wet-dry vacuum out of the same sessions (`history_entries`): an entry per shown clean that is over, with the steps of `parsing/wet_dry_view.py` and what became of its self-clean and its drying (`StepState`), and one per self-clean or drying that belongs to no clean. "None" only with a proof that nothing was missed (`Session.gap_before`), else "unknown"; what only the end of the record tells comes as `Newest`. `page` cuts a page after a key. |

Besides the code: `manifest.json` (dependencies and the one place of the
version), `strings.json` with `translations/en.json` and `translations/pl.json`,
the icons in `brand/`, `icons.json` (the icons of the entities, by translation
key) and `quality_scale.yaml`, the record of the integration against Home
Assistant's quality scale.

## Data flow

```text
core Roborock coordinator
  -> VacuumManager (a coordinator listener)
       -> CleanDataSource -> parsing -> LiveClean -> entities, websocket
       -> CleanHistory -> CleanDataSource -> parsing -> Store
            -> "Clean finished" event entity, websocket
       -> PhotoCollector -> CleanDataSource -> PhotoStore (files and Store)
            -> media source (Media panel), websocket, photo view (HTTP)
       -> past map job -> CleanDataSource -> parsing -> PastMapStore (files and Store)
            -> websocket (record, record_map), past map view (HTTP);
               pruned to the records the history holds
       -> rows sync (history changes, final records and layer writes) -> CleanRowStore (Store);
            built from what the history, the past maps and the layers hold,
            sends nothing, never pruned

card tap on a map obstacle -> websocket -> VacuumManager -> PhotoCollector
  -> PhotoStore, or memory -> signed link -> photo view (HTTP)
```

### Writes to the vacuum

The requests above only read. The first path of the writes is built (the card's
start, pause, resume (but for a clean that stayed on the dock: `back_to_clean`), the way
to the dock, the station's actions, Find the vacuum and the app's routines). Of the
second, the command, the control slot and the allowlist are built; the
allowlist holds the settings and the passes (`set_setting`), the settings of the
vacuum and the dock (`set_device_setting`), a clean of
the chosen rooms (`rooms`), a clean of drawn zones (`zones`), the reset of a
part's counter (`reset_part`), the cleaning order of the rooms (`order`), the
settings of each room (`set_room_settings`; all deleted: `reset_room_settings`), a clean of rooms or zones with settings of
their own (`custom_rooms`, `custom_zones`), a clean
of the whole home (`whole_home`), two jobs of the dock (`clean_tray`, `drain_tank`),
a schedule that the vacuum keeps, on, off, deleted or saved (`switch_schedule`, `delete_schedule`, `save_schedule`),
and the actions during a clean: skip the place
(`skip`), add an area (`add_area`) and go back to the clean (`back_to_clean`). The
rules are in
[AGENTS.md](AGENTS.md#scope-and-safety), the card's side in
[FRONTEND.md](FRONTEND.md#controls).

There are two paths, both started by a request only: the first by a tap in the
card, the second by a request of any signed-in websocket client, which the card
is, and for three settings of the dock also by a call of an action on their
[select entities](#settings-of-the-vacuum-and-the-dock), by a person, an automation or
another caller of Home Assistant.

```text
start, pause, resume, to the dock, the station's actions, Find the vacuum, a routine:
  card -> hass.callService -> core's vacuum entity, dock switches
       and routine buttons -> robot (a routine: through the Roborock cloud)

settings (also of the rooms, the vacuum and the dock), passes, rooms, zones, the whole home, a part's counter,
the order of the rooms, skip, an added area, back to the clean, the jobs of the dock, a schedule on, off, deleted or saved:
  card -> websocket roborock_dashboard/control -> VacuumManager (control slot)
       -> control module (allowlist, checks, command builders)
       -> source.py -> core's properties_api.command.send -> robot
          (the order and the settings of the rooms: maps.rpc_channel, MQTT only)

the state after a call of either path, also a job of the dock (not a setting, a part's counter, a schedule,
the order of the rooms, a skip, an added area or Find the vacuum):
  card -(5 s after the call went through)-> websocket roborock_dashboard/refresh
       -> VacuumManager.async_refresh_state -> core's coordinator.async_refresh

the end of a clean, once the dock is done (no card involved):
  core update (dock work -> charging, core's clean still open)
       -> VacuumManager._schedule_core_refresh (request slot)
       -> core's coordinator.async_refresh
```

The first path is what Home Assistant's own vacuum card does (in the card,
`card/src/data/controls.ts`: `useControls` calls `hass.callService` on a tap
only, with `notifyOnError: false` so that the only notice is ours, in the
warnings, and the buttons wait for core's state; `card/src/ui/controls.tsx`
draws them): core sends the
app's commands, refreshes its status and reports a robot that does not answer
as a Home Assistant error. It adds no request of ours, so nothing of the
integration's request rules changes for it. Find the vacuum is core's
`vacuum.locate` (`card/src/data/locate.ts`: a pending of its own, outside the
slot of calls of `useControls`, as it changes no state and so blocks nothing).
A routine is `button.press` on the button core makes of it
(`card/src/data/routines.ts` finds them in the registry: a button of core on the
vacuum's device with neither a translation key nor a category, as every other
button of core has one); core asks the Roborock cloud to run it, so it is sent
as a button of Clean is, in the same slot of calls.

Which actions a running clean has is worked out from the live payload, core's
state and the dock's switches (`cleanActions` of `card/src/data/clean-actions.ts`);
the shell keeps, per vacuum, that a clean is over (the card's End, or `taskEnd` of the timeline; either for
`CLEAN_OVER_MS` only: core's
status comes with a poll, so it still shows the clean open for a while).
`useControls` sends them: emptying and washing as calls of the switches, the way
back and Clean of the whole home as controls that wait as a start does, and a
skip or an added area as a control with a pending of its own (until the answer,
then until the place or the state changes).

Core refreshes its state at the moment a call is answered, before the robot
changed state, and then waits for its next poll, so the card showed the old
state for up to a minute. After a call that went through (a button, a routine, a station
action, rooms or zones, the whole home, back to the clean, a job of the dock; never a setting, a part's counter, a schedule, the order of the rooms,
a skip, an added area or Find the vacuum,
which change no state) the card asks
once for `roborock_dashboard/refresh`: `useControls` keeps one one-shot timer
(`REFRESH_DELAY_MS`, 5 s, in `timers` beside the pending timers) that a newer call
replaces and an unmount clears, and sends only if the call still holds when it
fires (core's state, the connection and, for the station, its switch unchanged; a
job of the dock changes the state to a wash first, so for it the refresh goes on the
same connection until `dock_task` names a job, which this refresh may settle);
its answer shows nothing. The delay is in the card, not the integration, which
keeps no timer of its own: the integration only answers (`async_refresh_state`),
and runs core's own `async_refresh` (as core's entities do after a command),
not the debounced request, which after a read-back would land 10 s later. It is
core's poll brought forward (about 13 reads), not a request of ours: it takes
none of the vacuum's slots and sends no command of ours. It is read-only only
while core holds every map of the robot (`core_holds_every_map`, as for the one
map refresh after a clean): at a change of state, the very moment the card
asks, core's poll calls `update_map`, which discovers the home again where
core's cache lacks a map and then switches the robot's maps one after the other
(`load_multi_map`, a write). So without every map the answer is `unavailable`
(a lasting condition, not `busy`); what remains is the case named under [Live
clean](#live-clean) (the persisted copy of core's maps empty or unreadable while the one in memory is full: core would then read the maps again and could still switch them, as the docs of the map refresh after a clean say). At most one per vacuum every
`STATE_REFRESH_SPACING_SECONDS` counted from the start of the one that ran (a
timestamp, answered or not), `busy` while one runs, `unavailable` after a failed
core update or while stopping. Only core's own poll can make it wait for Home
Assistant's refresh lock: it then follows that poll. It
may overlap the one map refresh after a clean (see [Live clean](#live-clean)):
both only read, and the 20 s that one waits keeps it rare. The debug line gives
the state before and after, which measures the robot's own delay. Core's
`_async_refresh` cancels its scheduled poll and schedules the next one
`update_interval` after the refresh (Home Assistant 2027.1), so a refresh
brings core's next poll forward instead of adding one. The same gates and the
same spacing (`_state_refresh_block`, one `_run_core_refresh`) hold for the one
refresh the integration asks for itself when the dock is done after a clean
(see [Live clean](#live-clean)); that one does take the vacuum's request slot.

In the card the second path is the cleaning settings (`card/src/ui/settings.tsx`
draws the rows and the line How to clean of a phone, `card/src/ui/settings-sheet.tsx` the
sheet that line opens (a `ModalDialog`), `card/src/data/settings.ts` names the values, builds the
`set_setting` call with `last` for a mode and words the answer): a choice is
`useControls().choose`, sent once with `sendControl`, on a tap only. Choices go one
after another through a queue in memory (`card/src/data/setting-queue.ts`, pure
functions: what is added, replaced in its row, sent next, dropped and why;
`useControls` holds the queue and calls `sendNext` at a tap, at an answer, at the
end of the read a choice waited for and when the connection or the vacuum changed,
never from a timer). Each change is judged again as it goes: one older than 60 s, of
another connection, vacuum or mode, not offered any more, in a state that
refuses settings or of a row that is blocked by now (`DeviceSettingRow.blocked`: a clean
that started, most often) is dropped with a notice; Pause and End drop the ones not sent without
one. Clean, the dock's starts and the routines wait while a change is out,
waiting or, for a cleaning setting, not shown yet (`holdsOthers`). The card also asks `read_cleaning` for
the cleaning sequence (`useCleaningRead`), on a robot with vac then mop only
and only while the rows are on screen (or, on a phone, the sheet is open): when they come on screen, on a change of
the values of the live `cleaning` that the last answer did not bring, or when
core's vacuum turns to cleaning (also from paused, one more read after one in flight; no other change of its
entity), and on a tap on the Mode row or its line
while the mode is not read (`ask`), never with a call pending and at most one
in flight; a tap during that read waits for it and is then sent once. A mode
changed in the Roborock app while the robot is docked, with equal values, shows
the old mode until the settings are opened again or a clean starts.

The settings of each room (`card/src/ui/room-settings.tsx`, `card/src/data/room-settings.ts`)
go through the same queue as one row of it: `useControls().chooseRoom` merges the taps on all
the rooms into the one change that waits, which `set_room_settings` carries with the version
of the table shown. The card reads `room_settings` in Customize only, while the settings are
on screen or while Clean would start chosen rooms or zones with settings of their own
(`control_features.custom_start`), and not while `cleaning.room_settings_withheld` is true. An answer that brings the table takes the place of the one
shown; one that may have changed it without saying how forgets it (`takeRooms`). A change that
waits remembers what each of its rooms was (`built`) and is dropped as `settings_changed`
where a room is neither that nor what the write before it left.
`useRoomAdvice` (`card/src/data/room-advice.ts`, in the shell) is the suggestion for them: a tap reads
the table again and then `room_advice` (both once more when the answer is for another version of the
settings), and its answer opens a draft that `card/src/ui/room-advice.tsx`
shows. Save gives the rooms that change to `useControls().chooseRooms`, which is `chooseRoom` for
several rooms with the mark `suggested`: the same queue, the same `built`, one request, notices that speak of
the suggestion, and `suggestionSaved`, which closes the draft once the vacuum took it. `free_rooms` of the table says how many
more rooms may get settings. `useRoomReset` (`card/src/ui/room-reset.tsx`, in the shell) is the page that deletes the settings of all rooms;
its button calls `useControls().resetRooms` with the version shown. The two steps live there, as one call that is no change of the
queue (which waits for it, `resettingNow`): `set_setting` to Vacuum, and on its `ok` `reset_room_settings`, only if the
vacuum, the connection, the map and its rooms are still those of the tap. `tellReset` reads the settings once where an answer did not
tell what is left, after a lost connection on the next one (`cutOff`); `sayReset` judges by the table held then. The page closes as what shows it goes or the page of the browser is hidden (`left`), but not while a deletion is on its way. `RoomPage` (`card/src/ui/room-page.tsx`) is what this
page and the suggestion give to the two places they stand in: the Clean section and the sheet of a phone.
The settings of the zones are
`CardMemory.zoneSettings`, by vacuum, never sent but with `custom_zones`. `choiceTarget`
of `card/src/ui/room-choice.tsx` decides which start Clean sends.

On the second path `control.py` holds the allowlist `RULES` (`COMMANDS` by action, and
`DEVICE_RULES` by the setting of the vacuum or the dock): each row
(`CommandRule`) has its action, the robot commands it may send (`sends`) and
its builder, which checks the request against a `ControlContext` (the robot's
features from `source.features()`, core's status, the current map) and returns
the commands in order or raises `ControlRefused`. Anything else is answered
`not_allowed` at once, without the slot, and so is a build that makes no
command or one the row does not name. It validates and builds; `source.py`
sends (`async_send`, over core's public `properties_api.command.send`, and the order and
the settings of the rooms over `maps.rpc_channel`). The
websocket command checks each action's fields with a schema of its own
(`CONTROL_FIELDS` of `websocket.py`). The manager gets one control slot per
vacuum for it (`VacuumManager.async_control`):

- the slot (`_control_pending`) is taken as the request arrives, before any
  wait, and from then on no read of ours starts for that vacuum: `_schedule`,
  `_record_blocker` (and so the history, a record on demand and a user's past
  map open), the photo gates, `_schedule_past_maps` and `_tap_busy` see it, so
  the done callbacks of the reads that end meanwhile start nothing;
- a background history read is abandoned and waited for until its own request
  is cancelled too; it holds the request slot until then, also when the control
  gave up on it (`abandoned history` in `job_in_flight`), and what is due starts as it ends; it, a live read, core's refresh when the dock is done, the
  map refresh after a clean, a photo
  (background or tap), a past map or a record on demand is waited for, at most
  `CONTROL_WAIT_SECONDS` (5 s, on the
  event loop's clock), else the answer is `busy`; core that failed meanwhile
  makes it `unavailable`, whatever was still in flight;
- a second control while one holds the slot is `busy`, except a `set_setting`,
  a `set_device_setting` or a `set_room_settings` (`CommandRule.waits`): it takes the one waiting place (`_control_waiter`) and is
  handed the slot as the one before it ends, before any read of ours can start; a
  second one that would wait is `busy`. Every control waits in that place for a read
  of the card's in the slot (`CARD_READS`: the cleaning sequence, the order, the
  settings of the rooms, a setting of the vacuum or the dock).
  One budget of
  `CONTROL_WAIT_SECONDS` from the arrival covers this wait, the
  spacing below and the reads in flight; a spacing once begun is kept in full, so
  it can come to about 7 s;
- one that comes within
  `CONTROL_SPACING_SECONDS` (2 s) of the end of the last takes the slot and waits
  for the rest first (`_control_space`), within the same `CONTROL_WAIT_SECONDS`;
  `async_stop` ends that wait at once (`unavailable`). The card's read of the
  cleaning sequence is not spaced;
- what a control may send is checked after the waits: a stop and core's
  availability in `async_control`, then the row's build on core's state;
- the commands run as a task of their own: a caller that goes away leaves them
  running, `async_stop` cancels them (a command not sent is dropped, one that
  was sent is not waited for and is answered `timeout`); `job_in_flight` says
  `control` while the slot is taken;
- when it ends, `_control_done` lets a due live read (also the closing read),
  then a due core refresh when the dock is done, a due map refresh after a
  clean, a due photo and then the history go at
  once, each under its own gates,
  without waiting for core's next update;
- it takes no turn of the account-wide photo run;
- the [pause of photo and map requests](#the-pause-of-photo-and-map-requests)
  does not hold a control back, and neither its answer nor its timeout counts
  there: the commands go through the source, never through the photo
  collector;
- a success, also a partial one, asks one
  `coordinator.async_request_refresh()` in the background, a failure none (what core
  does not have is read back by us instead: a setting of the vacuum or the dock, see
  [Settings of the vacuum and the dock](#settings-of-the-vacuum-and-the-dock), the
  settings of the rooms, see [Settings of each room](#settings-of-each-room), and a
  schedule, see [Schedules of the vacuum](#schedules-of-the-vacuum)).

The answers are results with a `code`: `ok`, `not_allowed`, `refused` with a
`reason`, `busy`, `unavailable` (no such vacuum, not a V1 robot, or offline),
`timeout` (`ControlTimeout`: the command may have been carried out, also after
a failure of the library such as a publish that did not go out; it is not
retried), `partial` (the first of two or three setting commands went through, a later one
was not confirmed, and a timed-out one may still have been carried out; the
answer names the settings of both sides, from the parameters of the
commands) and `failed` (`ControlAnswerError`, the robot's error answer, logged
by its type).

The settings are written as the Roborock app writes them (compared with the app
plugin), with the app's rules per mode and model in `parsing/clean_modes.py`.
The row `set_setting` goes on every model by that model's rules (only the
Saros 10R was checked on a real robot); it refuses a robot in a state the app offers
no change in (also while it is being located, `is_locating`: our fresh answer's flag, else core's) or without values
in core's status (`robot_busy`) and an option the current mode does not offer
(`not_offered`); what needs no robot (`_check_request`) is checked before the
sequence is read. A single setting is its own command; a mode button sends the
mode's whole set by the model's path, or only `app_set_clean_sequence_type`
when it enters or leaves vac then mop. The vac then mop button sends nothing
and asks no read-back (`AlreadySet`: `ok`) only when our own fresh answer
(`clean_status`, never core's status alone, which may predate a send of ours)
shows the robot in vac then mop; every other mode button always sends, the same
values again being harmless.

The row `rooms` (`_build_rooms`) starts a clean of the chosen rooms as the
app's home screen does (compared with the app plugin): `app_segment_clean`,
with robot feature 114 (`segment_clean_options`) one entry of the rooms in the
order of the taps (which does not count, as in the app), the passes, `clean_mop` 0 and `clean_order_mode` 0, without it
the bare list of ids (and then one pass only, as the list carries none). It
checks, in this order: the robot idle or on its dock (`charging`,
`charging_complete`), no clean open (`in_cleaning`, also docked in the middle
of one), no start of ours watched (`ControlContext.start_watched`, see "Live
clean") and no [job of the dock](#jobs-of-the-dock) (`dock_watched`), not being located and with a suction (`robot_busy`); the request's map
is core's current map flag and the rooms the manager read of that map
(`ControlContext.rooms`, `map_rooms` of core's last update: the grid the card
was given) are of it, and the request's `map_rooms_version` is that grid's
`version`, so that rooms chosen before the same floor was divided or merged
again in the app are not sent (`map_changed`); the ids are rooms of that grid, each
once, at most 32, and the passes as the app sends them: 1 to 2 on a model that
keeps its passes, else 1 to 3, and 1 in vac then mop when the sequence is known
already (`not_offered`; nothing is read for it); and not custom mode
(any custom value, by our fresh answer else core's status) on a robot with the
exact custom mode (`is_exact_custom_mode_supported`, the library's field), where
the app cleans each room with its own settings by another command
(`custom_per_room`; the row [`custom_rooms`](#settings-of-each-room)). It reads nothing first. A row's `describe`
says in the debug log how its commands go (the counts of rooms and passes). Its passes are the
clean's, not the robot's setting: `_sent_values` and `_settings_of` read only
the commands of the settings (`_SETTING_COMMANDS`).

The row `zones` (`_build_zones`) starts a clean of zones drawn on the map's
picture as the app's home screen does (compared with the app plugin):
`app_zoned_clean` with one `[x1, y1, x2, y2, repeat]` for each zone, in the
robot's mm. The request's zones are fractions of the picture; the frame of
`map_rooms` (the same `ControlContext.rooms`) turns them into mm. The frame
gives the place of a cell (the library's `to_img`), a zone's edges are the
edges of cells: as the app's map plugin computes them (`top + height - y` in
cells), so one cell (50 mm) higher in the robot's y than the frame's place.
Each edge is rounded to a whole cell half away from zero, as the app's map
plugin computes it (that formula is the older map plugin's; what the Saros app
sends from its newer map view is not checked), and the
corners go lower left first whatever order the card drew them in. The checks
are those of `rooms` for the robot (`robot_busy`), the map and its grid
(`map_changed`: the frame changes with the grid), the passes and custom mode
(`custom_per_room`: the app cleans each zone with its own settings by another
command there, the row [`custom_zones`](#settings-of-each-room)), and for the zones: 1 to 5 lists of four places from 0 to 1
(`not_offered`; more than 5 `too_many`), each side at least 500 mm after the
rounding (`too_small`, `MIN_ZONE_MM`: the app has no minimum, this one is
ours), and on a map with rooms each zone holding at least one cell of a room
(`outside_map`; `cell_letters` of `parsing/map_rooms.py` expands the grid's
runs). Its `describe` logs the counts of zones and passes, never a place.

The row `reset_part` (`_build_reset_part`) starts a part's counter again as the
app does (compared with the app plugin): `reset_consumable` with the one field
of `PART_FIELDS` that belongs to the card's part. Its one check is that core's
consumables trait holds that counter (`ControlContext.consumables`, else
`not_offered`); the robot's state is not checked, as the app does not, and
nothing is read first. The card asks the user before it sends it, since a reset
cannot be undone. A counter is no cleaning setting: the row's `cleaning` is
`False`, so the runner leaves what is known of the settings alone (our answer of
a moment ago, the held codes, the pushed `cleaning`). Core's one read-back brings
the new value to core's own sensors, from which the card draws the part.

The row `order` (`_build_order`) stores the cleaning order of the rooms as the
app does (compared with the app plugin): `set_clean_sequence` with the room ids
in their order, `[]` to clear it. It checks, in this order: robot feature 123
(`ControlFeatures.is_order_clean_supported`, the library's field, else
`not_offered`); the robot waiting (`_check_waiting_robot`, the checks of `rooms`
without the suction and the watched job of the dock: `robot_busy`; on its way to the
dock the robot refuses an order itself); the map and its grid as for `rooms` (`map_changed`, also for an
empty order); and at most `MAX_ORDER_ROOMS` (16) rooms of that grid, each once
(`not_offered`). The vacuum usually does not answer it over the local connection, so
`source.async_send` sends it over MQTT at once ([below](#settings-of-each-room)).
After any answer but `ok` the order is not known and the next read asks the robot.
It is no cleaning setting (`cleaning` is `False`). Its `describe` logs the count
of rooms, never which.

The row `whole_home` (`_build_whole_home`) starts a clean of the whole home as the
app does (compared with the app plugin): `app_start` with `clean_mop` 0, in every
mode, custom too. The robot goes on with an open clean on the same command, so the
row checks the robot as `order` does (`_check_waiting_robot`: `robot_busy` with a
clean open or a start watched) and that no job of the dock is watched (`_check_start`), and takes one more state, `charger_disconnected`:
the robot asleep off its dock. After an `ok` the start is watched as one of rooms.

The actions during a clean are compared with the app plugin too:

- `skip` sends `app_skip_current_cleaning_area`, which names no place: the robot
  leaves the one it is at when the command arrives. So the request names the place
  the user saw, and the row's `before` reads the live timeline
  (`async_read_live_for_control`) in the slot; it goes only if that read was
  answered to its end and still finds the robot there (`ControlContext.place`), else it is
  `unavailable` or `place_changed`;
- `add_area` sends `app_start_replenish_clean_area` with the four corners of one
  area in the robot's mm. The current map must be the one it was drawn on, but not
  the same grid, which changes while the robot cleans; the size and the place are
  checked as for zones, the edges of the picture first;
- both need the robot's feature (`not_offered`), a cleaning state and an open clean
  (`_check_running_clean`, `robot_busy`). For `skip` this is also the row's
  `check`, which runs before the read, so that a request that core's status
  refuses asks the robot nothing;
- `back_to_clean` goes on with the open clean of a robot on its way to the dock
  (returning, docking, going to wash the mop, or paused on that way):
  `resume_segment_clean`, `resume_zoned_clean` or `app_start`, by the kind of the
  clean. For a robot that stayed on its dock in the middle of a clean (charging, a charging
  problem or full, and still returning, `_stayed_on_the_dock`) it is `app_resume` with
  `{}`, which `source.py` sends as an object (`_EmptyObject`; the library makes any empty parameters a list). Its `before` is one `get_status` of our own, always asked, and the row is
  built from that answer alone, whatever its age, since core's status may still
  say that a clean is open that has ended (`app_start` would start a new one:
  `nothing_to_resume`). A clean that runs already (`CLEANING_STATES`) is `ok` with nothing sent; a
  robot that is being located by that answer is `robot_busy`. When nothing is sent,
  core is asked for its read-back only while its status still shows a way to the
  dock, a stay on it or an open clean that the answer denies (`read_back_unsent`), so that the
  card stops offering it; a refused request brings no poll of core's forward
  otherwise.

`before` that fails, gives `False` or ends with core without the vacuum is
`unavailable`. These three rows, `whole_home`, `custom_rooms`, `custom_zones` and the two jobs of the dock are `once`, and so are `reset_room_settings`, the two of the
dock's drying and the settings that a clean holds back: carried out twice the eight would do more than
asked, a late second send of the reset could delete newer settings, one of the drying could undo a newer change, one of a setting
that a clean holds back could fall into a clean, and the library sends a command again over the cloud
after 10 s without an answer on the local connection. `source.async_send(once=True)`
stops waiting after `SEND_ONCE_SECONDS` (9 s), which is a `ControlTimeout`. Only
silence is cut off so: a local connection that fails at once, an error answer and
one the library cannot take for a result still go on to the cloud (not for `reset_room_settings`, which goes
over MQTT alone, [below](#settings-of-each-room)). The rows during
a clean are also `follow`: after an `ok` or a `timeout` the manager reads the live
timeline once more (`note_action`, see [Live clean](#live-clean)).

The order is in no status of core's, so the manager reads it for a client
(`async_read_clean_order`, the command `clean_order`): one `get_clean_sequence`
(`source.clean_order`, which raises for anything but a flat list of integers) in
the control slot, with the kind `cleaning order read`, by the rules of the
sequence read below (not spaced, abandons nothing). It is kept in memory only
(`_order`, a `MapBound`), with the map flag and the `version` of the rooms it belongs to, both
taken as the request starts. The [settings of each room](#settings-of-each-room) are kept and
read the same way (`_read_map_bound`), but for the last two points:

- within `MAP_READ_FRESH_SECONDS` (10 s) of the end of the last read (an unanswered
  one lasts up to 20 s), answered or not, nothing
  is asked: the order comes from memory, or the answer is `busy` when that read
  failed or its order belongs to another map or version;
- a map or version that changed during the read keeps nothing (`unavailable`), as
  does core's flag being ahead of the rooms the manager read;
- ids that are no room of the map are left out, and only their count is logged;
  an order that names rooms, but none of the map, is not kept and is
  `unavailable`, never an empty order (one the robot gives empty is);
- a control `order` makes it unknown as its command goes (`note_clean_order` with
  no order), so that no read gives the old one while the robot takes the new; an
  `ok` then keeps the order sent, if its map and version are still the current
  ones. After any other end the next read asks the robot, also within the 10 s.

Known limit: the map is the one core knows. A map switched in the app reaches core
with a later poll; until then the robot answers for its own map, and an order that
shares a room id with core's map is told for core's. One that shares none is
`unavailable` (above), at a cost: while a robot keeps a list of rooms that no
longer exist, the card never learns its order, so it can only be set in the
Roborock app.

The cleaning sequence (`seq_type`, vac then mop) is not in core's status, so
the manager reads it with our own `get_status` (`source.clean_status`, a
read-only command, parsed by `parse_clean_status` into a `CleanStatus`) and
keeps it (`note_clean_sequence`), on a robot with vac then mop only
(`has_vac_then_mop`: the flag and a mop, the one gate of `control.py` and the
manager), never on an update or a timer, and at most once per vacuum within
`SEQUENCE_FRESH_SECONDS`, answered or not (`status_asked_recently`: the time of
each attempt is kept). The suction, water, route and passes of that answer
(`clean_status`) stand for core's in a control within those seconds until a
control sends something (`forget_clean_values`) or core's next successful
update (`_on_update`): the newest source decides.

A mode button carries the water of before, and on a model with the water slider core's
may be an old step (see the end of the next part). So there it needs the same read, with or without vac then
mop (`WaterNeeded`). `water_read` keeps that answer's water for
`SEQUENCE_FRESH_SECONDS`, also through core's updates and a control: what a control of
ours set takes its place, a command of the water without an answer drops it, and once core
shows another code than it did at the read, core's counts. A single setting goes by it too, but
asks for no read. Known limit: a change in the app within those seconds after our read is not
seen before core reads it back (about 1 s, or its next poll when that read fails), or for the
rest of them when core then shows the same step as at our read, so a mode
button then sends the step of before.

A control is checked against `ControlContext.codes`, the one source of
suction, water and route for its checks and builders: our answer of a moment ago
(above), else `known_codes`: core's status now with the codes that our last
controls set and the robot took, as long as they are held (`_held`, below) and
core shows no newer ones. So a tap right after a mode button is judged in the new
mode, though core reads it back up to 10 s later. A command that failed or was
not answered adds nothing; the robot's state, map and errors are always core's.
After a command without an answer (a timeout, a failed connection; not an error
answer of the robot) the held codes of its settings are unsure
(`note_unanswered`), as the robot may have carried it out: the card and the
checks go by core's code, and a room or zone clean is refused
(`custom_per_room`) when either core's code or the held one is custom's
(`ControlContext.maybe`), and one with settings of its own (`not_custom`) unless both
are, until the hold ends, counted anew from that command.
Known limits: a change back to the very code from before our command, made
elsewhere before core showed ours, cannot be told from core's old value, so until
the hold ends the control goes by the code we sent, as the card shows; and two
pushes can end the hold before core reads the route, which the robot never
pushes, so that a room clean right after leaving custom may still be refused
(nothing wrong is sent), while right after entering custom one may start in it.
A chain of controls keeps a held value longer, as each starts the count again.
Custom mode left in the app shows late in the same way: the push brings the suction, but the
route and a level of the slider only core's read-back, so for about 1 s (or until the next poll)
plain starts are still refused and one with settings of its own may still go.
A custom mode button whose answer is missing is not remembered: rooms may start
in custom until core shows it.

The card's settings (`_cleaning`) show their own copy (`_shown_codes`, display
only): the codes of our answer or of core's last successful update, whichever
came last, with no time limit; a control's commands that went through set
their codes there at once (`note_sent_values`, then the sequence, then one
`refresh_cleaning`, so one push carries the final state), each held per
setting (`_held`) until our next answer, until core shows a new code of that
setting, or at the second successful core update after the send
(`HELD_CORE_UPDATES`: the robot's push of another setting comes first, the next
is normally a read-back: the library's own, about 1 s after a push of the suction or
the water, or core's, which HA's debouncer may delay up to 10 s; a count
of updates, not a timer, so a value the robot did not take never sticks, also
on a model the card never reads). When no push comes before the read-back,
the read-back is the first update and keeps the hold: a value the robot did
not take shows until core's next poll (30 s to 1 min; often a route: the robot
never pushes one). If a second core update comes before a
read-back (a mode button sends 2-3 commands, and each may bring a push), the hold
ends and the card shows core's old value until the read-back arrives, usually
about 1 s later. The hold's base is core's code just before the
command of that setting went (`core_setting_codes`); a setting that core
showed with a newer code after its command went (also a single setting, while
the command waits for its answer) keeps core's code and is not held. A slider
model pushes an old water level (201-203, 208) after a change, which the library
drops. Suction is pushed right and the route is never pushed: the read-back after a
push of the suction or the water brings a route changed in the app, else core's next
poll.

- a control of a setting that needs it reads it inside its slot first (the row
  raises `SequenceNeeded`, or `WaterNeeded` for a mode button, the runner reads and builds again), unless it was
  read within `SEQUENCE_FRESH_SECONDS` (10 s); without an answer the control is
  `unavailable`, without a `seq_type` or a suction in it `refused`
  (`robot_busy`); a control that needs it within 10 s of an attempt that
  brought none is `busy`;
- the card's `read_cleaning` reads it the same way (`async_read_cleaning`), in
  the control slot with the kind `cleaning sequence read`: it waits for a read
  in flight like a control, but abandons no history request, is not spaced
  from a control and does not space the next one; within 10 s of an attempt it
  answers `fresh` and asks nothing. While a control holds the slot it is `busy`; for
  another read of the card's (`CARD_READS`) it waits, as those of the order and of the
  settings of the rooms do (`_control_freed`, within the 5 s and without the waiting place), and then
  looks again whether another client's read answered it meanwhile;
- a sequence command that went through sets it; one without an answer or with
  an error leaves it unknown until it is read again.

`LiveClean.cleaning` (`CleaningSettings`) is worked out on each core update and
after each answer of ours (`_refresh_cleaning`, which pushes only a change),
from the features, the shown codes above (`cleaning_values` of `live.py` for
core's) and the last sequence, and sent as `cleaning` of the live payload;
`read_cleaning` answers that same `cleaning`.

### Jobs of the dock

The rows `clean_tray` (`app_amethyst_self_check`) and `drain_tank`
(`app_empty_inbuilt_water_tank`), both with `[]`, are compared with the app plugin
and not yet tried on a robot. `_dock_action_rule` makes them, `CommandRule.dock`
names the job:

- `check` asks nothing: the feature (`ControlFeatures.dock_tasks`, `not_offered`), a
  start of ours or a job watched (`robot_busy`, `dock_busy`), an update or a robot
  offline (`robot_busy`). It runs again in the build, as the read takes a while;
- `before` is one `get_status` of our own, always asked, also within the 10 s after
  another. The build goes by that answer alone (`action_refusal` of
  `parsing/dock_task.py`), as core's status may be a poll old. Without an answer, or
  with one that names no state, the control is `unavailable`;
- after an `ok` core is asked for its one read-back; no live read of its own follows.
  In the tail of a clean the job counts as work of the dock, so the timeline is read
  at the usual rhythm.

The state changes only some time after the command, so the manager watches the job
(`note_dock_action`, in memory only): from right before the send, as core may show it
while the answer is awaited, and also after a `timeout`; the robot's refusal takes the
watch back (`drop_dock_action`). `_follow_dock_watch` ends it at a core update that
shows a washing state. When core showed work of the dock as the command went, that may
be an old state which an update of another field repeats, so core has to show another
known state first, one that is no washing. Emptying the bin and the way to a wash never end the watch.
It ends in any case after `DOCK_WATCH_SECONDS` (60 s), judged at core's updates and in
`dock_watched()` at a request. Meanwhile no second job and no clean of ours starts; the
order of the rooms and the settings of the rooms, the vacuum and the dock are not held back.

What the watch does not see:

- after an error answer, or a local send that fails at once, the library may still ask
  over the cloud. If the first send did start the job, the answer is `failed` and
  nothing is watched;
- a start of ours that timed out is not watched, and a start by core, a routine, the
  app or another dashboard is not known to us: the fresh `get_status` is then the only
  guard;
- a reload forgets it.

The live payload carries each job with why not now (`_dock_actions`, by core's status
and the watch, no request). It may stay `dock_busy` after the 60 s until core's next
update (30 s apart on a local connection, 60 s over the cloud) or a control request.

### Suggested settings of each room

The command `room_advice` suggests settings for each room of the current map. It asks the
robot nothing and stores nothing: `VacuumManager.room_advice` gathers what is in memory and
`room_advice.py` works it out anew at each request.

```
kept rows  -> cleans_of -> room_past: since when each room is as it is now, the days of its
              cleans, the days nobody can place
history    -> _past_cleans -> past_clean -> room_passes: the settings and time per room
core's map -> _read_map_rooms: the grid (cells_by_room) and, of the same bytes, read_floors
last read of the settings of the rooms -> values_of
    -> room_advice(AdviceInput) -> Advice -> room_advice_payload
```

Only cleans of this map that were read for good count, no patrol and no clean of zones.
Without the grid of the current map, without the settings read for it and its version, and
while a clean is open there is no suggestion (`unavailable`).

What a clean tells of each room (`PastClean`) is worked out once, at the first request
that needs it, and kept in memory by the record's id until the history drops the record: a
final record does not change. The rest is worked out anew at each request. So with 1000
cleans of 12 rooms the first request takes about 200 ms in the event loop, a later one
about 30 ms, or about 150 ms with 10 000 rows, the most that are kept.

A clean from before a room was split or merged says nothing of its kind, time or usual. The
split is seen by the rule of the [statistics of the rooms](#statistics-of-the-rooms)
(`_kept`), for both alike.

- **The usual**, for the suction, the water, the route and the passes, each on its own: the
  value of at least 60% of the finished passes, seen in at least 3 cleans. Rooms of a kind
  do not vote, a dry one not on water and route. The timeline tells the codes without their
  hundreds. Max+ counts as Max, and a level of the water slider as the nearest of its three
  steps.
- **Where the past does not tell** a suction, water or route, it is what the settings of the
  voting rooms agree on, else the basic one.
- **What is forgotten.** Which rooms are ordinary is known only from the cleans held, so once
  those of a room have all left the history, its suction, water and route are those of its own
  settings. The other rooms keep theirs too in a setting that only forgotten rooms could
  tell; the water of a floor is told by ordinary rooms of that floor. So a room that was
  moved for its kind or floor never sets the usual. A room that was never cleaned is not
  forgotten: while an ordinary room is held, it gets the usual.
- **The water** of tiles and of other floors is told apart, each by its own rooms; one that
  tells nothing gets that of the other. High water goes on tiles only (**floor**): it is
  medium elsewhere, before a kind moves it and after. `usual.water` of the answer is by all votes.
- **The passes** are those of the room's own settings, else the usual, else one. Two count
  as a vote only from before the day on which the room was first cleaned rarely, by all
  the rows kept: later ones may be a suggestion that was saved. Those are for no number,
  but still against one.
- **The kind** of a room, told by its start in the timeline, moves the suction and the water
  by one step.
- **Dry** stays dry: a room whose own settings have no water, in any mode, or that was
  cleaned at least 3 times and never mopped, also counting the cleans before a split, but
  not one in which it was skipped at once. Of
  a room that is cleaned rarely the days of the kept rows count too: one dry clean held is
  enough then.
- **Often**: a room cleaned every 5 days or more rarely gets two passes. That needs 3 days
  of cleans over 14 days within the last 60, and no clean between them that did not tell
  its rooms.
- The goals quick, usual and thorough differ in the passes alone.
- **The reasons** claim only what is so. `usual` names the settings that the past cleans
  told, `own` those that are as the room has them stored and are not told usual, and `basic`
  stands only where they told none of the room's and at least one that is not its own is the
  default. What only the settings of other rooms agree on, or what is just the nearest to
  what the room has (Max for Max+), has no reason.
- **What holds.** After a suggestion for the goal usual was saved for all rooms, the rule
  suggests the same settings again, however often the home, or a part of it, is cleaned
  with them, once the cleans from before it have left the history, also when all cleans of
  some rooms leave it later; only a room that begins to be cleaned rarely gets two passes. What
  is cleaned for the first time, or again after it was forgotten, can change it (below). A
  room that is dry by its settings or by the cleans held is never given water.
- **Limits.**
  - A room keeps two passes that it got for being cleaned rarely, also once it is
    cleaned daily.
  - A home whose first cleans were weekly never tells two passes as its usual, as they
    could be suggestions. Its rooms keep those of their settings.
  - The kind of a room, and that it was ever mopped, are known only from the cleans held.
    One that was never cleaned counts as ordinary, and one whose cleans with water all
    left the history as never mopped.
  - A room known only from a pass that was left out (unfinished, or under 30 s) counts as never
    cleaned once that clean has left the history.
  - A room that is cleaned after the suggestion was saved for the first time, or for the first
    time since it was forgotten, can change it. Its kind becomes known, so a kitchen or a hall
    gets the step of its kind (again), and an ordinary one votes: where its settings differ
    from those of the others, the default can win.
  - A room keeps settings of the user's own too while it is forgotten, and votes with them
    when it is cleaned again.
  - While no ordinary room is held in the history, the rooms that are still cleaned do not
    follow new habits either, however long that lasts, until the user changes a room's settings.
  - The suggestion for a room that is no longer cleaned can jump back to its own settings as its
    last clean leaves the history.
  - A room that was split or merged after the suggestion was saved counts as never cleaned until
    its next clean.
  - A piece split off a dry room gets water under its new number until it has 3 dry cleans.
  - A dry room that no clean held tells of, known only by the kept rows, and without settings
    counts as one that may be mopped: the rows do not tell the water.
  - When only some of the user's own cleans have left the history, those that are left can
    agree on another value than all of them did. The new value is then the user's.
  - Saved for quick or thorough, the passes are those of the room from then on.
- **The time** of a room is the median of at least 2 cleans, by water and by passes, two
  passes being 1.6 times one when only one of them is known. A room without one gets the
  pace of the others by its cells, once rooms with two thirds of the cells have a time. Its
  own time is told in any case, so a room may have one only dry or only wet.

### Settings of each room

In the mode custom the robot cleans each room with settings of its own. It keeps them as
one table, an entry per room that has some, which it gives with
`get_customize_clean_mode` and takes only whole with `set_customize_clean_mode`
(compared with the app plugin, tried on a robot, a Saros 10R).
`parsing/room_settings.py` holds what an entry means and how a table is changed;
`ControlFeatures.room_settings` says which robot has it.

**The read.** `async_read_room_settings` (the command `room_settings`) reads it for a
client, with the kind `room settings read`:

```text
request -> memory (10 s, this map and version of its rooms), else the control slot
        -> source.room_settings -> parse_room_settings: the entries as given, or ValueError
        -> MapBound: kept whole, also the rooms of no map, unless none is on this one
        -> websocket: each room of the map, `own` false without an entry; the table's version
```

In SmartPlan the robot answers this command with a plan of SmartPlan's own, not with the
user's table. So `MapBound` gets `withheld` (`_smart_plan_reason`): while the robot is or may be in SmartPlan
(`may_be_in_smart_plan`: the suction or the water is SmartPlan's in core's status with what our controls set, a held
value and the unsure one alike, or in our own recent `get_status`; the route, which is not pushed, counts only
where one of the two is not known), it asks nothing, drops an answer that came meanwhile and gives nothing from
memory. A command to SmartPlan without an answer counts too: `note_unanswered` keeps its codes in
`_maybe_smart`, also when nothing was held before, and they end as a held code does (core shows a newer one, its
update had its turn, or a later control sets that setting); our own `get_status` sets them anew: kept for as long
when it tells SmartPlan's, else gone. The start of zones with settings of their own does not look at them; that of
rooms reads the table first, so it is `unavailable`. `forget_withheld`, at each update of core's and as the settings are built again after a control
(`_refresh_cleaning`), forgets the table, so that the
first read after SmartPlan goes to the robot at once. Clients, `room_advice` and the controls that need the
table get `unavailable`. `_cleaning` puts the same doubt into `CleaningSettings.room_settings_withheld`, so its
change is pushed. One code of custom mode is enough for `mode` `custom`, while the other may still be SmartPlan's. The card
does not read the settings while it is true (`withheld` of `useRoomSettings`): the row is a dimmed dash and
chosen rooms cannot be started. When it ends the card reads them once.

A failed read, a malformed answer and a table of other rooms have codes of their own and no
rooms, so they never look like rooms without settings; an empty table is one.
After a read that succeeded `_ask_location` queues the robot's region (`robot_location`, in the series
of the settings below) on a robot that can start rooms with their settings
(`custom_start`), unless it is known or was asked in this run (`RobotRun.location_asked`,
set as that read goes, whoever asked for it).

**A change** (`set_room_settings`) names the version the user saw and the new settings of
some rooms:

```text
request -> check: feature, robot waiting (as `order`), map and grid, rooms, surely custom and
                  not maybe SmartPlan (no request)
        -> before: the table, always asked (`async_read_room_table`)
        -> build: check again; same version, values, at most 16 rooms without feature 77
        -> forget the table, send all of it once from here (`changed_table`)
        -> read it back in the same control (`_async_run_table`)
```

- `ControlContext.table` comes only from that read, never from memory: an answer that is
  short for a moment, or of another floor, has another version (`settings_changed`) and so
  deletes nothing;
- the untouched entries go first, exactly as read, then the changed ones, each with the
  fields we do not know. The version does not depend on the order of the entries;
- the read back decides (`holds_changes`), as the robot may confirm a write late: `ok` with
  the change there, `timeout` when the robot said ok without it, else what the write
  gave. When it fails, or is of another map or other rooms than the request, what the
  write gave counts. Rooms that were not
  changed but came back otherwise are only counted in the log;
- the vacuum usually does not answer this write and that of the order (`_MQTT_COMMANDS` of
  `source.py`) over the local connection. Sent over it first, as the library does, such a
  write took over 10 s and went out twice. So `async_send` takes the channel of core's map list
  (`maps.rpc_channel`), the library's public one that knows MQTT alone and sends nothing
  again. When it surely sent nothing (the trait gives no channel, a caught
  `AttributeError` or `ValueError`; or a failure before the publish, as no connection,
  told by `_NOT_SENT_TEXTS`) the command goes once the usual way
  (`command.send`). There the library may send the table twice (it is not `once`): the
  second changes nothing, unless the app changed the table in between. A timeout, an error
  answer and any other failure, as a publish that failed on its way, end it, and so does a vacuum that is itself off
  the cloud: it is silent there, and the local connection is not tried after that;
- two reads and a write of usually at most 20 s each hold the slot for up to about a minute,
  longer when the MQTT connection itself hangs;
- `CommandRule.table` adds the settings known after the control to its answer, whatever its code, so a
  client whose version was old has the new one. Core is not asked for a refresh, as it
  holds nothing of the table;
- known limit: SmartPlan chosen in the app is not known until core shows it (usually a push within
  seconds, else its next poll). When the user's read and that of
  the change both fall in that time, the versions agree and SmartPlan's plan of the other rooms is stored as
  the user's. One more read of the status before each change would close it; it is left out;
- known limit: the doubt after a SmartPlan without an answer ends with core's second successful update, also when
  pushes of something else made them. If the robot took it, its plan can pass for the user's settings until core
  reads the mode.

**Deleting them** (`reset_room_settings`) is the same way with a table of none, and differs in this:

- it is for administrators only, whatever the options say (`may_reset_rooms` of `websocket.py`): `ws_control`
  refuses anybody else with `admins_only` before `async_control`, and the live payload has `can_reset_rooms`;
- the check refuses in Customize (`_is_custom`: by any reading of the mode, `not_offered`) and
  while the robot is or may be in SmartPlan, instead of wanting custom mode. The card
  leaves that mode right before it, which core's status does not show yet, so the codes that our
  controls set count, never core's alone;
- an empty table read before it is `ok` without a write, whatever version the user saw;
- it is `once` and does not wait for another control: late, it would delete what was set meanwhile. It goes over
  MQTT as the table does, but never the usual way after that, where the library goes on to the cloud after any
  failure of the local connection, also one after the publish. So what could not go over MQTT is not sent: a
  `timeout`, with the table still there. Our 9 s end before the library's wait of 10 s;
- `_async_run_reset_rooms` judges the read after it: `ok` only for an empty table. The robot's
  ok without that read is a `timeout`.

**A start with them** (`custom_rooms`, tried on a robot, a Saros 10R, and `custom_zones` for drawn zones,
tried on the simulated vacuum only; compared with the app plugin):

```text
rooms: request -> check: robot waiting (as `rooms`), `custom_start`, surely custom, map and
                  grid, rooms (no request)
               -> before: the table, always asked
               -> build: check again; same version -> room_start: each room's entry as read,
                  or the defaults -> app_segment_clean_subdivision, once
zones: request -> build: the same checks of the robot and the map; the zones as `zones`, the
                  one set of settings by check_values -> zone_start -> app_zoned_clean_subdivision, once
```

- "surely custom" (`_is_surely_custom`) wants every reading of the mode to be custom's
  (`ControlContext.codes`, and `maybe` while a held value is unsure), else `not_custom`;
  the plain rows refuse when any of them is (`custom_per_room`). So while it is unsure
  neither goes;
- the outer passes are the robot's own where it keeps them (`ControlContext.passes`), the
  outer `clean_order_mode` is 0 only for the region `us` (`source.location()`, nothing is
  asked for it here); each place has its passes;
- zones are numbered from 41, as the robot numbers those of a plain clean: the live
  timeline reports them like rooms, with ids that are no room of the map, so `place`,
  `skip` and `add_area` work as there;
- both are in `_STARTS` (watched after `ok`) and `read_back_unanswered`: after a `timeout`
  core is asked for one read-back, so that the card soon shows whether the clean began.

Known limits: a mode changed in the app that core has not polled yet, and a change of ours
out of custom without an answer while nothing of ours was held (`note_unanswered`), are not
seen, so the start goes; the places still carry their own settings. A start without an
answer is not watched, here as for `rooms` and `zones`: until core shows the clean a second
one is let through and, if the robot took the first, begins the clean anew.

### Settings of the vacuum and the dock

`DEVICE_SETTINGS` of `parsing/device_settings.py` is the one table: each
`DeviceSetting` says when a robot has it (`present`), where its value is read
(`reads`, or core), its values and commands, and what the robot has once it took
them. The reads, the rows of the live payload, the schema of the websocket and the
rows of the allowlist (`DEVICE_RULES`) all come from it. The group `dock` has seven
settings in eight rows: the drying is one command with two (`dry_status`,
`dry_time`). The group `carpet` has six, of which five show only while the robot
vacuums carpets only (`carpet_mode`). The group `floor` has nine, each its own row.
`carpet_first` and `mop_again` are one bit each of `switch_status` (`_switch_setting`),
and `carpet_mode` has a third bit of it (`cross`): one read serves both groups, and `sent`
changes its own bit of the last answer. The group `robot`, the vacuum's own settings,
has ten in fourteen rows: what do not disturb suppresses is one command with five
(`dnd_<action>`), which show only while `dnd` is on. All six rows of do not disturb go by
one answer of ours (`DndSetting`); core polls `get_dnd_timer` too, but a change is built
from an answer of now. A robot with several periods has none of them
(`DeviceFacts.has_dnd_list`: the library's feature, which it keeps over a firmware
update, or the same bit of the account's feature text, which is fresh at each start). `off_peak` and
`dnd` have a period in `time` (`DeviceSetting.period`), checked by `period_params`.
An `offline_map` answer without its field (`common_switch_status`) counts as not read.
Core holds the values of `collision`, `volume`, `child_lock`, `status_light` and
`off_peak`. A row
whose value core should have but does not is left out; one of our own reads stays,
with where its value stands (`DeviceRowStatus`). A value that is not among those the
model takes is shown without a choice, so it can never be replaced. A row that is
hidden for now (`shown`) is still read: what is read goes by `robot_settings`, what is
shown by `get_device_settings`. `DeviceRow.blocked` is the reason why a row cannot be
changed now (`DeviceBlock`, see below); no setting of the dock has one.

**Who may change them.** `locked_groups` (`websocket.py`) gives the groups that the user of a
connection may not change, by `may_change` of `options.py`: with the option "Who can change the
settings of the vacuum" set to administrators only all but that of the camera, and unless "Who
can change the settings of the camera" is set to all users the group `camera`
(`CAMERA_GROUP`), which it names also without a row of it, as the same option decides who
may delete a saved photo. The selects (below) ask
`async_user_may_change`; the websocket asks in three places:

- `ws_control`, for `set_device_setting` and for the changes of a schedule
  (`SCHEDULE_ACTIONS`, which go by the group `robot`, `ROBOT_GROUP`), before `async_control`:
  `refused` with `admins_only`, so without the slot, the waiting place or a read. The rows of
  the allowlist know no user. Only that of `switch_schedule` gives this reason too: whether a
  schedule starts a clean shows when it is read, so `ws_control` adds
  `may_turn_on_other` (the group `camera` is not locked) to the checked request. The schema has
  no such field, so no client can send it;
- `live_payload`, at every push and for each connection: each row of a locked group is
  `blocked` with `admins_only` in place of its own reason, but for one that only shows its
  value, without options, which nobody changes here (`locked` has no default, so that
  no caller shows the rows open by leaving it out), and `can_delete_photos` is false with the
  group `camera` locked. The schedules get `can_change`, `can_turn_on_other` and, on one that
  starts no clean and that nothing else blocks, `admins_only` (`schedules_payload`). The manager, `LiveClean` and
  `DeviceRow` are the same for all users. A change of the option reloads the entry, which
  pushes anew; a change of a user's rights shows with the next push, while a request is
  judged by the rights at the moment it arrives. The card does not ask who the user is;
- the photo commands (`websocket_photos.py`): `photo_delete` is `admins_only` before the store is
  asked anything, and `photo_update` gives the store the time and the days
  (`unless_due` of `PhotoStore.async_set_starred`), which then raises `KeptByStarError`
  instead of taking a star that alone keeps the photo from the next pruning. Both go by
  one rule, `_due`, and it is judged in the turn of the change, so that no other change
  comes between.

**The selects.** `select.py` adds one for each of its three settings that has a row when the
vacuum's manager is added. A live listener adds each of the others once, when its row first
comes, since core has no values when its first reads failed; it asks for nothing. Each select
follows the live listener and writes its state on a change only.
Its options are translation keys (`every_20_min`), mapped from the codes of the row. A row that
is gone, or a value without a name there, is no option (`unknown`); a value the robot offers no
choice for is its own only option, and choosing it is refused. `async_select_option` takes the
user of its context before it waits for anything, as the next call of the entity replaces the
context, asks `async_user_may_change`, then runs `async_control` with `set_device_setting`. A
refusal is a `ServiceValidationError`, all else but `ok` a `HomeAssistantError`, each with a key
of `exceptions` in `strings.json`.

The card (`useDeviceSettings`) asks again when rows of the open group turn to `unasked`, as after a reload, and at most twice when a request was not answered `ok` and a later live payload still has such rows.

**The reads.** `async_read_device_settings` answers a client at once and puts the
reads into a queue (`_device_queue`), which one background task works off
(`_read_devices`):

- a series (a whole group) goes at most once within `DEVICE_FRESH_SECONDS` (10 s) of
  the end of the group's last one (`_device_series_ended`), without a read that ended
  within them; a client that asks while one runs joins it. `_device_series` holds the
  reads each running series still waits for: one that another group or a row asked for
  counts, and is not queued again. A read that leaves the queue, answered or not,
  leaves every series (`_leave_device_queue`), and the last one ends it. The reads of
  one row go only while they have no answer, within 10 s of their own end it is
  `busy`;
- the reads follow one another without a pause. Between two of them the slot is given
  back, so that a control, a due live read or another read of the card's that waits
  has it first;
- `_device_turn` waits until nothing holds the control slot and no request of ours is
  in flight (`_read_turn`, shared with the [schedules](#schedules-of-the-vacuum)). It
  takes no slot and abandons nothing;
- while anything is in the queue no background photo, history or past map request
  starts (`_series_first`); the first two go as the last read ends or is given up
  (`_device_reads_done`), a map at the next core update;
- the read then runs in the control slot with the kind `setting read`, so a control
  waits for it, and a tap or an opened clean is refused. If a live read is due it sends
  nothing and tries again after it, or after `DEVICE_GIVE_WAY_SECONDS` (1 s) when that
  one did not start;
- a read of what never changes in a run (the robot's region, `robot_location`) is
  asked only until the robot told it (by the [settings of each
  room](#settings-of-each-room) at most once). It is kept in `RobotRun`, one per vacuum hash in
  `hass.data[ROBOT_RUNS]`, in memory only: a reload keeps it, a restart clears it;
- a read without a turn `DEVICE_SERIES_SECONDS` (60 s) after it was asked for is given
  up, and all that wait are when core loses the vacuum (one in flight ends, and its
  answer is kept) or at a stop. A read given up or failed forgets the value before it
  (`unread`).

**A change** (`_device_rule`) is checked against `ControlContext.device_facts` and
`device`, the values the card shows (`known_device_values`). `check` refuses a row the
robot does not have, a robot without a known state, in `updating` or `device_offline`,
and a time of day or a period that is missing, not wanted or in the other's form; it runs again in the build, after
the waits, which also refuses a value not offered. A row with `fresh` (the
drying, and what do not disturb suppresses) reads first (`before`) and is judged and built
by that answer (`ControlContext.fresh`, by the name of the read): `build_dryer` and
`build_dnd_actions` change one part and send the others back as read. `context.fresh`
holds only what this very request read, of the kind the row names; without it the build
refuses, though the values that show may still hold an earlier answer.

**A change that can be blocked.** `blocked` is the one rule for the row of the card
and for the refusal of its change: `needs`, what the robot must have on (`map`: it
saves its map; `recognition`: it recognizes obstacles), `idle_only`, not while a
clean runs, and `off_only`, which can only be turned off here (`app_only`, the voice
assistant alone). That last reason belongs to a direction: `blocked` gets the `option`
asked for, and for the row the one its switch could go to (`other_option`). All six settings of the carpets have both `idle_only` and `map`. Of the
floors `gap_clean`, `mop_again`, `heavy_dirt` and `pet_things` have `idle_only`,
`collision` has `recognition`, and the other four nothing.

`recognition` goes by the camera status of core's status, which, as
`collision_avoid_status`, comes only with core's polls and never as a push (after a change
of the camera the held word counts, below): until the
next poll (about 30 s on a local connection, 1 min over the cloud) a change can still go after the
recognition was turned off in the app.

The rows without `idle_only` or `fresh`, but for the fill light of the camera, skip `before` in the picture below and are not `once`:
the library may send them again over the cloud, which changes nothing, as each command
carries the whole value, unless the row was changed again meanwhile.

**The options of the camera.** The group `camera` has five rows, each some bits of one
word (`parsing/camera_status.py`), which also holds live video and the consents of the app
and is written whole. So a change never starts from what core or the hold (below) has:
`_async_read_camera` asks the robot by two commands (`get_prop` with `get_status`, then
`get_camera_status`), and only a word that both gave goes on (`ControlContext.camera_word`);
else `CameraWordsDiffer` ends it as `unavailable`. `build` changes the bits of the row and
asks `may_become`. `_async_run_camera` sends the word once, waits
`CAMERA_READ_BACK_SECONDS`, reads it back in the same control, and that read decides.
Another option that reads back otherwise was changed elsewhere: it is logged, never
repaired. Turning photos off is judged by those reads alone, as core's status may be old.
A word that is none as we know it, or of a model whose app does not ask for it, is shown
without options and never written. `may_take_photos` lets photos be turned on only on a
product of `PHOTO_CONSENT_PRODUCTS`, a list of ours: on the others the app has a second
version of the consent, or nobody has compared them with the app plugin, and there photos can only
be turned off. In the list are seven new products that were compared, and those known since
python-roborock 7.26.1, as photos could already be turned on there. `tests/integration/test_core_compat.py` sorts every product with a photo camera, so a new one is noticed.

Core's status lags behind a change by up to a poll, and a push brings no camera status. So
`note_camera_status` holds each word the robot told or took (`RobotRun.camera_hold`, kept
through a reload), and every reader goes through `camera_status()`: the rows, `collision`,
the Photos tab and the background photos. A word that core shows already is not held.
`_follow_camera_status` ends the hold at a successful core update that shows the held word
or a new one, or at the first one `CAMERA_HOLD_SECONDS` (120 s) or more after the word was
noted, not at 120 s by itself. The accepted cost: an
option changed back in the app to the word from before shows up to about 2 minutes late.
When a write was neither confirmed nor read back, also as a stop cancelled it,
`release_camera_status` ends the hold: the word read before the write may be the old one
by then, and core's the right one. One that the robot confirmed is held, also when a stop
or a reload falls into the wait before its read-back.

```text
request -> check: row, state, blocked (core's status, no request), time, option
        -> before: the robot's own status (`async_read_robot_status`, in the slot)
        -> build: check again, now also by that answer; the commands
        -> send, each once -> our read-back (`collision`, without `before`: core's refresh)

camera:  before: the status, then the camera word; both alike, else nothing goes
        -> as asked already: `ok`, nothing sent, before `blocked` is judged
        -> build, by that word -> send once -> 2 s -> the camera word again -> core's refresh
```

- `VacuumManager.task_running` says whether a clean runs: a start of ours that is
  watched, the clean that is followed (also paused), or core's status. The rows are
  worked out after the clean is followed in `_on_update`, and with each start of ours
  that is noted or restored;
- the read before serves two purposes: it judges this change, and it is the read of
  `switch_status` for both groups, so it leaves the queue and every series, its 10 s begin and its other bits
  are taken from it. It is asked whatever its age, never twice; without an answer the
  control is `unavailable`. An answer that tells neither `in_fresh_state` nor
  `in_cleaning` counts as a clean (`answers_task`);
- nothing is awaited between the last judgement and the send. A clean that starts after
  the robot's answer is not seen, also between the two commands of a pair;
- the reads of the robot's status do not change core's. After a clean the rows stay
  blocked until core's next poll (about 30 s, up to 1 min after a failed one), and after a refusal by the
  robot's own answer the row may show free until then;
- the two commands of `carpet_mode` go in one control. When the second does not go
  through the answer is `partial`: nothing is noted as shown, and the read-back tells.
  Such a control may hold the slot for the status read (up to about 20 s) and twice
  9 s; the 2 s of spacing count from its end.

**What is shown after it** (`note_device_values`):

- a value of core's is the one sent until core shows a new value, or until its first
  update after `DEVICE_HOLD_SECONDS` (30 s). Judged at core's updates only, so that
  the card and the next change always go by the same value. The two fields of
  `smart_wash` are judged together, and a value that an earlier change of ours sent
  or replaced is not new while core had not shown that change when the command went
  (`device_values_before`): core may read it back while the next one is in flight.
  Another value that core showed during the command is newer than what was sent, and
  nothing is held. Core is asked for its read-back after an `ok` only;
- a value of our own reads is the one sent until its read-back
  (`request_device_reads`: those of `read_back` that the robot has, else the row's
  own), which goes through the same queue without the 10 s, after an
  `ok`, a `timeout`, a `failed` and a `partial`;
- after a change of `smart_wash` without an answer its interval is not shown, but the
  next "after each room" sends it along (`note_device_unanswered`), until core shows a
  new interval, a change of `smart_wash` goes through, or
  `WASH_INTERVAL_UNSURE_SECONDS` (60 s) are over.

**To add a group** of settings:

1. the group's name in `DeviceGroup` and its entries in `DEVICE_SETTINGS`
   (`_code_setting` makes those of one code; `idle_only`, `needs`, `shown` and
   `read_back` where they apply), and what they need in `DeviceFacts` and
   `DeviceValues`, filled in `source.py`
   (`device_facts`, `core_device_values`, pinned in
   `tests/integration/test_core_compat.py`);
2. for a read of our own its name in `ReadName` and `READ_FIELDS`, a parser, and its
   command, parameters and parser in `DEVICE_READS` of `source.py`; what is read once
   per run goes into `RobotRun`. A row built from a read of its own request names in
   `fresh` the class of that answer; an answer of another kind counts as none;
3. the new commands in [AGENTS.md](AGENTS.md#scope-and-safety), after the owner's yes,
   and in `tests/integration/test_control.py`, the reads in `tests/sim/commands.py`,
   the answers in `tests/sim/vacuum.py`, and the scenario `settings` of
   `tests/sim/scenarios.py` with its snapshot;
4. in the card the group in `DeviceSettingsGroup` of `card/src/data/types.ts` and in
   `DEVICE_GROUPS`, its rows by section in `DEVICE_SECTIONS` (both in
   `card/src/data/device-settings.ts`), its columns and the icons of its sections in
   `card/src/panels/settings/index.tsx`, its own icon in `card/src/ui/group-list.tsx`,
   the words (`device.*`), the examples in
   `tests/fixtures/websocket/`, and [docs/websocket.md](docs/websocket.md).

The checks, the hold, the series, the schema, the payload, a change of more than one
command and the reasons of `blocked` need no change.

### Schedules of the vacuum

What the vacuum starts by itself is read for a client only (`async_read_schedules`,
for `roborock_dashboard/schedules`, answered at once), as one series in the control slot, and told with the live payload
(`LiveClean.schedules`). `ScheduleBook` keeps it in memory; a reload forgets it.

- **The series** (`_read_schedules`, one background task): where the robot keeps its
  schedules, only until it told (`schedules_on_robot`, kept in `RobotRun`; the read of
  the robot's region tells it too), their zone, the ids, then one request per schedule.
  A robot that keeps them elsewhere is `app` and is not asked again in this run. The
  requests take turns with everything else as the reads of the settings do
  (`_read_turn`, `_gives_way`), but the time that others hold the control slot does not
  count to the `SCHEDULE_TURN_SECONDS` (60 s) of each. While the series runs the
  background waits for it (`_series_first`).
- **In full or not at all.** A schedule or the zone without an answer is asked once
  more. A second silence of a schedule, any other error of the list or of a schedule, no
  turn in time and a lost core end the series as `unread`, and what was known is forgotten: a list with a gap is
  never shown as one. A schedule in a shape we do not know is told as such, and only the
  zone may be missing (then no next clean is told). The result is taken in
  `_schedule_reads_done`, once the task is over, so that a client that hears of it can
  ask at once.
- **How often** (`may_ask`): `SCHEDULE_FRESH_SECONDS` (10 s) after the end of the last
  series, answered or not, for Now `SCHEDULE_NOW_SECONDS` (10 min), and at once while
  the status is `unasked`. A client that asks while a series runs joins it.
- **In doubt** (`observe`, at core's updates, not while core lost the vacuum): the
  status turns to `unasked`, and the entries stay, once when the next clean as last
  worked out passed (one that passed during a series: at its end),
  `SCHEDULE_OLD_SECONDS` (6 h) after the last series, and
  `SCHEDULE_RETRY_SECONDS` (1 h) after one that failed. Nothing is asked by itself: a
  card on the screen does that. Later cleans are looked for after the wall time at which
  one was seen to pass, so the hour that comes twice in autumn does not count it again.
- **The view** (`_schedule_view`, at every core update and at a start of ours) works out
  the next clean in the vacuum's wall time. It is not told while a clean runs or is open,
  nor while core lost the vacuum. `uncounted` says how many more may start at a time we cannot read. When
  the view fails, the one before it stays, but after a series that failed it is
  `unread` without a list. `ScheduleEntry.blocked` is the reason why one that is not on cannot
  be turned on, from `turn_on_block`, which the control asks too, with what it has just read.
- **A control of one** (`switch_schedule`, `delete_schedule`; `CommandRule.schedule`).
  `before` reads the schedule (`_async_read_schedule`, which gets the request), for
  turning on one that runs once also the vacuum's wall time (`_async_with_now`, last, as in a save for a
  date; another zone than the book's is a doubt). What it found is noted in the
  book before the build (`_async_prepare`), as a refusal and a request that is done already
  never reach the run. `_async_run_schedule` sends once and reads back
  (`_async_read_until`, at most twice); that read decides and is noted too. A change that
  was not seen is a doubt (`doubt_schedules`), and so is a list with other ids
  (`note_timer_ids`). Each request is given up after `SEND_ONCE_SECONDS`, and none starts
  `SCHEDULE_CONTROL_SECONDS` (60 s) after the control began (`_Progress.began`).
- **A save** (`save_schedule`) shares all of that but the run, `_async_run_save`: it stores
  the entry, reads it back (`_SaveRun`), may turn it on once, and may turn it off once as the
  last. `_became` tells after each read what the robot made of it. The turning off of a wrong
  one (`_async_not_as_asked`) goes before anything is noted or logged, has
  `SCHEDULE_OFF_SECONDS` (25 s) of its own and is read back too, so a save may hold the slot
  for up to about 95 s, in which live reads wait. The save is noted before it goes
  (`note_save`, in `RobotRun`, so it outlives a reload but not a restart), and a read that
  shows how it ended forgets it (`settles`, for the reads of a series too). While it is
  noted, the next save of that id asks `is_stray` first and then only turns off.
  `ws_control` adds what was read last (`ControlResult.found`) as `schedule`, through
  `schedule_entry` and not from the book, which may have no list. The answer of
  `roborock_dashboard/schedules` says what may be saved (`schedules_answer_payload`); as it
  goes before the reads, a robot that did not tell yet where it keeps its schedules counts
  as one that takes a save, which its row then refuses.
- **Notes and a series that runs.** The series takes each answer into the book while it
  holds the slot, so the answers and the notes come in the order the robot gave them, and
  the later one counts. An id noted as gone is not asked for any more, a new one noted
  after the list was read joins it, and a doubt shows at the end of the series, which is
  then `unasked`. Without a list a note changes nothing: one entry is no list.
- **The card** (`useSchedules` in `card/src/data/schedules.ts`) asks once as a panel that
  shows the schedules (the tab, or "Now" on a vacuum with a list of them, also while it shows no next clean) comes on screen, on a new connection, for another vacuum and as core has the
  vacuum back, and once more each time the status turns to `unasked` meanwhile; no timer.
  `schedulesStand` tells a list, a first read and one that brought nothing apart. The words are in
  `card/src/format/schedules.ts`: days and dates as the vacuum tells them, never through the
  zone of the browser.
- **The draft of a clean** (`ScheduleDraft`, the same file as `useSchedules`) is pure: a new one or that of an
  entry (`newDraft`, `draftOf`), what a choice makes of it, what keeps it from being saved (`problemOf`)
  and its `save_schedule` (`saveCall`, which throws while something of its own does, so that rooms without
  one never become the whole home). One that runs once keeps no date: `nearestDate` works it out by the vacuum's
  clock (`wallTime`) at every render, with the margin of the integration (`ONCE_MARGIN_SECONDS` is `SCHEDULE_MARGIN_SECONDS`),
  a timer of the panel draws the form anew as each minute begins (it asks nothing), and `saveCall` gets the clock of the render, so that the date sent is the one
  shown; whether it still is the next one is for the integration to say. Its rooms count only on the map and the version of the rooms
  they were chosen on. `CardMemory.schedules` keeps it by vacuum with the state it came from. `afterSave` tells what the answer
  to its Save leaves of it: nothing, the same clean, a change of the entry in the answer, or a new clean where that entry is
  gone. The integration tells the list before it answers (`note_timer`, then the answer), so a saved clean can be opened at
  the answer; the card also takes them the other way round (`ScheduleMemory.saved`).
  The call that is out and what the last Save left to say are kept there too (`ScheduleKeep`), so a change on another vacuum ends neither.
  So is the card that shows the vacuum now (`card`): an answer goes to it, also when the card was put back since the call.
  The list and the link of "Next clean" open a clean by one function (`openClean`).
  `useScheduleControls` ends a draft that the list or the answer shows as stored (`isStored`), on any tab.

### Attaching

Core creates its coordinators after its entry is loaded and announces each on a
dispatcher signal. `__init__.py` listens for it, also on core entries added
later, and creates a manager per V1 coordinator. It then announces the manager
on its own signal, which the entity platforms and open websocket subscriptions
listen to. Those of the setup are announced together once the entry is loaded: before that
the commands find no vacuum, so a client that asks right after the push would get none.

A wet-dry vacuum is one of `runtime_data.a01` of core whose device has a `dyad` (the washing machines are in the
same list). `attach_wet_dry` gives it a `WetDryManager`, after the robots of the setup. It never raises: a failure
is one warning, and the robots, their entities and the removal go on. Its managers are in
`hass.data[WET_DRY_MANAGERS]` by the id of our entry, as `entry.runtime_data` is the list of the robots, and are
announced on a signal of their own (`SIGNAL_WET_DRY_ADDED`, the same for every entry, as a card may wait while there is none, so the entity platforms take only those of their entry), also only once the entry is loaded. A home may have
only wet-dry vacuums: `runtime_data` is empty then, and a reload of core reloads us all the same.
The attach waits for its subscription, at most the 30 s of the MQTT client, before the platforms are forwarded; it stays
before them on purpose, as a setup cancelled after the forward could not be repeated without a restart.

As core unloads, `reload_this_entry` schedules our reload and stops the wet-dry managers at once, so our listener is
gone before core closes the connection. Home Assistant runs what was registered last first, but that is not enough: with
a second account that was loaded already, the callback of core may run first. It holds as the close of core only
starts after all callbacks were called. A wet-dry vacuum whose turn comes after core unloaded is skipped. After an unload of
ours that failed the managers stay in `WET_DRY_MANAGERS`, so that the removal stops them before it deletes files.
The hashes of the vacuums are noted under `wet_dry_keys` of the entry, not with those of the robots.

### Live clean

Core's coordinator calls its listeners after every poll and for every device
push; the library's status trait listeners only see pushes, so the manager uses
the coordinator (`async_add_listener`). On each call it reads the status trait.

A clean is in progress while core's `in_cleaning` is anything but `complete`. At
the start of a clean the robot pushes only its state, about half a minute before
core's next poll sets `in_cleaning`, so a cleaning state with `in_cleaning`
`complete` starts a clean too (dock states never do). Until core confirms it,
the clean lasts while the robot cleans, and paused or in error for at most
`STATE_CLEAN_PAUSE_MAX_SECONDS` since it last cleaned (checked on coordinator
updates); any other state ends it like any clean. Confirmation resets nothing:
from then on `in_cleaning` decides. When core ends a clean while the state still
reads cleaning, that state starts no clean until another one was seen. While a
clean is unconfirmed, `area_m2` and `duration_s` of `LiveClean` are `None`, as
core still holds the previous clean's values. Only the start and the
coordinator updates observe the status; a timeline read in between builds the
live state with the activity observed last.

A start of ours (`control._note_done` calls `manager.note_start()`
after an `ok` of `rooms`, `zones`, `custom_rooms`, `custom_zones` or `whole_home`, never after a timeout, a
refusal or a failure, and before core is asked for the read-back) arms a watch in
`CleanActivity` with the time of the start (a start goes only from idle, the
dock or asleep off it, so any state outside those is new). Core's read-back still
shows the robot on its dock, so nothing begins there: the first status with
`in_cleaning` `complete` and another known state that is neither idle, on the
dock (`charging`, `charging_complete`), asleep off it (`charger_disconnected`),
`error`, on patrol nor driven by hand or by remote begins an unconfirmed clean,
such as `attaching_the_mop` about 2 s later on a Saros, so that the preparation
on the dock (washing the mop before it leaves) is read like any new state. The
watch ends when core opens the clean (confirmed, as above) or a cleaning state
shows it (from then on a clean seen from the state). It is dropped at the first
status that shows the robot idle, on the dock, asleep or in error (or no clean status),
or the first one `START_WATCH_SECONDS` (120 s) after the start; a start that
never began is forgotten at that bound. All of it is judged at coordinator
updates, without a timer, lives in memory only (a reload forgets it) and is
cleared by `async_stop`. A dropped watch calls no `end_clean`: no tail, no
closing read and no map refresh after a clean. Instead the manager takes back
what the begin replaced (`_BeforeClean`, `CleanActivity.restore`): the begin of
the previous clean's timeline, its live steps, its dock tail with its closing
read and gate, and its map refresh after the clean with its own docked time.
The events handled stay handled: the cursor of handled events goes back to the
restored steps (`HandledEvents.put_back`) and keeps the one of the timeline the
robot began for the dropped start aside, so that neither fires again. Until the
next clean a read that answers another timeline than the restored one (the
robot's newest, begun for the dropped start; any timeline when the restored
steps were empty) is ignored, so the restored tail keeps showing the previous
clean's steps; at the next clean's begin the restored begin is the one before,
so that timeline is not taken for a finished clean's.

Core's updates go on while the command waits for the robot's answer. One that
already showed the clean (a cleaning state or an open clean: the activity is
active) leaves nothing to watch; one that showed the preparation begins the
clean as `note_start` arms the watch, with its read due as the control ends.

While a start is watched (also before it began), `rooms`, `zones`, `custom_rooms`,
`custom_zones` and `whole_home` are refused `robot_busy`: the robot may still sit on its dock, preparing. That
check is made at the request against the time of the start
(`start_pending`), so a repeat start goes again 120 s after the start also when
no core update came to drop the watch.

The robot may also still answer with the previous timeline. In a clean seen from
the state, also one found at the start of the manager, an answer with the begin
known before it and no further events is dropped. With no timeline known (after
a restart), an answer whose task is finished is dropped, remembered as handled
and is the known one from then on; a baseline stays pending for the clean's own
timeline. The first other answer ends that check, so the clean's own task end
counts.

During a clean and in the tail after it, it asks its source for the live
timeline at core's updates, at least `LIVE_INTERVAL_SECONDS` (15 s) apart (each
update of core's local and cloud poll). That rhythm is set by the reads that are
not for a new state of the robot, by a read for a new state that goes when the
read of the rhythm was due anyway, and by the first read of a clean; a read of
the rhythm also waits `LIVE_STATE_SPACING_SECONDS` (5 s) after any read, and a
read abandoned as the vacuum went unavailable does not count. After a read that
failed, the next read of the rhythm waits twice the interval, so that on a local
connection, while it cleans, a core update between is free for photos and
records; a delivered read, a new clean or an outage ends that, and a state read
does not wait for it. A
new state of the robot that core shows (a push or a
poll, from one known state to another; no state and `unknown` are not one) makes
a state read due: it goes at the first core update, or as a request of ours that
held it back ends, without the interval, except that a read of the same state as
the previous read waits `LIVE_STATE_SPACING_SECONDS` (5 s) after it. A state read
is a live read like the others: it waits for a control, core's refresh when the
dock is done, the map refresh after a clean, the read in flight, a photo answer and the history or a past map within
their yield, and is never forced. It stays due when the vacuum goes unavailable
during it, as the closing read does.

Two reads belong to a user's action during a clean, past the interval and the 5 s
and outside that rhythm, except that a read after an action that goes when the read
of the rhythm is due takes its place, as a read for a new state does. `async_read_live_for_control` is the read before a skip:
a control that holds the slot starts it as the read in flight, by the same helper
as `_schedule` (`_start_live_read`), so that a new clean, an outage and a stop
abandon it as any other, and it is true only when the robot answered that very
read, with this clean's timeline and to its end (`CleanTimeline.complete`: no page
missing after one with more to come, no page limit, lost steps, page out of step or
without a begin, and the last step about a room names it; a page that cannot be
parsed fails the read). A timeline cut short is shown and counts as delivered for
the ordinary reads. `note_action` is the read after one: a single wait of
`ACTION_READ_DELAY_SECONDS` (2 s, a background task of the entry, as the robot
needs a moment to change its place), then a due read (`_action_due`) that
`_schedule` starts as soon as nothing holds the slot. If no place is known after
it while the clean runs, the first core update at least 5 s after it makes one more
due (`_follow_action_read`; core's own read-back comes sooner and does not use it
up). The next action replaces what still waits; the end of the clean, a new one
and a stop drop it; an outage during the read leaves it due.

The tail lasts until the robot has shown no
dock activity for `LIVE_TAIL_QUIET_SECONDS`, at most `LIVE_TAIL_MAX_SECONDS`
after the clean. One read right after the clean and one when the tail ends skip
the throttle.
The manager has no repeating timers of its own, so the tail also ends on a
coordinator update.

A read started in the tail also decides the history gate: it opens if the
timeline holds a `task_end` that was not among the events known when the clean
started (the robot may still answer with the previous timeline) and is not
followed by `clean_start` or `clean_resume`. A new clean or end closes it
again. A read made during the clean never opens it.

After a clean the robot's map lags its state: core reads its map at a change of
state (also at the change to `charging`), and that read may still show the robot
where it ended the clean. So the manager asks core for one more map once per
clean (`DockMapRefresh` of `activity.py`, the job in `manager.py`):

- it is armed when the clean ends (`end_clean` in `_on_update`); the first core
  update after that whose state is on the dock (`is_on_dock`: `charging` or
  `charging_complete`, seen live as 8 after 15 docking) records that moment, on
  the monotonic clock and in UTC; a model that sits on the dock in another state
  never gets it;
- it is due at least `DOCK_MAP_DELAY_SECONDS` (20 s) after that moment and
  goes at the first core update after that (the next poll: 30 s apart on a
  cloud connection while the dock works, up to 60 s when the robot is idle), or
  at once when a request that held it back ends: a live read that delivered
  (`_refresh_done`), a control (`_control_done`), a history request
  (`_history_done`), a photo (`_photo_done`, before the next photo of a chain)
  or a past map (`_map_done`), each after a due live read and before photos and
  the history;
- it is disarmed by a new clean, by the end of the dock tail (a clean that ended
  away from the dock never docks in it; a refresh still waiting for another
  request then is dropped too, and the tail lasts at most
  `LIVE_TAIL_MAX_SECONDS`, 900 s), by `async_stop`, or as it starts, whatever
  comes of it; the armed state lives in memory only, so a reload in between
  forgets it;
- it is skipped (and logged) when core's last update failed, when core's
  `last_home_update` is later than docking plus 20 s (core read the map itself;
  the value is read before the request starts, as the request sets it), and
  unless core holds every map of the robot (`core_holds_every_map()` of the
  source: the robot's map list `maps.map_info` is not empty and each of its
  flags is in both `home.home_map_info` and `home.home_map_content`).
  `update_map()` is `home.discover_home()` then `home.refresh()`;
  `discover_home` skips only when the persisted cache holds a truthy
  `home_map_info`, and a discovery on a robot with two or more maps switches
  them one after the other with `load_multi_map`, a write. Only a completed
  discovery or a loaded cache fills every flag (a refresh fills the current one),
  so the request goes only when the cache was filled. What remains: a cache
  whose copy in memory is full while its persisted copy is empty or cannot be
  parsed would be discovered again;
- the request is core's own `update_map()` (`get_multi_maps_list`,
  `get_map_v1`, `get_room_mapping`, all reads), as core's refresh at a change of
  state does; it replaces core's map and home cache with the robot's newest, and
  core's image takes the new `last_home_update`. A failure is logged by its type
  and not asked again; nothing is raised into core. Core's own refresh at a
  change of state is not one of our requests and is not gated by our slot: when
  the poll that makes it due also changes the state, core's `update_map` and
  ours may overlap, which is two sets of the same reads and no write;
- it takes the vacuum's one request slot as `_dock_map_task`, after live reads
  and core's refresh when the dock is done, and before photos, the history and
  past maps: it starts only when no control, live read, core refresh, history,
  photo or past map request is in flight (else it waits for
  the end of that request or a later update, logged once per reason) and
  abandons nothing. Every gate sees
  it, through `_own_requests` (the requests of ours that hold the slot: the live
  read, this one and core's refresh when the dock is done): `_schedule` (a live
  read waits, also a forced one), `_record_blocker` (so
  the history, a record on demand and a user's past map open, which are told
  `busy`), the photo gates, `_tap_busy` (a tap is told `busy`),
  `_schedule_past_maps`, `_control_waits_for` (a control waits for it within its
  `CONTROL_WAIT_SECONDS`, else `busy`), `job_in_flight` (`current map`) and the
  cancel list of `async_stop`. Its task is not started eagerly, so the slot is
  taken before any of core's code runs; when it ends, `_dock_map_done` lets a
  due live read, then a photo and the history go;
- the update of core's home trait it sets off calls the coordinator's listeners
  inside the request, before `last_home_update` is set: that `_on_update` sees
  the job disarmed and the slot taken, counts as a core update for the settings
  hold (`HELD_CORE_UPDATES`), and `photos.observe_core_map()` sees a new map of
  the robot, which ends a step of the
  [pause of photo and map requests](#the-pause-of-photo-and-map-requests) and is
  a sign that MQTT works (which may let a past map that times out give up its
  record). The pause itself neither holds the request back nor counts it.

The robot also tells when its map was saved, as after a change of the no-go zones or walls in the app: a push
of data point 128 (`ADDITIONAL_PROPS`) with the value 4, over MQTT only (1 is cleaning, 2 and 3 returning, 16
and 24 a patrol, 0 rest; a 4 comes also as the drying starts and after a write of the settings of the rooms).
Core reads the map only during a clean and at a change of state, so a change made while the robot rests would
not show. `watch_map_saves` of the source listens to that push, and the manager asks for the same refresh of
the map (`SavedMapRefresh` of `activity.py`):

- the push (`_note_map_save`) only notes the time; a further one moves it, so a series of steps in the app
  gives one refresh;
- it is due `SAVED_MAP_DELAY_SECONDS` (10 s) after the last push and `SAVED_MAP_SPACING_SECONDS` (30 s) after
  the previous refresh of this kind began, and goes from `_schedule_dock_map`, so at a core update or as a
  request that held it back ends: no timer;
- it shares everything with the refresh after a clean: `_dock_map_task` and so every gate,
  `_dock_map_blocker`, the request, the done callback, the rule that core holds every map and what its new map
  means for the pause. Only the words of the log differ (`_MapRefreshReason`);
- it is dropped (logged) while a clean is open or the robot patrols, unless core holds every map, and by
  `async_stop`. While the vacuum is unavailable it stays due;
- while the refresh after a clean is armed that one goes first. It replaces this one only when it begins 10 s
  or more after the last push (`covered_by`). Core's `last_home_update` does not count here: it is the end of
  a read that may have begun before the save. The cost is at most one read too many;
- a push while the refresh runs makes one more due, 30 s after that one began;
- the update of core's home trait inside the request runs `_on_update`, which reads the new `map_limits`.

On a dock that washes the mop or empties the bin, the robot closes its clean as
the dock work ends, while core's status still reports it until core's next poll
(seen on a Saros: our own `get_status` about 1 s after the push to `charging`
already read `in_cleaning` complete, core's poll showed it 15 s later). So once
per clean the manager asks core for its own refresh then:

- it is due (`_observe_dock_done` in `_on_update`, from the same old and new
  state as the state read) at the first core update whose state is on the dock
  (`charging`, `charging_complete`) right after dock work (`washing_the_mop`,
  `washing_the_mop_2`, `emptying_the_bin`, `back_to_dock_washing_duster`,
  `detaching_the_mop`) while core's clean is open and confirmed; charging after
  `returning_home` or `docking` is no trigger. Once per clean
  (`_core_refresh_spent`, reset by `_begin_clean`), whatever comes of it: a
  return in the middle of a clean followed by a wash, or a recharge after a
  wash, spends it, and the real end falls back to core's poll;
- it is dropped (logged) when core ends the clean first (`_follow_clean`), at a
  new clean and at `async_stop`; it lives in memory only;
- it starts from `_schedule_core_refresh`, called where `_schedule_dock_map` is
  and just before it: on core updates after a due live read (so the state read
  of the same push goes first), and as a live read that delivered, a control, a
  history, photo or past map request or the map refresh after a clean ends. It
  waits (logged once per reason) for a control and for any request of ours in
  flight, and abandons nothing;
- its gates are those of a client's refresh (`_state_refresh_block`): within
  `STATE_REFRESH_SPACING_SECONDS` of another, or while a client's runs, it stays
  due to a later core update or the end of a request of ours; a stop, a failed
  core update or core not holding every map drop it, logged, not asked again.
  Starting it takes the spacing and the running flag at once, so a client's
  refresh in between is `busy`;
- it takes the vacuum's one request slot as `_core_refresh_task`, a task not
  started eagerly, so every gate sees it through `_own_requests` (a live read, a
  photo, the history, a record on demand and a user's past map open, a tap,
  past maps, the map refresh after a clean and a control, which waits for it
  within `CONTROL_WAIT_SECONDS`; `job_in_flight` says `core refresh`). Core's
  update inside it normally closes the clean (`end_clean`), arms the map
  refresh after the clean and is its first status on the dock, so that map
  goes 20 s later, after this request. When it ends, `_core_refresh_done` lets a due live read
  (the closing read), the map refresh after a clean, a photo and the history go;
- `async_stop` waits for it and does not cancel it: a cancel inside core's
  `_async_refresh` would mark core's vacuum as failed until its next poll;
- core's own scheduling makes it cost nearly nothing: it replaces core's next
  poll (see [Writes to the vacuum](#writes-to-the-vacuum)), and core's `update_map`
  at that change of state would come with that poll anyway.

The source returns parsed models and reads room names from core's current map
(`room_names()`, sending nothing; if that read fails, the old names are kept; the
entity of the current map is read the same way, see
[the data source seam](#the-data-source-seam)). The manager keeps them in `LiveClean`
(`live.py`, which also works out which events are new) and calls its listeners
with the state and those events. The listeners are the entities and the
subscriptions of the `roborock_dashboard/subscribe_live` websocket command;
`roborock_dashboard/live` reads the current `LiveClean` once.

The obstacles on the current map are read the same way, at the start and on each
core update, from the map data core already parsed (`map_obstacles()`, sending
nothing), only while the robot tells a current map, also without core's image entity of it.
They are positions as fractions of the picture of that map, with its size in pixels, which
`parsing/obstacles.py` works out; a rotated map gives none. A failed read keeps
the old ones only while the flag of the map is the same. A change of them alone is a
change of `LiveClean`; the counts of what was left out are only logged.

The notes of Now (`LiveClean.notes`, `notes.py`) are worked out at the start, on
each core update and when a read of the settings ends, as the answer of do not
disturb says whether it holds back a clean. Nothing is sent for them: until a
client had that setting read, its hours count as holding back. Off-peak charging
is told only while core's timer is on, as the robot may report a wait of an
earlier one. While core does not reach the vacuum neither the end of a pause nor the
wait for off-peak hours is told, as both promise what comes next from an old status;
the map and the hours stay. After a change of do not disturb by a control our own
answer gives the hours until core has new data (`_dnd_held`), also when
its read-back failed. Core also hands out new
data for a push of the robot, which does not carry the hours, so after one core's old
hours can show until its next poll; so they do after a change that got no answer. A
failure keeps the notes shown before.

The rooms of the current map are read the same way, at the start and on each
core update, from the raw bytes of the parsed content of the current map
(`home_map_content[flag]`, the content the map picture and the obstacles come
from; not `core_map_response()`, which is the last map core fetched and may be
another floor's after a switch), with `source.map_rooms()`: nothing is sent to
the robot, and the bytes are parsed only when the map flag or the bytes object
is another one (the library builds a new content wrapper on every refresh of the
home trait but keeps the bytes object while the map stays the same).
The parse runs on the event loop for a new response (about 0.03 s for a real
map, about 0.9 s in the worst synthetic case of the largest grid). Cells the
robot marks as removed (the carpet block's flags) count as outside, as in the
library's picture, so a room left with none has no label. The manager keeps
the last result; the live payload carries only its `version`
(`map_rooms_version`), never the grid. The card asks `map_rooms` when the
version changes (`card/src/data/map-rooms.ts`), and again, three times in all, after an answer without
rooms, or that there is no such vacuum, when a live payload later than the one the request went with still names that version: after a
reload the vacuum's manager answers before it has read the map, and then pushes the
version the card holds already. It asks for the room choice on the map,
the editor of the cleaning order (`card/src/data/order.ts` reads and keeps the
order and its draft in the shell, `card/src/ui/order-section.tsx` is its
section; the save goes through `useControls`)
and the zones drawn on it (`card/src/ui/zone-editor.tsx` draws them,
`card/src/data/zones.ts` holds their maths: a zone is kept in fractions of the
picture with its edges on the robot's cells, and sent so to six decimals; the
card reads the frame only to show a zone's size and to disable Clean for a zone
`control.py` would refuse as `too_small` or `outside_map`, computed from the
places as sent, by the same rounding to cells; the choice of
`card/src/ui/room-choice.tsx` holds the zones beside the rooms and clears both
with the grid), and for the area added to a clean (`card/src/data/added-area.ts`
keeps it in the shell in the robot's mm, which outlive the grid they were drawn
on, and gives the zone they cover on the grid of now, none while there is no
grid of the live version; `card/src/ui/added-area.tsx` draws it with the zones'
layer, only on a loaded picture of that grid (on a phone the full screen's own),
told by the picture's URL, which
carries the time of core's image entity, and by its size; what is sent is computed
from the zone shown). Known limit: after a start or a reload of core its first
refresh of the map may keep the old URL, and then the card cannot tell a new cut
of the map of the same size from the old picture. A rotated map, no map flag or bytes, or bytes without a usable
grid give none (logged on change, with the reason).

Until the robot's rooms come, the card shows the rooms a tap on Clean sent as
the clean's (`useStartingRooms` of `card/src/ui/room-choice.tsx`, display only,
in memory, gone on a refusal, another grid or vacuum, a reconnect, the end of
the clean, or 60 s after an accepted call with no clean open).
The rooms the robot reports for a room clean that runs (`task_rooms` of the
live payload) come from the same bytes, read together with the grid
(`read_selected_rooms`, block 11 of the map file, treated as a set of room
numbers, not the order of the clean; not yet checked on a live robot), so they
are always of the grid's map. They are given only while core's status says a
room clean runs (`in_cleaning` 3, paused or recharging included: the block may
linger after the clean and says nothing of the kind of clean), sorted, without
the rooms the grid lacks; null otherwise (`Task rooms of` in the log, on
change). The card dims the other rooms of the map with them and rings the
room whose name equals the state of core's `current_room` sensor
(`TaskRoomLayer` of `card/src/ui/room-choice.tsx`, `ringRoom` of
`card/src/data/map-rooms.ts`, the sensor read in `card/src/data/facts.ts`).
While the list is not empty the card draws no choice of rooms on the map, also
when Clean comes back during the clean (dock work, a recharge on the dock).

The no-go zones, the no-mop zones and the walls (`map_limits` of the live payload) are read from
the same bytes at the same time (`read_map_limits`, blocks 9, 12 and 10) and placed on the
picture with the same `MapFrame`, so they need the rooms' grid too. Each kind is known or
null on its own: an empty block means none, while a missing or damaged one means that its kind is
not known (a model without no-mop zones may never send theirs). All of it is null when no kind is
known, the file is cut off or it has more than `MAX_LIMITS` shapes (`Map limits of` in the log, on
change, counts and reasons only). They are not part of `map_rooms_version`, which follows the rooms. The card draws them in
`card/src/ui/map-limits.tsx`: over the dimmed or coloured rooms and under their names (`under` of
`RoomLayer`), also without the grid, and in the full screens of the zones and of an added area. A shape may reach
past the picture, which core draws only as wide as the rooms: the drawing has the box of the map's view (`view` of
`OverlayPlace`), not that of the picture, so it shows them to the edge of the frame and widens nothing.

The whole map for the card to draw is read from the same bytes too, with `source.map_drawing()`
(`_find_map_drawing`), once for each new bytes object or flag as the rooms are, so nothing is sent for
it. `_read_map` reads all of the map that an update may change and then replaces `_map_view` in one
go: a `MapView` (`map_view.py`), the drawing with the names, pins and rooms of the task of the same update, and one
`version` for all of them (a hash of the drawing's own version, `held`, `map_rooms_version`, the pins, and the rooms, zones and target of
the task). The zones and the target stay in the bytes after their job, so `_map_job` lets them through only while core's
status says a clean of zones (also paused) or the way to a target. As such a job starts, those of the one before it can show until
core reads a new map, as the rooms of a clean can. The command `map_drawing` answers out of that view alone, never out of `LiveClean`, so an update that
fails later cannot mix two floors in an answer; the live payload carries the version and map of the view
(`map_drawing`). A drawing of an equal version of its own stays the same object, so its large
parts are packed once per drawing, and only when a client asks, whatever else of the view changes. `_follow_map_flag` says once per update which map
counts, for the entity, the obstacles and the drawing: on patrol the last one told, whose drawing is `held()`: the plan with
its floors, carpets, furniture and dock, with nothing that is of now or can be tapped. It is kept in memory only, so after a restart during a patrol there is none. Every
failure gives a `MapDrawingNone` with a reason and never reaches core; one that is not of the file itself is
tried again with the next update. When core has no bytes of the current map, there is no drawing, but the last one of
that map is kept for a patrol.

Now, Schedule and the full screens of the zones and of an added area show that drawing; core's picture stands there only as the
fallback, when there is surely nothing to draw, and never while one is on its way: the frame is kept then, or the last drawing of the vacuum stays. History has drawings of its own ([The drawing of a kept map](#the-drawing-of-a-kept-map)).
That is so for three reasons (`mapOnPage` of `card/src/ui/drawn-map.tsx`): the answer says that there is none (`none`), which then
stays through the versions named later, each asked for once too, until one brings a drawing or the connection changes; the live
payload has no `map_drawing`, as of an older integration; or a drawing came but cannot be worked out (`modelOf` of `card/src/map/model.ts` catches what `nextModel` throws). That last one
is tried again with the next version, but after a second version that failed the picture stays until the page is loaded again.
The shell asks while the card can be seen and either the controls want the rooms (whatever the tab) or Now or Schedule is open; the rooms then
come out of the same answer (`mapRoomsOf`), and `map_rooms` is asked only where there is no drawing, nor one before it on this connection whose map and rooms are still the live ones (so a choice on them stays). `useMapDrawing` (`card/src/data/map-drawing.ts`) asks when the live payload names another version, one request at a time (what is named by the time of an answer is asked after it) and three times
in all for one version as `map_rooms` is asked, and unpacks an answer once (`decodeDrawing`): cells, route and rooms that did not change stay the same
objects. It keeps the last drawing of each vacuum for as long as the card lives. `card/src/map/model.ts` (`nextModel`) makes of it all that is drawn, once for each drawing and with the parts of the model before it that
did not change; the shell keeps the model of each vacuum (`CardMemory.mapModels`) and the rows of the legend of its dirty places by map (`legendMemory`), by which `legendRows` holds their height. `card/src/map/outline.ts` makes the shapes: ragged edges
smoothed, small islands and holes given to the room beside them (never the last part of a room), the borders between areas traced once each, so that neighbours share every point, made
straight (level and upright only where no point moves by more than two cells for it, so a house that stands slanted stays slanted), and cut into walls (where the laser saw one) and open lines. `nextOutline` keeps the shapes of the whole map while no room
changed by 1% of its cells, so the walls do not shimmer during a clean; they are kept in cells of the robot's frame, so on a grid that grew they
stay the same and are only moved along (`shiftOf`), while the part of the grid that is shown is worked out of each drawing (`boxOf`). `card/src/map/look.ts` gives
each room one of ten colours by its id (`huesOf`), with no memory but for rooms beyond ten, and a name the colours of the floor under it (`inksOf`), also where the vacuum mopped (`isMopped` of `card/src/map/route.ts`),
`card/src/map/extras.ts` the carpets, all areas and cells as one shape, the furniture and the dirty places,
`card/src/map/route.ts` the paths of the way and `card/src/map/places.ts` the room of the robot and of a tap beside a room, and what names keep
clear of. `MapFloor` (`card/src/ui/map-drawing.tsx`) draws the floors with their patterns, the carpets, the furniture, the areas of the dirty places and the lines only when one of them or its `layers` (`PlanLayers`: the switches of the furniture, the floors and the dirty places) changes; `MapRoute`, `MapTask` (the zones of a clean or the target of a drive), `MapDock` and
`MapRobot` (`card/src/ui/map-moving.tsx`) draw what moves, and `FurnitureIcons` (`card/src/ui/furniture.tsx`) is a layer over the map, as the icons keep their size on the screen (on a map with rooms an icon outside every room or in a grey one is in the ink of a grey room's name (light in the dark theme), judged by `paintedRoom` of `card/src/map/outline.ts`, which needs no grid of rooms), and so are the icons of the dirty places (`DirtyIcons`, `card/src/ui/dirty-places.tsx`), to which those of the furniture give way. The styles are `card/src/styles/map-drawing.ts`,
the colours are tokens (`--rr-map-*`): the floors have two sets, chosen by the card's option `room_colors` and applied by the host's `vivid` attribute, as the dark theme by `dark`. `drawnPicture` of `card/src/ui/drawn-map.tsx` hands the floors to `MapPicture` (`drawn`), which sizes, zooms and moves them as a picture
and holds a new drawing back until a drag, a pinch or a turn of the wheel ends; `UnderNames` and `clearAreas` there say what lies under the names and what they keep clear of. A name that no step up or down clears goes to the nearest free place of its room (`asideNames`, `card/src/ui/room-choice.tsx`); the robot counts there only while it stands. What is clipped to
the floors goes through `OnFloors` (`card/src/ui/map-drawing.tsx`), as WebKit cuts a clipped group at the box of its fills.

While the dock cleans its tray or drains the robot's tank, core says that the robot
washes the mop; `dock_task` of `LiveClean` names the job, from core's `state` and
`wash_status` (`dock_task` of `parsing/dock_task.py`, no request). The state comes with a push
too, `wash_status` only with core's polls, and a poll cannot be told from a push, so
`_follow_dock_task` judges at each core update whether the number is old:

- one that core holds while the robot does not wash is of a job that is over. It is
  remembered and names nothing while core still holds it, also when a wash begins;
- another number is news. The same number, of a second job of the kind, counts only after
  a refresh of core's that we ran (`_trust_wash_status`: the client's or the one when
  the dock is done) and that brought new data, while the robot washed from before it to
  its end.

Else it is null: the card says too little rather than the wrong job. Known limit: a
reload loses what was remembered, so one in the middle of a second job, with no poll of
core's between the two, can name the wrong job until core's next poll.

Reads go directly through core's library (`properties_api.command.send`, which
returns the device's answer), not through the service `vacuum.send_command`,
which returns nothing.

### Clean history

Each manager owns a `CleanHistory`. It has no triggers of its own: from the
same coordinator listener, and right after a live timeline read that delivered,
the manager calls `async_fetch_next` while something is due (`async_next_due`),
the begin of a clean in progress is known (if one is), the tail is over or the
history gate is open, no other request of that vacuum is in flight and core's
last update succeeded, no reads of the [settings of the vacuum and the dock](#settings-of-the-vacuum-and-the-dock) are
queued (`settings first`) or of the [schedules](#schedules-of-the-vacuum) under way
(`schedules first`), and no [obstacle photo](#obstacle-photos) could
start now (`obstacle photos first`, see there). At most one history request, for a
record or for the timeline of a cached record, is sent per core update.

A new clean does not cancel the history request in flight, and a scheduled live
timeline read waits for it: `_schedule` returns nothing while the request is at
most `HISTORY_YIELD_SECONDS` (30) old (`_history_started`, from
`time.monotonic()`), and `_history_done` calls `_schedule` when the current
request ends and the manager is not stopping, so a read that waited (also the
closing read of a tail, as `final_pending` is kept) starts at once; a failure
there is logged, never raised. The age is judged only on core updates and at the
end of the request; there is no timer. A read due for an older request makes it
yield: `_schedule` cancels it and adds its `request_id` (if any) to `_yielded`,
which `_history_limits` passes as `skip`, so the history does not ask that id
again in the background until the robot is idle (no clean and no tail; a routine
then does not ask the same long timeline in every clean). On demand it may still
be asked. A forced read (`async_refresh_live(force=True)`) cancels the request
at once and adds nothing to `_yielded`. No read starts, forced or not, while
the vacuum is unavailable (`core_available`, see the data source seam); the
check comes before the throttle slot and the closing read are taken, so a
closing read stays due until the vacuum is back; a read in flight when it goes
is abandoned and, if it was the closing read, due again. Nothing outside the tests
forces a read: the websocket never does. `_yielded` is forgotten only on an update
where no clean and no tail is active, so idle gaps between the cleans of a routine
without such an update keep the ids skipped.

While a clean runs, the history reads finished cleans only: the manager passes
`before`, the begin of the clean in progress, and `CleanHistory` leaves out ids
from it up (and those in `skip`, see above). A record
id equals the begin of its clean in the data of the Saros 10R; this is assumed
for other models. `_clean_begin` is taken in `_refresh` from a live timeline
accepted as this clean's (after the check for the previous timeline), never
from a begin that is an id the robot lists or the history holds, nor from one up
to the begin of the live timeline known when the clean started (the robot may
still answer with the finished clean's timeline), and only raises the limit, as
the next clean of a routine may start without an idle update between. It is
forgotten when a clean starts or ends. Until it is known (no live timeline yet,
also after a restart in the middle of a clean, or a robot without live support)
the history waits (`clean begin unknown`); Home Assistant's clock is no guard.
`async_get_record` refuses an id from `before` up before any request (`the
clean in progress`), for a record and for a timeline; `async_ensure` takes no
limits.

A request made while the tail still lasts is `early` (`async_fetch_next` and
`async_ensure` take the flag from the manager). A failed early request counts no
attempt; its id is not asked early again. The history notes an early record that
is news (not silent) and, once a request is not early and no missing record is
due (one that waits for its retry, or is given up and resting, does not hold it
back), reads it again. A given-up record is not asked early, also when it is due
again: an early failure counts nothing and would leave it due at once after the
dock work. `_replace` then updates the cache and, if the record differs, tells
only the change listeners (the history subscriptions, also when no field of the
summary differs): nothing is announced, and the "Clean finished" entity keeps
what it fired with.

On a robot with `supports_history`, each cached record that the robot lists
gets its timeline, read once with `source.timeline` by the record's own `begin`
(by the id if it has none) and stored under the record id. `history_jobs.py`
orders the requests. What is blocked by a retry delay or given up (and still
resting, see below) is left out and holds nothing back:

1. timelines of new records read in this run, oldest first;
2. missing records to be announced, oldest first;
3. while a silent record is missing: such records and the remaining timelines
   together, newest first, so that a clean of the backlog gets its record, then
   its timeline;
4. the second reads;
5. the remaining timelines, newest first.

An early request is never for a timeline or a second read: steps 1, 4 and 5 are
skipped and step 3 holds records only. A timeline is thus read after the dock
work (that of an early record before its second read), and never again. Reading
it takes all pages in one job; cancelled or failed, nothing of it is kept.
Failed timelines have a `RecordRetries` of their own, with the same delay and
limit as records. `complete`, the record listeners and what is silent concern
records only; the change listeners also hear of an added timeline. An empty or
unreadable list of the robot says nothing: nothing is requested and nothing is
forgotten (the one exception is the empty backlog below).

An id that failed `RECORD_MAX_RETRIES + 1` times in a row is given up
(`given_up`). That is what `complete` (through `fill_pending`), the "first fill
finished" line and `timeline_status` (`unavailable`) read, also while the id is
asked again, so none of them flips every six hours; the "N missing" lines count
missing ids whatever their failures. The background lists
(`HistoryCache.pending` and `rereads`, `HistoryTimelines.pending` and `due`),
and with them the "N pending, fetch waits" lines, leave a given-up id out only
while it rests (`resting`: less than `RECORD_GIVEN_UP_RETRY_SECONDS`, 6 hours,
after its last failure). Then it is due again as one request of a core update,
under the usual gates and never early, and each further failure starts another
6 hours. On demand (`_refusal`) a given-up id is not refused: only the
30-minute delay (`waiting`) holds, so a client's open asks it once. For a
cached record the manager lets an open (`fetch`) ask a given-up timeline
(`timeline_askable`); a re-read without `fetch` asks nothing. A success clears
the count.

The ids of past cleans come from `record_ids()`, which reads core's clean
summary and sends nothing. `add_listener` reports added records, with `silent`
set for those that are not news: the ids listed when the history was created,
and ids cached before. `async_observe` takes these ids (the silent backlog) at
the first update with a listed id. A history created while the robot lists
none takes an empty backlog only if `lists_no_cleans()` says core read the
summary and it has no cleans (an empty list, a count of 0 and a total
cleaning time of 0), so that the
first clean is news; an empty list alone may mean that core has not read it or
could not, and takes nothing.

The robot lists its patrols among its cleans, and the type is known only once the
record was read. `is_patrol` (`parsing/record.py`: the raw types 5, 6 and 10, the
last without a name in the library) tells them apart. The history reads and keeps
their records and timelines like any other, under one retention; the split is made
where records leave it: `history_payload` gives cleans and patrols as two lists
under the same `limit`, each with its total, the "Clean finished" entity leaves
patrols out, and of their maps only the picture is kept ([The map of a
patrol](#the-map-of-a-patrol)).

The "Clean finished" entity is such a listener: it fires nothing for patrols and
silent records and otherwise one event per record, in `begin` order within a
notification. Notifications themselves come in fetch order, one record each: the
history requests the ids to be announced first, oldest first, and then the
silent ones, newest first, skipping an id that waits for its retry. The history
is loaded before the entity is added, and Home Assistant restores the entity's
last event.

The websocket command `roborock_dashboard/history` only reads the cache, and
`roborock_dashboard/subscribe_history` pushes the same summary list whenever
`add_change_listener` sees a change in the cached records, their timelines or
`complete` (sharing the reload-following logic with `subscribe_live`).
`roborock_dashboard/record` goes through the manager (`async_get_record`). A
cached record whose timeline is not wanted (read, unlisted or not supported;
given up only without `fetch`) is answered at once. For a missing record, or a
cached one that wants its timeline, the manager checks the conditions of the
fill (`_record_blocker`, without the limit per update, that the id is below
the begin of a clean in progress, and that what it would ask does not wait for
its retry delay, `waits_for_retry`, so that a refused open abandons no photo
request) and calls the history's `async_ensure`, which adds that the history is ready and idle and that the id is listed and not
waiting for a retry (30 minutes, also for a given-up id) or for the end of the
dock work. For a cached record the manager also starts nothing while the tail
lasts, as no past timeline is asked then.
`async_ensure` follows a fetched record with its timeline, under the same lock
and the same conditions; for a cached record it asks only for a timeline not
read yet. It returns the record also when the timeline is refused or fails, and
the manager answers with the record when the task is cancelled after it arrived.
Such a request takes the same slot as one of the fill, so a live read waits for
it and it yields or is cancelled the same way. Core's updates do not trigger it
(nor the photo of a [tap](#a-tap-on-an-obstacle)), and a client forbids it with
`fetch: false`. Nothing is queued: a refused caller gets
the cached record as it is, or `unavailable` without one, and asks again, for a
timeline typically after the history push that its arrival sends.

The answer adds `dust_count_supported`, read from the source, `timeline_status`
and the cached `events` (`websocket.py`). Without a cached timeline, the clean
that just ended gets the live steps held in memory
(`VacuumManager.record_live_steps`, one debug line per command, served or why
not): when no clean is in progress, the record's `begin` (its id without one)
lies 0 to `RECORD_BEGIN_SKEW_SECONDS` (5) seconds after the live timeline's begin
(the robot stamps the record one second after the first live event; one rule,
`begin_matches`, also behind `why_not_ended` and the history limit of
`_take_clean_begin`), and the live timeline holds events
(`CleanActivity.not_the_steps_of`). Its status is then `ready`, also for a
given-up timeline; nothing is stored, the history's read replaces them, and the
next clean or a restart ends it. The answer also has the room names of the record's map
(`record_rooms`) and the entity id of core's image entity of that map
(`record_map_entity`); all are taken when answering and not stored with the record.

### Obstacle photos

Each manager owns a `PhotoCollector` (`manager.photos`, with its `store` and
the `vacuum` hash) and runs its jobs in a third request slot, `_photo_task`
(a fourth, `_map_task`, reads [the map of a past clean](#maps-of-past-cleans)),
only with the option "Save obstacle photos" on; a
[tap](#a-tap-on-an-obstacle) uses the same slot whatever the option says. The
collector decides in
`next_job`, which sends nothing: nothing while saving is off, the store is
unreadable, the robot has no photo trait or the library has another photo
channel, and during a [pause](#the-pause-of-photo-and-map-requests) until its
step ends. A wanted photo is one of the current map that the store does not know
(saved or deleted), that is not given up (`PHOTO_MAX_ATTEMPTS`) and whose time to
be asked again after a timeout has come: the one that failed least, and among
equals the first on the map. Whether the robot takes photos is read first from
the camera status (core's, or the held one, see
[the settings](#settings-of-the-vacuum-and-the-dock)), without a request: `observe_core_status`, called from the manager's
update next to `observe_core_map` (only for a vacuum with photos), reads
`capture_from_status()` (bit 10 of `camera_status`, the same bit as the library's
`get_enabled()`; unknown when the status has none), sets the gate (`_enabled`)
and the answer (`_answer`, behind `capture_off`, with `capture_source` `status`),
tells the listeners on a change and logs it. It never counts as an answer or a
timeout of a request. Only while the status is unknown, the robot is asked
(`"enabled"`, the fallback), before a wanted photo and again after
`PHOTO_CAPTURE_CHECK_SECONDS` since the last real ask (judged when a job is
chosen; no timer); a status that turns unknown keeps its last value until then.
While the gate is no or unknown, no photo is asked.
Without a wanted photo there is no job, except that same question while no
saved photo has its file and the status is unknown: its answer alone then decides
`has_photos_tab` (logged once when that starts). With saving off or an unreadable
index nothing is asked by the question. A failed question unsets the gate
(`_enabled`) but keeps the last real answer (`_answer`); a question in flight
while the status answers changes neither (its timeout still counts for the
pause). Each job is one `async_run`, which never raises, and one job runs at a time: a photo takes two requests to
the robot (a key, then the picture), the capture check one. In a job the picture
is saved with `async_add`, which says whether it did. Only the robot's answer
is final: an empty answer (`PhotoMissing`, the robot has none) gives the photo up
at once, an error answer (`PhotoRefused`) or a picture that came and could not
be written counts one attempt in memory, up to `PHOTO_MAX_ATTEMPTS`; all are
answers and break the row of timeouts (see
below). A photo without an answer is asked again after `retry_delay` (the steps
of the pause, 5, 10, 20 and then every 30 minutes), while it is on the current
map (a photo gone from it loses its timeouts), and is never given up for it:
silence (`PhotoTimeout`) counts towards the pause, a failure of ours (the library
or the connection) counts nothing. A tap on such a photo is told
`busy` with the reason (`unanswered`). `PhotosUnsupported` from the request counts
none: the library is then taken to have another photo channel for the rest of
the run, for all vacuums. A cancelled job counts and stores nothing, though a
store write that began goes on. A reload resets none of this: it is kept in
`PhotoRun` by vacuum hash.

#### The pause of photo and map requests

The library restarts core's MQTT session after three timeouts in a row on it (at
most once in 30 minutes, `TIMEOUT_THRESHOLD` and `RESTART_COOLDOWN` of its
`HealthManager`, pinned in `tests/integration/test_core_compat.py`); its count is one per session,
so per account, and any success on it resets the count. `RequestPause` (one per
vacuum in `PhotoRun.pauses`, so a reload keeps it and a restart clears it)
counts the vacuum's requests whose path is MQTT that timed out in a row with no
answer between them: a photo and a past map, and the capture question (the fallback) only when
it timed out, as both of its paths (local first, then MQTT) failed. After
`PAUSE_AFTER_TIMEOUTS` (3; the third may let the library restart the session)
photo and map requests of that vacuum pause for the first of
`PAUSE_STEPS_SECONDS` (5, 10, 20, then 30 minutes). Without timeouts nothing
waits. When a step ends (seen on a core update or a client's request; no timer)
one request goes as the probe: answered (also with an error answer, or with
none), all is normal and the level is reset; timed out, the next step starts;
ended by a failure of ours (the library or the connection, no answer), the same
step starts again (`note_no_outcome`), so the probe is not sent again before it
ends. The capture question is never the probe: its
answer is no sign that MQTT works, so while the robot's last real answer was yes
a photo goes without it (also when core's status says the robot takes photos,
which asks nothing), and when it is asked during a pause its answer ends
nothing; the answer of the question for the Photos tab breaks the row outside a
pause, as before. For the probe a photo need not wait for its own time to be asked again.
A tap or an opened clean may be the probe of a step before it ends, once; after a
probe that timed out, the next step waits to its end. The probe is spent only by
a request that really started, and given back when it was cancelled before it
had an outcome (a live read that abandoned it, a reload, a stop), or sent
nothing (`PhotosUnsupported`, `PastMapsUnsupported`).

What is an answer: the source raises the robot's own answers as kinds of their
own, told apart by `robot_answered` from the library's failures, which all come
as `RoborockException`. The library raises the error a reply carries (the
robot's error object or text, `RoborockInvalidStatus` and
`RoborockUnsupportedFeature` for a code and `unknown_method`, `Unexpected API
Result` for a text other than `ok`, a reply without a result, a key reply without
a key) and its own failures: `RoborockConnectionException`, `RoborockTimeout`
and the texts of no connection, a publish or connect that failed, a timeout and
an unexpected error (`_FAILURE_TEXTS`). Everything else is an answer. The texts
are pinned in `tests/integration/test_core_compat.py`. A photo's error answer, an answer that
is not bytes and a picture that cannot be read are `PhotoRefused`; a map's error
answer is `PastMapUnavailable("error answer")`. The photo (blob) and map channels
of python-roborock 7.41.0 decode only frames of a picture or a map
(`create_blob_response_decoder`, `create_map_response_decoder`, pinned in
`tests/integration/test_core_compat.py`), so there the robot's error answer to
`get_photo` or `get_clean_record_map`, `unknown_method` too, is dropped and the
request ends as a timeout: `PhotoRefused` then comes from the key request and
unreadable answers, and `PastMapsRefused` and the map's error answer stay for a
library that delivers them. A robot without past maps is found by the stop on a
sign (below). Reading them would need our own decoder on the map channel, a
private use like the photo's joining decoder; not done.

The signs that MQTT works (`RequestPause.proofs`) are a photo answered (the
picture or none; a photo comes over MQTT only; an error answer is no sign, as it
may be the key's over the local connection) and a new map in core:
`observe_core_map`, on every core update before the photos, compares core's
`map_content.raw_api_response` by identity (the library keeps the object while
the bytes stay the same; the first value seen at a start or a reload is no
change, and nothing is copied). A new map during a step ends it at once, so the
probe may go in the same update, once until a request is answered. One that
comes while the probe is in flight is kept for its outcome: if the probe times
out, it ends the next step at once. An answer of
the capture question, or of a past map, is no sign, nor is core's status.

Diagnostics show the step (`pause_level`) and the seconds left of it. At most one
photo or map job of any vacuum is in flight in the run (`PhotoRun.claim`), so a
vacuum's requests never add up with another's on the session. The manager takes the claim before it
starts the task and releases it in the task's done callback, which runs however
the job ends (answered, failed, cancelled before or after it began, by a stop,
a reload or a removal), and at once if the task cannot be created. Refused
vacuums take turns: the one that has waited longest goes first, whoever asks,
and one that waits keeps its place. A vacuum not refused again within
`PHOTO_TURN_SECONDS` waits no more, so one that went away holds nothing back for
longer.

Photos go before the history and the maps, as the robot serves only those of its
newest clean while records, timelines and maps stay readable as long as it lists
the clean. `_schedule_photos` is called on core updates before
`_schedule_history` (in a `try` of its own, so that nothing of the photos keeps
the history back), after a live timeline read that delivered, when a history, map
or photo request ends, and before the history in each case. After a failed live
read the photo waits for the next core update, so that none is put to a robot
that just did not answer. It starts a job only if the manager is not stopping,
no live read, history, photo or map request of this vacuum is in flight, no reads of
the [settings of the vacuum and the dock](#settings-of-the-vacuum-and-the-dock) are queued or of the
[schedules](#schedules-of-the-vacuum) under way, no photo went without an answer since the last core update (`_photo_unanswered`),
core's last update did not fail and the claim of the run is free (see above);
also during a clean and in the tail.

Photos go one right after another. `_photo_done` starts a waiting live read
first, then, if the robot answered the job (`PhotoCollector.last_answered`: a
picture, none, an error answer or the answer to the capture question; a tap
counts too), the next photo at once, then the history. An answered photo that
was not kept (`PhotoRefused`, a failed write) may so be asked again at once, up
to `PHOTO_MAX_ATTEMPTS`. After a request without an answer (a timeout or a
failure on our side, also one that failed before it suspended) the next photo
waits for the next core update (`_note_unanswered`), and the history goes on.
The claim is released by a done callback added before `_photo_done`, so the next
job can take it; another vacuum that waits for its turn gets it first.

The history and the background map wait while a photo could start now
(`_photo_could_start`: the gates above, the run's claim would be given to this
vacuum, `PhotoRun.would_grant`, and `PhotoCollector.has_job`, which counts the
photos and the capture question before a wanted photo, not the one asked for the
Photos tab alone; an error of it counts as no photo). After an error in starting
a photo or what follows one, none counts as startable until the next core update
(`_photo_failed`), so that a photo that cannot start holds nothing back. While another
vacuum holds the claim the history goes, and delays the photo by at most its
one request. A record or timeline asked on demand does not check this. A
history request also waits while a photo request runs
(`obstacle photo request in flight`).

A due live read waits for the robot's answer to a photo request however old it
is (`_waits_for_photo`) and never abandons it: a photo not fetched now may be
lost, and the request ends by itself, as python-roborock's V1 `RpcChannel` ends
each request after its `_TIMEOUT` (10 seconds, pinned in
`tests/integration/test_core_compat.py`). Once the robot answered
(`last_answered`, set before the store write), the waiting read does not start
at once: the next core update starts it beside the task, or the end of the task
if that comes first. The task goes on writing and keeps the photo slot, so no
storage that stalls holds the live reads and no next photo goes meanwhile. A
forced read, a record or timeline asked on demand and a stop cancel the task at
once. Cancelling clears the slot first.
While photos go one after another a [tap](#a-tap-on-an-obstacle) is told `busy`;
that only happens with saving on, so a new tapped photo is fetched and saved
shortly, unless it waits to be asked again after a timeout. A deleted one is not
saved again: the user selects it once more afterwards.

On every core update the manager starts `async_expire` in the background,
unless it still runs, whether saving is on or off: photos older than the option
"Keep photos for" go. `async_stop` cancels both tasks, waits for them and then
for the store (`async_flush`), so that no write is under way when it returns. It
also forgets the pictures in memory.

The setup loads and prunes the store of every vacuum hash in the entry data
(`photo_keys`, noted with the history keys) before anything else, also before
it gives up as not ready, so the photos of a vacuum that is gone still expire
when core's integration is gone too. A load that fails is logged and does not
fail the setup. It then hands each manager the store of its vacuum. The stores
are kept in `hass.data`, one per vacuum for the Home Assistant run (also over
retried setups and reloads, and one a new vacuum's manager made), so there is
never a second store at work on the same files. Removing the integration deletes
the photos of every noted hash after the managers stopped: `async_remove_entry`
stops them itself, as Home Assistant removes an entry also when its unload
failed. A history or the photos of a vacuum that cannot be deleted are logged and
keep nothing else from being deleted.

### A tap on an obstacle

`roborock_dashboard/obstacle_photo` calls the manager's `async_obstacle_photo`
with our uid of the photo. It answers with a `PhotoAnswer`, whose `error` is
`None` when there is a picture (saved or held in memory; the photo view finds it
by the uid) and otherwise says why there is none (`not_found`, `busy`,
`no_photo`, `unavailable`). For a picture the websocket handler signs the link.
In order:

1. A saved photo with its file, or a picture in memory, answers at once.
2. The uid must be a photo of the current map (`PhotoCollector.find`), or of an
   obstacle in `LiveClean.obstacles`: a map without the list with photos shows
   its plain list, whose entries may name a photo, which the collector does not
   read. A photo given up in this run (the robot had none, or answered with an
   error too often) is not asked; one that timed out is asked at once.
3. While the photo request in flight is for this uid (a job of the collector or
   another tap), the tap waits for it.
4. It is refused while core's last update failed or the robot or library has no
   photos (`unavailable`), while a live read, a history request asked on demand,
   a history request a live read waits for, or another photo request of this
   vacuum is in flight (`busy`), and during a pause unless it is its probe
   (`busy`). Saving, the store and the capture question do not matter.
5. `_start_photo`, shared with the collector, takes the claim of the run, without
   queueing for a tap (`claim(queue=False)`: a refusal changes no vacuum's turn,
   and a tap does not jump one), and creates the task. For a tap it then
   abandons a background history request, and for any job it notes the request
   of the update (`_photo_sent`), but only when a request was started: a task
   that ended at once because the library has another photo channel
   (`PhotosUnsupported`) sent nothing, so it does neither.

The task is `PhotoCollector.async_tap`, which saves the picture with saving on
and otherwise, or when the store does not take it, holds it in memory. Failures
count as in a job, except that a picture that came and could not be written
counts none. A request that timed out answers `busy` (the robot did not answer),
as the photo is asked again; an empty answer or an error answer `no_photo`. The
collector's own jobs hold a picture they could not save in the
same way, so a tap waiting for one gets it. The manager waits with
`asyncio.wait`, so a caller that goes away cancels nothing. A forced read, a
record on demand and a stop treat the task like any photo request; its waiters
then get `busy` (`unavailable` at a stop). A due live read waits for it until
the robot answered. An answered tap lets the collector's next photo go at once,
as a job of its own does; one without an answer lets it wait for the next core
update. A tap, like any photo request, holds the background map
back for the rest of its update (`_photo_sent`).

Pictures in memory live in the collector: `PHOTO_HELD_SECONDS`, at most
`PHOTO_HELD_MAX` per vacuum, old ones dropped at the next use (no timer) and all
at the stop. They are not sent over the websocket, whose messages Home Assistant
logs at debug level.

### Maps of past cleans

The map of a finished clean (the floor plan as the robot drew it then, its path
and the obstacles placed on it as pins) is kept by `PastMapStore` ([Past map
storage](#past-map-storage)). It is read with `CleanDataSource.record_map`, one
`get_clean_record_map` with the record's start time, only with the option "Keep
maps of past cleans" on (`_maps_on`, which logs once when it is off). The
manager runs it in `_map_task`, with the claim of the run that the photos share
(`PhotoRun.claim(queue=False)`, released in the task's done callback), so at
most one photo or map job of all vacuums is in flight. A job never abandons
another request; the same record asked twice shares one. When it ends, what
waited for it (a live read, the map refresh after a clean, a photo, a history
request) goes (`_after_map`), also for a job that ended before it suspended
(Home Assistant starts tasks eagerly).

In the background (`_schedule_past_maps`) it is the last job of a core update,
after the live read, the photos and the history. It starts only when:

- the record is one the history holds and final (`CleanHistory.map_candidates`:
  not waiting for its second read; news of this run or not, silent
  or not, so also after a restart), listed by the robot, with no map kept and not given up;
  the newest first, the patrols after the cleans, but before a clean whose map got no answer twice. The robot's list and the retention bound them. A held record
  that is not asked is logged as one summary line per reason (`_log_map_skips`:
  not read for good yet, not listed by the robot; a list that cannot be read
  calls none unlisted) with the count and the newest and oldest id, written
  again only when the count or the ids change. It does not depend on a
  record's timeline;
- no other request of this vacuum is in flight or was sent since the last
  update, no reads of the [settings of the vacuum and the dock](#settings-of-the-vacuum-and-the-dock) are queued or
  of the [schedules](#schedules-of-the-vacuum) under way, no photo could start now (`_photo_could_start`, see [Obstacle
  photos](#obstacle-photos)), nothing else is due (`async_next_due`), no clean
  or dock work is on nor a patrol, and core's last update did not fail;
- the vacuum's maps are not stopped and its requests not paused (or the step
  ended: then it is the probe), the robot and library support past maps
  (`supports_past_maps`), and the history and the map index are readable. A
  record whose map timed out twice goes behind the others, so that the next one
  is asked.

A live read that falls due waits for the job while it is at most
`HISTORY_YIELD_SECONDS` old and abandons an older one (`_waits_for_map`); a
forced read and a stop cancel it. A history request waits for it (`past map
request in flight`), a record asked on demand waits for it too (again while another map request took its place), and a tap on an
obstacle is told `busy`.

A map that came is kept (`async_add`) only if the history still holds the record
and it is final, or the request was early (below); a rotated map is kept without pins. What the robot answers
decides. A record is given up for the run (`_maps_given_up`, with the reason
logged; kept in `PhotoRun` by vacuum hash, so a reload keeps it) when the robot
answered with no map (`PastMapUnavailable`: an error answer of the robot, an
empty or unreadable map; an answer, so it breaks the row of timeouts), the
library or robot has none (`PastMapsUnsupported`), or the store refused the
map. A request without an answer (a timeout that gives nothing up, or a failure
on our side) leaves the record a candidate, asked again after `retry_delay` (5,
10, 20, then 30 minutes; `RequestPause.map_retries`, logged once per request),
behind the others after two, and at once as the probe of a pause or for a
client's open; a client is told `busy`. A failure on our side counts nothing
towards the pause and as a probe starts its step again; so does a timeout that
gives up the record or stops the maps on a sign (below). `unknown_method`
(`PastMapsRefused`, the library's `RoborockUnsupportedFeature`) stops the maps of
that vacuum for the run (`PhotoRun.maps_stopped`). Only silence (`RobotTimeout`)
is asked again and counts towards the [pause](#the-pause-of-photo-and-map-requests),
unless a sign that MQTT works came after the previous map timeout and before
this request (`_map_timed_out`): then a vacuum that has past maps (one of a clean of the
history kept, or one of a clean received in this run) gives up that record, and one without any stops its
maps for the run (no feature bit tells whether a robot has past maps); neither
counts towards the pause.

#### The map of a patrol

A patrol's map goes the same way, with what is said here. The robot sends it with the
obstacles, the mop path flags, the dirty places and the zones and rooms of the cleans before, so the picture and the layers are kept without them:
`record_map(begin, patrol=True)` takes the blocks of `CLEAN_MARKS` (these and the asked zones) out of the file
(`without_clean_marks`), as core's options for the map would draw them, and `cut_layers(patrol=True)` leaves the same out of the layers. A file that cannot be
cut is `unparseable`, an answer with no map. `_keep_past_map` stores its layers, then the picture without pins. There is no second chance for those:
`CleanHistory.layer_candidates`, which the back-read goes by, has no patrol,
and `_async_sync_rows` gives the row of a patrol neither a kept map nor a layer file, also
of an older version. `_map_to_show` drops the pins of such an old map too; its picture stays as
it was drawn.

A patrol is never asked early, nor while the robot patrols (`_map_busy`); the background then
asks for no map at all, an open for that of a clean as ever. Its timeouts say nothing of the maps of the cleans, nor theirs of it: they
leave `RequestPause.map_timeout_proofs` alone and never stop the maps. A sign since the
record's own previous timeout, or its third timeout, gives up that record; one after a
sign counts nothing towards the pause. A record given up without a sign stays in
`RequestPause.unproven_patrols`: after the next sign `_map_given_up` lets it be asked once
more, in the order of all, and a silence of that request is one after a sign. A map of a patrol, received or kept, does not
prove that the vacuum has past maps (`maps_received`, `_holds_map_of_a_clean`).
`unknown_method` stops all maps, as it says that the robot has no such command.

#### The photos of a patrol

The map file of a patrol names the places where the robot took photos. `record_map(patrol=True)`
reads them from the same answer (`PastMap.patrol_points`), and the store keeps them beside the
picture; the names of the robot's files are dropped at once. The payload of the map tells
only how many photos each place has (`photos`), so a client names a place by its number there.
Only a kept map tells them: a map from before the integration read the places has none, and is not
read again for them. A robot without the feature (`supports_patrol_photos`) shows none.

`roborock_dashboard/patrol_photos` calls `async_patrol_photos`, one place per call. Pictures
in memory answer at once, and a tap for the place that is being asked waits for it. Else the gates and the claim are
those of [a tap on an obstacle](#a-tap-on-an-obstacle) (`_tap_blocker`, `_start_photo` with
`kind="patrol photo"`), and the task is `PatrolPhotos.async_fetch`. Its answers are final for that
tap: `PhotoMissing` (an error answer, one that cannot be read, or one without a whole picture) is `no_photo`, `PhotoNotSent` (an "ok", but not the whole
answer in time: a lost frame, or photos that are gone, nobody knows) `not_sent`, a refused key
`unavailable`, no answer `busy`. They end or feed the pause of the photos and maps as any request of them, but
give up no obstacle photo and no map, and nothing is asked again by itself. The pictures stay in memory for
`PATROL_PHOTO_HELD_SECONDS`, of one patrol at a time, at most `PATROL_PHOTO_HELD_MAX` and
`PATROL_PHOTO_HELD_BYTES` (the place that came first goes first). The photo view serves them by
an id of our own (`held_photo`), only while the history holds the record.

`RawCommandSource.patrol_photos` sends two requests: `get_random_pkey`, as for the large photo of an
obstacle, and `get_patrol_photo` over the blob channel with the place. `_PatrolReply` lets an
error reply end the wait, which the library's blob channel would sit out, and notes an "ok", so
that photos missing after it are not taken for silence. The wait ends too with an answer to either
request that the decoder refuses (that to the key is a refused key): our log has the type of the
error only. The text of the robot's error is dropped at once, as Home Assistant logs an error that
nobody took from the library's future.

The library would log what must stay private, in two places. Its channel logs the parameters of a
request and the text of an error answer, so both requests go with a logger that says nothing
(`_silent_logger`). Its device logs every message it gets, over the local connection and over
MQTT, with the first kilobyte of the payload: the key, the text of an error, and of a photo the header with
the place and the start of the picture. `QuietReplies` (`quiet_replies.py`) is a filter on
that logger. It drops the replies with the ids of these two requests, replies that cannot be read, and all
frames of pictures and maps (protocols 300 and 301), as only the first frame of one tells whose it is;
every other line stays. An answer may come after its request was abandoned, timed out or was cut off by a stop, so
the filter goes only `QUIET_REPLY_SECONDS` after the last request ended, by one single wait
that the next request cancels. What comes later than that is logged as any message. An error that
leaves the source has only the type of what caused it.

One small photo of one search for pets was tried on a robot; all else here on the simulated vacuum only.

#### The layers of a kept map

Beside the picture the manager keeps the layers of the same clean (`LayerStore`,
see [Past map storage](#past-map-storage)): `RawCommandSource.record_map` cuts
the answer with `cut_layers` before it reads the picture (`PastMap.layers`; a
cut that fails gives `None` and why: the word of a `MapFileParseError`, such as
`truncated` for a cut-off answer, which would otherwise look whole, or else the
error type; it never fails the picture),
and `_keep_past_map` writes them before `async_add` keeps the picture, while the
history holds the record, so that they are there when a client reads `ready`, and a cancel between the two loses none.
A file whose picture did not come (a cancel, a refused picture) is no kept map: the state, the drawing and the
back-read go by the picture, so the map is asked again as ever, and the file, never overwritten, is then the one
of that map. It goes with its record at the next prune. The layers: bytes as the file, `b""` as a file without data,
`None` as nothing ("Layers ...: not cut"), which makes the record one for the
back-read. A write that fails stops the layers, writes on both paths and the
back-reads, until a restart (`LayerRun.stopped` in `PhotoRun`, so a reload keeps
it); the picture is kept and nothing is given up.

The back-read reads the layers of a map kept without them (before 0.13.0, or a
cut that failed), once. In `_schedule_past_maps`, when `_next_past_map` gives
none, `_next_layer_read` gives the newest record that the history holds, is
final and no patrol, the robot lists, has a kept map and no layer file, while the layer folder
is readable and the layers are not stopped; how many are left is logged on
change. `_start_layer_read` takes the same slot as a past map (the run's claim
without queueing, `_map_task`, `_map_record`, `_map_started`, `_map_done`), so
every gate of a past map holds for it: nothing else due, no clean, dock work or patrol,
one request per core update, the pause; a live read waits for it and abandons
it, an open is told `busy`, and it abandons nothing. `_fetch_layers` sends
`record_layers` (the same `get_clean_record_map`, only cut, the picture never
read or touched) with a probe as a past map does:

- cancelled: the probe is given back, nothing counted;
- a map: an answer (`note_answer`); its layers, or a file without data when the
  cut failed, are written (after the history check of `_write_layers`);
- `PastMapUnavailable` (an error, empty or unreadable answer): an answer, a file
  without data;
- `PastMapsRefused` or `PastMapsUnsupported`: the back-reads alone stop for the
  run (`LayerRun.reads_stopped`), no file; the past maps go on and their layers
  are still written;
- `RobotTimeout` (`_layers_timed_out`, on its own `LayerRun.timeouts`): a sign that
  MQTT works since the record's previous timeout, or its third timeout, ends it
  with a file without data and no outcome for the pause; otherwise it is asked
  again after `retry_delay` (`LayerRun.retries`, except as the probe of a pause)
  and counts towards the pause. The past maps' timeouts, give-ups and stop are
  never touched;
- a failure of ours: asked again after `retry_delay`, counting nothing.

Every outcome above that leaves a file (a map, an error, empty or unreadable
answer, the timeouts that end it) keeps the record from being asked again, also
after a restart; `unknown_method` and no map channel leave none and only stop
the back-reads for the run.

#### The drawing of a kept map

`record_drawing` gives the kept map of a clean or patrol to the card to draw. `async_record_drawing` reads the file of
`LayerStore` (`async_read_bytes`), in a thread as is all that follows: `record_view` (`map_view.py`) has
`read_layers_drawing` read the plan, takes the pins from the kept map, the rooms from the grid of the file, and the rooms
and zones of the job only for a clean of rooms (`select_zone`) or of zones (`draw_zone`). A target is never told.
Nothing is remembered: the card asks once. The file must hold the place of the robot (block 8). Versions before 0.22.0
never kept that block, so it tells a file with the whole plan from one without, and `LAYERS_VERSION` stays 1: an older
version reads the new files too, as `read_layers` passes over blocks that it does not know. The robot is
never asked, not for older maps either.

In the card `useRecordDrawing` (`card/src/data/record-drawing.ts`) asks as soon as the record's map is `ready`, once for each
opening and connection, until a drawing came. The last six drawings stay in memory (`drawnRecords` of `CardMemory`, by vacuum and record), so that
a record opened again is drawn at once and asked for no more, and the opening holds its own, whatever late answers of other records push out; an answer without one, or a refusal, is forgotten with the opening. `PastMap` keeps the frame while it waits, then draws the map
with the parts of Now (`drawnPicture`, `RoomLayer`, `UnderNames`, `MapDock`, `MapRobot`), or shows the picture:
without an answer to draw, or when the picture is not four times the size of the grid, as its pins would not
fit. The pins of the kept map are placed as the picture has them, one row higher than the drawing, so `useObstaclesOn` takes
their places from the drawing. The dirty places of that clean are drawn as on Now.

A client's `record_map` request (the websocket command; the `record` command only
reads `past_map_state`; the card sends `record_map` too, once for a clean
the user opened whose map is `pending`) asks
`async_past_map(record_id, fetch)`, which answers
with a `PastMapAnswer`, whose `status` is `ready` (kept), `pending` (none kept,
nothing asked: `fetch` was false or the integration may fetch it later),
`unavailable` (none kept and none to come in this run) or `busy` (a request
would go out, but not now); `reason` is for the log and the error message. In
order (`_past_map_answer`):

1. stopping, or a record the history does not hold: `unavailable` (the payload,
   `past_map_state`, answers the same way, without a request);
2. a kept map: `ready`, whatever the option says; that of a patrol without pins
   (`_map_to_show`);
3. `_map_unavailable`: the option off (`saving off`), no past maps in the robot or
   library, given up, the vacuum's maps stopped, an
   unreadable history or map index, or an id the robot does not list (it would
   time out; also when its list cannot be read): `unavailable`;
4. without `fetch`: `pending`;
5. a map request for the same record in flight: wait for it;
6. `_map_busy`: a live read, a history request or another photo or map
   request in flight; for a patrol the robot on patrol or a record that is not final; a clean in
   progress whose begin
   is not known or that is this very record; the dock work; a failed core
   update; a record still read again after the dock work whose clean has not
   ended either (`CleanActivity.why_not_ended`: the live steps are its own and
   hold a task end with no cleaning after it); or a pause whose probe went in
   this step: `busy`;
7. otherwise the job starts, with the claim without queueing (refused: `busy`),
   and the answer waits for it with `asyncio.wait`, so a caller that goes away
   cancels nothing. A request that timed out and is asked again answers `busy`
   (the robot did not answer). During a pause the map stays `pending`, so the
   card still opens it as the probe.

A request for a record that is not final when it starts is `early`, made after
the end of the task while the dock may still work (the dock tail stops it only
until the task ended). Its map is kept although the record is not final, also
if a new clean started meanwhile. One that brings no map to keep (an error,
empty or unreadable answer, silence, a failure of ours, a refused write) counts
nothing, gives nothing up and sets no retry (`_no_early_map`), and is answered
`busy`, "no map before the record's second read". An error, empty or unreadable
answer still counts as an answer of the robot (it breaks the row of timeouts
and ends a pause), and only `unknown_method` stops the maps. A live read waits for it and abandons it as any other map request. The
background stays with final records and an idle robot.

Nothing there is queued or abandoned, and it also runs during a clean, for an
older finished one. The `record` command adds `past_map` read with
`past_map_state` (nothing asked), and `record_map` calls `async_past_map` and
answers `busy` as an error; `unavailable` is a result, the reason of which the
card is told only when it is `saving off` ([docs/websocket.md](docs/websocket.md)).
The pins of a kept map carry the link of our saved photo when there is one, else
none, and no robot photo id, so showing them asks the robot for nothing.

The picture goes over HTTP, never the websocket. `PastMapView`
(`past_map_view.py`) answers `GET /api/roborock_dashboard/past_map/<vacuum>/<record
id>` with the file the index names, as `Cache-Control: private`, or 404 for
every refusal (not signed in, unknown vacuum, a record id that is no number, a
record the history no longer holds, no such map, a file that cannot be read). It
checks the signed-in flag itself, with `requires_auth` off, like the photo view,
and logs only the reason. The links are signed by `SignedLinks`, one set per
websocket connection (kept among its subscriptions, so it goes with the
connection), for `PHOTO_URL_HOURS` and renewed after half of that, so a push or
a read again keeps the same address.

A restart or a reload of the integration (any change of the options) between a
clean and its map job leaves that record without a map until a client asks for
it with an explicit [`record_map`](docs/websocket.md#roborock_dashboardrecord_map)
request (`fetch` true): the due ones are not persisted. The `record` command only
reads the status, so the card recovers such a clean only when the user opens it
(`usePastMap` then asks once, see [Dashboard card](#dashboard-card)).

## History storage

`history_file.py` reads and writes it.

- One Home Assistant `Store` per vacuum, written atomically and with a short
  delay. When the manager stops, a history that saved anything in this run is
  written once more with `async_save`: a delayed write may still be running, and
  the next load must not see the previous file. Only what is found on disk counts
  as written, so the file is read back (like the photo index): a write that
  did not land is reported and its changes stay pending, and while Home
  Assistant stops, a write handed to the store waits for its own final write.
- The key holds a hash of the device id (`history_store_key`), because Home
  Assistant names stores in its messages.
- It holds the records, keyed by the requested id (not by the record's `begin`),
  the ids that are never announced as new, and the ids to be read again
  (`reread`; optional, as older files lack it, so the version did not change).
  The newest records are kept, as many as the retention option says.
- An item may hold the `timeline` of its record, its events in the robot's shape
  (`event_to_raw`); an empty list is a timeline without steps. It is optional,
  so the version did not change, and lives exactly as long as the record. A
  timeline that cannot be parsed is dropped alone and counts as not read.
- The version is `STORAGE_VERSION`. A store of another version, or one that
  cannot be read, is left untouched and nothing is saved in that run; content
  that is not a history is replaced.
- Failed requests are counted in memory (`FAILURES` in `hass.data`) for the
  Home Assistant run, so a reload does not reset the retry limit or the 6 hours
  of a given-up id, and a restart clears both; they are never stored.
  Timelines are counted under a key derived from the store key.
- The entry data lists the keys (`history_keys`) so that `async_remove_entry`
  can delete the stores. A change of the entry data alone does not reload the
  integration.

## Photo storage

`photo_store.py` keeps the obstacle photos. They are camera pictures of a home,
so a doubt about the index means that nothing is deleted. `photos.py` decides
what goes in (see [Obstacle photos](#obstacle-photos)).

- A vacuum is named by `vacuum_hash` (of the device id), a photo by `photo_uid`
  (of the robot's photo id). No other id appears in a path or in the index.
- The files lie in `<config>/roborock_dashboard/photos/<vacuum>/`, as
  `<uid>.<ext>` (`png` or `jpg`, by their first bytes), one per photo, written
  under a temporary name and renamed.
- One `Store` per vacuum holds the photos (id, obstacle code, when first saved,
  the extension, starred, and the robot's accuracy, which an entry may lack) and
  `gone`, the ids of the deleted ones (the newest
  `PHOTO_MAX_GONE`), which are not saved again. It is written after every
  change, without a delay.
- Home Assistant raises for a failed write, but while it stops it writes later,
  so the index is read back after a write. Files are deleted only after the
  index that no longer lists them is on disk, and the first file of a vacuum is
  written only after an index is.
- The index is unreadable when it cannot be read (also another version), holds
  anything that is not ours, is missing while the folder holds files (Home
  Assistant moves a broken file aside and reads nothing), or lists photos while
  there is no folder. Then nothing is saved or deleted and no photo is listed.
- Unstarred photos older than the given days, and those beyond the newest
  `PHOTO_MAX_UNSTARRED`, are pruned. Starred ones stay and do not count.
- Every prune, also one where nothing expires, first repeats a write of the
  index that failed and, once the index is on disk, deletes the files still to be
  deleted: those of a prune whose index was not written and those that could not
  be deleted. They are kept in memory; a load forgets them, as it finds the
  unlisted files itself, and a picture saved again under such a name is taken off
  them. The same failure is logged once, not with every prune.
- Loading drops an unstarred entry whose file is missing into `gone`. A starred
  entry is never dropped; `path` gives `None` for a file it misses.
- Then, once the index on disk is current, loading deletes every file of the
  folder that no entry lists: those of deleted photos, of a write whose index was
  not saved, and temporary ones. A starred photo keeps every file whose name
  starts with its id and a dot, listed or not; only its temporary files go.
- An index that lists a photo twice, or an id both as a photo and in `gone`, is
  not ours. An id repeated within `gone` is kept once.
- Changes run one at a time and to their end, also when the caller is cancelled,
  so that no picture is left that the index does not list.
- `async_delete_photos` removes the folder and then the store of one vacuum.

## Past map storage

`past_map_store.py` keeps the maps of past cleans, which the manager fills
([Maps of past cleans](#maps-of-past-cleans)); this is the store, its retention
and its removal. With the option "Keep maps of past cleans" off nothing is added,
but the maps kept stay and are pruned with their records. A map
shows a home's floor plan, so a doubt about the history or the index means that
nothing is deleted.

- A vacuum is named by `vacuum_hash`, a map by its record id, the begin time of
  its clean (a positive integer). No device id and no other id appears in a path,
  in the store key or in the index.
- The files lie in `<config>/roborock_dashboard/maps/<vacuum>/<record id>.png`,
  one per record, written under a temporary name and renamed. Only a PNG of at
  most `PAST_MAP_MAX_BYTES` is kept; anything else is refused and logged.
- Beside the picture of a patrol with photos lies `<record id>.photos.json`, its places:
  the robot's number of the task, the place in millimetres and how many photos. It is written
  before the index lists the map, read at the load, and goes with the picture; one that is
  damaged gives no places and harms nothing else.
- One `Store` per vacuum (`roborock_dashboard.maps.<vacuum>`, version
  `PAST_MAP_STORAGE_VERSION`) lists the maps: record id, when kept, and the
  obstacles placed on the picture as plain JSON (width, height, and per pin its
  key, our photo uid if it has a photo, obstacle code, accuracy, and its place
  as fractions of the picture). The robot's own photo id is never stored.
- It is written and read back as the photo index is, with the same rules:
  files are deleted only after the index that no longer lists them is on disk,
  the first file is written only after an index is, an unreadable index (cannot
  be read, another version, not ours, missing while the folder holds files, or
  listing maps while there is no folder) saves and deletes nothing, loading drops
  an entry whose file is missing and deletes files no entry lists, and changes
  run one at a time and to their end.
- A record that has a map keeps the first one: a second `async_add` for it
  returns `False`.
- Retention follows the history. At the start, after the history is loaded, the
  manager prunes the store to the ids the history holds (`async_prune`). A map
  goes with its record when the retention option drops it (changing the option
  reloads the entry, so the prune runs) and, for a record that ages out during a
  run, at the next start or reload: the prune runs only then. It prunes only
  when both the history (`CleanHistory.readable`: the store was read, its
  content not replaced, no entry dropped) and the map index are readable, and
  only when the history holds at least one record: a history file that Home
  Assistant moved aside loads as empty and still counts as readable, so an
  empty history prunes nothing (and logs it). On the next start, once the
  history has records again, the maps of records no longer in it are pruned. The
  store does not know the history: a map added for a record the history does not
  hold stays until the next start's prune.
- `async_delete_past_maps` removes the folder and then the store of one vacuum;
  `async_remove_entry` does it for every vacuum the entry noted (the hashes of
  `photo_keys`), one failure leaving the others.
- The setup loads one store per noted vacuum for the run (`_PAST_MAP_STORES` in
  `hass.data`), and a manager takes its vacuum's from there.
- A listener of the store (the manager's) hears of each change; it makes the
  history call its change listeners, as a kept map changes what a record shows.

The layers of each kept map lie beside the maps, in `layer_store.py` (`LayerStore`,
one per vacuum, loaded by the setup as `_LAYER_STORES` and given to the manager):

- `<config>/roborock_dashboard/layers/<vacuum>/<record id>.v<LAYERS_VERSION>.map.gz`,
  the layer file of `parsing/map_layers.py` compressed with gzip (`mtime=0`), no
  index. A file whose content is empty says that the answer held none of the
  layers (also one over `LAYERS_MAX_BYTES` after compression); it counts as
  read. Files of another version are left alone, for a later version.
- Written under a temporary name and renamed (`photo_store._write`), never
  overwritten, one change at a time and to its end also for a cancelled caller
  (the manager's stop waits for it, `async_flush`). Loading deletes the
  temporary files and any file of this version that is not a whole gzip file
  (a write cut off by a power loss), so the record is read back again; a folder
  that cannot be listed, or a file of it that cannot be read, writes and deletes
  nothing (the store is unreadable until the next reload or restart, which scans again).
- Pruned with the maps (`_async_prune_past_maps`): only when the history and the
  map index are readable and the history holds records. The map index knows
  nothing of the folder, so an older version neither keeps nor deletes it.
- `async_delete_layers` removes the folder of one vacuum; `async_remove_entry`
  does it for every noted vacuum.
- What the files hold is the plan of a home: a log line names only
  sizes, counts and which of grid, path and mopped a file holds.

## Clean rows storage

`clean_rows.py` keeps one row of figures per finished clean, for the statistics
(`statistics.py`); the manager fills it. The file and the rows in memory are a
`RowStore` (`row_store.py`), of which `CleanRowStore` is a subclass.

- The file is a Home Assistant `Store` (`roborock_dashboard.cleans.<vacuum
  hash>`, version `CLEAN_ROWS_STORAGE_VERSION`, atomic writes): `{"rows": [...]}`,
  by id, with the record's raw codes and numbers, counts from its timeline, its
  obstacles by kind and the cells per room of its layer file. No names, photo
  ids, positions or device id are in a row.
- A row is a JSON array of its fields in a fixed order (`ROW_FIELDS`): `id`,
  `begin`, `end`, `duration`, `area`, `cleaned_area`, `passes`, `complete`,
  `finish_reason`, `start_type`, `clean_type`, `map_flag`, `error`,
  `mop_washes`, `emptyings`, `rooms` (arrays of `[room, seconds, started,
  finished, skipped]`), `errors`, `obstacles` and `map_rooms` (arrays of `[key,
  count]`), and `avoid_count`, the obstacles the robot says it avoided. The last
  came with 0.20.0: a stored row of one value less is read without it, a save writes
  every row in full, and the next sync fills it in while the history still holds the
  record. The version of the file did not change. The store keeps each array as one string of compact JSON, because
  Home Assistant's store indents every value of an array on a line of its own:
  a row of 8 rooms takes about 0.3 KB instead of 1.7 KB, 10 000 rows about
  3.2 MB, written in about 40 ms of the event loop.
- `upsert` skips (and logs) a row that the load would refuse or the JSON writer
  could not take (an id that is not positive, a number outside a signed 64-bit
  integer), so that one row never makes the file unreadable or every save fail.
- `async_flush` reads the file back after the write, as the history does:
  only what is found on disk counts as written. Rows that are not on disk stay
  pending in the store object, but the flush runs at the manager's stop, so in
  practice the next start rebuilds them from the records the history still holds
  (rows of records that left it are lost); while Home Assistant stops, the write
  is left to its final write.
- An error event of the timeline without its code (field 311) counts as an
  unknown error (`-1`), so that an empty `errors` means a clean without one.
- `build_row` gives `None` for a figure that needs a timeline, a kept map or a
  layer file that is not there, never 0; `merge_rows` takes the new row over the
  old one field by field, so a row filled in later never loses a value, also
  when the record is read again with fewer fields.
- The rooms of a row come from the timeline, in the order they are first started or
  skipped, as counts and no single label (`RoomRun`): how many passes started and
  finished (`room_passes`, below), how often the room was skipped (`skipped_rooms`:
  event 63), and the time of all its passes, `None` when none finished or one is not
  known. A time up to 70 s longer than the record's duration is cut to it. What a
  count means for a statistic is decided by `statistics.py` (below).
- A pass of a room (`parsing/room_passes.py`; ids 1 to 31, as an added area or a zone
  is no room) begins with event 42; the same event again for the room the robot is in
  changes nothing. It ends with the room's end (43) or skip (63), with any other place
  (41 or 42), with the end of the task (12) or with the timeline: a clean of the whole
  home tells no 43. A 43 of a room that no 42 began counts for nothing. Its time
  counts only while the robot's state (field 112 of event 11, until the next one) is
  one of `CLEANING_STATES` or `going_to_target`, and before the first such event: a
  trip to the dock, a wash, a charge and a pause are no time of the room. A state that
  the library does not know makes the time not known, never 0. A skip of another place
  does not touch it, one that names no place is of this room. In a completed clean
  every pass is finished but a skipped one. In any other, it is finished when the
  room's 43 or another real room ended it, without an added area (61) in it, and never
  when it ended in the 10 s before any end of the task (12) or in the last 10 s of the
  clean, as the robot tells a 43 also when the user ends the clean. That last end is
  the last 12 that no 42 comes after, else the record's, else the last event.
- A row made before 0.21.0 is worked out anew while the history holds its record. One
  whose record is gone keeps the figures of the older rule: only the events 42 and 43, and
  the whole time between them. Nothing marks such a row.
- The manager's `_request_rows_sync` runs at the history's change listeners (a
  kept map reaches them through the store) and its final listeners (a record
  turning final, also by a second read that changed nothing or one dropped
  because the robot no longer lists the record, which the card is not told of)
  and after a layer write, and once at the start. One sync
  runs at a time (`_rows_running`): a request meanwhile makes it run once more
  when it ends (`_rows_again`). It is a background task of the entry, built only
  from what is held (final records only; a layer file is read at most once per
  record per run), sends nothing to the robot. It stores the rows of all final
  records first, from one look at the history with no wait in between, and only
  then reads the layer files and fills their cells in (`layer_row`), also into
  the row of a record that left the history meanwhile; a record without a kept
  row is not marked as read, so its cells come once it has one. A record whose
  row or layer file fails is skipped, the others go on, and the skipped records
  are logged by the errors' types when they change; any other failure ends the
  sync (`sync stopped`).
  It catches and logs every error, is
  cancelled by the manager's stop and its delayed save is then written
  (`async_flush`). The task may end before it is stored, as Home Assistant starts
  tasks eagerly: its done callback and its `finally` both clear the running flag.
- Rows are never pruned by the history or the options: a row stays when its
  record leaves the history or the maps are off. Only `CLEAN_ROWS_MAX` rows
  (the highest ids) are kept. A file of another version, or of a shape that is
  not ours, is not readable: nothing is written in that run and the file is left
  as it is (logged once). A file Home Assistant moved aside reads as no rows,
  which the next sync rebuilds from the history.
- A sync that changed rows tells the listeners of the store once, at its end
  (`notify`), also when it stopped on an error half way, and so does a file that was
  read (`async_load`), for a client that came while a new vacuum still read it.
  `upsert` itself tells nobody:
  a first sync reads a layer file per clean, and each would be a push.
- `async_delete_clean_rows` removes the file of one vacuum; `async_remove_entry`
  does it for every noted vacuum.

## Listening to a wet-dry vacuum

`WetDrySource` in `source.py` is the only part that touches core's `DyadApi`. It takes core's coordinator
of the vacuum (see [Attaching](#attaching)). `WetDryManager` uses it (below).

- `async_listen` subscribes to the channel of the api, a private attribute of the library (`_channel`,
  pinned in `tests/integration/test_core_compat.py`), as the library drops what it does not know and gives the rest as
  names. It goes once core ships a library that gives the state of these vacuums. Core's own subscription
  stays as it is. No listener is added to core's coordinator, which would make core poll.
- A message of protocol 102 is decoded by the library and passed on as raw values by data point, without
  those above 9999 (details of the network and the account), but for the schedule of the app (10002, `WET_DRY_SCHEDULE_DP`;
  `_is_ours` is the one rule for what is asked and what is passed on). A message with only such ones is passed on
  empty: the vacuum spoke. An answer to a query comes the same way, in several messages.
- Protocol 500 tells whether the vacuum itself is connected: seen about 5 minutes after it was taken off
  its dock and left alone, and as it woke up. It is plain JSON (`{"online":false}`), which the library's
  decoder refuses, so it is read from the payload directly.
- Anything else, a damaged message and an error of a callback are dropped and logged once each by their
  type, never raised into the library. When it cannot listen at all, it raises `RoborockException`.
- `async_query` publishes one query for the data points that the product has (`supported`, by its
  `supported_schema_ids`; none told: all) and returns whether it is confirmed as sent. False does not mean
  that nothing went out: the library gives up waiting for the connection after 30 s, and the request may still go.
  When and how often one goes is up to the manager. It does not wait for the answer: the library's own
  `query_values` counts one that does not come as a timeout, and three in a row restart the MQTT
  connection, which the robots share.
- `async_send` publishes one command, only data points of the allowlist (`WRITABLE` of
  `parsing/wet_dry_commands.py`), once and with the same bytes as the library's `set_value`: plain integers,
  not the texts of a query. It returns whether that is confirmed as sent, with the same doubt as a query, and does not wait
  for the vacuum, so its silence is not counted either. Cancelled while the library still waits for its connection, the
  message never goes; later it may have gone.
- `lists` tells whether the product names a data point, false when it names none: for one that is asked only
  of a vacuum known to have it.
- `is_connected` is Home Assistant's connection to the cloud, not that of the vacuum.
- `snapshot` gives the battery and the minutes used of the filter and the brush as core last knew them
  (the library keeps seconds left), and the time of its last message; none when core has only what the
  account told it at the start. That time says nothing of the age of the values.

## Following a wet-dry vacuum

`WetDryManager` in `wet_dry_manager.py` follows one wet-dry vacuum. It has no timer and no listener on core's
coordinator: all is judged at a message, at a changed state of core's entities of the vacuum, and when a
card asks (`look`, which sends nothing). The setup attaches it (see [Attaching](#attaching)).

- A message: the connection first, then the values (`Known`: a value and when it came), the sessions
  (`SessionTracker`), the store, the listeners, and last the query. A message without values counts too.
  `phase` and the open session (`session`) are those of the tracker, nothing here works them out again.
- `run_values` holds what counts only in its run: the time left and the percent of a drying and the percent of a
  self-clean (237, 247, 251), empty without an open session. The temperature and the drying mode of a run (271, 272) also come
  just before the status that starts it, so they are read from `session`.
- `_current` holds the data points told since the last gap or offline notice and since our last command with them. `known_dock_state`
  hands it to the rules (`DockState.told`), which refuse a change that would rest on an older mode or older hours of the screen.
- A gap is a time in which messages may have been missed: a start, an offline notice at work or on the dock, and a lost
  connection of Home Assistant to the cloud. It ends the open session with an unknown end, but for a
  clean off the dock, whose last exit from cleaning was seen, and the state
  is not `fresh` until a status comes, by itself or by core's poll. The values stay. Silence is no gap.
- Each session keeps whether there was a gap since the one recorded before it (`Session.gap_before`, true for the first one of a
  start), as later nobody could tell. A sleep is none, a pause of a self-clean whose start was not heard is one, though no `gap` of the manager. Until the next session begins `WetDryManager.missed` tells of it, for the newest clean of the history and the last weeks and months of the statistics. The mark stands on the later session, so no row that ended is written again.
- `Session.stopped` is a self-clean that went straight to the dock at rest while the vacuum was to dry after it (213 is 1). The
  manager tells the tracker whether the model has that setting (`auto_dry`), as every model is asked for 213 and one without it may answer too.
  The tracker forgets 213 at a gap, as a change made meanwhile was not heard. Lifted, offline or cut off by a gap is not told as stopped.
- An offline notice off the dock (`_go_offline`) is taken for a sleep and is no gap: the vacuum was left alone for 5 minutes, and nothing
  happens to a vacuum asleep before it wakes. The open clean and the lift are kept and `gap` is not moved, so nothing is said to have been
  missed after the clean; only the state is not `fresh`. Settings and the battery from before count as old, as after a gap. A gap
  in the sleep ends the clean at its last exit. Known limit: the status after waking may be lost and come with core's next
  poll, about a minute later, so a short stay on the dock in between passes unseen. A second one: a lost Wi-Fi off the dock
  sends the same notice, so a self-clean, a drying or a clean before it is back is missed, and `gap` does not say so.
- `waited` is when the vacuum last left its dock after "no self-clean" could be said there, so that this word stays as it is lifted, also in the state: after it no later run of the schedule is waited for. It is
  worked out before the message is taken in, as a clean that the message begins is a later one, and kept in memory only: a restart is a gap anyway.
- `sessions` (the stored rows and the open one as it is now), `missing_self_clean` and `held_phase` (asleep off its dock it is still off the dock) are what the state and the history are both worked out of.
- The two entities of the vacuum follow the manager: `NeedsSelfCleanSensor` by `add_listener`, as the card, and writes its state only when it
  is another one; `DryingFinishedEventEntity` by `add_session_listener`, which hands on each session that ended once it was stored, also one
  that a gap ended (`end_unknown`, no event). Those listeners run inside a callback of the library, before the others; one that fails is logged
  and stops nobody. `needs_self_clean` goes by the order of the sessions: the newest shown clean, what was recorded after it, and the
  place of the last gap. It says on at once, not after `WET_DRY_NO_SELF_CLEAN_SECONDS` as the card, since there is no timer: how long to wait is up
  to the automation. After a gap neither a short clean nor a drying makes it known again, and without a readable file it is never known. `available` is `reachable`: asleep or offline by
  itself the vacuum keeps its state.
- The library does not tell a lost connection, so `is_connected` is read at each message, at `look` and when an
  entity of core changes: core makes its entities unavailable after about 2 minutes of failed polls. One gap is
  noted until the next message. Known limit: a loss of less than about 2 minutes, or any while all of core's
  entities of the vacuum are disabled, can pass unseen, so an end may be stored late and no query goes.
- The query is due (`_make_due`) after a start, after a lost connection and after a change that was not confirmed
  (`note_unconfirmed_change`), not after an offline notice, and never
  for a basic model. It goes at the first message while it is due, in a task of its own.
- A request that was refused as `not_known` makes it due too (`note_not_told`), only while the vacuum is online and we are
  connected. Then it goes at once and not at the next message, as a vacuum that rests may tell nothing for long, but no more often for it: a
  query that is due already stays the one, and gets its next try when that may go. When that one has no try left, a new one follows it
  (`_Ask.again`), also when its last try is answered, as that one asked without the settings; an answer to the new one's first try ends it. There is no timer, so one held back by the time between two tries goes at the next message or such request after it.
- The first try asks for `first_query` of the model, which has the settings and the second value of a paired suction, and for the
  schedule of the app; the second for `first_query` alone; the third for `query` without the settings but for the self-clean when docked and the drying
  after it, which `query` has too, as a vacuum may leave a longer one unanswered (`_queries`). A model without a `first_query` is not asked for the schedule either.
- `schedule` is the schedule that the app keeps on the vacuum (`parsing/wet_dry_schedule.py`), `None` while it is not known. It is taken
  from any message, an answer or what the vacuum tells after a change in the app, and is no part of `values`, of what was told for a request or of what
  answers a query. A lost connection of Home Assistant forgets it, as a change may have been missed; an offline notice does not, as the app cannot
  change a vacuum that is offline. The log says only `on`, `off`, `not understood` or `not known`.
- A message with a data point that the vacuum does not send by itself (`_ANSWERS`) answers it, also after a try that was not confirmed as
  sent. Two of them can be written by a request and come back as its echo, so those that a command wrote since the query became due do not count
  (`_written`), nor those of an unconfirmed change that made it due, whose echo may still come. Without an answer it goes again at a later message, `WET_DRY_QUERY_TRIES` times in all. There are at least
  `WET_DRY_QUERY_SECONDS` between any two tries, also when another lost connection made a new query due; a reload counts as a start and begins anew. For a product without any of `_ANSWERS` one that is confirmed as sent is enough.
  What the vacuum lets start (276) is asked only of a product that lists it (`lists`), as it was never tried on another.
- A session is stored as it begins, ends, pauses and goes on; its other changes at most every
  `WET_DRY_OPEN_SAVE_SECONDS`, judged at messages. The file is read once per manager.
- When it cannot listen, `async_start` raises nothing: the manager stays, ends the open session and shows what is stored.
  It does not try again before the next reload, and a warning and the diagnostics (`listening`) say so.
- `async_stop` takes no message in from its first line on and hands the open session to the store before it waits for anything. It
  stops listening at once, so before core closes its own listener; only when one of the manager's listeners started it inside a
  callback of the library, which would then skip its next listener, one turn of the loop later. Then it cancels the query, writes the file and tells the listeners (`stopped`). It may be called again, also
  while it runs.
- After a start core's battery and parts are shown without a time (`Known.at` is `None`), and
  `last_seen` is that of core's last message, else the latest that a stored session tells.

## Writing to a wet-dry vacuum

Only a user's request writes, through `async_wet_dry_control` in `wet_dry_control.py`. What may be written, when and what
confirms it is in `parsing/wet_dry_commands.py`; `WetDryManager` tells the state and hands on the messages, and
`WetDrySource.async_send` publishes. The danger is the stop: the same message ends a clean of the floor.

- One request at a time per vacuum (`control_lock`). Another one is `busy` at once, nobody waits for the lock.
- The websocket command answers three things before a request comes here, in this order: `unavailable` without a manager,
  `admins_only` (the program and the settings), and for a value of the program that the vacuum offers a refusal of a `seen` that is not the held setting (`_judge` of `websocket_wet_dry.py`). So those go
  before `busy`, a lost connection and `state_changed`. All else of a suction, a water or a setting is judged here: a
  `not_known`, or a `settings_changed` by a mode from before a gap, that was decided there would keep the query back.
- Then in this order: `busy`; `unavailable` when no command could go out or be answered (`reachable`); the rules (`build`), which
  refuse with a reason; `ok` without a send for a setting that is as asked and was told since the last gap and since the last command that wrote it (`is_told`); and
  for a stop `unavailable` when the last status is older than `WET_DRY_STOP_STATUS_SECONDS` (`status_age`), as a short loss of the
  connection or of one message passes unseen.
- One refused as `not_known` calls `note_not_told`, which has the vacuum asked. The request is over and is never sent later.
- `dock_state` looks at the connection first (`known_dock_state` does not), so a loss that nobody saw becomes a gap, and gives a phase only when it is of now:
  a status since the last gap, the vacuum not told offline, and Home Assistant connected.
- The send begins in the same turn of the loop as that judgement (`start_send`, an eager task), so no message comes between
  them. It goes once and never again.
- The request then judges each message inside the callback of the library (`add_message_listener`). While the publish still
  waits for the connection, a message that takes the vacuum out of the phases of the command (`Command.during`) cancels it
  right there, not a turn later, when the connection could be free. So does one that tells another cleaning mode than that of the command
  (`Command.mode`, of a suction or a water), and its values are not judged, as they are those of the other mode. After the publish the mode is not looked at. A gap, an offline notice and the stop of the manager do
  the same and end the request.
- Only what came after the send confirms (`confirmed`). Of a suction, a water or a setting all that had to change or was not told
  has to come (`must_come`), so half an echo is none. A confirmed setting counts as told in full, also what its echo left
  out as unchanged (`note_told`). Without a confirmation the answer is `timeout`, at the latest
  `WET_DRY_ANSWER_SECONDS` after the send, also when the library did not confirm the send: it may have gone out. A late
  confirmation shows as the state.
- After a confirmed pause or stop of a self-clean the lock is held `WET_DRY_SETTLE_SECONDS` more, within the request; only
  the stop of the manager cuts that short.
- `note_reset` shows a part as unused after its reset, until the vacuum tells a value. `note_unconfirmed_change` makes the
  query due after a change of the program, the suction, the water or a setting, also after a request that was cancelled.
- `async_stop` cancels the send and waits for that, not for the request, which ends by itself.
- An old "no" of what may start (276) counts until the battery rose since it came, as nobody asks for it again (`battery_rose`).
- Known limits of the suction, the water and the settings are in [AGENTS.md](AGENTS.md#scope-and-safety).
- Known limits: a stop just after a lift whose message was lost can go for up to `WET_DRY_STOP_STATUS_SECONDS`, and
  the up to `WET_DRY_ANSWER_SECONDS` more that its message may wait for the connection. A command
  cancelled after the library handed it to its client may have gone. A lost connection to the cloud is noticed during a
  wait only at a message, at a changed state of core's entities or by `look`, so a publish held through a short loss can
  still go within its `WET_DRY_ANSWER_SECONDS`. A firmware update, which the app checks, is told only by
  data points above 9999, which are never read, so it is not seen. What was tried on
  a real vacuum, an F25 Ultra, is in [AGENTS.md](AGENTS.md#scope-and-safety): the water, the intensity (smart and deep), and
  the start, the pause and the resume of a self-clean.

## What the card of a wet-dry vacuum gets

`websocket_wet_dry.py` gives it, to every signed-in user, out of what `WetDryManager` and its store hold. Nothing is
sent to the vacuum but by `wet_dry_control`.

- `subscribe_wet_dry` names a device of Home Assistant. It is refused with `not_wet_dry` only with a proof: a loaded
  coordinator of core of another kind (`is_wet_dry`), or the device of a dock. Without one core may still be setting
  the vacuum up, so the subscription stays and says `waiting`, as it does once the manager stopped, and
  `SIGNAL_WET_DRY_ADDED` brings the manager to follow (`follow_manager`, shared with the robot's subscriptions).
- It calls `look` first and only then listens, so what that finds is in the first payload and is not sent twice. The other open
  cards are told of it as of any change.
- A change is sent when the payload differs from the last one in more than `now`. The listener runs inside a
  callback of the library: a payload that fails is logged by its type, and the next change is tried again.
- `_say` is the one place that asks `parsing/wet_dry_view.py` about the sessions for the state: the rows in the order in which they were
  recorded, all of them, and the open one as the manager has it, not as it was stored.
  What happened outside of a session (the last gap, a wet brush, a self-clean, also one seen only as it was paused) comes
  as a `Moment` of the manager: its time, and the session recorded last by then. So what came after what goes by that order,
  as the wall clock may be set back. The clock still tells three things: how far apart two steps of a chain are, that the
  vacuum was docked in the very second a drying ended, and from when a missing self-clean is said.
- `wet_dry_history` and `wet_dry_statistics` are answered once, not followed. They call `look` first, as a loss of the connection
  may have hidden a self-clean. Both go by `_entries`, the whole history of `parsing/wet_dry_history.py`, worked out anew each time out of
  `WetDryManager.sessions` and `missing_self_clean`, as `_say`, so that the list and the state name the same time.
  A page has `WET_DRY_HISTORY_PAGE` entries and goes on after a key, not a number, as new entries come on top.
- That there was no self-clean is said `WET_DRY_NO_SELF_CLEAN_SECONDS` after the vacuum was docked, and with a run of the app's schedule at
  most a day after the docking not before `WET_DRY_SCHEDULE_GRACE_SECONDS` after that run (`WetDryManager._planned`, in the time zone of Home
  Assistant). Both count from the docking, never from now, so that a run that has just passed does not take the wait with it. The state, the
  history and the statistics share it.
  `_recorded_payload` adds to a session what the pushed state does not have. A file that cannot be read is told (`readable`), never as no cleans.
- The percent of a drying counts only where the vacuum says that it tells one (bit 1 of 235). `SessionTracker` judges it as
  it records (`_with_percent`), so a session with a percent always counts, also after a start, when 235 is not known until the
  query is answered. A drying in which it was never known has none, for good: nobody knows whether it was complete. Only the live `run`
  looks at 235 itself, as its percent and its time left are the raw values.
- The payload has only what the model has: no mode, suction, water or program where the app shows none, and no
  number of a data point. A setting that comes from the open session (`run`) may differ from the stored one (`program`).
- `controls` says what a request would be let through for, by the functions of `parsing/wet_dry_commands.py` that judge
  it (`buttons`, `battery_block`, `program_choices`, `editable_settings`, `can_reset`, `cleaning`, `settings`, `can_set`), on `known_dock_state`: that of a request
  without the look at the connection, as the payload is made while the listeners are told. The age of the status, which a
  stop needs too, is not in it, nor whether a held mode or the hours of the screen were told since the last gap: they are offered, so that a tap
  has the vacuum asked. `locked` is worked out for the connection, at every push, and stands at the program and at the settings.
- `controls.cleaning` has the suction and the water of the mode that is on, null for a fixed mode; `controls.settings` has a row for each
  setting of the model, also while none can be changed.
- `wet_dry_control` finds the vacuum as the subscription does. It asks for the right first (`may_change`, for the actions of
  `_LOCKABLE`: the program and the settings). A suction, a water or a setting goes on as it was sent, the hours of the screen as a `Period`. For the program it turns the names of a drying into its code among those offered. `seen` is compared in the form in which the state gave it, as a
  code without a name is null there. Then `async_wet_dry_control` judges in the same turn of the loop.

## Wet-dry sessions storage

`wet_dry_store.py` keeps the sessions of a wet-dry vacuum (`Session`, see
`parsing/wet_dry_sessions.py`), which the vacuum itself does not keep.
`WetDryManager` fills it. `async_remove_entry` deletes the file of every vacuum noted
in the entry (`async_delete_wet_dry_sessions`), also of one that core no longer has.

- The file is a `RowStore` in a Home Assistant `Store`
  (`roborock_dashboard.wet_dry_sessions.<vacuum hash>`, version
  `WET_DRY_STORAGE_VERSION`, atomic writes). No device id is in it.
- A row is a JSON array of the fields of `Session` in their order: `kind`,
  `start`, `end`, `seconds`, `last`, `start_unknown`, `end_unknown`,
  `battery_start`, `battery_end`, `error`, `mode`, `suction`, `water`,
  `temperature`, `intensity`, `drying`, `from_setting`, `percent`, `changed`,
  `paused`, `lifted`, `pauses` (each a start and an end, null in the last one of a
  paused clean), `over` (when a clean was seen to be over off the dock; the first
  self-clean or drying after it joins it by the time since then), `gap_before` and `stopped`
  (see [Following a wet-dry vacuum](#following-a-wet-dry-vacuum)). A row without the
  last two, three or five, from before they were kept, loads with their defaults. A field added to `Session` goes last and needs the load of the older
  rows with it.
- The key is `Session.key`, the start and the kind. The rows stay in the order in which they were
  recorded, in memory and in the file (`by_key=False`), as a wall clock that was set back makes a later start smaller. A newer row of a key replaces the old one whole, but an
  open row never replaces a closed one. Past
  `WET_DRY_ROWS_MAX` rows those recorded first go.
- A row of another shape (a wrong type, an unknown kind, a number outside a
  signed 64-bit integer, an end before the start, a lift after it, pauses out of
  order or after the end, `over` before it) is skipped and logged by
  `upsert`; in a file it makes the whole file unreadable, so it is left as it is.
- `open` gives the row without an end that was recorded last.

The last two fields came after 0.25.0, without a new version of the file and without a migration:

| Data | What happens |
| --- | --- |
| rows of 0.23.0 to 0.25.0 | read, never changed; `gap_before` unknown, `stopped` false |
| the session open during the update | ended by the start as at any start; the next one has `gap_before` true |
| going back to 0.25.0 or older | that release refuses the longer rows as "not a row", leaves the file as it is and records nothing: what is cleaned meanwhile is lost. Updating again reads the file whole, and the next row has `gap_before` true |

## Statistics

`VacuumManager.statistics` works the figures out of the kept rows, of the maps core
knows and of the grid of the current map as last read (`cells_by_room`), on the days of
Home Assistant's time zone. `roborock_dashboard/subscribe_statistics` sends them to a
client as it subscribes and at each `notify` of the rows. Nothing keeps them and nothing
asks the robot. A new day, a new grid, a new name of a room or a map and another current
map push nothing alone: they show at the next push or subscription. 10 000 rows take
about 0.15 s of the event loop for each client at each push, so each row is looked at
once per map and not once per room (`_Clean`). `patrols_of` sums all the patrols, also
without a clean, for the "Recorded patrols" of History.

For this command alone `subscribe_manager` works the first payload out before it accepts
the subscription, so a failure refuses it (`refuse_on_failure`, `unavailable`): the rows
may not change for days. The other subscriptions stay, and their next push heals them. A
later failure is caught and logged by the store's
`notify`, and the client keeps what it has.

The card reads them with `useStatistics` (`card/src/data/statistics.ts`), a standing
subscription that lasts while the figures, the patrols of History, or the layer When cleaned of Now's map are on screen (`wanted` of `useLoadable`: without
it nothing is sent, also not after a reconnect, and what was answered stays). It
subscribes anew at the first render of another day in Home Assistant's zone
(`config.time_zone`, else the browser's), with no timer of its own, a minute after midnight
at the earliest, as Home Assistant's clock may be behind the browser's. While the answer is
still of the day before, it subscribes anew at a later render, every 5 minutes at most. The days of the
figures are plain dates and are written as they stand (`card/src/format/statistics.ts`).

How long ago a room was cleaned is worked out in one place, `roomAge` of
`card/src/format/room-age.ts`, for the rooms of the statistics and for the layer When cleaned of the map
of Now. It is null (not known) with no clean and no day its cleans are known from, or after a clean on a
later day that told no rooms. `roomAges` gives it for the rooms of the grid shown: the figures of
another map say nothing of them, nor those of a room whose size in cells is another one (the rule of
`statistics.py`), as a new grid pushes no new figures.

## Statistics of the rooms

`statistics.py` credits a room with a clean only when the row says so (`visits`),
and says "not known" (`None`) rather than "long ago":

- The room was finished, not skipped, and took at least 30 s or an unknown time. For
  the rows made before 0.21.0 the time is also unknown when the room ended more often
  than it started, as a pass is missing then, and a start is enough in a completed
  clean of which no room has an end. A clean of zones is never credited to a room.
- A clean with some area that names no room, or whose map is not known, is
  `untold`: any room may have been in it (without a known map, a room of any map).
- A room that was split or merged starts anew (`restarted`). It is seen by its cells
  per room, compared in time: more than a fifth of difference from the last known
  size, from 100 cells, or a room number that was not on the map before: that room
  counts from the first row that has its cells or a visit of it. A row
  without cells says nothing about the size, so its visits right before a split are
  not credited, and `since` stays `None` until the next visit (`unsure`). The grid of
  the current map is the last step; it does not tell the day of the split either.
  Cells or a grid without any room count as none.
- A room counts from the first sign of it, its cells in a row or a visit, also when no
  size of it is known yet. Without one `since` is `None`, never the oldest clean.
- Not seen: a split into rooms of about the same size as before, and any split of a
  room whose size before it is in no row, as when no map was kept. Its visits then go
  on counting, and a room that is new in the current grid has no day.

## Showing the photos

The view, the websocket commands and the media source read the stores of the
loaded managers only (`manager.photos.store`), so the photos of a vacuum that is
gone are not shown, and an unreadable store shows none. Whether a photo has its picture is what
`PhotoStore.path` returns, not what its entry says: a starred photo may have
lost the file, and is then left out.

- `PhotoView` (`photo_view.py`), registered once in `async_setup`, answers
  `GET /api/roborock_dashboard/photo/<vacuum>/<uid>` with the
  file the store names, else the picture held in memory, as
  `Cache-Control: private`, or 404. It needs a signed-in
  user or a path Home Assistant signed (`media_source/resolve_media`, media
  players and the photo commands do that). It checks that itself
  (`KEY_AUTHENTICATED`, with `requires_auth` off) and answers 404 too: otherwise
  an old link, as every restart makes one, counts as a failed login and the
  warning quotes it. No part of a request goes into a path of a file.
- The websocket commands of `websocket_photos.py` list what has a file, with
  links signed for `PHOTO_URL_HOURS`, and star and delete through the store, for
  a user who may (see "Who may change them" above);
  `obstacle_photo` serves a [tap](#a-tap-on-an-obstacle).
  A subscription hears every change of the store (`add_listener`) and of what
  the collector knows (`PhotoCollector.add_listener`, told only when
  `capture_off` or `supported` really changes), as does that of the live clean
  for `has_photos_tab`. `supported` is `supports_photos` unless the run found
  that the library has another photo channel; only the collector whose request
  found it tells its listeners. `has_photos_tab` (`websocket.py`) is true while
  a saved photo has its file; else, for a supported vacuum, while the index is
  unreadable (whether photos exist is not known, and the card can say so), or
  with the option on and not `capture_off`. It asks the robot nothing;
  `capture_off` is the answer the collector already has (from the camera status, or
  the question), false until it is known, also with saving off. An option
  change reloads the entry, and the subscriptions move to the new manager. A star or delete that cannot be
  written to the index changes nothing; the listeners hear the old state again,
  for a subscription that began during the write.
- The media source (`media_source.py`, the manifest depends on `media_source`)
  has the identifiers: none (one folder per vacuum with photos, named as its
  device), `<vacuum>` ("Favorites", the starred photos, if any, then a folder
  per local day),
  `<vacuum>/starred`, `<vacuum>/day/<date>` and `<vacuum>/photo/<uid>`. The
  view's path of a photo is both its thumbnail and what it resolves to. The
  obstacle names are the `common` translations in Home Assistant's language.

## The data source seam

Clean data (the live timeline, record ids, records, the timelines of past
cleans, room names and what the robot supports) reaches the manager and the
history only through `CleanDataSource`: `supports_live`, `supports_history`,
`supports_dust_count`, `live_timeline`, `record_ids`, `record`, `timeline`,
`room_names`, `rooms_of_map`, `current_map_flag`, `known_map_flags` and `map_name`, and for the
obstacles and their photos `supports_photos`, `obstacle_photos`,
`map_obstacles`, `photo` and `photos_enabled`, and for the map of a past clean
`supports_past_maps` and `record_map`, and for the map refresh after a clean or a
save of the map `core_holds_every_map` and `watch_map_saves` (both send nothing), and for the settings of the vacuum
and the dock `device_facts`, `core_device_values` (both send nothing), `async_read_device` and
`async_robot_status`, and for the schedules `schedules_on_robot` (sends nothing),
`async_robot_init`, `async_timezone`, `async_timer_ids` and `async_timer`. The seam does not cover the rest:
`manager.py` reads core's status trait (through `activity.py` and `live.py`) and
the coordinator's `last_update_success` and `last_home_update` itself, calls the
coordinator's `update_map` once after a clean or after a save of the map (see
[Live clean](#live-clean)), subscribes to the coordinator for its updates, and
creates the `RawCommandSource`.

`last_update_success` being `False` means the robot is likely unreachable. It
holds back the history, photo and past map requests, and its opposite is
`VacuumManager.core_available` (any other value counts as available, as for
those gates): the vacuum is available, as core's own `CoordinatorEntity`
entities of it are, and live reads may start. Every
`DashboardEntity` reports `entities_available` as its `available` and registers
one availability hook, `add_availability_listener`. The manager calls the hooks
from `_on_update`, inside its `try`, only when `core_available` changed since the
last update (taken at the start, so the first update is no change, and an
entity added during an outage is unavailable at once), with one debug line each
way; core calls its listeners on each such flip. Each entity then writes its
state. `entities_available` is that value as last seen, not the live flag: the
flag can turn `False` without a listener call (a failed refresh that overlapped
a device push, whose notification core suppresses as the flag was `False` when
it started), and core's entities keep showing the vacuum as available until the
next call. Ours do the same, so no state is written as `unavailable` that no hook
undoes, and a held record is never left behind by a return that is no observed
change. Live reads still use the live flag. On the flip to unavailable, before
the hooks, the manager abandons the live read in flight (`_abandon_live_read`,
as a new clean does): nothing of it counts as handled in `HandledEvents`, its
throttle slot is given back, and if it was the closing read (`_refresh_final`)
`final_pending` is set again. Its steps therefore come as one batch with the first read after the
return, for "Clean timeline" and the sensors alike, and no live event reaches
an entity while unavailable. A history request is not abandoned: a record that
arrives then is held by "Clean finished" in memory (lost on a restart or a
reload) and fired when the vacuum is back, each in its own `try`, after the
entity first wrote its old state, so that an automation that skips the change
from `unavailable` still sees it. No event is ever written as an unavailable
state.

`room_names` names the rooms of the current map, for the live clean;
`rooms_of_map` those of one cached map, for a past clean, which may be of another
floor. Both send nothing.

`obstacle_photos` reads the obstacles that have a photo from the map core
holds (`home_map_content`) under the current map flag (`maps.current_map`) and
sends nothing; nothing without a current map. The maps of other floors, which
core keeps (also cached from earlier runs), are not read: their photos are
collected once that floor is the current one. A photo is asked with the
library's photo trait, which the robot has only with obstacle recognition
(`supports_photos`; without it `PhotosUnsupported` and nothing is sent). One
photo is two requests: `get_random_pkey` over the local connection when there is
one, else MQTT, then `get_photo`, which goes over core's cloud connection only.
`photo` asks for the large picture (`get_photo` with `type` 0; the trait's own
call asks for the small one) on the trait's channel, through the joining decoder
below.
`photos_enabled` asks whether taking such photos is switched on in the app (bit 10
of the camera status); `capture_from_status` reads the same bit from core's
status without a request, and `camera_status` its raw value, or the word held after a
change of the camera's options (`hold_camera_status`). An
unanswered request is raised as `PhotoTimeout`. A robot's error answer to
`get_photo` (an expired id, say) probably looks like one as well, as the blob
channel waits for a picture only; one that the library raises is `PhotoRefused`
(`robot_answered`). `photos.py` sends them.

`record_map(begin)` reads the map of one past clean: the one request
`get_clean_record_map` with the record's `begin` as `start_time`, sent over the
map trait's channel (`map_content.rpc_channel`, which core reads its live map
over) and parsed with the trait's own converter, so core's map is not touched.
`supports_past_maps` is whether that channel is set up (the library raises
`ValueError` when it is not; then `PastMapsUnsupported` and nothing is sent).
An answer without bytes or picture is `PastMapUnavailable("empty")`, one that
does not parse `PastMapUnavailable("unparseable")`. An unanswered request is a
`RobotTimeout`, of which `PhotoTimeout` is a kind. The manager's map jobs call it
([Maps of past cleans](#maps-of-past-cleans)).

`map_obstacles` reads the same current map for the pins of the card, and the
dock type from core's status trait, which sets how far around the dock no
obstacle is shown. It raises `MapRotated` for a rotated map.

A large picture comes in several frames (protocol 300, the last one 301), and
the library's blob decoder takes one. So `_joining_channel` in `source.py`
builds, for each request, a copy of the trait's blob channel whose strategies
use the decoder of `parsing/blob.py`, which joins them. For that it reaches into
private attributes of the library (`_raw_blob_rpc_channel` and `_rpc_channel`,
`_security_data` of the blob channel, `_rpc_strategies_cb` and `_logger` of the
raw one). `tests/integration/test_core_compat.py` pins them, and a channel of
another shape raises `PhotosUnsupported` before anything is sent. An answer the
decoder refuses is logged there and then ends as a timeout. All of this goes
away once python-roborock joins the frames itself (their issue 991).

`watch_map_saves` listens to the robot's pushes for a save of the map. The library hands them out nowhere
publicly, so it uses one more private attribute, `_add_dps_listener` of `PropertiesApi` (the channel's
`add_dps_listener`), pinned in the same test. Without it, or when the library refuses the listener, it returns
`None` with a debug line and the map is refreshed as before. It goes away once the library offers the push
publicly. The library's own remover raises when called twice, so the source's calls it once.

`current_map_flag` and `map_name` read the current map flag and a map's name from
core's map traits, also without sending anything. The manager turns them into
the `entity_id` of core's `image` entity of that map (`_map_entity`): the source
has no `hass`, so the lookup is in the manager. It builds core's `unique_id`
(`<duid slug>_map_<map name>`), finds the entity in the entity registry and
confirms the map by the `map_flag` of core's own entity object, as a name
can belong to another map (two maps of one name, names swapped); anything it
cannot confirm is `None` with a logged reason, never another map's entity. The
`unique_id` scheme is core's: the lookup is the one place to change when core
moves to the map flag. A read that fails also gives `None`, never the previous
entity (the map may have changed), and does not stop the status update. On patrol (`is_on_patrol`) the robot
reports the map flag 63, so `current_map_flag` is `None`: only then, and after it until a flag is told, at most
`PATROL_MAP_SECONDS` (120 s, judged at core's updates, no timer), `_follow_map_flag` gives the last flag told (`_last_map_flag`, in
memory), and `_read_map_entity` looks for its entity, while the grid, the obstacles, the names and every control go on seeing no
map. The state comes with a push and the flag only with core's next poll (30 to 60 s), so without that
while the picture would go right after a patrol. `LiveClean.map_before_patrol` tells that the entity is that kept one, as the
other fields cannot (a rotated map has no grid either): the card's line under the picture goes by it, never by the state. The result is `LiveClean.map_entity` (current map, read
with the room names on every core update) and `map_entity` of a record
(`record_map_entity`, the map the clean was made on), both sent to the card.

`timeline` reads the steps of one past clean, only on a robot with
`supports_history`, which the raw source answers with true if the robot reports
the history timeline feature or the "clean timeline" feature of `supports_live`.
It takes the record's own `begin` as the robot reported it, not the id the
record was requested by. It reads all pages in one call and returns the whole
timeline, which may have no steps, or raises: it never returns a part. A page
that announces no more ends the timeline. An empty answer `{}` to the first
request is a timeline without steps. An answer with content but without `events`
is a page only if its `num` is 0. The raw source gives up (`TimelineIncomplete`)
when a page asks to clear (`need_clear`), a later page belongs to another clean,
a page does not continue where the last one ended or does not hold as many steps
as its `num`, an empty page or an empty answer follows or announces more, or
there is no end within `MAX_PAGES` pages.

When `python-roborock` offers traits for clean data, a source built on them
replaces `RawCommandSource` where the manager creates it; status and update
triggers keep coming from core's coordinator. The contracts in
`tests/contract.py` are independent of the source, so a new one is checked with
the same data. `parsing/` is library-shaped for the same reason: it can move
upstream or give way to the library's models.

## Dashboard card

`card/` is a Preact and TypeScript project built with Vite
(`card/vite.config.ts`) into `frontend/` inside the integration, which is not
committed. Beside the bundle the build writes the licence notices of the bundled
packages, which ship in the release zip; `card/check-licenses.mjs` fails the
build without them. `card/src/main.tsx` registers the one custom element, once also
when Home Assistant loads the bundle twice (`registerCard`, `card/src/card/register.ts`). Tests sit
next to their sources; their stand-in for `hass` is
`card/src/testing/fake-hass.ts`. The contract of the card's layout, look,
content, states and interaction is [FRONTEND.md](FRONTEND.md); this section says
how it is built.

| Folder in `card/src/` | What it holds |
| --- | --- |
| `card/` | The card itself: the custom element that takes the configuration, `hass` and the place from Home Assistant and draws into its shadow root while it is on the page (`CardElement`, `card/src/card/frame.tsx`; the element over it gives `parse` and `draw`, and acts in `attached` and `detached`), and its registration (`card/src/card/register.ts`). Its element (`card/src/card/element.tsx`) chooses the view: the robot for `entity`, or for a `device` on which the registry has a vacuum entity of core (`vacuumOfDevice` of `card/src/data/hass.ts`, looked up again only when `hass.entities` or the device changes), else the wet-dry vacuum of that device; no request decides it. The configuration, the editor form (the device while there is no `entity`, `entity` only while there is one) and the card a picker starts with are `card/src/card/config.ts`. Of the robot: what its header says and the tabs, each with the icon its panel names (`card/src/card/shell.tsx`) and the panel registry, where a panel names its title and its tab icon (`card/src/card/panels.ts`). |
| `data/` | What talks to `hass`: the part of it the card uses (`card/src/data/hass.ts`), the websocket commands (`card/src/data/client.ts`, among them `requestRecordMap`, the `record_map` call), their payload types (`card/src/data/types.ts`) the hooks that hold the data (`card/src/data/hooks.ts`, among them `usePastMap`; the drawing of a kept map in `card/src/data/record-drawing.ts`; the figures of the cleans in `card/src/data/statistics.ts`; what the user asks of a wet-dry vacuum and its dock, one request at a time and each sent once, with what its answer says (`useWetDryControls`), in `card/src/data/wet-dry-controls.ts`; its state in `card/src/data/wet-dry.ts`, which checks what comes value by value (`parseWetDry`) and counts the time from that of Home Assistant (`serverNow`), so that the clock of the browser has no part in it; its recorded cleans and their figures in `card/src/data/wet-dry-history.ts` (`useWetDryHistory`, `useWetDryStatistics`), asked for as they come on screen, on a reconnect and when `recordMark` says that the state tells of another session, a gap or another word for the last self-clean, with the pages of older ones put behind the newest first page (`withFirst`); `useLoadable` takes a vacuum entity or, for this card, a device), the photo changes on their way and refused (`card/src/data/photo-changes.ts`), Find the vacuum (`useLocate`, `card/src/data/locate.ts`), the app's routines and when they are offered (`card/src/data/routines.ts`), and what core's entities say about the vacuum and its dock, found in the registry by translation key (the charging sensor, which has none, by its device class `battery_charging`) and read from `hass.states` (`card/src/data/facts.ts`, which also finds core's dock switches `dust_emptying`, `mop_washing` and `mop_drying` where the dock has them and they answer, and its sensor of the floor cleaning solution, `clean_fluid_empty`; `useControls` turns them on or off with `switch.turn_on` and `switch.turn_off`, on a tap only), and the cleaning settings: their rows, words, calls and answers and the card's read of the cleaning sequence while they are on screen (`card/src/data/settings.ts`; `useControls` sends a choice, on a tap only) and the queue of the changes not sent yet (`card/src/data/setting-queue.ts`), the settings of the vacuum and its dock: their groups, sections, rows and words, the request that has the open group read and the hook that sends it as the Settings tab comes on screen, also on each return to the page (`card/src/data/device-settings.ts`; `useControls` sends a change, through the same queue), the request that has the schedules of the vacuum read and the hook that sends it while a panel shows them, with the changes of a schedule, one at a time (`card/src/data/schedules.ts`), and the rooms of the current map: `map_rooms`, asked when the controls first show (also when they turn on), on every reconnect, when the card switches to another vacuum and when `map_rooms_version` changes (never the vacuum), its grid decoded, the room under a spot, the dimming of the rooms not chosen and the `rooms` and `custom_rooms` calls that Clean sends (`card/src/data/map-rooms.ts`; those of zones are in `card/src/data/zones.ts`). What the robot keeps for the rooms of one map is read by `useMapRead` (`card/src/data/map-read.ts`): for one vacuum, map, version of its rooms and connection, as it is shown, never pushed; the cleaning order (`card/src/data/order.ts`) and the settings of each room (`card/src/data/room-settings.ts`: `useRoomSettings`, what a choice makes of the settings of a room, `withMode` and `withValue`, and the settings of the zones, `zoneValues` and `zoneChoice`, whose mode follows from the codes as `get_app_mode` tells it). Which layers of the map are on is `useMapView` (`card/src/data/map-view.ts`), over the one access to the browser's storage, `card/src/data/browser-store.ts`. |
| `panels/now/` | The "Now" panel on the three zones (`card/src/panels/now/index.tsx`, with its `arrange`): the timeline of the current clean (`card/src/panels/now/current-clean.tsx`), or the next one by the schedule (`card/src/panels/now/next-clean.tsx`) and the last one (`card/src/panels/now/last-clean.tsx`) with its steps; "Before that" (`card/src/panels/now/recent.tsx`); the warnings, "This clean", the station with its row Maintenance (`maintenance` works out what it says) from what core's entities say (`card/src/panels/now/tiles.tsx`, from `facts` of `DashboardData`). What a panel last logged is kept with the vacuum's `photoChanges` so that a line is logged on change only (`card/src/ui/said.ts`, also for the zones' line of `card/src/ui/panel-layout.tsx`). |
| `panels/schedule/` | The "Schedule" panel on the three zones (`PanelLayout`, the class `zones-schedule`): the cleans that the vacuum starts by itself with their switches, or why there are none (`card/src/panels/schedule/list.tsx`), and the shown one, its rooms on the map of the current floor in Stage and When, What and Delete in Details (`card/src/panels/schedule/index.tsx`), or, for a new clean and one that can be changed here, the form over a draft (`card/src/panels/schedule/form.tsx`; what a draft is and when it can be saved is in `card/src/data/schedules.ts`). The changes go through `useScheduleControls` of `card/src/data/schedules.ts`, held by the shell and given as `scheduleControls` of `DashboardData` (null with `controls: false`). The clean the user opened, the draft and what the form may offer are kept by vacuum in `CardMemory.schedules`; the grid and the names of the rooms come as `mapRooms` of `DashboardData`, read also with the controls hidden while the tab is open. |
| `panels/history/` | The "History" panel on the three zones (`card/src/panels/history/index.tsx`, which owns the one `PanelLayout`: the list in List, or on a phone with a clean open the way back; the shown clean in Stage and Details, the newest one in a medium or wide card until one is opened; the notice of the list alone while no clean is shown, none is listed and there is no switch): the switch of what is shown, the cleans, the patrols where the history holds one, or the statistics (`HistoryViews`, `card/src/panels/history/view.tsx`; the choice is `Nav.view`, kept beside the open panel), the statistics on the same `PanelLayout` under the class `zones-statistics` (`card/src/panels/history/statistics.tsx`: the weeks or months as bars and the figures of the chosen one, and which other sections stand in which column; `card/src/panels/history/room-stats.tsx`: when each room was cleaned; `card/src/panels/history/recent-stats.tsx`: the most frequent obstacles and errors; `card/src/panels/history/part-dates.tsx`: about when the parts are due, from the hours left in core's sensors and the integration's `pace`), the totals of all cleans (`card/src/panels/history/totals.tsx`) above the past cleans in one section, grouped per day under a quiet label, each row with a chevron on a phone (`card/src/panels/history/list.tsx`), one clean, which draws Stage and Details itself with `Zone` in every state of its record (`card/src/panels/history/details.tsx`: its heading with how it ended, its facts as tiles and rows and its timeline in Details), the map of that clean in Stage (`card/src/panels/history/past-map.tsx`), under that of a patrol its photos at a tap (`card/src/panels/history/patrol-photos.tsx`, which asks for one place after another and stops at the first refusal); its `arrange` measures whether the heading and the facts fit under the map in three columns (`cramped`). |
| `panels/photos/` | The "Photos" panel on the three zones (`PanelLayout`, the class `zones-photos`): the filters by kind with their counts in List and the saved photos by day in Stage, in the shared day groups (`card/src/panels/photos/grid.tsx`), in three columns the photo shown beside the grid in Details (`MediaViewer` inline, one selection with the overlay: the newest of the filter by itself, a tap, the arrow keys, the next after a delete, the overlay of "Open full view"), the filter of a kind that loses its last photo falling back to All, and the photo viewer over the grid (`MediaViewer` of `card/src/ui/media-viewer.tsx`) with the photos of the shown filter, new links for pictures that fail, the refusals shown over the grid (those whose photo is not open), the photo shown next after a delete, and the focus on the tile of the photo shown last when it closes, also when a photo closed during its change goes (`card/src/panels/photos/index.tsx`). Whether removing a star lets the next cleanup delete a photo is `card/src/data/photos.ts`. The changes on their way and the refused ones, by photo, are kept for the life of the card element in `CardMemory.photoChanges`, one `PhotoChanges` (`card/src/data/photo-changes.ts`) for each vacuum entity, so they outlast a switch of tabs and of the card's vacuum. |
| `panels/settings/` | The "Settings" panel on the three zones (`PanelLayout`, the class `zones-settings`: equal columns), one group at a time (the settings by `DeviceSettingsGroup`, and `maintenance`, always there and last, of the card alone: it asks the vacuum for nothing): with several the list of groups (`GroupList`) before the zones, the chosen one kept by vacuum in `CardMemory.settingsGroups`, and only the shown one is asked for; the sections of the group, each a `SettingList` of the rows the live payload has, the one open row shared by all; in the group Maintenance the parts from core's entities (`Parts` of `card/src/panels/settings/parts.tsx`) and the jobs of the dock (`DockJobs` of `card/src/ui/controls.tsx`, sent by `runDockAction` of `useControls`), and the notices of the controls above them (`card/src/panels/settings/index.tsx`). The tab is there once the live data is. |
| `ui/` | Parts panels share: the one section of every panel, its frame, spacing and title (`card/src/ui/section.tsx`), the icons, one per meaning, as Material Design Icons paths or our own (`card/src/ui/icons.ts`, the `IconName` type; ours are drawn in `card/src/ui/own-icons.ts`) and the `Icon` that draws one by name, or an obstacle kind by its glyph (`card/src/ui/icon.tsx`), the blocks sections hold, the same in "Now" and "History": the round button of an icon (`IconButton`), the days of a list, History's cleans and Photos' tiles, each a group named by its label (`DayGroups`, over `byDay` of `card/src/format/dates.ts`), the pill (`Chip`), number tiles, rows of a label and a value, rows of a name with a figure and small lines under it (`FigureList`), a part with its bar (`PartLine`), as a row that opens or is plain text (`PartItem`), and of a robot's part with how to clean it (`PartRow`, `PART_HINTS`; the list of such rows, one open at a time, with Esc, the focus and the notice of a failed reset is `PartList`, `card/src/ui/part-list.tsx`; the question of a counter there is `Question` of `card/src/ui/question.tsx`, as that of Delete in Schedule), a clean of a list with the result as an icon (`RecordRow`, with a chevron where it opens the clean in place of the list) and how a clean ended beside its headline (`ResultMark`, `CleanHeadline`) (`card/src/ui/blocks.tsx`), a few choices side by side as radio buttons, What to clean, how often a clean of the schedule runs, what History shows and the weeks or months of its statistics (`RadioTabs`, `card/src/ui/radio-tabs.tsx`), one figure over time as bars of which one is chosen (`Bars`, `card/src/ui/bars.tsx`), the weeks or months of a statistic, as such bars with the switch between them and the figures of the chosen one (`PeriodChart`, `card/src/ui/period-chart.tsx`), an entry of a list of History that opens it (`EntryRow`, `card/src/ui/entry-row.tsx`, of which `RecordRow` makes that of a clean of a robot), the place that such a list keeps as entries arrive and as it returns, the focus of its "Show older", and which entry stands beside it or in its place (`useListPlace`, `useOlderFocus`, `useShownEntry`, `card/src/ui/list-place.ts`), the notice of a refused read with "Try again", which keeps the focus until the answer (`card/src/ui/refusal.tsx`), the box of a card, whose classes name its layout (`ShellFrame`, `card/src/ui/shell-frame.tsx`), its header, the name, the state in a pill (`StatePill`), what stands at its right end and a small line under them (`Header`, `card/src/ui/header.tsx`), its battery with the level (`Battery`, `card/src/ui/battery.tsx`), its tabs (`TabBar`, `card/src/ui/tab-bar.tsx`), the Routines section under Clean (`card/src/ui/routines.tsx`), the rows of settings, lists that open their values under them, one that opens a slider, with the form of a value that goes with a time of day or a period (both ends, one "Set"), and switches that change at the tap, each blocked on its own, with a line under it where it alone says why, or all together (`SettingList`), the head of a setting row, which the cleaning settings use too (`SettingRow`), and a row that opens, with a switch of its own beside it (`EntryRow`) (`card/src/ui/setting-list.tsx`), the way back of what a phone opens in place of a list (`Back`, `card/src/ui/back.tsx`), the slider of a setting with steps, for the water and the volume, whose steps, marks and words the caller gives (`StepSlider`, `card/src/ui/step-slider.tsx`), what a button was as it was pressed, by which a switch and a Stop judge the click, and a held Enter that clicks once (`usePress`, `card/src/ui/press.ts`), the one rule for the second tap of a double tap (`useTapGuard`, `card/src/ui/taps.ts`), the list of the groups of settings, one element that the stylesheet places beside or above the sections (`GroupList`, `card/src/ui/group-list.tsx`), the time line of steps, oldest on top, where wanted folded to the newest ones until asked for all, and the section "Timeline" whose head stays while its list of steps may scroll (`StepsSection`, the clean in progress and a past clean) (`card/src/ui/timeline.tsx`), notices (`card/src/ui/notice.tsx`), the list of warnings and notices that "Now" shows, and the notice of a failed reset under the row of its part, a warning with its advice where it has one (`WarningList`, each warning a `WarningRow`, `card/src/ui/warnings.tsx`), the setting rows of the Clean section and the one choice of a setting, chips or the water slider (`SettingRows`, `SettingChoice`, `card/src/ui/settings.tsx`, the chips alone `Choice` of `card/src/ui/choice.tsx`, with `RowChoices`, all the choices of one row under their names, which the sheet of a phone, a room and the zones use), the settings of each room and of the drawn zones as one more row under Mode, for the rows and the sheet alike, and the note under Clean about rooms without settings (`roomSettingsRow`, `zoneSettingsRow`, `startNote`, `card/src/ui/room-settings.tsx`), the suggestion for the rooms (`card/src/ui/room-advice.tsx`) and the deletion of their settings (`card/src/ui/room-reset.tsx`), pages in the place of the Clean section or in the sheet (`card/src/ui/room-page.tsx`), the small indicator of a level (`Level`, `card/src/ui/level.tsx`), the plain line with the info icon in the place of something (`InfoLine`: of the buttons on patrol; `NoMapLine`: of the map in Stage, the same in "Now" and "History") and the line under the map of before a patrol, the same in "Now" and "Schedule" (`MapNote`, `card/src/ui/no-map-line.tsx`), keeping the keyboard focus and telling where it is (`card/src/ui/focus.ts`), the pill under a line that says that something has not come, the one tap that asks the integration for it, with the ring while it waits and a focus handed on as it goes (`AskPill`, `card/src/ui/ask-pill.tsx`: the photos of a patrol, the map of a past clean), the three zones every panel is laid out in, List, Stage and Details, which the stylesheet places by the form of the card, and what scrolls in them (`card/src/ui/panel-layout.tsx`: `PanelLayout`, with `Zone` and `pair` for a panel that draws Stage and Details itself, `zonesRef`, the class `zones-<panel>`, the word its `arrange` returns, logged once per change, and `fitMap`, where the map gives way on the medium zones), the picture of a map (`card/src/ui/map-picture.tsx`), which part of that picture holds the map (`card/src/ui/map-shape.ts`), the arithmetic of a zoomed map (`card/src/ui/zoom.ts`), what the mouse and fingers do with it (`card/src/ui/zoom-gestures.ts`) and where the zoom of each map is kept (`card/src/ui/zoom-store.ts`), which layout the width of the card has room for and whether the window is high enough (`card/src/ui/form.ts`), whether the columns then scroll on their own (`useFixed`, `card/src/ui/fixed.ts`), what a box that scrolls on its own is for the keyboard, never a wrapper without a box (`card/src/ui/region.ts`), keeping such a box at its newest content (`card/src/ui/stick.ts`), whether the card can be seen (`card/src/ui/visible.ts`), the pins of the obstacles on a map and the focus that stays with them (`card/src/ui/obstacles.tsx`), what Clean cleans, the whole home or the rooms chosen on Now's map: the choice, held against the grid of the live `map_rooms_version` and cleared by another map, a new version or the loss of the grid, What to clean and the rooms' names (buttons in Rooms, read only elsewhere, where the user may hide them; clear of the pins) and dimming on the map (`card/src/ui/room-choice.tsx`), the state around them that "Now" and "History" share (`card/src/ui/use-obstacle-view.tsx`), the viewer of a pin's obstacles, which asks the robot for a photo on a tap or a step only and tells from the list of saved photos, held while it is open, whether a photo is saved (`PinViewer`, `card/src/ui/pin-viewer.tsx`), the one photo viewer of pins and Photos, a native modal dialog (the one modal of the card, `ModalDialog` of `card/src/ui/dialog.tsx`: shown modal while wanted and made modal again, closed by a click beside it, deaf to the click that opened it; or in place, `inline`, beside the grid of Photos: no steps, position or strip, the arrow keys step, "Open full view" in the picture's corner, the refusals it showed cleared when it shows another photo or goes, and neither counted nor cleared while an overlay covers it) with its guards against the click that opened it, the steps, keys, swipe and strip, star and delete of a saved photo, and the one `Picture` of the card (`MediaViewer`, `card/src/ui/media-viewer.tsx`), which pins join into one (`card/src/ui/cluster.ts`) and the symbol and colour of each kind (`card/src/ui/kinds.ts`). The menu of the map's layers is `card/src/ui/map-layers.tsx`; the no-go zones and the walls are `card/src/ui/map-limits.tsx`, the dirty places `card/src/ui/dirty-places.tsx`, both with their legend (`card/src/ui/map-legend.tsx`); what Now and Schedule share of the drawn map is `card/src/ui/drawn-map.tsx`. |
| `format/` | Areas, durations, times and days, the texts of steps and codes, and which steps are shown and how they group (`card/src/format/steps.ts`), which also gives a clean start the fields of the clean-start event sent in the same second. `card/src/format/settings.ts` decodes what a settings step changed, without texts. `card/src/format/advice.ts` names the advice under a warning, by the error's or warning's message key. `card/src/format/starts.ts` decides what the start of a clean or a room shows: `startSettings` gives all settings of the first start, then only what differs from what was said last, with the changes that the vacuum tells in between. `card/src/format/schedules.ts` words when a schedule runs, what it cleans and the vacuum's time zone. `card/src/format/statistics.ts` words the weeks and months of the statistics. `card/src/format/room-age.ts` tells how long ago a room was cleaned. `card/src/format/wet-dry.ts` words the state of a wet-dry vacuum: its names, its last drying, its steps and its errors, and `card/src/format/wet-dry-history.ts` its recorded cleans and their figures, with "not known" where the integration has no proof. |
| `wet-dry/` | The view of a wet-dry vacuum: what each state shows (`sceneOf`, `card/src/wet-dry/scene.ts`), the head, the tabs Now, History and Settings, the notices and the zones of each form (`card/src/wet-dry/panel.tsx`), the list of the recorded cleans with the opened one (`card/src/wet-dry/history.tsx`) and their statistics (`card/src/wet-dry/statistics.tsx`), the settings, whose rows it makes for the `SettingList` of a robot's (`card/src/wet-dry/settings.tsx`), the sections, of which the dock has the buttons, the schedule of the app while it is on (only shown) and the dock program, Clean (in a pause This clean) the rows of the suction and the water, which open as that of the program does (`OpeningRow`), and the parts the reset of their counters, with the one guard of the panel against a tap on what just moved (`card/src/wet-dry/sections.tsx`, `card/src/wet-dry/panel.tsx`), the steps of a clean (`card/src/wet-dry/steps.tsx`) and the drawing of the vacuum (`card/src/wet-dry/drawing.tsx`). |
| `map/` | Pure functions that turn the unpacked map (`Drawing` of `card/src/data/map-drawing.ts`) into what is drawn: the model of it (`card/src/map/model.ts`), the outlines of the rooms, their colours, the way of the robot and places on the map (see Live clean above). |
| `i18n/` | The texts, in English and Polish. |
| `styles/` | The styles of the shadow root (`card/src/styles/styles.ts`), and what the view of a wet-dry vacuum has besides, added only with it (`card/src/styles/wet-dry.ts`). |

Data goes one way: `element` checks the configuration and the entity, `shell`
takes the live clean and the history from the hooks and hands them to the open
panel. A hook subscribes once per connection and entity, however often Home
Assistant replaces `hass`, and ends the subscription when the card is removed or
its entity changes, also one that is not confirmed yet.

A registry entry may say with `shown` whether the card has a tab for it now;
without it the tab is always there. The shell shows the tabs that are shown and
the open one, which is never taken away, and logs each change of a tab with
`shown`, once the live data answered or failed. "Photos" is such a tab: shown
when the live data is there with `has_photos_tab`. As an open tab stays, its
empty list names why no photos come (`supported`, `saving`, `capture_off` of
the photos payload, in that order).

The saved photos are not part of the shell's data: the "Photos" panel calls
`usePhotos` itself (through `DashboardData`), a standing subscription of
`roborock_dashboard/subscribe_photos` that lasts only while the panel is mounted,
so its links are fresh at each opening and it renews after a reconnect as the
others do. A link stops working after a day and after a restart. A picture that
fails to load therefore makes the panel subscribe anew (a higher `retries`), at
most once for a list and never from the first list that answers such a retry, so
that a picture broken for good does not loop. That answer forgets what failed in
the list that asked for it, as links signed again within the same second are
the same, so its pictures are tried again. No clock or visibility rule is
needed, unlike for the map, as `PhotoView` answers an old link with 404, which is
not counted as a failed login. Star and delete go through `starPhoto` and
`deletePhoto` of `DashboardData`, which resolve to null or the error code; who
may not delete is said by the live data (`mayDeletePhotos` of `card/src/data/photos.ts`),
which both callers of the viewer hand it as `canDelete`; the
panel does not edit its list and shows what the next push says (a delete closes
the opened photo at once). An opened photo
takes the place of the grid, which stays mounted and hidden under it, so its
pictures stay; the panel puts the scroll position (of the page or of the box that
scrolls) and the focus back itself, as the page is shorter meanwhile.

The layout goes by the width of the card, which the shell measures on its own
wrapper (`useForm`, with a `ResizeObserver`) and turns into one of four forms:
`narrow`, `split`, `medium` and `wide`; a `wide` card of at least 1300 px of
content also has the class `full` (three columns of "Now"). A form is left only a little below the
width it is entered at, and a card without a width (a hidden tab) keeps its
form; without a `ResizeObserver` it stays `narrow`. The form is a class of the
wrapper and the `form` property of the panels. A panel renders the same tree in
every form, so that nothing loses its state when the width changes, and the
stylesheet places it. The history leaves out the part that has no room in one
column, and the one it keeps is keyed, so an opened clean is never mounted (and
read) again for a change of form. Its list keeps the place it is scrolled to
when a newer clean is added above, without relying on the browser's scroll
anchoring.

Home Assistant tells the element where it is (`layout`, `preview`). In a panel
view, not previewed, a `medium` or `wide` card in a window at least 650 px high
(`useTall`) is `fixed` (`useFixed`): the wrapper gets that class, the panels the `fixed`
property. The stylesheet then makes `ha-card` as high as the window below the
header and the paddings of the view, and passes that height down, so that the
columns scroll and not the page; the view of the map fills its column, and the
map in it is sized with container units. Which box scrolls is decided by the
stylesheet alone; a box that may scroll carries its name in `data-scroll-name`,
and `useScrollRegions` (`card/src/ui/region.ts`) makes it a region the keyboard
reaches exactly while its computed `overflow-y` lets it scroll, read after each
render, on a change of size and when boxes inside are added or taken away. The
steps of the running clean stay at their end until the user scrolls away from
them (`useStickToEnd`). "Now" is one tree in every form, laid out in the three zones of `PanelLayout`
(`card/src/ui/panel-layout.tsx`): List (the warnings, "This clean" while cleaning, the Dock,
and "Before that" below three columns), Stage (the map,
or the line that there is none) and Details (the timeline of the running clean, or the next and
the last clean, and "Before that" in three columns). The zones always render, in
this order, so a clean that starts or ends remounts none of the map and the
blocks; the stylesheet places them by the form (one column in the order of the
boards' phone state, the side column, three columns). Which box scrolls in a
fixed view: List (the region "Now"), with the warnings sticky at its top;
what the keyboard reaches in it has a `scroll-margin-top` of their height
(`--warnings-room`; their own tint is opaque, so the list does not show through
them), so that the focus is never hidden under them. What stands above buttons that
stay at the bottom of the view (Clean with the settings of the rooms open, Save of a
schedule) has a `scroll-margin-bottom` of theirs, in any panel and also where the page
scrolls (`--foot-room`, `tellFoot` of `card/src/ui/panel-layout.tsx`). Details's block (the
section "Timeline", or the last clean) does not scroll itself: its head (title
and note, the last clean's headline) stays in place and only the list of steps
(`.steps-list`, `.last-steps`) below it is the region, never one in another. The next clean above it
and "Before that" below it keep their height, which `arrange` counts. In
the side column the map gives way to that list last, down to 16rem and its
10rem; where Details cannot keep them it is `cramped`, scrolls as a whole and
the list does not. The warnings never scroll on their own: they take what they
need, and what scrolls below them keeps 10rem; where that does not fit
(`crowded`) List scrolls as one, the warnings with it. Where 16rem would leave Details less than 10rem in all (a large text in a
low window), the map gives way, down to 55% of the room (`--map-floor`,
`fitMap` and `mapFloor` of `card/src/ui/panel-layout.tsx`, which History uses
too, also in its cramped two columns of a clean without a timeline). What the stylesheet
cannot know (`crowded`, `cramped`, `--details-floor`, `--map-floor`, `--warnings-room`)
`arrange` of `card/src/panels/now/index.tsx` measures in the same pass as the
regions, also when the warnings or other parts change their size alone, in a
fixed view only; the head of the block counts in the floor, and without steps the block needs its own height. What it measures
does not depend on what it sets. It returns `cramped` or `not cramped`, which
`PanelLayout` logs once per change (`now details: %s`); an empty word keeps the
last one said. History stands on the same zones: `HistoryPanel` owns the one
`PanelLayout` (its list in List is never drawn anew while it stays), and the
keyed `Details` of the shown clean, the one caller of `useRecord`, draws Stage
and Details itself through `pair` and `Zone`, in every state of its record,
so that a record that comes changes what is in them, never the wrappers; another
clean draws them anew (its key). In List the box of the list (`.history-scroll`,
below the totals) scrolls on its own beside the clean, in a card too (the zone
capped at the height of the window), and the list keeps its place and shows the
row of the shown clean on that box; Stage holds the map, which
fills it in a fixed view, or a line at its top (the record's notice, or a map
without a frame, `no-frame`); Details holds the heading (`CleanHeadline`), the
facts (tiles and rows, one section) and the timeline (`StepsSection`, the same
block as Now's, its steps a list with its own name). In the side column
Details scrolls as a whole (the region "Clean"). In three columns the
stylesheet follows the board: Details is `display: contents`, its heading and
facts stand under the map in the middle column and its timeline alone in the
third, where only the steps scroll (the region "Timeline"); a wrapper with
`display: contents` has no box and is never a region (`scrollsOnItsOwn` of
`card/src/ui/region.ts`, so `markScrolling` takes the region from the zone
"Clean" when the window grows and hands its focus to the steps). History's
`arrange` (`card/src/panels/history/index.tsx`) runs `fitMap` and, in a fixed
view of three columns with a clean whose record is there, sets `cramped` on
Details where Z − M − H − 2g < 0 (Z the zones' height, M the map's 16rem or the
line without a frame, H the heading and the facts as high as they are now, g
the 12px between the rows of the middle column); cramped, Details has its box
again in the third column and scrolls as a whole. The bound is one way: H
cramped (the third column, 340px, or under the map in two columns) is at least
H not cramped, as the boards measured (383–453 against 242–304), so it never
flips at the edge; it returns `cramped` or `not cramped` for the log
(`history details: %s`), nothing while the record loads. A clean without a past
timeline takes two columns (the stylesheet: a ready clean without
`.past-steps`). While no
clean is shown and none is listed, the totals (when there are any) and the
list's notice stand alone, without zones. The steps of the running clean
stay at their end until the user scrolls away from them (`useStickToEnd` on the list, only
while it cleans; a scroll at rest does not count). Whether the user left them
at the end is shared by the list and Details (a `StickMemory` of `NowPanel`),
so that the last scroll of either counts when the width makes the other scroll;
a scroll event of a box the stylesheet does not let scroll (the browser moving
it to its top) does not count, one of a box whose content came to fit does.
Away from the end, a box that the stylesheet starts to let scroll (where the
browser gives back its old position, maybe its end) is put at its top, once, as
it starts; the scroll that causes does not count, and a box that scrolls
already is never moved by a change of its size. The memory outlives the zones,
which go while the live data loads or fails, so `forClean` starts it at the end
for a clean with another `begin`; the clean that ends is forgotten, one that
starts is kept. "Before that" is rendered in one place at a time, keyed by it;
a focus in it goes with it (`useEarlierFocus`, logged as `Earlier moved`), and a focus on a clean that leaves it, as it became the last clean, goes to "Before that" itself or, where that went too, to the Details of that clean, found by the `data-record` of the last clean. In three columns a cramped Details follows the end of the steps, not its own: "Before that" below them stays where the user scrolls to it (the `block` of `useStickToEnd`). A timeline without steps (its notice) is no list (`.steps-empty`, no name): it does not scroll and needs no floor.
"Photos" scrolls in its own box below the tabs (the region
"Photos").

The card renews its subscriptions itself (`resubscribe: false`): the
connection of Home Assistant would renew them, but drops one that is rejected,
as happens while Home Assistant starts, without telling the card. Without that
renewal, a lost connection rejects a subscription still on its way with the
lost-connection result, and a confirmed one gets nothing. A hook asks again,
without timers:

- each time the connection fires `ready` (it is back): for a subscription,
  whether it has answered or not, and for a record whose read failed (a read on
  its way is rejected by the lost connection);
- when a request failed and a part of the integration comes up in `hass`: the
  component in `hass.config.components`, or the vacuum entity or one of the
  integration's entities on its device leaving `unavailable`. Each such sign
  gives one more try, also one that arrived while the request was on its way.

Data, or the error, stays until the new answer. If a larger history limit is
rejected, the shorter list stays and the result carries the code as
`moreError`; the history panel then offers to try again, which asks for the same
limit anew (`retryMore`, also at the largest limit, where asking for more is not
possible). A working subscription is only renewed after `ready`; across a
reload of the integration the server moves it to the new manager
([docs/websocket.md](docs/websocket.md#reloads)).

A stored record can change, so `useRecord` reads the open one again with every
history push that lists it, also the one that the arrival of its timeline
sends. Such a read sends `fetch: false`, so the integration answers it from its
history alone. Only what the user caused may ask the robot: the first read of an
opened record. The newest clean that the history shows by itself in columns was
not opened, nor was the last clean whose steps "Now" shows while the vacuum
rests: both are read with `ask` false, so each of their reads, also every
repetition, sends `fetch: false`. "Now" asks for that record only once the
history has a last clean, and shows the clean without steps while it loads and
if it fails; what is under it waits for the answer (`StepsWait`), and steps that come later wait
until "Now" is off the screen (see FRONTEND.md, States). For a record whose record or timeline the
history lacks it is answered only after what is missing was read, with all pages
of the timeline; the card has no timeout of its own and keeps loading unless a
read for a push shows the record first. A failed first read is repeated with leave to ask only
while the integration has answered none of them (`connection_lost`,
`unknown_command`) and no read for a push shows the record; after any other code,
such as `unavailable`, the repetitions send `fetch: false`. A record that a push
does not list is never read because of it. What is shown
stays while the read is on its way and if it fails; it is not repeated before
the next such push. A failed attempt at a timeline sends no push, so a view can
stay `pending`; the card neither repeats the read nor uses a timer.

Rules of the card:

- A panel is an entry in the registry (id, title, component and, for a tab that
  is not always there, `shown`). A new panel is a new folder and a new entry,
  without changes to the other panels.
- Panels do not call `hass`; they get their data from `data/` through the shell.
- Panels do not import each other; what they share goes into `ui/` or `format/`.
- The card's own re-reads (after a history push, or a repeat of a read that the
  integration answered) send `fetch: false`; only opening a record, or a tap on the button
  under the line of its map (one request per tap), may let the integration ask the robot, also when that read is repeated because the
  integration never answered it. A record the card shows without the user having
  opened it is read with `fetch: false` only.
- Texts live only in `i18n/`; the states of the vacuum are worded by Home
  Assistant.
- The card renders in a shadow root, and its colours and fonts come from the
  variables of the theme.
- One content width: the stylesheet gives the header, the tabs and every child
  of `.panel` (but a `<dialog>`) at most 100rem, centred, in one rule, so that a
  new panel gets it without code of its own; `card/e2e/width.spec.ts` walks the
  tabs by their buttons and checks their edges against the header. `.panel` is
  an inline-size container (`panel`) for every tab.
- One section: every group of content of a panel is `Section` of
  `card/src/ui/section.tsx` (`<section class="section">` with an optional
  `.section-title`, an optional `icon` before it, a `note` and an `action`
  (whose `ref` returns the focus to it) at its right (all in `.section-head`),
  and `warning` for the warnings: a block without a head, a named group), styled
  once in `card/src/styles/styles.ts`: a filled surface (`--rr-section`, tiles
  `--rr-tile`, both mixed from the card's colour on the host) without a border.
  It has no name of its own unless it scrolls on
  its own (`data-scroll-name` with `useScrollRegions`), so it adds no landmark. `card/e2e/look.spec.ts`
  walks the tabs and checks that every section and small title is the shared
  one, with one fill, no border, no frame inside a frame and no divider along a
  frame, and the contrast of the header, the tabs, the sections and the warnings.
- "Now" has one tree in every form, in the three zones of `PanelLayout`:
  `.zone-list` (the warnings `.now-warnings`, nothing without one, then "This
  clean" `.this-clean` while cleaning, the Dock `.station`, "Before that" `.previous-cleans`
  while it is in List), `.zone-stage`
  (the map frame, or the line `.no-map`) and `.zone-details` (the timeline
  `.steps`, or the next clean `.next-clean` and the last clean `.last-clean`, and "Before that" in three columns).
  The zones are in this order, which is the order of reading and of the Tab key;
  the blocks carry `part-<name>` for the phone, where the zones have no box and
  the stylesheet orders the blocks as the boards' phone state does. The map
  frame keeps its place in the tree, so its zoom and pins stay when the warnings
  or the other blocks come and go. The blocks only show `facts`, the live clean
  and the records; they have no buttons but "Details", the link to
  History in "Before that", that to Schedule in the next clean and the row Maintenance.
- History has the same three zones (`.zones-history`): `.zone-list` (the
  totals `.totals` and the box `.history-scroll` with the list `.history`, which
  is what scrolls of this zone, under the totals; or on a phone with a clean
  open the way back `button.back` alone),
  `.zone-stage` (`.past-map`, or the record's notice while it loads or failed)
  and `.zone-details` (the facts `.clean-facts` and the timeline
  `.past-steps`). The wrappers are there without a clean too, on the phone's
  list as well.
- The obstacle pins are drawn over the map by "Now" through the `overlay` of
  `MapPicture`, which gives an `OverlayPlace` (the sizes, the zoom and what is
  seen) only while the loaded picture is the one it measured; the pins also need
  the size the integration placed them for, and the card editor shows none. They
  are buttons in a layer of their own (`.map-over`) that a zoom moves, kept at a
  constant size. On a zoomed or moved map only the pins whose head is in what is seen are
  in the tab order; on the whole map in the middle, which cuts nothing off, all are. "Now"
  keeps the pin with the focus above the switch between a
  clean and the last one, so that when the pins come back after their layer
  went in a redraw (another map, a picture of another size) the focus goes to
  the pin of the same obstacle if it is in the tab order, or near the map, if
  nothing else took it meanwhile; so does the focus when the view closes. It is forgotten when `MapPicture` reports with `onHidden` that the
  picture it showed left the page (the card out of view, a hidden tab, a held
  picture), and when the user presses a pointer or focuses anything while the
  pin is gone (listeners on the document, removed with it). The
  view of one is a native modal `<dialog>` outside the map,
  so the map's gestures never see its events. It follows whether a view is
  wanted; a showing that was closed (Escape, a button, a click beside it, or no
  longer wanted) stays closed until its `close` event tells "Now", also through
  a redraw before that event, while a newer showing opened meanwhile is shown,
  and the event then forgets only the showing it closed. One the browser shows
  otherwise than modal is shown again as modal. It asks for a photo
  (`obstaclePhoto` of `DashboardData`) only when the user opens or steps to an
  obstacle, once, and drops an answer that comes for another showing. A press on
  a pin drags the map only once it moves (`card/src/ui/zoom-gestures.ts`).
- The configuration is `type` and `entity`. Unknown keys are ignored, so later
  versions can add some without breaking dashboards.
- The map is the picture of core's image entity that the live payload names
  (`map_entity`); "Now" shows it. The record payload carries it too, but
  History never shows it: the image entity always draws
  the current map, not the one of the clean. The map of a past clean is not that
  picture: the integration keeps and serves it itself ([Maps of past
  cleans](#maps-of-past-cleans)), and History shows it
  (`card/src/panels/history/past-map.tsx`, in Stage of the open clean,
  through the same `MapPicture`). `usePastMap` (`card/src/data/hooks.ts`) turns
  the record's `past_map` into what is shown: `ready` (the kept picture, whose
  signed link the integration keeps stable, with its pins), `loading`, or a
  fallback with a reason; and into `asking` and `load`, the tap on the button under
  that line. Only with `ask` (the user opened the clean), and only if the record as
  it was first seen said `pending`, it calls `record_map` (`requestRecordMap`) on its
  own, once for each connection, vacuum and record for as long as the view lives
  (what it knows is kept by record): not again after a refusal or an answer without
  a map, not when a later read turns to `pending`, and never for a clean shown by
  itself or for a record that came from a read for a push (`Details` lets only the
  read that opening caused count: `useRecord` marks the other with `viaPush`), so on
  its own the card asks the robot for a map at most once per opening. `load` sends
  one more on each tap, but none while a request of this view for the record is on
  its way. Another opening is another view (`Details` is keyed by the clean and
  whether the user opened it), which starts the hook afresh: it may send one more
  `record_map`, also while an earlier one runs, for which the integration has it
  wait. A status it does not know
  counts as no map. A record read again that holds the map wins over what
  `record_map` answered. An answer that there is no map ends when a later read of
  the record says `pending` ("not loaded yet" again); a busy, refused or `pending`
  answer stays until the next tap. A kept picture that did not load is in
  `failedPictures` and `card/src/panels/history/past-map.tsx` shows the line for it; the integration gives the
  same signed link for hours, so a tap's answer with a map takes its link out of
  `failedPictures`, and the picture is asked for once more. While the record's link
  is failed and the answer's is another one that is not, the answer is shown. In a
  fallback the card shows only the line that says why (`NoMapLine`), with no frame
  and, where a tap can help, the pill under it (`AskPill`, `card/src/ui/ask-pill.tsx`,
  shared with the photos of a patrol), never another map. It logs the fallback reason on
  change. The pins (`useObstacleView`, which `PastMap` calls above the map so
  that an open view survives a redraw) carry a `photo_url` (our saved photo, else null) and
  a `photo_uid` (our photo uid, never the robot's; the integration never logs
  it; set whenever one is stored, saved or not, null only when none is stored),
  and `id` null, so `PinViewer` shows the saved photo (found by the uid in
  the photos list, also one saved after the record was read) or "No photo" and
  never calls `obstaclePhoto`. The map has memories of its own in
  `CardMemory`,
  apart from those of "Now": `pastMapShape` and `pastMapZoom`, both
  `volatile` (`card/src/ui/map-shape-store.ts`, `card/src/ui/zoom-store.ts`: kept in memory only, `localStorage`
  is neither read nor written, as there is a map for each clean), so a clean
  opened again in the same session returns as it was zoomed, and a reload
  forgets it. A kept map is
  keyed `past:<vacuum entity id>:<record id>` and is given the panel's `fixed`,
  as the map of "Now": in a fixed view it fills Stage, stays in view while the
  clean scrolls in Details and the wheel over it zooms; elsewhere the wheel
  scrolls the page and Ctrl with the wheel zooms. `usePastMapShown` lives in
  `PastMap`, which marks a map without a frame `no-frame` for the stylesheet
  and `sceneLine` (`card/src/panels/history/past-map.tsx`,
  `card/src/styles/styles.ts`). Panels get core's picture as `mapPicture(entityId)` in `DashboardData`,
  made by the shell from `hass` (`mapPicture` in `card/src/data/hass.ts`): its
  url carries the entity's state, so a new image under the same token shows, and
  it is not asked for while `hass.connected` is false and, after the connection
  was lost, until `hass.states` holds a new object for the entity (`connected`
  turns true before the states are refreshed, so the old object may hold an old
  token). The shell keeps those states while disconnected and when it hears
  `ready`, so the card is safe whichever of that and a connected render comes
  first. Home Assistant pushes `hass` to the shown view only, and none while
  nothing changes. A card back on its view therefore asks with the `hass` it held
  only if that is no older than `TOKEN_SAFE_MS` (4 minutes; the token rotates
  every 5 and the one before still works), else it waits for a new one. As a
  connection lost meanwhile would go unnoticed, the element module counts the
  `disconnected` events of each connection, with one listener for all cards (one
  per card would keep a discarded card alive); a card that sees a new count when
  it is back keeps the states as above. What outlives the shell (`CardMemory`:
  those states, the URLs that failed to load, the shape of the map, the zoom of
  each map by its entity id) is held by the element. While the picture comes
  back by itself (not connected, waiting for a new state) `mapPicture` says
  `held` and an empty frame keeps its room. The shell logs why there is no
  picture, once for each change of the reason (`mapSkipReason`). Core's image
  view answers a request for an entity it does not have (a restart, a reload)
  with 401, which counts as a failed login; waiting for a new state of the
  entity guards against that. A token it no longer knows only gets 403, which is
  not counted but would leave the picture out; `TOKEN_SAFE_MS` guards against
  that. `MapPicture` puts the `<img>` in the page only while the card is
  attached, in view and the tab is shown (`useVisible`), always with the URL of
  the latest state. It has no timers, no `fetch` and no retry of a failed image
  until the URL changes; only the open panel is mounted. The picture may be
  transparent around the map, so when it loads `mapShape` reads the pixels of
  that same image on a canvas and the view shows the opaque area with a small
  margin; a picture that cannot be read or has no such margins is shown whole,
  with a logged reason. `MapPicture` gives the sizes to the stylesheet as custom
  properties only. The proportions of that area are also kept in the browser, by the
  entity id of the map (`card/src/ui/map-shape-store.ts`, written as a picture loads and
  only when they changed), so that the frame has them from the first draw and nothing
  below the map moves as the picture comes (`proportionsOf`): those of the loaded picture
  of this map go first, then the stored ones, then those of the map shown before it, then
  4:3. The stored ones size the frame only: what needs the loaded picture (the
  layers over it, a tap, `usePictureOfGrid`) asks `ShapeMemory.current`. The view (`.map-view`, which clips a zoomed map; the whole
  one is clipped by `.map-clip` around the image, so that pins at its edges are
  not cut off) is as wide as its frame,
  as high as the map's proportions allow under `--map-max-height` and, where the
  card is `fixed`, as high as its column, but never lower than its buttons need;
  the largest box with the map's proportions that holds in the view (the fit
  box, sized with container units; in a browser without them the view is only
  as large as the map, or higher for the buttons, and the map's padding keeps
  its proportions) is not the map: the whole map (`.map-zoom`, and the
  placeholder) is drawn at `INSET` (0.8, `card/src/ui/zoom.ts`) of that box, in
  the middle of it, a margin of a tenth of the box on every side. A zoom is a
  CSS transform of that layer around the image, so it keeps the element and its
  URL and requests nothing; its buttons lie on the layer `.map-whole`, which
  keeps the full fit box (the container-unit formula without `INSET`, at least
  as large as the buttons; in a browser without container units the whole
  view), outside the zoomed layer, so they stay in the lower right corner of
  that box when the map is zoomed; the layer lets clicks through, only the
  buttons take them. The zoom (`card/src/ui/zoom.ts`) counts in fractions of
  the whole map, and scale 1 is the whole map as drawn:
  `useSize` (`card/src/ui/room.ts`) follows the size of the view with a
  `ResizeObserver`, and `roomOf` says how many times as wide or as high as the
  map it is, the margin included (so at least `1 / INSET` in both axes with a
  size; `NO_ROOM`, 1, while the view has no measured size, that is before the
  first measure and where there is no observer: nothing is drawn over the map
  then, but the stylesheet's margin applies all the same, so the room and the
  CSS disagree until it is measured).
  `MAX_SCALE` is `5 / INSET` (6.25), so the largest magnification on screen is
  5 times the fit box, as before the margin; `MIN_SCALE` is 0.5. The kept zoom is a fraction of the
  smaller map: an old one looks 20% smaller, and nothing is migrated. The kept
  zoom is clamped by the room only for what is shown (the store bounds only the
  scale it reads), and every change starts from what is shown: on each axis the
  map moves until half of it, or of the view where that is smaller, is left in
  view (`clamp`), whatever the scale, downwards only as far as the top of the buttons (`lift` of the
  room). `isWhole` says whether the map is whole in
  the middle: only then has the view no `zoomed` class (which cuts the map off and
  takes the touches from the browser), no keyboard group, one finger scrolls the
  page, and the focus is handed to the button. A mouse drags the map also then,
  once the press strayed. `step` is a press of plus or minus, which stops at the
  whole map in the middle, and `settle` what the lifted fingers leave: a pinch
  back to about the whole size is the whole map, a mere move of it stays, but for one of less than
  24 px on the screen (`NEAR_MIDDLE`), also by the mouse. A pin is `1 / INSET` times as wide as a twentieth of the map as
  drawn (`pinWidth` of `card/src/ui/obstacles.tsx` works from the fit box). A new size of
  the view thus changes only what is shown and writes nothing. `useZoomGestures` listens on
  the view itself, with `addEventListener` as the wheel and touch listeners must
  not be passive, and follows the element, which is a new one after a picture
  that failed. It takes the wheel without Ctrl only where the card is `fixed`,
  as the page then does not scroll, and never one turned sideways; on the way out it stops at the whole
  map until it rested (`WHEEL_REST`). A double
  click shows the whole map unless its last press dragged. The mouse and a pen
  come as pointer events, fingers as touch events (a pen sends both, so a touch
  ends its pointer drag). It takes two fingers, and one on a map that is not whole in the middle, and
  stops those events there, so that nothing above the card takes them for a
  swipe; `touch-action` of the view says the same to the browser. A pinch moves
  the point of the map the fingers held to where they are now in one step
  (`pinch`), clamped once, so that a zoom that reaches an edge keeps the
  movement. The frame of the map is keyed by its entity id: another map is a new
  frame, so a gesture of the last one is cut off and stored under that map and
  never moves the new one, while a new picture of the same map keeps the
  elements. The zoom is
  also kept in the browser's
  `localStorage`, under the entity id of the map (`card/src/ui/zoom-store.ts`);
  the whole map in the middle removes the item. A drag or a pinch is stored once, as it ends or
  is cut off, as its last move left it (not clamped again to a view that changed
  its size since), every other change at once. What changes nothing writes nothing, so
  that it does not undo what a second card or tab of the map stored. The storage
  is read once for each map, and where it fails the zoom stays in memory. The switches of the map's
  layers are kept the same way, by vacuum (`card/src/data/map-view.ts`; these and the proportions through
  `card/src/data/browser-store.ts`); When cleaned is kept in memory only, so it is off at each load.
- The card's tests build on the payload examples in `tests/fixtures/websocket/`,
  which the integration's tests compare with what it sends.
  `tests/fixtures/websocket/commands.json` holds the requests the card sends and
  the refusal codes the card handles: `card/src/data/contract.test.tsx` (and, for
  the longest history, `card/src/card/shell.test.tsx`) checks that the card
  sends exactly those requests and that the payload examples fit
  `card/src/data/types.ts`, and `tests/integration/test_websocket_contract.py`
  sends them through Home Assistant's websocket.
- A value the robot did not report shows as a dash, never as 0, and an unknown
  type or code never breaks the card. The summary of the current clean leaves
  out area and duration while it has neither, as at the start of a clean.

`card/demo/` is a page for looking at the card without Home Assistant
([CONTRIBUTING.md](CONTRIBUTING.md#card-demo)): `card/demo/index.html` with the
switches (one of them shows the card as a panel view does),
`card/demo/main.ts`, which mounts the real element, and
`card/demo/fake-hass.ts`, its stand-in for `hass`. Its recorded states serve
the scenario snapshots of `card/demo/scenarios/` through `card/demo/scenarios.ts`,
which builds the registries, moves the times and finds the answer to each
request; the others are made from the payload examples. The states of a wet-dry vacuum are all
recorded: `card/demo/wet-dry.ts` moves their times and is their stand-in for `hass`, also for the history and the statistics
(whose days stay as recorded). `card/demo/map.html` with
`card/demo/map.tsx` draws the made-up house with the components of the drawn map, by
`state`, `theme` and `width` in its address; the boards `now-map-*` of that map are made of it.
`card/vite.demo.config.ts` serves it. It is not part of the bundle or of the
coverage, but `npm run verify` type-checks and lints it and runs
`card/demo/scenarios.test.ts` and `card/demo/wet-dry.test.ts`.

`card/e2e/` holds the browser tests of the card
([CONTRIBUTING.md](CONTRIBUTING.md#browser-tests)): the specs, what they share
(`card/e2e/card.ts`) and the widths of Home Assistant's view layouts
(`card/e2e/widths.ts`). `card/playwright.config.ts` starts the demo for them and
sets the desktop and phone projects, `card/playwright.webkit.config.ts` the phone
on WebKit; the spec of the bundle loads the built file
on a page of its own. They add nothing to the coverage, but `npm run verify`
type-checks and lints them.

## Scripts

| Script | What it does |
| --- | --- |
| `scripts/wsl_test.sh` | Python tests with coverage in WSL, from a fresh copy on the Linux disk, the whole suite in several processes. |
| `scripts/wsl_precommit.sh` | Runs the hooks of `.pre-commit-config.yaml` on all files in WSL. |
| `scripts/wsl_card.sh` | Lints, tests and builds the card in WSL, using `scripts/card_common.sh`. |
| `scripts/wsl_demo.sh` | Serves the card demo in WSL, from a copy of its own. |
| `scripts/wsl_e2e.sh` | Runs the browser tests of the card in WSL, in the Playwright container, from a copy of its own. |
| `scripts/wsl_mockup_guard.sh` | Renders the boards of `docs/design/card/` and the demo in the matching state side by side in WSL, in the Playwright container, using `scripts/mockup_guard.mjs`. |
| `scripts/bump_version.py` | Bumps the version and rolls the changelog. |
| `scripts/check_versions.py` | Checks that manifest, changelog and tag agree. |
| `scripts/check_changelog.py` | The pull request check for a changelog entry. |
| `scripts/check_e2e.py` | The pull request check that a change of the card updates its browser tests. |
| `scripts/check_coverage.py` | Checks the Python coverage report against the minimums of `pyproject.toml`, lines and branches apart. |
| `scripts/install_requirements.py` | Installs `requirements_test.txt` in the CI and release workflows, with Home Assistant's constraints fetched through GitHub's API. |
| `scripts/ha_beta_requirements.py` | Writes the test requirements for the newest Home Assistant, betas included, for the workflow that tests on it. |
| `scripts/version_changed.py` | Tells the release workflow whether the version was bumped. |
| `scripts/changelog_section.py` | Extracts the changelog section of a release. |
| `scripts/check_release_zip.py` | Checks the zip of a release (every file, the version, the card and its licences), in the release workflow and for every pull request. |
| `scripts/release_notes.py` | Composes the release body. |
| `scripts/make_icon.py` | Generates the placeholder brand images. |

## Tests

The tests are grouped by area. `tests/integration/` runs against a real Home
Assistant test instance with a faked core coordinator (`tests/live_helpers.py`);
the tests of the parsers in `tests/parsing/` need no instance.
`tests/sim/` runs core's real Roborock integration on python-roborock's vacuum
simulator (`roborock.testing`): `tests/sim/vacuum.py` extends
`V1VacuumSimulator` with the commands core and we send (an unknown one gets an
RPC error and is reported), `tests/sim/commands.py` lists the commands it may
receive (the read-only ones and the allowed writes: core's on a user's tap,
and ours, taken from the allowlist of `control.py`; `get_status` is also ours),
and `tests/sim/core.py` replaces only `create_v1_channel` and
`create_web_api_wrapper` of `roborock.devices.device_manager`, sets core's
entry up unchanged and ours on top. For wet-dry vacuums, with a robot beside them or without,
`setup_simulated_wet_dry` there replaces `create_mqtt_channel` too: `tests/sim/wet_dry.py` extends the library's
`DyadSimulator` (`SimulatedWetDry`, which records every query, every command and all else that is published to it,
and does what a command asks or not, by its `answers` and `refuse`) and plays the
messages of a clean, a self-clean and a drying in the order of the real one (`WetDryScript`);
`tests/integration/test_simulated_wet_dry.py` and `tests/integration/test_websocket_wet_dry.py` use it.
`tests/sim/house.py` is the made-up house:
seven rooms, the dock, the obstacles (most with a photo, placed for the cases
of the card's pins: three close together, one at the top edge, one at the
right edge, one that moves) and the map file of a moment of a clean;
`tests/sim/photos.py` draws the photos the robot answers `get_photo` and
`get_patrol_photo` with.
`tests/sim/script.py` runs a clean step by step in the order a robot reports
it (timeline events, status and map); each step moves the clock, updates
core's coordinator and waits for the integration's reads, and the end of the
clean adds its record, its timeline and its map to what the vacuum keeps and
answers (it starts with no past cleans). `CleanSteps` there holds the steps
of a clean without a clock of its own, so that `tests/sim/history.py`
(`build_history`) writes the past of a home with the same steps straight into
the vacuum before it is set up: the given number of days (the test builds
`DAYS`) of room cleans, full, zone and
error cleans and one with obstacles, each with its record, timeline and map, of
which the robot lists the newest 22 (`ROBOT_KEEPS`, made up); a module
overrides the `simulated_vacuum` fixture for it. `tests/sim/websocket.py` reads
websocket subscriptions within a wall-clock limit. The `simulated` fixture
(`tests/integration/conftest.py`) sets ours up with `simulated_options`,
checks that each test has a configuration folder of its own (the files of saved photos
and kept maps live there, their index in the test's own storage, so a folder
shared by the tests would hold files without an index), freezes the clock,
turns off core's polling
timer and the websocket heartbeat, gives each test a wall-clock limit
(`pytest-timeout`) and fails a test whose robot received a command outside the
list, an unknown one or one it could not read.
`tests/sim/scenarios.py` plays the scenarios of the card demo on that robot
(past cleans, a clean under way, a recharge, obstacle photos, schedules, a robot without a
map), and `tests/sim/snapshot.py` records after each frame what the card reads:
the entity states, the first message of each subscription, the answers of the
commands and the pictures, with every access token and signed link replaced by a
file name. `tests/integration/test_scenario_snapshots.py` compares that with
`card/demo/scenarios/` (`scripts/wsl_snapshots.sh` rewrites it), also the scenarios of a wet-dry vacuum
(`tests/sim/wet_dry_scenarios.py`), whose frames are what `subscribe_wet_dry` sends, with the answers of `wet_dry_history` and `wet_dry_statistics` at the first, and
`tests/repo/test_scenario_policy.py` keeps those folders small and made up.
`tests/integration/test_core_compat.py` warns when core changes the internals
the integration relies on. `tests/repo/` guards the scripts, workflows,
documentation, fixtures and the old project name. Shared fixtures, helpers and
data stay directly in `tests/`. `tests/fixtures/websocket/` holds example
payloads of the websocket commands, compared as JSON with what the integration
sends (`tests/json_helpers.py`), and the requests of the card
(`tests/fixtures/websocket/commands.json`); `scripts/card_common.sh` copies them
for the card. A development Home Assistant is described in
[dev/README.md](dev/README.md).
