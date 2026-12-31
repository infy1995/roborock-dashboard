"""Constants for Roborock Dashboard."""

from __future__ import annotations

from typing import TYPE_CHECKING

from homeassistant.util.hass_dict import HassKey

if TYPE_CHECKING:
    from .wet_dry_manager import WetDryManager

DOMAIN = "roborock_dashboard"
ROBOROCK_DOMAIN = "roborock"

# Version of the history stores. A store of another version is left untouched, so
# raising this needs a migration for the existing files.
STORAGE_VERSION = 1

CONF_RETENTION = "retention_cleans"
DEFAULT_RETENTION = 30
MIN_RETENTION = 10
MAX_RETENTION = 1000
# Minimum seconds between the live timeline reads that set the rhythm: a read for
# a new state of the robot made earlier than that does not move it. Core updates a
# cleaning vacuum every 15 s on a local connection and every 30 s on a cloud one,
# and the reads follow those updates, so each of them brings one.
LIVE_INTERVAL_SECONDS = 15
# Core polls at about the live interval; an update this much early still counts.
THROTTLE_SLACK_SECONDS = 1.0
# A new state of the robot that core shows (a push or a poll) makes a live read
# due at once, without the interval. A read of the same state as the previous
# read, and a read that is not for a new state, wait this long after any read.
LIVE_STATE_SPACING_SECONDS = 5
# One live read goes this long after an action of the user that changes where the
# robot cleans, without the interval and the spacing: the robot reports a change
# of the place itself only in its timeline, a moment after the action.
ACTION_READ_DELAY_SECONDS = 2
# A command that must reach the robot once is given up after this: the library
# waits 10 s for an answer on the local connection, then sends it again over the
# cloud.
SEND_ONCE_SECONDS = 9
# After a clean the dock keeps working. The timeline is read until the robot has
# shown no dock activity for the quiet time, at most for the maximum after the
# end of the clean.
LIVE_TAIL_QUIET_SECONDS = 120
LIVE_TAIL_MAX_SECONDS = 900
# A clean seen from the state only (core has not set ``in_cleaning`` yet) is
# dropped when it stays paused or in error this long after it last cleaned.
STATE_CLEAN_PAUSE_MAX_SECONDS = 120
# A start of ours (rooms, zones, the whole home) that went through is watched
# this long, judged at core's updates: from the robot's first new state
# (its preparation, such as attaching the mop) until core or a cleaning state
# shows the clean.
START_WATCH_SECONDS = 120
# After a clean the robot's map lags its state by some seconds: core's map read
# at the state change to charging may still show the robot away from the dock.
# The integration asks core for one more map at the first core update at least
# this long after the robot was first seen charging after the clean.
DOCK_MAP_DELAY_SECONDS = 20
# The vacuum tells when its map was saved (zones or walls changed in the app, for
# one). The integration then asks core for one map at the first core update at
# least this long after the last such word, as the app saves step by step, and
# this long after the previous refresh for a save began.
SAVED_MAP_DELAY_SECONDS = 10
SAVED_MAP_SPACING_SECONDS = 30
# A failed clean record or timeline request: how long to wait before asking for
# it again, and how many times it is asked again before it is given up.
RECORD_RETRY_SECONDS = 1800
RECORD_MAX_RETRIES = 3
# A record or timeline given up is asked again in the background this long after
# its last failure, while the robot lists it; a client's open asks it sooner.
RECORD_GIVEN_UP_RETRY_SECONDS = 21600
HISTORY_SAVE_DELAY = 10
# A live timeline read that is due waits for the history request in flight up
# to this long after the request started; then the request yields to it.
HISTORY_YIELD_SECONDS = 30
# Entry data: the keys of the stored histories, to delete them on removal.
CONF_HISTORY_KEYS = "history_keys"

