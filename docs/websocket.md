# Websocket API

Commands of the Home Assistant websocket API serve the live clean and the
[clean history](entities.md#clean-history) of a vacuum. They exist for the
[dashboard card](card.md). The API is unstable while the integration is at
version 0.x. The commands only read and, like other websocket commands, need an
authenticated connection.

| Command | What it returns |
| --- | --- |
| [`roborock_dashboard/live`](#roborock_dashboardlive) | The live clean, once. |
| [`roborock_dashboard/subscribe_live`](#roborock_dashboardsubscribe_live) | The live clean, on every change. |
| [`roborock_dashboard/history`](#roborock_dashboardhistory) | The finished cleans, in short. |
| [`roborock_dashboard/subscribe_history`](#roborock_dashboardsubscribe_history) | The finished cleans, on every change. |
| [`roborock_dashboard/record`](#roborock_dashboardrecord) | One finished clean, in full. |

## Input

Every command takes an `entity_id`: normally the vacuum entity of the core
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
current payload, and another one after every successful read of the timeline
and every change of the status fields. Each message carries the whole payload, not a
difference. End it with the standard `unsubscribe_events` command, passing the
`id` of the subscription.

## Live payload

| Field | Type | Meaning |
| --- | --- | --- |
| `supports_live` | boolean | Whether the robot reports a live clean timeline. |
| `active` | boolean | Whether a clean is in progress (see [When a clean starts](entities.md#when-a-clean-starts)). |
| `state` | string or null | The robot state as core reports it, for example `cleaning`. |
| `battery` | integer or null | Battery level in percent. |
| `area_m2` | number or null | Cleaned area in square metres, one decimal. |
| `duration_s` | integer or null | Clean time in seconds. |
| `begin` | integer or null | Start of the clean in the timeline (Unix time); null while the timeline is empty. |
| `room_id` | integer or null | The room being cleaned: the last one entered or started and not yet finished. |
| `rooms` | object | Room names from the current map, keyed by room number as a string (e.g. `{"16": "Kitchen"}`); empty if there are none. |
| `events` | list | The steps of the timeline, in the order the robot sends them. |

Each item of `events`:

| Field | Type | Meaning |
| --- | --- | --- |
| `time` | integer | The robot's time of the step (Unix time). |
| `type` | string | An [event type](entities.md#event-types); `unknown` for a type this version does not know. |
| `raw_type` | integer | The type number the robot sent. |
| `values` | object | The integer [raw fields](entities.md#raw-fields), keyed by field number as a string. Battery (`"1"`) and room number (`"2"`) are here. |

The payload holds no device ids and no raw device data. `state`, `battery`,
`area_m2` and `duration_s` come from the status core holds; for a robot without
a live timeline `events` stays empty. At the start of a clean, while the core
integration does not report it yet, `area_m2` and `duration_s` are null
although `active` is true.

## `roborock_dashboard/history`

```json
{"id": 3, "type": "roborock_dashboard/history", "entity_id": "vacuum.my_vacuum", "limit": 20}
```

Returns the finished cleans stored in the
[clean history](entities.md#clean-history). It sends nothing to the robot.
`limit` is optional: 1 to 1000, 50 if left out.

| Field | Type | Meaning |
| --- | --- | --- |
| `records` | list | At most `limit` summaries, the clean that began last first. |
| `total` | integer | Number of stored cleans, also those beyond `limit`. |
| `complete` | boolean | False while the first fill is unfinished: the robot's list of past cleans has not been seen yet, or a clean of that fill is still to be read. Records given up on after repeated failures do not count. A new clean that is not read yet does not make it false. |

Each summary has `record_id` and the other
[attributes of the "Clean finished" event](entities.md#clean-finished-event-entity);
one the robot did not report is null. It also has `result`: `completed` or
`interrupted`, the event type of that entity (`interrupted` also when the record
does not say). Do not confuse it with the `complete` of the whole response, which
is about the first fill. These are the values of the first read of the record,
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
  "result": "completed"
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
in the message can read it again, which is answered from the history. It sends
nothing to the robot. End it with `unsubscribe_events`.

## `roborock_dashboard/record`

```json
{"id": 4, "type": "roborock_dashboard/record", "entity_id": "vacuum.my_vacuum", "record_id": 1700000000}
```

Returns one clean: the fields of its summary, plus the other fields of the
robot's record, as it reported them (integers, or null):

| Fields | Meaning |
| --- | --- |
| `complete` | 1 if the record marks the clean as complete. |
| `raw_start_type`, `raw_clean_type`, `raw_finish_reason` | The codes behind the three names, also for a code that reads `unknown`. |
| `area_ids` | A list of integers the record carries under this name, or null. |
| `dust_count_supported` | True if `dust_collection_status` is the number of dust emptyings on this vacuum; otherwise a value above 0 only means that the dust bin was emptied. Read from the vacuum's features when asked, without a request; not part of the stored record. |
| `avoid_count`, `wash_count`, `wash_time`, `clean_mop`, `dust_collection_status`, `map_flag`, `manual_replenish`, `dirty_replenish`, `is_replenish`, `has_omission`, `task_id`, `extra_time`, `sub_source` | Further values of the record, passed on without interpretation. |

A stored record is answered from the history, without a request to the robot,
whatever the robot is doing. The record of a new clean read while the dock was
still working is [read once more](entities.md#clean-history) later, so its
values can change. Otherwise the record is read from the robot with
one request, if the robot's list of past cleans holds the id. It is then stored,
unless it is older than the cleans the history keeps. For a stored one on a robot
with [history timelines](entities.md#robot-support), the timeline is read right
after (not while the dock still works), and the answer waits for that; the record
is answered also if that read fails or is abandoned.

The command answers `unavailable` without a request while:

- a clean is running, or reading after the last clean has not ended (see
  [When the timeline is read](entities.md#when-the-timeline-is-read)) and the
  live timeline has not yet reported the end of the task;
- another request to this vacuum is in flight: a live timeline read, or a record
  or past timeline, whether asked by the history or by a client;
- the last update of the core Roborock integration failed;
- the record failed before and its retry is not due (30 minutes), or it was
  given up after four failed attempts until Home Assistant restarts;
- the integration is starting or stopping.

It answers `unavailable` too when the request fails, which counts as one of
those attempts (except while the dock still works: such a record then stays
`unavailable` until that work is over), or is abandoned because a clean starts,
the live timeline is read or the integration stops. Requests are not queued, so ask again later.

## Errors

| Code | When |
| --- | --- |
| `not_found` ("Vacuum not found") | The entity does not exist, has no device, or its device is not a vacuum this integration currently manages (for example while the integration is not loaded). |
| `not_found` ("Record not found") | `record` only: the id is neither stored nor in the robot's list of past cleans. |
| `unavailable` ("Record not available now; try again later") | `record` only: the record cannot be read now (see above). |
| `invalid_format` | The request is malformed, for example `entity_id` is missing or not an entity id (Home Assistant's standard check), `limit` is out of range or `record_id` is not an integer. |

The [debug log](troubleshooting.md#log-messages-to-look-for) says why a record
was not read.

The history and record results hold no device ids.

## Reloads

A subscription survives a reload of the integration (for example after changing
the options, or after the core Roborock integration reloads): it moves to the
new manager of the same vacuum and sends its payload.

Limitation: a manager that stops and is never replaced (for example when the
integration is removed or disabled, or the vacuum does not come back) does not
notify subscribers. They keep the last payload until they subscribe again, so a
client should resubscribe when the connection drops.
