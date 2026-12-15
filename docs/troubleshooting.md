# Troubleshooting

## Debug logging

On the integration's page (Settings > Devices & services > Roborock Dashboard)
choose "Enable debug logging", reproduce the problem, then disable it again to
download the log. Or add this to `configuration.yaml` and restart:

```yaml
logger:
  logs:
    custom_components.roborock_dashboard: debug
```

Debug logging of the `roborock` library (for example the one turned on for the
core Roborock integration) writes the robot's photo ids and the keys of the
photo requests into the log. Treat such a log as private: do not attach it to an
issue.

## Download diagnostics

On the integration's page (Settings > Devices & services > Roborock Dashboard)
open the three dots menu and choose "Download diagnostics". The file is a
snapshot of what the integration knows now, also while it waits for the core
Roborock integration:

- the integration's version and state, and the options as they are used;
- how many core Roborock entries there are and their states;
- for each vacuum, named by the first six characters of a hash of its id and by
  the last four characters of its id (`...ABCD`, as in the log): its model, which
  features it has (live timeline, past timelines, dust count, photos, maps of
  past cleans), whether a clean runs and how many live timeline events there
  are, whether the clean history could be read and is complete, how many cleans
  it holds and how many the robot lists, whether obstacle photos are on,
  supported and readable and how many are saved and in favorites, whether the
  maps of past cleans are kept and how many, and which request or job is under
  way. It also shows the robot's state (`state`), whether core's last update
  succeeded (`core_update_success`) and, for photos, whether the robot takes
  none (`capture_off`, with `capture_source`, `status` or `question`, and the
  raw `camera_status` of core's status, whose bit 10 is the obstacle photo
  setting; `capture_source: status` with `camera_status: null` means the status
  lost the field, so the last status value is kept until the question to the
  robot answers), whether the photo and map requests of this vacuum are
  paused because the robot did not answer (`pause_level`, the step from 0 to 3,
  and `pause_seconds_left`, both empty without a pause), whether the map
  requests of this vacuum are stopped for this run (`maps_stopped`), and whether
  a saved photo still has its file (`has_saved`).

A store that could not be read is shown as not readable. The photos and the maps
then show no count; the clean history keeps its count, which is the cleans read
since the start. The number of cleans the robot lists (`listed`) is empty
(`null`) when reading the list fails, and 0 when the robot lists none or core has
no list.

It holds no device ids, serial numbers, device or room names, entity ids, record
ids or times of cleans, photo ids, links, photos or maps, so it is safe to attach
to an issue. Home Assistant adds its own part to the file: its version, system
information such as the time zone, the list of your custom integrations, the
manifest of this integration, its setup times and its repair issues. Nothing in
it is about your devices or account; it does show your time zone and your custom
integrations. The name of the file holds the id of the integration's
entry in Home Assistant, which is no device id.

## Log messages to look for

Vacuums are named by the last four characters of their id (`...ABCD`).