# Version of the photo indexes. As above: another version is left untouched.
PHOTO_STORAGE_VERSION = 1
# Unstarred photos kept per vacuum, and ids of deleted ones remembered, so that
# a photo that is still on the map is not saved again.
PHOTO_MAX_UNSTARRED = 500
PHOTO_MAX_GONE = 2000
# How long the signed link of a saved photo, given to the card, works.
PHOTO_URL_HOURS = 24
# Entry data: the vacuum hashes with saved photos, to expire and delete them.
CONF_PHOTO_KEYS = "photo_keys"
# Entry data: the vacuum hashes of the wet-dry vacuums, to delete their sessions.
CONF_WET_DRY_KEYS = "wet_dry_keys"
CONF_SAVE_PHOTOS = "save_obstacle_photos"
CONF_KEEP_PAST_MAPS = "keep_past_maps"
CONF_CHANGE_DEVICE_SETTINGS = "change_device_settings"
CONF_CHANGE_CAMERA_SETTINGS = "change_camera_settings"
CONF_PHOTO_DAYS = "photo_retention_days"
DEFAULT_PHOTO_DAYS = 7
MIN_PHOTO_DAYS = 1
MAX_PHOTO_DAYS = 90
# A photo the robot answered for with an error this many times (or once that it
# has none, an empty answer) is not asked again in the Home Assistant run. One
# whose request timed out is not counted here: it is asked again after the
# pause's steps while it is on the current map.
PHOTO_MAX_ATTEMPTS = 3
# The answer whether the robot takes photos is asked again after this long.
PHOTO_CAPTURE_CHECK_SECONDS = 600
# Photo and map requests of a vacuum that timed out in a row, with no answer
# between them, pause its photo and map requests for the first step; one probe
# after each step, each step longer, the last one repeated. The third timeout in
# a row on an account's MQTT session (core's requests and other vacuums' count
# too) may let the library restart that session (at most once in 30 minutes):
# the probe after the first step then tests the new session.
PAUSE_AFTER_TIMEOUTS = 3
PAUSE_STEPS_SECONDS = (300, 600, 1200, 1800)
# A record whose map request timed out this many times is asked after the
# other records, so that the next one goes as the probe.
PAST_MAP_TIMEOUTS_TO_THE_BACK = 2
# The back-read of the layers of a kept map ends without data after this many
# timeouts of the same record.
LAYER_READ_TIMEOUTS = 3
# The map of a patrol is given up after this many timeouts of the same record.
PATROL_MAP_TIMEOUTS = 3
# Only one photo job runs at a time, for all vacuums. Of those refused for that,
# the one that has waited longest goes first; one not refused again within this
# long waits no more.
PHOTO_TURN_SECONDS = 120
# A picture asked by a tap on the map that is not saved is held in memory only,
# this long and at most this many per vacuum.
PHOTO_HELD_SECONDS = 60
PHOTO_HELD_MAX = 4
# The photos of a patrol that a user asked for are held in memory only too: those of
# one patrol per vacuum, each place this long, and at most this many pictures and bytes.
PATROL_PHOTO_HELD_SECONDS = 600
PATROL_PHOTO_HELD_MAX = 100
PATROL_PHOTO_HELD_BYTES = 8_000_000
# So long after a request for them ended, an answer that comes late is still kept out of
# the library's log.
QUIET_REPLY_SECONDS = 60

