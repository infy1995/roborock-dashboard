# Security policy

## Supported versions

Only the latest release receives fixes.

## What this project handles

The project holds no credentials of its own. It reads data (such as the live
clean timeline) through the core Roborock integration, and sends only read
requests to the devices. It changes something on a vacuum only when a signed-in
user taps a button of the card, or somebody or an automation of theirs changes one of
three settings of the dock through its select entity (disabled by default). Of the
buttons, Clean in an error, Pause, Resume (but for a clean that stayed on the dock), To the dock
and End and go to the dock call the core integration's `vacuum.start`, `vacuum.pause` and
`vacuum.return_to_base`, Find the vacuum calls its `vacuum.locate`, a routine
calls `button.press` on the button core made of that routine (core then asks the
Roborock cloud to run it), and Empty the bin, Wash the mop, Dry the mop and their
Stop turn its dock switches (`dust_emptying`, `mop_washing`, `mop_drying`) on
or off with `switch.turn_on` and `switch.turn_off`, as Home Assistant's own
cards do (the card option `controls: false` hides them). Nothing is sent by an update, a timer, a
reconnect or a retry. The integration also has a websocket command for settings,
rooms and zones (`roborock_dashboard/control`), which any signed-in user can
call: the integration checks each request itself against an allowlist and
sends only what that holds. That includes the settings of the vacuum, its dock, carpets,
floors and camera. Two options decide who may change these: everybody by default, and
for the camera only administrators; the integration checks it. The first also decides who
may change a schedule that the vacuum keeps. It does not hold back a call without a user, such as
that of an automation or HomeKit, which can always change the three settings of the dock that have
a select entity. Live video and the
consents given in the Roborock app are never changed. The options do not cover Home Assistant's own
action `vacuum.send_command`, with which whoever may control the vacuum there can send
it any command. The allowlist also holds the cleaning settings (suction, water,
route, passes and the mode buttons), on every model: the single settings as
the Roborock app sends them on the Saros 10R, the mode buttons by the app's
and the library's rules; and a clean of chosen rooms or drawn zones of the
current map (`app_segment_clean` or `app_zoned_clean`, as the app starts one),
only while the robot is idle or on its dock; and the reset of one part's
counter (`reset_consumable`), which any signed-in user can send too, goes in
any state of the robot, also during a clean, and cannot be undone: only the
card asks before it, the command does not; and the deletion of the settings of
all rooms (`set_customize_clean_mode` with an empty list), which cannot be undone:
only an administrator can send it, whatever the two options say, and the integration
checks that before anything else. This does not cover `vacuum.send_command` either.
The card asks before it, the command does not. It goes only while the vacuum waits, is not in the
modes Customize and SmartPlan, or maybe in one of them, and still has the settings that the user saw; and a schedule that the vacuum keeps:
turned on or off (`upd_timer`), deleted (`del_timer`) or saved, new or in place of
the one the user saw (`set_timer`), also during a clean,
only after the robot was asked for it right before. One that the robot stored for another
time or place gets one try to turn it off when a read after the save shows that. When
that is not confirmed, the schedule may still be on: check it then. Turning on one that starts no
clean, such as a patrol, takes the right to change the camera's settings too, which the
integration checks by what the robot has just answered. The schedules
were tried on a simulated vacuum only. Only the Saros 10R was checked on
a real robot (of the counters only that of the dock's cleaning tray); other
models are unverified live. Besides that, the only changes it makes are to what Home
Assistant saved: any signed-in user can add saved
obstacle photos to favorites and remove them from favorites. Deleting a photo,
also by removing it from favorites when only that keeps it, is for
administrators, unless the option "Who can change the settings of the camera" is
set to all users; the integration checks this, not only the card. Any
signed-in user can also make it ask a vacuum for the photo of an obstacle on its
map; without the option to save photos, that picture is held in memory only.

## Reporting a vulnerability

Please report it privately with
[Report a vulnerability](https://github.com/infy1995/roborock-dashboard/security/advisories/new)
(the Security tab of the repository), not in a public issue. Only the maintainer
sees the report and answers there. Do not include tokens, account data or maps.