| Message | Meaning |
| --- | --- |
| `No loaded core Roborock entry (1 found); setup will be retried` | The core Roborock integration is not loaded (yet). |
| `Core Roborock integration missing; creating the repair issue` | No core Roborock entry exists, or all are disabled, so the [repair](#common-checks) is shown. Logged once, not on every retry. |
| `Core Roborock entry loaded; deleting the repair issue` | A core Roborock entry is loaded, so the repair is removed. Not logged when Home Assistant had restored the issue as inactive after a restart. |
| `Repair check after a core entry change failed: <error type>` | Checking the repair after a core Roborock entry was removed or changed failed; nothing else is affected. |
| `Attached V1 coordinator ...ABCD of core entry <id>` | The integration picked up a vacuum. |
| `Core entry <id> announced a <type> coordinator; not V1, ignored` | A device of core that does not use the V1 protocol; it gets no entities. |
| `Core entry <id> is not loaded (<state>); waiting for its coordinators` | One core entry is not loaded; its vacuums appear once it is. |
| `Coordinator ...ABCD announced while unloading; skipping` | Core announced a vacuum while this integration was being unloaded; the next setup picks it up. |
| `Core device of ...ABCD not registered yet; waiting` | The entities are added once core has created the device. |
| `Vacuum ...ABCD reports a count of dust emptyings: <True or False>` | Logged once when the integration attaches to a vacuum: whether the dust value of its [records](websocket.md#roborock_dashboardrecord) is a number of emptyings (`True`) or only says whether the bin was emptied. |
| `Vacuum ...ABCD reports history timelines: <True or False>` | Logged once when the integration attaches to a vacuum: whether the timelines of past cleans can be read (see [Robot support](entities.md#robot-support)). Without it, none is asked. |
| `Clean of ...ABCD seen from the state: <state>` | A clean [started](entities.md#when-a-clean-starts) from the state the robot sent, before the core integration reported it. |
| `Clean of ...ABCD confirmed by core` | The core integration now reports that clean too. |
| `Clean of ...ABCD seen from the state dropped unconfirmed: <state>` | It ended before the core integration reported it: the robot left the cleaning states, or stayed paused or in error too long. |
| `State of ...ABCD still reads <state> after the clean; no new clean from it` | The core integration ended a clean while the state still read cleaning; a new clean is seen from the state only after another state. |
| `Timeline of ...ABCD is still the one from before this clean; ignored` | Right after a clean was seen from the state, the robot still answered with the previous timeline (after a restart: one whose task is finished). Logged once per clean. |
| `Vacuum ...ABCD unavailable: entities unavailable, live reads paused` | Core's updates of the vacuum fail (core itself logs an error, `Error fetching ... data`, once): the entities show `unavailable` and nothing is read from the robot. Logged once when it happens, or at startup if the vacuum is unavailable then. After a failure that overlapped a device push, this line and the `unavailable` state wait for the next update (as core's own entities do), while live reads already stop. |
| `Vacuum ...ABCD available again: entities available, live reads resumed` | Core's updates succeed again (core logs `Fetching ... data recovered` at info level): the entities show their last values and reading goes on. Logged once. |
| `Live timeline read of ...ABCD abandoned: vacuum unavailable` | A live read was in flight when the vacuum went unavailable. Nothing of it is used; its steps come with the first read after the vacuum is back. With ` (the closing read stays due)` it was the read at the end of a clean, which is made again then. |
| `Clean finished of ...ABCD: record <id> held until the vacuum is available` | A record arrived just as the vacuum went unavailable; "Clean finished" fires it when the vacuum is back. It is lost if Home Assistant restarts or the integration is reloaded (for example after changing the options) before. |
| `Clean finished of ...ABCD: held record <id> not fired: <error type>` | Firing a held record failed; the other held records are still fired. |
| `Live timeline of ...ABCD: 12 events, 3 new` | A successful read of the live timeline. |
| `Room names of ...ABCD: 5` | Room names were read from the current map (logged when the map changes). |
| `Room names of ...ABCD unavailable: <error type>` | Room names could not be read from core's home trait; the old names are kept. |
| `Map entity of ...ABCD: found` or `Map entity of ...ABCD: <reason>` | The image entity of core's current map was found, or why it was not (logged when the result changes; the card then shows no map). Reasons: `no map` (core reports no current map), `unknown map` (core holds no name for that map), `no duid slug` (the core coordinator has no usable device slug), `not registered` (core has no image entity of that name: a map renamed, or a second map of the same name, as core names the entity by the map's name), `disabled` (the entity is disabled in the entity registry; enable it in Settings), `not loaded` (the entity is registered but core has not loaded it) and `other map` (the entity of that name belongs to another map, for example after maps swapped names, so it is not used). A change in the registry, such as an enabled entity or a renamed map, shows after the next update from core. |
| `Map entity of ...ABCD unavailable: <error type>` | The map entity could not be worked out; there is no map entity (the card shows no map, never the picture of another map) and the status update goes on. |
| `Obstacles of ...ABCD: <n>, <m> with a photo, left out: <a> ignored, <b> near the dock (within <radius>), <c> outside the picture, <d> duplicate` | The obstacles sent for the [map](card.md#obstacles-on-the-map), and why others were left out. The radius is 300 or, with a dock other than the plain charging one, 600 of the robot's map units. Logged when the line changes. |
| `Obstacles of ...ABCD: none, no map entity` (or `none, no map data`, `none, rotated map`) | No obstacles can be placed: there is no map entity (see above), core holds no map or picture of it, or the map is rotated. Logged when it changes. |
| `Obstacles of ...ABCD: unavailable: <error type>` | The obstacles could not be read from core's map; those of the same map read before are kept. |
| `Live timeline refresh of ...ABCD failed: <error type>` | A request failed; the old state is kept. |
| `Status update of ...ABCD ignored: <error type>` | A status update from core could not be processed. |
| `Record fetch of ...ABCD after the timeline read skipped: <error type>` | Asking for a record right after a timeline read failed; the next update asks again. |
| `Live timeline paging stopped at 20 pages` | A very long timeline was cut off in one read. |
| `Timeline of the clean begun at <time> incomplete: <reason>` | The steps of a past clean (read only from a robot that reports the "clean timeline" or the history timeline feature) could not be read to their end, so none of them are used: `a page asking to clear`, `a page of another clean`, `a page out of step`, `a page with another count of steps`, `an empty page with more to come`, `no page after one with more to come` or `no end within 20 pages`. |
| `History gate of ...ABCD opened by task end` | A read after a clean showed the end of the task: records may be asked without waiting for the dock to finish. |
| `History gate of ...ABCD still closed: <reason>` | A read after a clean did not show that: `no task end`, `task end from before this clean` (it was already there when the clean started) or `cleaning resumed after the task end`. Records wait for a later read or for the end of the `dock tail`. Logged when the reason changes. |
| `History of ...ABCD loaded: 20 records (store <file name>)` | The [clean history](entities.md#clean-history) was read at startup. |
| `History of ...ABCD: new history, 20 listed records form the silent backlog` | A history was created; these cleans are not new. |
| `History of ...ABCD: new history, the robot lists no cleans, the backlog is empty` | A history was created for a vacuum that has never cleaned (core read its clean summary: no cleans listed, a count of 0 and a total cleaning time of 0), so its first clean is new and fires "Clean finished". |
| `History of ...ABCD: 3 records missing` | How many records the history still lacks; logged when the number changes. |
| `History of ...ABCD: 3 listed records are older than the newest 10 kept and not fetched` | The robot lists more cleans than the history keeps (or its clock was set back); logged when the number changes. |
| `History of ...ABCD: fetching record <id>` | A record is requested. The id is the time the clean began. |
| `History of ...ABCD: 3 timelines missing` | How many stored records of listed cleans still lack their timeline; logged when the number changes, only for a robot with history timelines. |
| `History of ...ABCD: fetching timeline of record <id>` | The steps of a stored clean are requested, with all their pages. |
| `History of ...ABCD: timeline of record <id> fetched, 12 steps` | The whole timeline was stored; with `0 steps` it was read and has none. It is not asked again. |
| `History of ...ABCD: 3 timelines pending, fetch waits: <reason>` | Only timelines are left and none is asked now: the reasons listed for `records pending`, or `the dock still works` while reading after a clean has not ended. Logged when the reason changes. |
| `History of ...ABCD: timeline of record <id> failed (attempt 1): <error type>` | A timeline request failed or the timeline could not be read to its end; the record stays. |
| `History of ...ABCD: timeline of record <id> will be asked again in 30 minutes at the earliest` | The failed timeline is retried later. |
| `History of ...ABCD: giving up on timeline of record <id> after 4 attempts; it is asked again in 6 hours at the earliest, or when a client opens it` | The timeline failed 4 times in a row: clients are told it is `unavailable`, and the history asks it again 6 hours after the last failure while the robot lists it, then again every 6 hours while it fails (`after 5 attempts`, ...). A client that opens the clean asks it at once (at most every 30 minutes). A reload keeps the count, a restart of Home Assistant clears it. |
| `History of ...ABCD: timeline of record <id> was given up; asking again` | Such a timeline is requested again, after its 6 hours or because a client opened the clean. |
| `History of ...ABCD: timeline of record <id> not requested: <reason>` | A timeline wanted on demand was refused: `history not ready`, `record request in flight`, `past timeline request in flight`, `not listed by the robot`, `the dock still works` or `waiting for retry` (30 minutes after a failure). A timeline that was given up is asked too. |
| `History of ...ABCD: timeline of record <id> request abandoned`, `History of ...ABCD: timeline of record <id> answer discarded after the stop` | The read was dropped (`timeline read` or `stop`) or answered while stopping; nothing of it is kept and it does not count as a failure. |
| `History of ...ABCD: 1 unusable timelines dropped` | Stored timelines could not be used; their records are kept and the timelines asked again. |
| `History of ...ABCD: record <id> read while the dock works; it will be read again afterwards` | A new record was read while the dock worked, after the timeline reported the end of the task, by the history or on demand for a client. |
| `History of ...ABCD: 1 records to be read again after the dock work` | Such records were still waiting when the history was loaded. |
| `History of ...ABCD: 1 records to read again, wait: <reason>` | The second read is held back, for the reasons listed for `fetch waits` below. Not logged while the dock works. |
| `History of ...ABCD: reading record <id> again after the dock work` | The second read is requested. |
| `History of ...ABCD: record <id> read again, updated` (or `unchanged`) | The stored record was replaced; nothing is announced as new. |
| `History of ...ABCD: the cached record <id> is kept` | The second read failed; the lines about failed records below say when it is retried. |
| `History of ...ABCD: record <id> will not be read again: <reason>` | `pruned` or `not listed by the robot`. |
| `History of ...ABCD: list of records to be read again unusable; dropped` | That part of the stored file could not be used; the records are kept. |
| `History of ...ABCD: record <id> fetched (silent), 20 cached` | The record was added; `new` instead of `silent` marks a new clean. |
| `History of ...ABCD: 3 records pending, fetch waits: <reason>` | No request for now: `clean begin unknown` (a clean runs and its own live timeline has not given its begin yet, so no record can be told older; also after a restart in the middle of a clean, and always during a clean on a robot without a live timeline), `dock tail`, `timeline request in flight` (the live timeline), `record request in flight`, `past timeline request in flight`, `last core update failed`, `one record request per core update` (one history request, also a timeline), `obstacle photo request in flight`, `obstacle photos first` (a photo of the current map could be asked now; photos go before the history), `past map request in flight` or `waiting for retry`. During a clean only cleans older than it are counted. Logged when the reason changes. |
| `History of ...ABCD: records from <id> on belong to the clean in progress` | The live timeline of the clean in progress gave its begin: while it runs, the history reads only older, finished cleans (a record id is the time its clean began). Logged when the limit changes, also when the next clean of a routine starts. |
| `Live timeline of ...ABCD begins at <id>, a finished clean; the history waits` | The robot still answered with the timeline of a clean that it lists or the history holds, or of the clean it was reading when this one started, so its begin is not taken as that of the clean in progress. Logged once per begin. |
| `History of ...ABCD: record <id> failed (attempt 1): <error type>` | A record request failed. |
| `History of ...ABCD: record <id> failed while the dock works (<error type>); it is asked again after the dock work and no attempt is counted` | An early request failed. |
| `History of ...ABCD: record <id> will be asked again in 30 minutes at the earliest` | The failed record is retried later. |
| `History of ...ABCD: giving up on record <id> after 4 attempts; it is asked again in 6 hours at the earliest, or when a client opens it` | The record failed 4 times in a row: it no longer holds the first fill back, and the history asks it again 6 hours after the last failure while the robot lists it, then again every 6 hours while it fails (`after 5 attempts`, ...). A client that opens the clean asks it at once (at most every 30 minutes). A reload keeps the count, a restart of Home Assistant clears it. |
| `History of ...ABCD: record <id> was given up; asking again` | Such a record is requested again, after its 6 hours or because a client opened the clean. |
| `Abandoning the record request of ...ABCD: <reason>` (or `the past timeline request`), `History of ...ABCD: record <id> request abandoned` | A request was dropped (`timeline read`: a live read it yielded to, see below, or a forced one; `obstacle photo tap`: a background request that gave way to an [obstacle selected on the map](photos.md#a-photo-from-the-map); or `stop`); it does not count as a failure. A new clean does not drop it. |
| `Live timeline of ...ABCD waits for the record request` (or `the past timeline request`) | A live read is due while a history request is in flight; it waits, up to 30 seconds after that request started, and starts as soon as the request ends. Logged once per wait. |
| `History of ...ABCD: the past timeline request of <id> yielded to the live timeline` (or `the record request`) | The history request was in flight for more than 30 seconds when a live read was due, so it was abandoned for it (a long timeline with many pages). This id is not asked again in the background until the robot is idle (no clean and no dock work after it); a client may still ask for it. `None` in place of the id: the request was between two requests. |
| `History of ...ABCD: idle again; 1 records that yielded are asked again` | The robot is idle after a clean or a routine: the ids that yielded to the live timeline are asked again. |
| `Live timeline read of ...ABCD after the history request skipped: <error type>` | Starting the live read that waited for a history request failed; the next update tries again. |
| `History of ...ABCD: record <id> answer discarded after the stop` | An answer arrived while the integration was stopping. |
| `Record <id> of ...ABCD served from the history`, `Record <id> of ...ABCD asked on demand` | A [websocket](websocket.md#roborock_dashboardrecord) request for a record is answered from the history, or the record is wanted from the robot; the history may still refuse that (a following `not requested` line says why). |
| `Timeline of record <id> of ...ABCD asked on demand` | A client opened a stored record without its timeline, which is wanted from the robot before the answer. The history may still refuse it, for example `waiting for retry`; a following `timeline of record <id> not requested` line says why. |
| `Timeline of record <id> of ...ABCD not requested: <reason>` | The stored record is answered without reading its missing timeline: `the client asked for no request` (`fetch` false), `clean begin unknown`, `the clean in progress` (the record belongs to the clean that runs now; it is read after it ended), `dock tail`, `the dock still works` (also once the task ended), `timeline request in flight` (the live timeline), `record request in flight`, `past timeline request in flight`, `last core update failed`, `waiting for retry` (30 minutes after the timeline failed; checked before an obstacle photo request is abandoned for it) or `stopping`. |
| `Room names for record <id> of ...ABCD unavailable: <error type>` | The room names of the map of a record could not be read from core's home trait; the record is answered without them. |
| `Map entity for record <id> of ...ABCD unavailable: <reason>` | The record is answered without a map entity. The reason is one of those of `Map entity of ...ABCD` above, or the error type if reading failed. Logged for every request of a record that names a map; a record without a map (no flag, or a flag that means none) is not logged, so `no map` never appears here. A change in the entity registry shows with the next request. |
| `Record <id> of ...ABCD served with the live steps: 17 events` | A [record](websocket.md#timeline-of-a-record) without a stored timeline (the clean that just ended) was answered with the live steps held in memory. Logged once per request. |
| `Live steps not served for record <id> of ...ABCD: <reason>` | A record without a stored timeline was not given the live steps: `clean in progress`, `no live events` (also after a restart or a reload) or `the live timeline begins at <time>, the record at <time>` (another clean). Logged once per request, so also for older cleans whose steps are still to be read. |
| `Record <id> of ...ABCD not listed by the robot` | A record asked for is neither stored nor in the robot's list. |
| `Record <id> of ...ABCD not requested: <reason>` | A record asked for was not requested now: `the client asked for no request` (`fetch` false), `clean begin unknown`, `the clean in progress` (its id is not below the begin of the clean that runs now), `dock tail`, `timeline request in flight`, `record request in flight`, `past timeline request in flight`, `last core update failed`, `waiting for retry` (30 minutes after the record failed; checked before an obstacle photo request is abandoned for it) or `stopping`. |
| `History of ...ABCD: record <id> not requested: <reason>` | The history refused a record asked for on demand: `history not ready`, `record request in flight`, `past timeline request in flight`, `not listed by the robot`, `waiting for retry` (30 minutes after a failure) or `waiting for the end of the dock work`. A record that was given up is asked too. |
| `History of ...ABCD: record <id> is older than the retention; not kept` | An old record asked for on demand is not stored. |
| `History of ...ABCD: first fill finished, 20 cached` | No record of the silent backlog is left to fetch. |
| `History of ...ABCD: 2 records beyond the retention of 30 pruned` | The oldest records were dropped from the history. |
| `History of ...ABCD: writing 20 records` | The history is being saved. |
| `Clean finished of ...ABCD: record <id> fired as completed` | The [Clean finished](entities.md#clean-finished-event-entity) entity fired for a new clean (`completed` or `interrupted`). |
| `Clean finished of ...ABCD: record <id> is not news (silent); no event` | The record belongs to the first fill or was cached before, so no event. |
| `History of ...ABCD stopped (<what happened to its file>)`, `Deleted the history store <file name>`, `History not deleted: <error type>` | The history was closed (`changes written`, `nothing to write`, `the stored file is kept`, `changes not written: the write failed` or an error type when the file could not be written or read back, or `changes left to Home Assistant's final write` while Home Assistant stops), or deleted with the integration. A history that was not written is loaded from the previous file at the next start. One that cannot be deleted is left; the other histories and the photos are deleted all the same. |
| `History of ...ABCD unreadable (<error type>); starting empty` | The stored content was not a history; it is replaced and filled again. |
| `History of ...ABCD unreadable (<error type>); the file is kept and nothing is saved in this run` | The file could not be read (read error or another version) and is left as it is. |
| `History of ...ABCD: 1 unusable entries dropped` | Single stored records could not be used; they are asked again. |
| `Record list of ...ABCD unreadable: <error type>` | The list of past cleans held by core could not be read. |
| `Clean count of ...ABCD unreadable: <error type>` | While a new history waits for the robot's list, core's count or total time of cleans could not be read; the history waits for the first listed clean instead. |
| `Obstacle photos of ...ABCD: <state>` | Whether [obstacle photos](entities.md#options) are saved for this vacuum, logged when it changes: `on`, `off` (the option is off), `not supported` (the robot has no obstacle photos), `library has another photo channel` (the installed `python-roborock` asks for photos in a way the integration does not know; nothing is asked until Home Assistant restarts) or `store unreadable` (see `Obstacle photo index` below; nothing is saved or deleted). |
| `Obstacle photo capture of ...ABCD: <answer>` | Whether the robot takes photos of obstacles (a setting of the Roborock app): `on (from core's status)` or `off (from core's status)` (read from the status core already has, no request), `on (asked)` or `off (asked)` (the robot was asked, only when core's status has no camera status; asked again after 10 minutes), `core's status has no camera status; the question to the robot is the fallback` (also logged when nothing will be asked, e.g. with saving off), or the error type of a failed question (no photo is asked until it answers again; its last answer stands). Logged when the answer changes. While the last answer is `off` and no photo is saved, the card has no Photos tab. |
| `Obstacle photo capture of ...ABCD is asked for the Photos tab: no photo saved and none to fetch` | With saving on and no camera status in core's status, the question is also asked when the map has no photo to fetch and none is saved, as the answer then decides whether the card has a Photos tab; at most every 10 minutes, under the same conditions as the photo requests. Logged when it starts. |
| `Obstacle photo capture of ...ABCD: a listener failed: <error type>` | A subscriber, such as an open card, could not be told that the answer changed, or that the library cannot ask for photos. The others are told. |
| `Obstacle photo of ...ABCD saved: code <code>, accuracy <percent>` | A photo of the current map was saved; the code is the obstacle type of the map, the accuracy is how sure the robot was of it (`None`: no usable value, or an unnamed obstacle, code 18 or 42). On its own the integration asks for photos one at a time, after the timeline and before the history, the next one right after an answer; an obstacle selected on the map is asked at once. |
| `Obstacle photo of ...ABCD not saved: already known or no store` | The picture arrived, but the list of saved photos already has the photo (or had it deleted), or cannot be used; nothing was written. |
| `Obstacle photo of ...ABCD held in memory: <why>` | The picture arrived and was not saved, so it is held in memory for 60 seconds. This follows the request of an obstacle selected on the map, or a background request that could not save it (a selection waiting for that photo then gets it): `saving off`, `index unreadable`, `known before` (deleted earlier, or listed without its file) or the error type of a failed write. |
| `Obstacle photo tap of ...ABCD: answered from the saved photo` (or `the photo in memory`) | An obstacle [selected on the map](photos.md#a-photo-from-the-map) got its picture, without a request or after one. |
| `Obstacle photo tap of ...ABCD: asked from the robot, code <code>` | The photo of the selected obstacle is requested. |
| `Obstacle photo tap of ...ABCD: waits for the same photo` | That photo is already being requested; the answer is shared. |
| `Obstacle photo tap of ...ABCD: busy, <reason>` | The card says the vacuum is busy; nothing is queued: `timeline request in flight`, `a live read waits` (for the history request in flight), `record request asked on demand in flight`, `past timeline request asked on demand in flight`, `obstacle photo request in flight` (of another photo, or the question whether the robot takes photos), `past map request in flight`, `the photo request of another vacuum`, `another vacuum's turn` (another vacuum was refused earlier and goes first, for at most 2 minutes), `abandoned for another request` (a live read or a record on demand took its place), `the robot did not answer` (the request timed out; the photo is asked again later), `the request failed: <error type>` (it failed in Home Assistant or the library; the photo is asked again later) or `requests paused: the robot did not answer` (see `paused for` below; this step's one probe went). |
| `Obstacle photo tap of ...ABCD: no photo, <reason>` | `given up` (the robot has none of this photo, or answered with an error 3 times, in this run) or `the robot gave none`. |
| `Obstacle photo tap of ...ABCD: unavailable, <reason>` | `stopping`, `the map cannot be read: <error type>`, `not started: <error type>`, `last core update failed`, `robot has no obstacle photos` or `library has another photo channel`. |
| `Obstacle photo request of ...ABCD not sent: library has another photo channel` | The library found at once that it cannot ask for photos, so nothing was sent: the update may still send another request, and a tap abandons no request of the history. |
| `Obstacle photo tap of ...ABCD: not found, not on the current map` | The obstacle left the map before it was asked for. |
| `Obstacle photo of ...ABCD failed: code <code>, <error type>` | A photo could not be read or written (a selected photo that came but could not be written is only `held in memory`). An answer is final: `PhotoMissing` (an empty answer: the robot has none) gives it up at once; `PhotoRefused` (the robot's error answer, or an answer that cannot be read) is tried 3 times in a Home Assistant run and ends a row of timeouts; `PhotoTimeout` (no answer) and a failure in Home Assistant or the library (no connection, say) are asked again later and never given up (see the next lines); `PhotosUnsupported` counts no try and stops photo requests for the run. `PhotoTimeout` is also what the robot's refusal of a photo (an expired one, say) probably looks like, and an answer the decoder refuses looks the same: the Roborock library then logs `Exception while decoding message` (with debug logging for `roborock`). |
| `Obstacle photo of ...ABCD asked again in <time> while it is on the map: code <code>` | The photo's request timed out. It is asked again after 5, 10, 20 and then every 30 minutes from its last timeout (the first two with its own times, `5 min` and `10 min`), as long as it is on the current map; a selection asks for it at once. |
| `Obstacle photo of ...ABCD given up: code <code>` | The robot has none of this photo, or answered with an error 3 times; it is not asked again until Home Assistant restarts. |
| `Obstacle photo answer refused: <reason>` | A frame of a photo's answer could not be used, such as one that is too large or does not unpack. The request then usually ends as `PhotoTimeout`. |
| `Photo and map requests of ...ABCD paused for <time> after <n> timeouts` | The robot left 3 (then more) photo or map requests of this vacuum unanswered in a row, with no answer between them; the question whether the robot takes photos (asked only when core's status has no camera status) counts only when neither the local connection nor the cloud answered it, and its answer breaks the row only when it was asked for the Photos tab, and ends no pause. No photo or map of this vacuum is asked for the time (5 minutes, then 10, 20 and at most 30); other vacuums go on. The Roborock library restarts the cloud connection of the account after three timeouts in a row (at most once in 30 minutes), which often mends it. A reload keeps the pause; a restart ends it. |
| `Photo and map requests of ...ABCD paused for <time> again: the probe failed without an answer` | The request of a pause's step failed in Home Assistant or the library (no connection, say), with no answer from the robot: the same step starts again. |
| `Photo and map requests of ...ABCD resumed: <why>` | `pause over`: the time is up and one request may go as the probe; `a new map from the robot`: core got a new map, so the cloud connection works and the probe may go at once (once until the robot answers again; a map that came while the probe ran ends the next step when the probe gets no answer); `answered`: the robot answered, and all requests go as before. |
| `Photo and map requests of ...ABCD: the probe goes: <what>` | The one request of a pause's step: `obstacle photo`, `obstacle photo tap` (a selected obstacle), or `past map` (in the background or for an opened clean). If it times out, the next, longer step starts and a selection or an opened clean waits for its end. |
| `Obstacle photos of ...ABCD wait for the request of another vacuum` | Only one photo request runs at a time for all vacuums; this one is asked once that request has ended, and the vacuum that has waited longest goes first. Logged once per wait. |
| `Obstacle photos of ...ABCD unreadable: <error type>` | The photos of the current map could not be read from core's map; nothing is asked. Logged when it changes. |
| `Obstacle photos of ...ABCD: 2 expired`, `Obstacle photos of 3fa9c1: 2 expired` | Photos older than "Keep photos for", or beyond the newest 500, were taken off the list and their files deleted; what could not be written or deleted yet is tried again (see `Obstacle photo index` below). At setup the vacuum is named by the first 6 characters of its hash, as in the lines of the index below. |
| `Obstacle photos of ...ABCD not expired: <error type>` | Deleting the expired photos failed; it is tried again with the next update from core, or at the next setup of the integration for a vacuum that is no longer in Home Assistant. |
| `Live timeline of ...ABCD waits for the obstacle photo request` | A live read is due while a photo request waits for the robot: it waits for the answer, or for the end of the request, which the Roborock library's own timeouts make sure of. It does not wait for the photo to be written: once the robot answered, the next update from core starts the read, or the end of the photo request if that comes first. |
| `Obstacle photo of ...ABCD: the next one goes at once` | The robot answered a photo request, so the next photo of the map is asked without waiting for an update. |
| `Obstacle photos of ...ABCD wait for core's next update: the robot did not answer` | A photo request got no answer (a timeout, or it failed in Home Assistant or the library), so the next one goes with the next update from core. Logged once per update. |
| `Obstacle photo check of ...ABCD failed: <error type>` | Whether a photo is due could not be told; the history and maps go on. Logged when the error changes. |
| `Abandoning the obstacle photo request of ...ABCD: <reason>` | The photo request was dropped for a `timeline read`, a `record on demand` or a `stop`; nothing is counted. A background one is asked again later; one for a selected obstacle only when it is selected again. |
| `Requests of ...ABCD after the obstacle photo request skipped: <error type>`, `Obstacle photo request of ...ABCD after the timeline read skipped: <error type>`, `Obstacle photo request of ...ABCD after a core update skipped: <error type>`, `Obstacle photo request of ...ABCD after the history request skipped: <error type>`, `Obstacle photo request of ...ABCD after the obstacle photo request skipped: <error type>`, `Obstacle photo request of ...ABCD after the past map request skipped: <error type>` | Starting what waited, or the next photo, failed; the next update tries again. |
| `Obstacle photo index 3fa9c1 unreadable: <reason>` | The list of saved photos of the vacuum whose hash starts with `3fa9c1` cannot be used: an error type (also a stored file of another version or content that is not a photo index), `no index but files` (Home Assistant may have moved a broken file aside) or `index but no folder` (the photo folder is missing, maybe only for now). Nothing is saved or deleted until it can be read; see [Obstacle photos are not saved](#common-checks). |
| `Obstacle photo index 3fa9c1 not written: <reason>` | The list could not be written (`the write failed`, an error type, or `Home Assistant is stopping`); it is written again with the next update from core, the next change or the stop (for a vacuum that is no longer in Home Assistant, only at the next setup of the integration), and no file is deleted before it is. The same reason is not logged again until a write succeeded or the list was loaded anew. |
| `Obstacle photo index 3fa9c1: 2 files of saved photos are missing`, `Obstacle photo index 3fa9c1: 2 entries without a file dropped` | Files the list names were gone at the load; photos without their picture are forgotten unless they are favorites. |
| `Obstacle photo index 3fa9c1: deleting 2 unlisted files`, `Obstacle photo index 3fa9c1: 2 files not deleted: <error type>` | Files the list does not name (left by an interrupted write or delete) are removed, or could not be. A file that could not be deleted is tried again with every update from core (for a vacuum that is no longer in Home Assistant, only at the next setup of the integration) and logged once until the list is loaded anew. |
| `Deleted the obstacle photos 3fa9c1`, `Obstacle photos 3fa9c1 not deleted: <error type>`, `Not deleting obstacle photos: not a vacuum hash`, `Not loading obstacle photos: not a vacuum hash`, `Deleting the obstacle photos of 2 vacuums` | The photos were deleted with the integration, or could not be (where the files stay, the list is kept with them). |
| `Obstacle photos 3fa9c1 not loaded: <error type>` | Loading the saved photos of a vacuum failed at the setup of the integration, which goes on without expiring them; it is tried again at the next setup. |
| `Not loading obstacle photos: the noted vacuums are no list` | The integration's entry holds no usable list of the vacuums with photos; the setup goes on, and each vacuum attached is noted again. |
| `Obstacle photo not served: <reason>` | A request for a picture was answered with "not found" (404): `not signed in` (no valid token or signature, such as a link older than 24 hours, from before a restart, or altered; it is not counted as a failed login), `unknown vacuum` (not loaded), `no such file` (the photo was deleted or its file is gone, or one only held in memory is no longer served: after 60 seconds, for 4 newer ones or at a reload) or the error type of reading the file. |
| `Obstacle photo index 3fa9c1: a photo starred` (or `unstarred`), `Obstacle photo index 3fa9c1: a photo deleted` | A client, such as the card, [changed a saved photo](photos.md#favorites-and-delete): added it to favorites (`starred`), removed it from them (`unstarred`) or deleted it. |
| `photo_update of <entity id> refused: <reason>`, `photo_delete of <entity id> refused: <reason>` | A [change of favorites or a delete](websocket.md#roborock_dashboardphoto_update) was not done and nothing changed: `the index is unreadable`, `the index was not written` (see `Obstacle photo index` above) or `no such photo` (deleted or expired meanwhile). |
| `Obstacle photo index 3fa9c1: a listener failed: <error type>` | A subscriber could not be told of a change of the photos. The change is made all the same, and the other subscribers are told. |
| `Obstacle photos not browsed: unknown identifier`, `Obstacle photo not resolved: unknown identifier` | The [Media panel](photos.md#where-to-see-them), or something that plays media, asked for a folder or a photo that is not there, such as one deleted since the list was shown. |
| `Past map not asked: no map channel`, `Past map answer is <type>, not a map`, `Past map answer unreadable: <error type>`, `Past map answer is an error: <error type>` | Reading the map of a past clean failed in the integration: the robot's map channel is not set up (nothing is sent), the answer was not the bytes of a map, or they could not be parsed. The record is then given up (see `Past map of ...ABCD: given up record` below), except for a request made before the record's second read: the client is told `busy` and nothing is given up (see `no map of record <id> before its second read` below). |
| `Past map index 3fa9c1 unreadable: <reason>` | The index of the kept maps of the vacuum whose hash starts with `3fa9c1` cannot be used: an error type (also a stored file of another version or content that is not a map index), `no index but files` (Home Assistant may have moved a broken file aside) or `index but no folder` (the map folder is missing, maybe only for now). Nothing is kept or deleted until it can be read, and the maps are not pruned. If you do not need the kept maps of that vacuum, stop Home Assistant, delete its folder under `<config>/roborock_dashboard/maps/` (named by the vacuum's hash) and its file `<config>/.storage/roborock_dashboard.maps.<hash>`, both of them, and start it again: with neither, the store is empty and readable. A list of maps without their folder stays unreadable on purpose. |
| `Past map index 3fa9c1 not written: <reason>` | The index could not be written (`the write failed`, an error type, or `Home Assistant is stopping`); it is written again with the next prune, the next change or the stop, and no file is deleted before it is. |
| `Past map index 3fa9c1: 2 entries without a file dropped`, `Past map index 3fa9c1: deleting 2 unlisted files`, `Past map index 3fa9c1: 2 files not deleted: <error type>` | At the load, maps whose picture was gone were forgotten, files the index does not name were removed, or could not be (tried again with the next prune, and logged once). |
| `Past map index 3fa9c1: a map kept, 3 now`, `Past map index 3fa9c1: a map of 2097153 bytes refused, not a PNG or too large` | The picture of a past clean's map was kept, or refused because it is no PNG or larger than 2 MiB. A refused map also gives its record up (see `Past map of ...ABCD: given up record` below), except for a request made before the record's second read: the client is told `busy` and nothing is given up (see `no map of record <id> before its second read` below). |
| `Past map index 3fa9c1: 2 maps of records no longer kept pruned, 10 left` | At the start of the integration the maps of records the history no longer holds (retention, or ageing out) were deleted. |
| `Past maps of ...ABCD left as they are: the history is not readable`, `Past maps of ...ABCD left as they are: the map index is not readable`, `Past maps of ...ABCD left as they are: the history holds no records (2 maps)` | No map was pruned at the start, because the stored history could not be taken over whole (see `History of ...ABCD unreadable` above), the map index is unreadable, or the history holds no record at all (Home Assistant may have moved a broken history file aside). A doubt never deletes a map; when the history has records again, the maps of records no longer in it are pruned at the next start. |
| `Past map index 3fa9c1: a listener failed: <error type>` | A subscriber could not be told of a change of the maps. The change is made all the same. |
| `Past maps 3fa9c1 not loaded: <error type>`, `Deleted the past maps 3fa9c1`, `Past maps 3fa9c1 not deleted: <error type>`, `Not deleting past maps: not a vacuum hash`, `Deleting the past maps of 2 vacuums` | Loading the kept maps of a vacuum at the setup failed (the setup goes on); or the maps of a vacuum were deleted when the integration was removed, or could not be (the index stays with the files, and the other vacuums are still handled). |
| `Past map of ...ABCD: fetching record <id>`, `Past map of ...ABCD: record <id> asked on demand` | The robot is asked for the map of a finished clean (the id is the time the clean began, as in `History of`). In the background it is the last job of an update from core, for a clean in the history that the robot lists and that has no map yet, normally newest first (also after a restart; a retry delay or a second timeout can put an older clean first), after its record was read for good, only when the robot is idle (no clean or dock work) and nothing else is due, so not on every update; `asked on demand` marks one asked because a client opened that clean. Only the [option "Keep maps of past cleans"](entities.md#options) on lets this happen. |
| `Past maps of ...ABCD: 3 records not fetched in the background: <reason> (newest <id>, oldest <id>)` | Cleans in the history without a kept map that are not asked for in the background, one line per reason, with their count and the newest and oldest id; logged again only when these change. Reasons: `not read for good yet` (its record was read while the dock worked; the map comes after its second read) or `not listed by the robot` (the robot no longer lists that clean, so it would not answer for it). A robot list that cannot be read (or is empty while the robot reports cleans) calls no clean unlisted. A clean given up or with a kept map is not counted; a given-up one has its own line below. |
| `Past map of ...ABCD: stored (12345 bytes)`, `Past map of ...ABCD: stored without pins, rotated map` | The map was kept (its size). A rotated map is kept without obstacle pins, as they cannot be placed on it. |
| `Past map of ...ABCD: record <id> not stored: no longer in the history`, `Past map of ...ABCD: record <id> not stored: not read for good yet` | A map arrived, but its clean had left the history meanwhile, or its record was read while the dock worked and is still to be read again. It was not kept and not given up: the background asks again when the record is final, and a client that waited for it is told `unavailable` with that reason. |
| `Past map of ...ABCD: given up record <id>: <reason>` | This clean's map is not asked again until Home Assistant restarts (a reload of the integration keeps this; after a restart it is eligible again, if the fetching conditions still hold, for example the robot still lists the clean), and a client that opens it is told there is none. Reasons: `no map: empty`, `no map: unparseable` or `no map: error answer` (the robot answered, but with no map that could be read, or with an error, for example because it keeps none for that clean), `not supported`, `not stored: <error type>` (the map could not be kept), `not stored: refused or known before` (not a PNG, too large, or already kept) or `the robot did not answer` (it timed out again although the cloud connection worked between the two: a photo came or core got a new map, and this vacuum has kept or received other maps). |
| `Past map of ...ABCD: record <id> not answered (<n>): <why>, asked again in <time>` | The n-th request for this clean's map got no answer: `the robot did not answer` (it timed out; this counts toward a pause, see `paused for` above) or `the request failed: <error type>` (in Home Assistant or the library; counts nothing). Nothing is given up: it is asked again after 5, 10, 20 and then every 30 minutes, after its second time behind the other cleans, and at once when a client opens it. A client is told `busy` with that reason. |
| `Past maps of ...ABCD: stopped for this run: <reason>` | No more maps are asked for this vacuum until Home Assistant restarts (a reload of the integration keeps this): `the robot does not know the command` (it answered `unknown_method`; the installed library does not pass that answer on, so it is rare) or `map requests time out while the robot answers others` (a map request timed out again although the cloud connection worked between the two, and this vacuum has no map kept or received: it probably keeps none). |
| `Past map of ...ABCD: not requested: <reason>` | A map asked by a client (opening a clean) was not read now, and why. Answered `unavailable`, for this run: `saving off`, `robot or library has no past maps`, `given up: <reason>`, `maps stopped for this run`, `history not readable`, `map index unreadable`, `not in the history`, `stopping`; `not listed by the robot` also when the robot's list could not be read, so it may change. A request that went out but left the map unstored is answered `unavailable` with `not stored: no longer in the history` or `not stored: not read for good yet`. Only for now (the card is told `busy`): `obstacle photo request in flight`, `past map request for another record in flight`, `another photo or map request runs`, `the record is read again after the dock work: <why>` (and the clean is not seen as ended either: `clean in progress`, `no live events`, `the live timeline begins at <time>, the record at <time>`, `no task end`, `cleaning resumed after the task end` or `task end from before this clean`), `no map before the record's second read` (see the next rows), `the request was abandoned` (cancelled by a live read or a stop), `the robot did not answer` (it timed out; asked again later), `requests paused: the robot did not answer` (see `paused for` above), and the reasons of a record request (`clean begin unknown`, `dock tail`, `timeline request in flight`, `record request in flight`, `past timeline request in flight`, `last core update failed`, `the clean in progress`). |
| `Past map of ...ABCD: record <id> asked before its second read` | The clean ended (its task end was reported) but its record is still to be read again, while the dock works or after it: the map is asked for a client all the same, and kept if it comes, followed by `stored`. |
| `Past map of ...ABCD: no map of record <id> before its second read: <why>` | That request brought no map to keep: `the robot did not answer`, `the request failed: <error type>`, `no map: <reason>`, `not supported` or `not stored: <reason>`. Nothing is given up and no timeout is counted (an answer with no map still breaks the row of timeouts and ends a pause); the client is told `busy`, and the background asks after the record was read again. |
| `Past maps of ...ABCD: switched off` | The option "Keep maps of past cleans" is off: no map is read or kept, in the background or for a client, until it is turned on. Maps already kept stay and are shown. Logged once for each change. |
| `Past map of ...ABCD: record <id> waits for the same request`, `Record <id> of ...ABCD waits for the past map request` | A clean was opened while its map was being read: it waits for that request. A record asked for on demand waits for any map request in flight, which is never abandoned for it. |
| `Live timeline of ...ABCD waits for the past map request`, `Past map of ...ABCD yielded to the live timeline`, `Abandoning the past map request of ...ABCD: <reason>` | A live read is due while a map request runs: it waits, up to 30 seconds after that request started, then the map request is abandoned for it (`timeline read`, or `stop`). Nothing is counted; the map is asked again with a later update, or when the clean is opened. |
| `Requests of ...ABCD after the past map request skipped: <error type>` | Starting what waited failed; the next update tries again. |
| `Past map not served: <reason>` | A request for the picture of a past clean's map was answered with "not found" (404): `not signed in` (no valid token or signature, such as a link older than 24 hours or from before a restart; it is not counted as a failed login), `unknown vacuum` (not loaded), `bad record id`, `record gone` (the history no longer holds that clean; its map is deleted at the next start), `no such map` (none is kept, or its file is gone) or the error type of reading the file. |
| `record_map of <entity id> refused: record not in the history`, `record_map of <entity id> refused: <reason>` | A [request for the map of a clean](websocket.md#roborock_dashboardrecord_map) was answered with the error `not_found`, or with `busy` and a reason from the `Past map of ...ABCD: not requested` line above. Nothing was changed. |
| `Diagnostics of ...ABCD: <part> not read: <error type>` | Downloading the diagnostics could not read one part of a vacuum (`model`, `features`, `live`, `history`, `photos`, `past_maps` or `job_in_flight`); the file shows that part as `{"error": "<error type>"}` and has the rest. |
| `A clean history listener failed` | A subscriber of the history raised an error (logged with details, also without debug logging). |
| `A clean history change listener failed` | A websocket subscriber of the history raised an error (logged with details, also without debug logging). |
| `A live clean listener failed` | An entity or websocket subscriber raised an error (logged with details, also without debug logging). |
| `Card bundle roborock-dashboard-card.js not found; the dashboard card will not load (release builds include it)` | Warning: the integration was installed without the built card. |
| `Registering the card resource <url>`, `Updating the card resource to <url>`, `Card resource <url> is already registered` | The card resource was added, updated or found. |
| `YAML-mode resources; adding <url> as an extra JS URL` | The card was added as an extra module because resources are defined in YAML. |
| `No vacuum found for <entity id>` | A [websocket](websocket.md) request named an entity that does not belong to a known vacuum (or one that is not loaded): refused with `not_found`, or `unavailable` for a change of a photo, a photo of an obstacle and the map of a past clean. |

A timeline read right after a Home Assistant restart during the dock work, or
after the 15-minute tail limit, may lack the last dock steps; it is not read
again.

## The card

The [dashboard card](card.md) writes to the console of the browser (developer
tools). The messages marked as debug appear only if the console shows the
"Verbose" level.

| Message | Meaning |
| --- | --- |
| `Roborock Dashboard card <version>` | Which build of the card the browser loaded. |
| `roborock-dashboard-card: already in the card picker` (debug) | The card was loaded a second time; it keeps its one entry in the card picker. |
| `roborock-dashboard-card: <command> failed: <code>` (debug) | A [websocket](websocket.md#errors) command was rejected; the card says that the data is not there. `unknown_command` means the integration is not loaded, `connection_lost` that the connection to Home Assistant was lost (not a refusal); for these two the card says that it waits and asks again by itself, except for `roborock_dashboard/record_map`: there the card shows today's map of the floor instead and does not ask again on the same connection (a new connection asks once more). A refused change of favorites or delete of a photo is logged here too: the card then says that the change could not be saved, with its code, `not_found` too (see its own line below). So is a refused [photo of an obstacle](websocket.md#roborock_dashboardobstacle_photo) (`roborock_dashboard/obstacle_photo`): the view then says why there is no photo. |
| `roborock-dashboard-card: control <button>: calling vacuum.<service>` (debug) | A tap of Clean, Resume (`start`), Pause or To the dock and End and go to the dock (`return_to_base`) called core's service. The card logs no entity id. |
| `roborock-dashboard-card: control <button>: answered` / `failed (<kind>)` (debug) | Core answered the call, or rejected it: `unconfirmed` is core's "Error while calling ..." (the vacuum did not confirm in time), `connection lost` a call over a lost connection (both may have been carried out), `refused` any other error with a message, `no reason` one without. After a failure the card shows a notice and sends nothing again. |
| `roborock-dashboard-card: asking again for <command>: <reason>` (debug) | The card sends a command again: `the connection returned` (every subscription, and a failed read), `the user asked` ("Try again" under the history), `the panel asked` (the "Photos" panel wants new links for its pictures), `the history lists it anew` (the open clean, after a change of the history that lists it; answered from the history alone, without a request to the robot), or, after a failure, `the integration came up` (it finished loading, or the vacuum or one of the integration's entities became available). A repeated first read of a clean lets the integration ask the robot only while every earlier one failed with `connection_lost` or `unknown_command` and the card shows no details yet. |
| `roborock-dashboard-card: keeping what is shown of the record, reading it again failed: <code>` (debug) | The open clean could not be read again after a change of the history; its details stay as they were until the next such change. |
| `roborock-dashboard-card: the card has the <form> form` (debug) | The card chose its layout by the width of its content, logged when it changes: `narrow` (below 560 px, as it starts), `split` (from 560), `medium` (from 700) or `wide` (from 1000), see [Where things stand](card.md#where-things-stand) and [History](card.md#beside-each-other). |
| `roborock-dashboard-card: three columns: <on or off>` (debug) | A `wide` card of at least 1300 px of content has the three columns of "Now" (`on`), and gave them up below 1276 px (`off`); logged when it changes. |
| `roborock-dashboard-card: <panel> details: <cramped or not cramped>` (debug) | In a panel view, whether the right column of "Now" (`now`) scrolls as a whole (`cramped`: its timeline or last clean does not get 10 rem of steps there, for example in a low window or with a large text) or only its list of steps does (`not cramped`). In History (`history`), in three columns of a panel view with a clean shown, whether its heading and facts moved from under the map into the third column above the timeline, which then scrolls as a whole (`cramped`: the map would get less than its least height with them under it, which is 16 rem, or the height of the line that stands in its place where the history has no map frame, for example in a window about 700 px high; a large text may let the map give way below 16 rem, down to 55% of the room, so that Details keeps a usable height), or stand under the map with the timeline alone beside them (`not cramped`). The decision uses measured heights and is one way: going `cramped` happens at the height where the map would get less than that, coming back needs about 150 px more height (the two are not the same line, so the panel does not flip at the edge), and opening another clean measures again; nothing is logged while the clean's record loads. Logged when it changes, for each vacuum. |
| `roborock-dashboard-card: <panel> zones: <one column, side column or three columns>` (debug) | A panel laid out its three zones (`now`, `history`, `photos`); logged when the placement changes, for each vacuum, not again when the tab is opened again: one column on a phone, a side column on a medium or wide card, three columns from 1300 px of content. |
| `roborock-dashboard-card: Earlier moved with the focus; focus to <target>` (debug) | "Before that" moved to its other place (a clean started or ended, or the card crossed three columns) while the keyboard focus was in it; the focus followed to `the same clean`, or to `Before that` itself where that clean is no longer listed. |
| `roborock-dashboard-card: a clean of Before that with the focus went; focus to <target>` (debug) | The clean of "Before that" that had the keyboard focus left it, as it became the last clean (a clean ended before the history had it): the focus went to `Before that` itself, or to `Details` of that clean where "Before that" went with it. |
| `roborock-dashboard-card: the columns of the panel view scroll on their own` (debug) | The card fills the window of a [panel view](card.md#panel-view) and the page does not scroll. Without this line the card is not in a panel view, is previewed in the card editor, is below 700 px inside, or the window is lower than 650 px. |
| `roborock-dashboard-card: the page scrolls` (debug) | The card gave that up again, for one of those reasons. |
| `roborock-dashboard-card: the steps follow the newest one: <yes or no>` (debug) | In a panel view the steps of the running clean were scrolled away from their end (`no`: a new step does not move them) or back to it (`yes`). This holds for the timeline and for the details column that scrolls as a whole where the timeline does not fit alike, also when a change of size makes the other one scroll. |
| `roborock-dashboard-card: the steps are not followed; the box that scrolls now starts at its top` (debug) | A change of size made the timeline or the details column scroll instead of the other, while you were away from the newest step: it starts at its top, not where the browser kept it. |
| `roborock-dashboard-card: another clean; the steps follow the newest one again` (debug) | You had scrolled away from the newest step, and "Now" shows a clean that began at another time (for example one that started while Home Assistant restarted): its steps follow the newest one again. |
| `roborock-dashboard-card: the steps of the last clean with the focus went; focus to <target>` (debug) | A newer clean became the last clean while the keyboard focus was in the steps of the one before (for example on "Show earlier"), or a wider card unfolded the steps and took away "Show earlier" that had it; the focus moved to `Details`, or to `the last clean` without a History tab. |
| `roborock-dashboard-card: showing the newest clean as stored, without asking the robot` (debug) | The history is shown in [columns](card.md#beside-each-other) and no clean was selected, so the newest one is shown. It is read from the history alone: a timeline that is not stored yet appears when the history reads it in the background, or when you select the clean. Logged each time the card chooses that clean: after the history is opened, and again when the chosen clean is no longer in the list. |
| `roborock-dashboard-card: values of core found: <n> of 17` (debug) | How many values of the core Roborock integration's entities the card has about the vacuum and its dock: time left of the parts, progress, errors, mop drying, water warnings, totals and the current room. A value is missing if the vacuum or dock does not have it, or its entity is disabled, unavailable, unknown or has a blank state. Logged when the number changes. |
| `roborock-dashboard-card: Now shows: <blocks>` (debug) | Which blocks [Now](card.md#parts-dock-and-totals) shows besides the map, the warnings and the timeline or the last clean, of `this clean` (while cleaning), `station` (between cleans, while the mop dries), `parts`, `before that`, `totals` and `no map`, or `none`. A block is left out when it has nothing to show: no value of core for it, the mop not drying, or no earlier clean in the history (also while the history loads or cannot be read). Logged when it changes, for each vacuum, not again when "Now" is opened again. |
| `roborock-dashboard-card: warnings shown: <warnings>` (debug) | Which [warnings](card.md#warnings) "Now" shows, by its key (`water_shortage`, `clean_water_empty`, `dirty_water_full`) or as `vacuum error` and `dock error`, or `none`. Logged when it changes, for each vacuum, not again when "Now" is opened again. |
| `roborock-dashboard-card: the steps of the last clean are not shown: <reason>` (debug) | "Now" shows the last clean without its steps: `the record could not be read (<code>)`, `the timeline is pending` (not read yet; it appears after the history read it), `the timeline is unavailable`, `the timeline is unsupported` (the robot has no timelines of past cleans) or `the timeline has no steps`. The card never asks the robot for them. Logged when the reason changes, for each vacuum, not again when "Now" is opened again, nor for a newer last clean with the same reason. |
| `roborock-dashboard-card: no values of core: the vacuum has no device in the registry` (debug) | The card cannot find the device of the vacuum, so it has none of those values. |
| `roborock-dashboard-card: no dock device of the vacuum` (debug) | There is no dock device for the vacuum, so the card has none of the dock's values. Normal for a vacuum whose dock has none. |
| `roborock-dashboard-card: no bar for <part>: its unit is <unit>` (debug) | Home Assistant gives the time left of that part in a unit other than those of a duration (`μs`, `ms`, `s`, `min`, `h`, `d` or `w`), or in none (`none`), so the card cannot tell how much of its life is left. It then has only Home Assistant's text of the time left, and for the dock's parts (`dock_brush`, `strainer`), whose numbers count uses, nothing. |
| `roborock-dashboard-card: dock error not shown, the <warning> warning says it` (debug) | The dock reports an empty clean water tank or a full dirty water tank, and the sensor of that tank warns of it too (`clean_water_empty` or `dirty_water_full`), so the card has it once, as the warning. |
| `roborock-dashboard-card: no map: <reason>` (debug) | The card asks for no picture of the map, logged when the reason changes: `not connected`, `waiting for a new state after a reconnect or a reattach` (the states may hold an old token. Back on a dashboard view that was left for more than 4 minutes, the map returns with the next update Home Assistant sends the card. After the connection was lost it returns when the image entity gets a new state, at the latest when its token changes. For these two reasons an empty box keeps the room of the map), `no map entity named` (the integration names none, see the `Map entity` messages above), `the map entity is not in Home Assistant`, `the map entity is unavailable` or `the map entity has no picture`. |
| `roborock-dashboard-card: the map is shown whole: <reason>` (debug) | The card does not leave out the margins of the map picture, logged when the reason changes: `it cannot be read` (the browser does not let the card read its pixels), `it has no transparent margins` or `it is empty` (it is fully transparent). The picture is then shown as it is. |
| `roborock-dashboard-card: the map is zoomed` (debug) | The [map](card.md#map) was zoomed in from the whole map. Further steps are not logged. |
| `roborock-dashboard-card: the map is whole again` (debug) | The map was zoomed out to the whole of it again. |
| `roborock-dashboard-card: the map can be moved now` (debug) | The zoomed [map](card.md#map) became larger than its view in at least one direction, so it can be dragged, the Tab key reaches it and one finger moves it. A map zoomed in only a little, which the margin around the whole map still holds, cannot be moved, and one finger scrolls the page. Logged when this changes, not at each step. |
| `roborock-dashboard-card: the map can no longer be moved` (debug) | The zoom went back below that point, so there is nothing to move again. |
| `roborock-dashboard-card: the map zoom is restored` (debug) | The card read the zoom of the map that this browser had [stored](card.md#map). |
| `roborock-dashboard-card: the stored map zoom is not valid` (debug) | What the browser has stored as the zoom of the map cannot be read as one, so the whole map is shown. The next zoom replaces it. |
| `roborock-dashboard-card: the map zoom cannot be stored: <error>` (debug) | The browser does not let the card read or write its storage, for example because storage is turned off or full. Zooming works, but is not remembered over a reload. Logged once for each card. |
| `roborock-dashboard-card: the double click ended a drag, so the map stays zoomed` (debug) | The browser counted a drag of the [map](card.md#map), right after a click, as a double click. The card does not show the whole map for it. |
| `roborock-dashboard-card: a drag or a pinch of the map was cut off` (debug) | A drag or a pinch of the [map](card.md#map) ended without its release: the picture left the page, the card did, or it shows another map now. What the gesture reached is stored under the map it moved, and a new map is not moved by it. |
| `roborock-dashboard-card: the page is scrolling, so the touch does not move the map` (debug) | A pinch, or one finger on a zoomed map, came while the browser was already scrolling the page, which it does not let the card stop. Lift the fingers and touch the map again once the page is still. |
| `roborock-dashboard-card: the map picture could not be loaded` (debug) | The browser could not load the picture of the map from Home Assistant (shown without its address, which holds a token). The card leaves the map out and asks for it again only when its address changes, as when Home Assistant draws a new map. |
| `roborock-dashboard-card: obstacle markers: <result>` (debug) | What the card draws [on the map](card.md#obstacles-on-the-map), logged once the picture is there and when it changes: `<n> shown` (pins, a group counts once) or `hidden: <reason>`, with `the card is shown in the card editor`, `the integration does not send them` (it is older than the card), `there are none on the map` or `the picture has another size than they were placed on`. |
| `roborock-dashboard-card: viewer: opened from <source>, <n> items` (debug) | The [photo viewer](card.md#the-photo-viewer) opened: from a `pin` of a map with the obstacles it holds, or from `photos`, the Photos tab, with the photos of the shown filter. |
| `roborock-dashboard-card: asking for the photo of an obstacle` (debug) | The view asks the integration for the photo. |
| `roborock-dashboard-card: obstacle photo: shown` (debug) | The integration answered with a link, and the view shows it. |
| `roborock-dashboard-card: obstacle photo: <message> (<code>)` (debug) | No photo: the message is `busy`, `no_photo` or `unavailable`, the code is that of the refusal. |
| `roborock-dashboard-card: obstacle photo: none, the obstacle has no photo` (debug) | The map names no photo for it, so nothing is asked. |
| `roborock-dashboard-card: obstacle photo: of a kept map, nothing is asked` (debug) | A pin on the [map of a past clean](card.md#map-of-the-clean) was selected: its picture is the saved photo, or "No photo"; the card never asks the robot from such a pin. |
| `roborock-dashboard-card: obstacle photo: deleted in this view, nothing is asked` (debug) | You stepped back to a pin whose photo you deleted in the open viewer; it says "No photo" until the viewer closes. |
| `roborock-dashboard-card: asking for the map of a past clean` (debug) | You opened a clean in History whose map is not kept yet, and the card sent [`record_map`](websocket.md#roborock_dashboardrecord_map) for it, once; the integration may ask the robot (see `Past map of ...ABCD` above for what it did). |
| `roborock-dashboard-card: the map of a past clean: <answer>` (debug) | The answer to that request: `ready` (the map is shown), `pending`, `unavailable`, or the code of a refusal (`busy` among them). |
| `roborock-dashboard-card: the map of a past clean is not shown, today's map is: <reason>` (debug) | History shows today's map of the floor, or only a line, instead of the kept map of the clean, logged when the reason changes: `pending` (none is kept yet, and the card did not or could not ask), `unavailable` (the integration has none for it and will not fetch one), `saving_off` (the option "Keep maps of past cleans" is off), `busy` (the integration was busy and nothing was asked again), `refused` (another refusal) or `missing` (an integration older than the card, which does not send the field). |
| `roborock-dashboard-card: obstacle photo: answer dropped, another one is shown` (debug) | The answer came after the view was closed or stepped on. |
| `roborock-dashboard-card: obstacle photo: the picture did not load` (debug) | The browser could not load the picture; the view says that the photo is not available now. |
| `roborock-dashboard-card: viewer closed by a click beside it` (debug) | A click on the dimmed page closed the viewer. |
| `roborock-dashboard-card: viewer closed; focus to <target>` (or `viewer closed; nothing to focus`) (debug) | The viewer closed. From a pin the focus went to `its marker` (the pin that holds the obstacle shown last, unless a zoomed map cuts it off), `the button that shows the whole map`, `the map` or `the current tab` (Now, or History for a pin of a past clean); from Photos to `a tile` (the photo shown last, else its neighbour), `Open full view` (it was opened from there, in three columns, and its photo is still in the filter), `the first filter` or `nothing` (the list failed). |
| `roborock-dashboard-card: viewer: a click right after it opened ignored` (or `a click that did not begin in it ignored`) (debug) | A click or tap on a button of the viewer that belonged to the one that opened it, or was pressed before it opened. |
| `roborock-dashboard-card: viewer was not modal; shown again` (debug) | The browser showed the viewer without blocking the page; the card opened it anew. |
| `roborock-dashboard-card: viewer was closed; not shown again before it says so` (debug) | The viewer was closed (Escape, a button or a click beside it), and the card was drawn again before the browser told it so; it stays closed. |
| `roborock-dashboard-card: viewer: a pin's photo is <state>` (debug) | Whether the photo of the obstacle shown is saved, from the list of saved photos the viewer holds while it is open, logged when it changes: `saved` (star and delete are offered), `not saved` (the viewer says "This photo is not saved" under a picture; a pin without one, as one of a past clean or one whose photo was deleted here, says only "No photo"), `deleted elsewhere` (a saved photo left the list while the pin showed it: "No photo" and "This photo was already deleted.") or `unknown` (the list loads, failed or cannot be read: neither is shown). |
| `roborock-dashboard-card: viewer: star <on/off>`, `viewer: delete`, `viewer: refused <code>` (debug) | A star was added or removed, or a delete sent, from the viewer of a pin or of Photos; a refusal names its code (`not_found` says "This photo was already deleted."). |
| `roborock-dashboard-card: viewer: the shown photo left; focus to the way out` (debug) | The photo shown in the viewer left it (deleted here) and another is shown: the focus went to Close (Back on a full screen). |
| `roborock-dashboard-card: viewer: the window crossed the full-screen edge; focus to <Back or Close>` (debug) | The window became narrow or low enough for a full screen (or wide again) while the focus was on Close (Back), which the new layout hides; the focus moved to what took its place. |
| `roborock-dashboard-card: <why>; <n> refusals it showed cleared` (debug) | The refusals of changes that the viewer had shown (under the picture) went with what showed them, so that they do not show again over the photos; logged only when there were any. `<why>` is `viewer closed` (the viewer closed), `viewer: the inline photo went` (the photo shown beside the list of Photos went) or `viewer: another photo shown inline` (a tap on a tile or a filter showed another photo beside the list). |
| `roborock-dashboard-card: the obstacle of the view left the map; closing it` (debug) | A new map no longer holds the shown obstacle, or the live data is loading again or failed, so no map is shown. |
| `roborock-dashboard-card: the obstacle marker with the focus went; focus to <target>` (debug) | A pin with the keyboard focus went (a new map, a zoom or hidden pins), or all pins went with their map (a clean started or ended, or the picture changed its size) and came back; the focus moved to one of the targets above, or `null` if there was none. It moves only if nothing else took the focus meanwhile. |
| `roborock-dashboard-card: the obstacle marker with the focus is forgotten: <reason>` (debug) | The pin with the keyboard focus went and will not get the focus back when the pins return: `the map is not shown` (the card was scrolled out of view, the browser tab hidden or the picture held, as while the connection is lost) or `the user went elsewhere` (a click, tap or focus elsewhere meanwhile). |
| `roborock-dashboard-card: ending <command> before it was confirmed` (debug) | A subscription was dropped before Home Assistant answered it, for example because the connection was lost or the card was removed. It is ended if the confirmation still comes. |
| `roborock-dashboard-card: keeping the shorter list, a longer one failed: <code>` (debug) | Asking for more past cleans was rejected; the card keeps the list it had. |
| `roborock-dashboard-card: unsubscribing <command> failed: <code>` (debug) | Ending a subscription failed, for example because the connection was already gone. Nothing needs to be done. |
| `roborock-dashboard-card: the photos tab is shown` (or `hidden`) (debug) | Whether the card has a [Photos](card.md#photos) tab, logged once the live data answered or failed and then when it changes. Without saved photos it is hidden when the vacuum supports no obstacle photos (or the library cannot ask for them), or, while the saved photos can be read, when "Save obstacle photos" is off or the robot's last answer was that obstacle photos are off in the Roborock app (the `Obstacle photo capture` line of the integration says `off`); it is hidden too when the live data failed or the integration is older than the card. A tab that is open is hidden only once another is chosen. |
| `roborock-dashboard-card: a photo did not load: <reason>` (debug) | The browser could not load a saved picture, so its frame stays empty: `asking for new links` (the card subscribes to the photos again; logged each time), `already asked for this list` or `the new links failed too, not asking again` (the pictures fail for another reason than an old link; see the `Obstacle photo not served` line of the integration; only then the frame says "The picture could not be loaded"). The last two are logged when the reason changes. |
| `roborock-dashboard-card: roborock_dashboard/photo_update failed: not_found` (or `roborock_dashboard/photo_delete`; debug) | A change of favorites or a delete was refused, and the card says "This photo was already deleted.": the photo was already gone, deleted elsewhere or by a cleanup while the change was on its way. While the integration does not have the vacuum, as during a reload or while the core Roborock integration retries its setup, the refusal is `unavailable` instead, nothing was changed, and the card says "The change could not be saved (unavailable)." |
| `roborock-dashboard-card: a photo change failed without an answer` (debug) | Sending a change of favorites or a delete failed in the card itself. The card says "The change could not be saved (unknown)" and frees its buttons. |
| `roborock-dashboard-card: a photo change is on its way; click ignored` (debug) | A click on the star or on "Delete" while a change is being saved; it is ignored, so that a double click does not undo the first one. |
| `roborock-dashboard-card: a photo closed with its change on its way is no longer shown; focus to its neighbour` (debug) | You closed the viewer while a change of its photo was being saved, and the change then took it out of the list (a delete, or a star removed in Favorites). The focus moved to the photo next to it, or to the filters; the page was not scrolled. |
| `roborock-dashboard-card: the deleted photo is no longer listed; the next one shown` (or `back to the photos`) (debug) | You deleted the shown photo in the viewer of Photos, and Home Assistant sent the list without it (it does so before it answers the delete): the viewer shows the next photo, else the one before, or closes when none is left. |
| `roborock-dashboard-card: the open photo is no longer listed; back to the photos` (debug) | The photo shown in the viewer of Photos left the list without a delete in this card: deleted elsewhere, or expired. The viewer closes. |
| `roborock-dashboard-card: photos: the newest photo of the filter shown beside the grid` (debug) | In three columns the Photos tab showed the newest photo of the chosen filter beside the list by itself: when the tab opened or the filter changed. It stays when newer photos come. When the photo shown before left, the next line is logged instead. |
| `roborock-dashboard-card: photos: the photo shown beside the grid left; <another one shown or none left>` (debug) | The photo shown beside the list left the filter (deleted, its star removed in Favorites, deleted elsewhere): the next photo of the filter is shown, else the one before (`another one shown`), or nothing (`none left`, the last of Favorites). A focus that was on it goes to the tile of the photo shown now, else to the first filter. |
| `roborock-dashboard-card: photos: the inline photo hides below three columns` (debug) | The card became narrower than three columns, so the photo beside the list went (with an open question); a focus that was in it went to its tile. Wider again, it comes back without the focus. |
| `roborock-dashboard-card: photos: the filter's kind has no photo left; showing all` (debug) | The last photo of the kind whose filter was chosen went, so that filter went too and All is shown; a focus on it went to All. |
| `roborock-dashboard-card: the photo list failed; back to the photos` (debug) | The list of photos could not be had any more while the viewer of Photos was open, so it closed; the card says why the photos could not be loaded. |
| `roborock-dashboard-card: the photo list cannot be read; back to the photos` (debug) | The list of photos could be had, but not read (the integration cannot read the saved photos), while the viewer of Photos was open, so it closed; the tab says that the photos cannot be read. |

## Common checks

**Setup stops with a message.** Set up the core Roborock integration first. Only
one configuration of Roborock Dashboard is possible.

**Settings > Repairs shows "The core Roborock integration is missing".** Roborock
Dashboard reads your vacuums from the core Roborock integration, and none is set
up or all are disabled. Set up the core Roborock integration, or enable it in
Settings > Devices & services; Roborock Dashboard then loads by itself and the
repair disappears. If the core integration is enabled but not loaded yet (for
example at startup), no repair is shown. The repair also appears when you
remove or disable the last core Roborock entry while Roborock Dashboard runs. It goes away when a core entry is loaded again.

**No entities.** Check that the core Roborock integration is loaded and works,
and that the vacuum uses the Roborock V1 protocol. The entities are on the
vacuum's device page; "Live timeline events" is listed under diagnostics.

**No "Clean finished" event after a clean.** It comes only once the record was
read: shortly after the clean if the live timeline reports the end of the task,
otherwise a few minutes after it. Look for the `History gate`, `History of` and
`Clean finished of` lines: `fetch waits` names what holds the request back, and
`silent` marks a clean that is not news.

**The timeline entities stay empty.** Look at the `supports_live` attribute of the "Last
clean event" sensor. If it is false, the robot does not report the "clean
timeline" feature (see [Robot support](entities.md#robot-support)), and no
refresh lines appear in the log. If it is true, note that the entities fill only
while a clean runs; after a restart without a running clean, "Last clean event"
is unknown and "Live timeline events" shows 0 until the next clean.

**Steps appear late, or dock steps are missing.** Some delay is normal. See
[When the timeline is read](entities.md#when-the-timeline-is-read) and
[the limitations](entities.md#between-cleans-restarts-and-limitations). The
timeline is read at core's pace, at least 15 seconds apart, and only when core
updates the vacuum.

**Obstacle photos are not saved.** Turn on "Save obstacle photos" in the
[options](entities.md#options), and the photos of obstacles in the Roborock app
(see the `Obstacle photo capture` line). Only the photos of the map in use are saved, one at a time. Look for the `Obstacle photo` lines above. If the
`Obstacle photo index` is unreadable because of `index but no folder` or a
broken file, and you do not need the photos of that vacuum: delete its folder
under `<config>/roborock_dashboard/photos/` (named by the vacuum's hash) and its
file `<config>/.storage/roborock_dashboard.photos.<hash>`, both of them, then
reload the integration. A list of photos without their folder stays unreadable
on purpose, as the folder may only be missing for a while.

**A past clean has no map.** The integration keeps the map of a finished clean
only with the [option "Keep maps of past cleans"](entities.md#options) on. In
the background it reads the missing maps of the cleans in the history that the
robot still lists, one at a time and normally newest first (a retry delay or a
second timeout can put an older clean first), after their records were read for
good (also after a restart). It does so only while the robot is idle (no clean
or dock work) and nothing else is due, so not on every update from core. A clean the robot no longer lists
gets no map (one already kept stays). A
[`record_map` request](websocket.md#roborock_dashboardrecord_map) asks for the
map of a clean the card opens: the card asks once, but only when its first read
of the clean says `pending`. A read that says `unavailable`
(for instance because the robot's list of cleans cannot be read, so the clean
is "not listed by the robot", or because of the option, or a robot without past
maps) sends no request, and the card shows today's map. Look for the `Past map` lines above: `given up` says why
a map is not asked again, `maps stopped for this run` follows a `Past maps of
...ABCD: stopped for this run` line with its reason, and `paused for` means the
robot did not answer for a while: the map is asked again when the pause ends. If the `Past map index` is unreadable, see its line.

**The card has no Photos tab.** It is there only for a vacuum that has saved
photos, or that supports obstacle photos with "Save obstacle photos" on and the
photos not known to be off in the Roborock app, or whose saved photos cannot be
read (see [Photos](card.md#photos) and the `Obstacle photo capture` lines). A
vacuum whose photos the installed library cannot ask for (`library has another
photo channel`) counts as one without photo support. After an update
of the integration, reload the browser page. The line `the photos tab is` in the
browser console says what the card decided.

**The map has no obstacle pins.** The [map](card.md#map) of "Now" and the
[map of a past clean](card.md#map-of-the-clean) in History show them, not the
card editor. A past clean's pins come only from its kept map; today's map shown
in its place has none. Look for the `Obstacles of` line
of the integration, which says how many there are and why others were left out,
and the `obstacle markers` line in the browser console. After an update of the
integration, reload the browser page.

**The Media panel shows no obstacle photos.** A vacuum has a folder only once a
photo of it is saved, and none while its `Obstacle photo index` is unreadable;
see the check above. Photos [expire](photos.md#how-long-they-stay).

**The card is missing or reports an unknown card type.** After a first
download, set up the integration (no restart is needed) and reload the browser
page. After an update, restart Home Assistant (it shows a repair that asks for
one), then reload the browser page. Check that the resource exists
(see [Dashboard card](card.md#how-it-is-registered)) and look for the card
bundle warning in the log.

## Reporting a problem

Open an issue at <https://github.com/infy1995/roborock-dashboard/issues> with:

- your robot model, Home Assistant version and integration version;
- whether the core Roborock integration works;
- what happened and what you expected, and the relevant log lines;
- the integration's diagnostics (see [Download diagnostics](#download-diagnostics)),
  attached in the Diagnostics field of the bug report form.

The integration's log lines do not include tokens or your account email and
shorten vacuum ids; the history files carry a hash instead of the id. The log
lines can still contain entity ids (which may include the name you gave the
vacuum), and a downloaded log or an error traceback can hold more. Check
everything before attaching it and remove tokens, your account email and maps.

For security reports see [SECURITY.md](../SECURITY.md).