# A control (a user's request that writes to the vacuum) waits at most this long
# for a read of ours in flight, and is answered ``busy`` after that; the next
# control of a vacuum goes only this long after the last one ended, waiting for
# the rest of it within the same time.
CONTROL_WAIT_SECONDS = 5
CONTROL_SPACING_SECONDS = 2
# The highest room id a map has (the app's limit of rooms on a map); a room
# clean names each room once, so at most this many.
MAX_ROOM_ID = 32
# The highest id of a place a clean is at: a room, or an area added to it.
MAX_PLACE_ID = 255
# The most rooms a cleaning order names.
MAX_ORDER_ROOMS = 16
# The app sends at most five zones at once.
MAX_ZONES = 5
# The smallest side of a zone the integration sends, in mm after rounding to
# the robot's 50 mm cells: the app has no minimum of its own, so this is ours,
# a clean of less than half a metre being no use.
MIN_ZONE_MM = 500
# How long a read of the cleaning sequence (``seq_type``) counts as current: a
# control reads it again after this, and the card's read is not sent again
# within it.
SEQUENCE_FRESH_SECONDS = 10
# How long a read of the cleaning order or of the settings of the rooms counts as
# current: within it a client is answered from memory, and the robot is not asked
# again.
MAP_READ_FRESH_SECONDS = 10
# The least time between two refreshes of core's state that a client asks for
# (`roborock_dashboard/refresh`), per vacuum, answered or not.
STATE_REFRESH_SPACING_SECONDS = 10
# A read of the vacuum's settings that gave way to a live read which then did not
# start is tried again after this long.
DEVICE_GIVE_WAY_SECONDS = 1
# Within this long after a series of reads of a group of settings that group is not
# asked again, and a read not again this long after its own end.
DEVICE_FRESH_SECONDS = 10
# A value of core's that a control changed is held while core still shows the old
# one, until core's first update this long after the change.
DEVICE_HOLD_SECONDS = 30
# The camera's options that the robot itself told are held this long while core still
# shows older ones: two of core's slowest polls (one a minute over the cloud), as a push
# brings no camera status and core's may be the old one until a poll went through.
# Judged at core's updates, a push too.
CAMERA_HOLD_SECONDS = 120
# How long after a write of the camera's options they are read back.
CAMERA_READ_BACK_SECONDS = 2
# After a change of when the mop is washed without an answer, its interval counts as
# the robot's this long, while core shows none that is new.
WASH_INTERVAL_UNSURE_SECONDS = 60
# After a patrol the picture of the map from before it stays until the robot tells
# its map again, which comes with core's next poll (30 to 60 s), at most this long.
# Judged at core's updates, no timer.
PATROL_MAP_SECONDS = 120
# After an action of the dock (cleaning the tray, draining the robot's tank) was sent,
# no second one and no clean of ours is started until the robot shows it, at most this
# long. Judged at core's updates and at requests, no timer.
DOCK_WATCH_SECONDS = 60
# A read that found no turn in the slot this long after it was asked for is given up.
DEVICE_SERIES_SECONDS = 60
# The schedules of the vacuum are not read again this long after the last series of
# reads ended, answered or not; for the next clean on Now, not this long.
SCHEDULE_FRESH_SECONDS = 10
SCHEDULE_NOW_SECONDS = 600
# What was read this long ago is asked anew at the next request of a client, and what
# could not be read this long after it failed. Judged at core's updates, no timer.
SCHEDULE_OLD_SECONDS = 6 * 3600
SCHEDULE_RETRY_SECONDS = 3600
# A read of the schedules without a turn this long is given up, and the series with
# it; the time that others hold the control slot does not count.
SCHEDULE_TURN_SECONDS = 60
# How long after a change of a schedule it is read back: after an answer of the robot,
# and after its silence or when the first read back did not show the change yet.
SCHEDULE_READ_BACK_SECONDS = 1
SCHEDULE_READ_BACK_LATE_SECONDS = 5
# No request of a change of a schedule starts this long after the change began.
SCHEDULE_CONTROL_SECONDS = 60
# But for turning off one that the robot stored otherwise than asked: this long of its
# own, from then on.
SCHEDULE_OFF_SECONDS = 25
# As the app: how many schedules the robot has at most, its patrols not counted, and the
# id of a new one, a time in milliseconds.
MAX_SCHEDULES = 10
SCHEDULE_ID_DIGITS = 13
# A schedule that runs once is saved or turned on only this long before its time, or
# earlier.
SCHEDULE_MARGIN_SECONDS = 120

CARD_URL = f"/{DOMAIN}/roborock-dashboard-card.js"

# Core Roborock announces each coordinator it adds on this signal, formatted
# with the core config entry id.
SIGNAL_COORDINATOR_ADDED = "roborock_coordinator_added_{}"

# Dispatched by the setup once a manager exists for a vacuum, formatted with
# our config entry id; the entity platforms add the entities for it.
SIGNAL_MANAGER_ADDED = f"{DOMAIN}_manager_added_{{}}"
# As above, for the manager of a wet-dry vacuum. Of no entry: a card may wait for its
# vacuum while there is none yet.
SIGNAL_WET_DRY_ADDED = f"{DOMAIN}_wet_dry_added"
# The managers of the wet-dry vacuums of each entry of this integration, by its id.
# Its ``runtime_data`` is the list of the robots only.
WET_DRY_MANAGERS: HassKey[dict[str, list[WetDryManager]]] = HassKey(
    f"{DOMAIN}_wet_dry_managers"
)

# Version of the past map indexes. As above: another version is left untouched.
PAST_MAP_STORAGE_VERSION = 1
# The largest picture of a past clean's map that is kept; a larger one is refused.
PAST_MAP_MAX_BYTES = 2 * 1024 * 1024
# The largest layer file of a past clean (after compression) that is kept; a
# larger one is kept as a file without data, so that it is not asked again.
LAYERS_MAX_BYTES = 2 * 1024 * 1024

# Version of the files of clean rows (one row of figures per clean, kept for
# good). As above: another version is left untouched.
CLEAN_ROWS_STORAGE_VERSION = 1
# The most rows kept per vacuum; past it the rows with the lowest ids go.
CLEAN_ROWS_MAX = 10_000
# How long a change of the rows waits before it is written, as the history's.
CLEAN_ROWS_SAVE_DELAY = 10

# Version of the files of sessions of the wet-dry vacuums (their cleans,
# self-cleans and dryings, kept for good). As above: another version is left
# untouched.
WET_DRY_STORAGE_VERSION = 1
# The most sessions kept per vacuum; past it the oldest go.
WET_DRY_ROWS_MAX = 10_000
# How long a change of the sessions waits before it is written.
WET_DRY_ROWS_SAVE_DELAY = 10
# The most entries of the history in one answer.
WET_DRY_HISTORY_PAGE = 50

# The limits of the sessions of a wet-dry vacuum, in seconds. A clean shorter than
# this is a short one.
WET_DRY_SHORT_SECONDS = 30
# The most time between two sessions that follow one another in one use.
WET_DRY_CHAIN_SECONDS = 7200
# How long after a clean a missing self-clean is said.
WET_DRY_NO_SELF_CLEAN_SECONDS = 180
# The same after a time at which the schedule of the app may start the dock.
WET_DRY_SCHEDULE_GRACE_SECONDS = 600
# The percent from which a drying counts as complete: seen on an F25 Ultra, in the
# fast and in the quiet drying.
WET_DRY_DRIED_PERCENT: int = 100

# The query of a wet-dry vacuum (``wet_dry_manager.py``): at least this many seconds
# between two tries, and the most tries per start or lost connection.
WET_DRY_QUERY_SECONDS = 600
WET_DRY_QUERY_TRIES = 3
# An open session that only goes on is stored at most every this many seconds.
WET_DRY_OPEN_SAVE_SECONDS = 60

# A request to a wet-dry vacuum (``wet_dry_control.py``): how long the vacuum has to
# tell that it did it, from the send on.
WET_DRY_ANSWER_SECONDS = 10
# How long the next request is held off after a pause or a stop of a self-clean: the
# dock still collects dirty water.
WET_DRY_SETTLE_SECONDS = 3
# A stop needs a status at most this old. It would also end a clean of the floor, and a
# short loss of the connection or of a message is not seen; core's poll brings a status
# every minute.
WET_DRY_STOP_STATUS_SECONDS = 150
