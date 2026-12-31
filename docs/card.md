# Dashboard card

One card, "Roborock Dashboard", shows one vacuum and fits itself to it. This page is about what it shows of a robot
vacuum, but for one section on [wet-dry vacuums](#wet-dry-vacuums).

Of a robot the card shows: its name and battery level, a "Now" panel with the
current clean or the last one, for a vacuum that keeps its own schedule a
"Schedule" panel with it, a "History" panel with the past cleans, for a
vacuum with obstacle photos a "Photos" panel with the saved ones and a "Settings" panel
with the parts and, on supported vacuums, settings of the vacuum and its dock. Its
controls, on your tap only, pause or resume a clean (and start one in an error),
end it and return the vacuum to the dock, and run the dock's actions through the core Roborock
integration's services and switches; the cleaning settings, also those of each room, a clean of the whole
home, of chosen rooms or of drawn zones, the order of the rooms, a skip, an added
area, the way back to a clean, the reset of a part's counter, setting a clean of the [schedule](#schedule), turning it on or off or deleting it, the
[settings of the dock, the carpets, the floors, the vacuum and its camera](#settings) and the dock's [maintenance](#maintenance) go through the integration's own
[control command](websocket.md#roborock_dashboardcontrol). The card also makes
the vacuum say where it is ([Find the vacuum](#find-the-vacuum)) and starts the
[routines](#routines) of the Roborock app.
`controls: false` hides all controls. The card can also [add photos to
favorites and delete them](#photos), and with saving on, a photo you open
[on the map](#obstacles-on-the-map) is saved, except
[one deleted before or one that cannot be written](photos.md#a-photo-from-the-map),
and with "Keep maps of past cleans" on, opening a past clean whose map is not
kept yet may make the integration read and keep it (see
[Map of the clean](#map-of-the-clean)).

## The views

Screenshots of the card on the made-up data of the demo.

Now in the wide layout, during a clean of chosen rooms, with the buttons of the
clean under "This clean":

![Now, wide layout, during a clean](images/card-now-wide-light.png)

Now in the medium layout (a panel of about 900 px):

![Now, medium layout](images/card-now-medium.png)

Now on a phone:

![Now on a phone](images/card-now-phone-light.png)

Choosing rooms on the map before a clean (the Clean section shows the chosen room,
and "Order" opens the [cleaning order](#cleaning-order)):

![Choosing rooms on the map](images/card-rooms-wide.png)

Schedule: the cleans that the vacuum starts by itself, and the opened one with its
time, days, rooms and mode (on a phone the list comes first, and the clean opens in its
place):

![Schedule, wide layout, one clean open](images/card-schedule-wide-light.png)

![Schedule on a phone](images/card-schedule-phone-light.png)

History: the totals and past cleans, the map of the selected clean with its path,
its facts and its timeline:

![History, wide layout](images/card-history-wide.png)

Statistics, a part of History: the cleans over time, the rooms, the obstacles, the errors
and the parts (on a phone one under the other):

![Statistics, wide layout](images/card-statistics-wide-light.png)

![Statistics on a phone, the first section](images/card-statistics-phone-light.png)

Photos: saved obstacle photos by day, the filters, and the selected photo with
Add to favorites and Delete:

![Photos, wide layout](images/card-photos-wide.png)

Settings: the settings of the dock, the carpets, the floors, the vacuum and its camera, and Maintenance with the parts:

![Settings of the dock, wide layout](images/card-settings-wide-light.png)

![Settings of floors, wide layout](images/card-settings-floors-light.png)

![Settings of the vacuum itself, wide layout](images/card-settings-vacuum-light.png)

![Settings of the camera, wide layout](images/card-settings-camera-light.png)

![Maintenance: the parts and the cleaning of the dock, wide layout](images/card-settings-maintenance-light.png)

## Adding it

Add "Roborock Dashboard" from the card picker, or as a manual card, and choose
the vacuum in the card editor. The editor's field "Vacuum" lists the devices of the
core Roborock integration, also docks and washing machines: choose a robot or a
wet-dry vacuum. The card says so if it cannot show the chosen one. A card from the picker starts with the first robot, or without
one with the first wet-dry vacuum. In YAML, a robot by its vacuum entity:

```yaml
type: custom:roborock-dashboard-card
entity: vacuum.my_vacuum
```

and any vacuum, also a wet-dry one, by the id of its device in Home Assistant, which
the editor fills in:

```yaml
type: custom:roborock-dashboard-card
device: 0123456789abcdef0123456789abcdef
```

One of `entity` and `device` is the setting you need; with both, `entity` counts, and
with neither the card asks you to choose a vacuum. A device with a vacuum entity of the
core integration is shown as a robot, any other as a wet-dry vacuum. So a robot whose
vacuum entity is disabled cannot be shown. A card that has `entity` shows that field in
the editor; clear it to choose from the list of all vacuums. Cards you already have work
as before.

`controls: false` hides every control of the vacuum (see
[Controls](#controls), and for a [wet-dry vacuum](#wet-dry-vacuums)); saved photos can still be starred and deleted.
The card editor has the same switch, "Show the controls".

`room_colors` is for robots only. `room_colors: vivid` gives the rooms of the [map](#map) stronger colours; without
it they are calm ones. The card editor has it as "Room colors", "Calm" or "Vivid";
until you choose one, that field stays empty.

## Look

The header names the vacuum, shows its state (Docked, Cleaning, …) in a pill and,
at the right, the [Find the vacuum](#find-the-vacuum) button and its battery level
as a percent with an icon that fills with it.
The pill is in your theme's primary colour while the vacuum cleans or returns,
in its warning colour for an error and quiet otherwise, with a green dot while it
is docked; on a phone it always has the line under the name to itself, so that nothing below the header moves when the state changes. A state too
long for that line, for example with a long name of a room, ends in "…", and "Now" says it in full; on a wider card a long state is not cut. While the dock works during a
clean the pill says what it does ("Washing the mop", "Emptying the bin", "Docking",
"Attaching the mop", "Detaching the mop") in the primary colour, and "This clean" says the same instead of "Docked";
on the way to the dock it says why the vacuum goes there, when the vacuum tells it ("Going to wash the mop", "Going to put the mop on",
"Going to take the mop off", "Going to change the mop", "Going to empty the bin", "Going to charge"), else "Going to the dock";
on patrol it reads "Patrol", and while somebody drives the vacuum by hand "Manual control";
a docked vacuum whose mop dries reads "Docked · drying". A docked vacuum in the middle of a clean (it went
to charge before the clean was done) reads "Charging · clean unfinished", or "Docked · clean unfinished" when it
is full or does not say that it charges. While the vacuum
cleans or a clean is paused, the pill names the room of the clean's current step, as in
"Cleaning · Kitchen" or "Paused · Kitchen", the same room that "This clean"
names; it is not where the robot stands. A zone clean has no room to name, so
the pill stays plain, as it does while the vacuum returns or is docked, once
the clean has ended (even while the state still reads cleaning, or paused on
the way to the dock), and without a room. A pause within an open clean, also on
the way to the dock, still names its room. At 20% and below the battery takes your theme's
warning colour, and it has a bolt beside it while the core Roborock integration's
"Charging" sensor says the vacuum charges. Without a level it shows "–" and an
empty icon. Each tab has an icon before its name; on a phone the icon is above it and
the tabs share the row equally.

Every part of a panel is a filled area without a border (your card's colour a
little darker or lighter), with corners as round as your theme's cards up to
12 px, and a small title: the last clean, "Before that", "In total", the timeline,
Clean, the Dock, the settings, the parts, the days of the history and of the photos, and the details and
timeline of a clean. The warnings are one tinted block in your theme's warning
colour, without a title, each with its own icon. The header, the tabs and every panel share
one width: at most 100rem, which is 1600 px at the browser's default text size
and grows with larger text, in the middle of a wider screen.

## Now

The "Now" panel is open at first. It shows the current clean while the vacuum
cleans, and otherwise the last one.

### Where things stand

"Now" has three zones, by the width of the card (not of the screen): the list
on the left (the warnings first, then [Clean](#controls) and the
[routines](#routines), then "This clean" while the vacuum cleans, the Dock and
"Before that"; in three columns "Before that" is not in the list
but under the timeline), the map in the middle, and the timeline, or the
[next clean](#next-clean) and the last one (the details), on the right.

| Width inside the card | Layout |
| --- | --- |
| below 700 px (a phone, most columns of a dashboard) | One column: the warnings, the map, Clean and the routines, then, while cleaning, "This clean", the line How to clean, the timeline, the Dock and "Before that"; between cleans the [next clean](#next-clean), the last clean, the Dock and "Before that". |
| 700 to 1299 px (for example a panel view on a laptop) | The list on the left (30% of the width, 280 to 340 px), on its right the map, and below the map (in this side column) the timeline or the last clean. "Before that" is the last in the list. |
| from 1300 px (for example a panel view on a monitor, or on a laptop with the side bar of Home Assistant closed) | Three columns: the list (340 px) on the left, the map in the middle, the timeline or the last clean (340 px) on the right, with "Before that" under it. "Now" is then at most 100rem wide (1600 px at the default text size), in the middle of the card. |

While the vacuum is on patrol it does not tell which map it is on. The last map stays then, with its floors,
furniture and dock but without the vacuum, room names and obstacles, and a line under it says that it is from before the patrol and does not
show where the vacuum is. Both stay after the patrol until the vacuum tells its map again, for about 2 minutes at
most. "Schedule" shows the same.

Without a map, the line "No map. It appears here once Home Assistant provides it." stands where the map was and the timeline or
the last clean takes the rest of that column.

### Controls

The first block of the list after the warnings (on a phone a row right under the
map) is "Clean". It starts, pauses and resumes a clean and sends the vacuum to
the dock by calling the core integration's own services, `vacuum.start`,
`vacuum.pause` and `vacuum.return_to_base`, as Home Assistant's vacuum card
does. A clean of the whole home and "Back to cleaning" go through the
integration's own command instead, so the card follows the clean from the
vacuum's first move; core's start is used for Resume, but for a clean that stayed on the dock (below),
and for Clean in an error. Nothing is sent until you tap a button, and no button asks a question: each
names what it does.

| State | Buttons |
| --- | --- |
| Docked | Clean: whole home (with several maps, the map: "Clean: whole home, Ground floor"); To the dock, off |
| Docked, a clean unfinished | Resume (it continues that clean; no choice of what to clean); To the dock, off; a note says what Resume does and, while the vacuum charges, that it may also go on by itself, though perhaps not during [Do not disturb](#settings) |
| Idle away from the dock | Clean (Resume while a clean is unfinished); To the dock (End and go to the dock while a clean is unfinished) |
| Cleaning | Pause; End and go to the dock, which ends the clean |
| Paused | Resume; End and go to the dock (only Resume when no clean is open, or while the robot's own state has not arrived; it is off until that arrives) |
| Paused on the way to the dock with a clean unfinished (to wash, empty or charge) | Back to cleaning (the robot goes on with that clean); End and go to the dock. Once the clean is known to be over, a Resume that is off |
| Returning to the dock | Pause (Resume goes on to the dock where core reports a pause) |
| Updating, emptying the bin, washing the mop | Clean (Resume while a clean is unfinished) and To the dock, off |
| On its way to wash the mop | Pause; End and go to the dock |
| Building a map | Pause |
| Error | Resume where a clean is unfinished, else Clean: whole home (it starts the whole home, whatever you chose before), with the note "Fix the problem first, then tap “Resume”." (or "…tap “Clean”."); the error stands in the warnings. On its way to the dock: To the dock, no Clean or Resume |
| Offline (also when the robot itself reports it, which Home Assistant shows as an error) | no buttons; the note "The vacuum is offline. Check that it is on and has Wi-Fi. What you see may be out of date." |
| On patrol, or driven by hand from the app or with a remote | no buttons; a sentence says so, and that you can stop it in the Roborock app. The cleaning settings are shown but cannot be changed, and [Find the vacuum](#find-the-vacuum) stays |

When the mode is Mop and the last clean ended more than 72 hours ago, a line over Clean says how many
days ago that was and that it is worth vacuuming first; on a phone the sheet **How to clean** says it too,
above the settings. Clean works as always. Patrols do not count as cleans.

During a clean, [This clean](#while-the-vacuum-cleans) holds its own buttons:

| State | Buttons in This clean |
| --- | --- |
| Cleaning | Skip: the room (or "Skip this zone", "Skip the added area"), on a vacuum that can, once the place is known; [Add an area](#adding-an-area), on a vacuum that can; Empty the bin (not while only mopping); Wash the mop (not while only vacuuming) |
| Paused, not on the way to the dock | Empty the bin; Wash the mop |
| The dock empties the bin or washes the mop | Stop emptying or Stop washing ("Stop" while it does a job of its [maintenance](#maintenance)) |
| On the way to the dock, the clean unfinished | Back to cleaning, not after you ended the clean |
| Anything else | none |

Skipping the only room of a clean ends the clean, and a line under the buttons
says so. Emptying and washing need the dock's switch of the core integration, as
the Dock section does.

The card's Resume (but for a clean that stayed on the dock, below) and Clean call core's start, which goes by what Home
Assistant last read of the vacuum and can be seconds old. So the button is off
where that could do the wrong thing: idle, or while the dock works, when the vacuum is still
bound for the dock; right after a clean ended, until Home Assistant shows it
closed; and, paused or in an error, until the vacuum's live data has arrived. It
comes back with the vacuum's next update that says otherwise. If the clean is
still reported unfinished two and a half minutes after it seemed to end (an End
that did not reach the vacuum), the next update gives the button back. After such
an End, Resume can therefore stay off until the vacuum next reports a change. A
notice that a clean can no longer be resumed stays until your next tap or the
next clean.

Sometimes the vacuum stays on its dock in the middle of a clean, as after it emptied the
bin. Resume then goes on with the clean as the Roborock app does, without core's start,
which would end the clean there. The vacuum may empty the bin once more first.

The Dock section has a button for each action of the dock where the core
integration has its switch and it answers: **Empty the bin**, **Wash the mop**
and **Dry the mop**. They show only while the robot rests on its dock and no
clean is open, and are off while it updates or builds a map, as Clean is. A tap turns core's switch (`switch.turn_on`) on, and while the dock
does it the button reads **Stop emptying**, **Stop washing** (just **Stop** while
the dock cleans its tray or drains the vacuum's tank) or **Stop drying**
and turns the switch off. The time left of drying shows beside them only while the dock dries (its
switch is on). The state of each is the switch's own, which core
refreshes after a call and then on its own schedule. Emptying the bin is noisy:
the card asks nothing first, so tap it when you mean to.

A button waits (a ring turns in it) until the state of the vacuum (for a button
of the Dock, its switch) changes, or
10 seconds after the call ended. While one waits, Clean, Resume and the Dock's
buttons that start something are off; the settings, Pause, the way to the dock and
the Dock's Stop stay on, so a running clean or dock action can always be stopped at
once. A Stop never starts anything: when the dock finishes just before your tap,
the button takes no start for a second. If the vacuum does not confirm, a notice in the warnings says what may have
happened ("The vacuum didn't confirm pausing. It may have stopped anyway."): the card
sends nothing again, so look at the vacuum or its app before you tap once more.
The notice goes when the vacuum's state changes or the connection comes back.
The buttons follow the state that core reports, which it refreshes after a call
and then on its own schedule. So that the state does not lag, about 5 seconds
after a call went through (a button, a routine, an action of the dock, a clean of
rooms or zones, the whole home, the way back to a clean or a job of the dock's [maintenance](#maintenance), never a setting, a part's counter, a change of the schedule, the order of the rooms, a skip, an added area or Find the vacuum) the card asks the integration once to have core read the
vacuum again, if the call still waits for the state; when that works, the state
follows within seconds; when the integration declines it (it refuses while core
does not hold every map of the vacuum, or when core's last update failed) or the
read fails, the state follows core's normal schedule as before. A button may
still take a little while to change.

#### Find the vacuum

The round button in the header, before the battery, is **Find the vacuum**: it
calls core's `vacuum.locate` once, and the vacuum says where it is. It is there
on every tab and in every state, also while the vacuum cleans; not with
`controls: false`, nor while the vacuum is offline. A ring turns in it until
Home Assistant answers, and nothing else happens in the card. If the call fails,
a notice under the tabs says "The vacuum didn't confirm; it may have made a
sound." until you tap the button again or open another tab.

#### Routines

Under Clean, the **Routines** section has a button for each routine you made in
the Roborock app, under the name Home Assistant shows, as core's integration
makes a button entity of each. A tap starts it (`button.press`; core asks the
Roborock cloud to run it), with no question first. The section shows while the
vacuum is docked or idle with no clean open, and not with `controls: false`; its
buttons wait while the vacuum does its dock work, updates or builds a map, and
while another button waits. A routine whose button you disabled or hid in Home
Assistant is left out. After you make or rename a routine in the app, reload the
core Roborock integration (or restart Home Assistant): it reads the routines
when it starts. If the call fails, a notice in the warnings says "It is not known whether the routine started. Check what the vacuum is doing."

#### Cleaning settings

On a wide or medium card, the Clean section has the cleaning settings above its
buttons, one row each, as the Roborock app offers them for your vacuum and its current
mode: **Mode**, **Suction**, **Water** and **Passes and route** (only Route
where the vacuum does not keep its passes, or only Passes where it has no
route). Suction and Route list their options in the app's order. Each row names its value ("Max", "Low, 5", "×1, standard"). A tap on a
row opens its choice right under it, one row at a time, and a tap on an option
applies it at once: the card sends it to the vacuum through the integration's
control command, and nothing is sent before you tap. The water of a vacuum with
the app's slider is a slider of 30 steps with the marks 5, 15 and 25: a drag
sends the step where you let go. While the vacuum reports no water level, or
an old level outside the slider, the slider shows no thumb and no fill: drag
it, or click a step past the first one (with no level reported, a click on the
first step chooses nothing; with an old level it chooses step 1). With
the keyboard, arrows move it and the step is sent a second after the last key,
or at once on Enter or when the slider loses the focus. While you drag it, a
bubble over the thumb and the Water row show the step under it ("Medium, 15"),
so that you can stop on the one you want; a drag that sends nothing (the
vacuum's value changed meanwhile) shows the vacuum's value again. After a send
the thumb stays on the step you chose until the vacuum answers. A tap on the option
already chosen sends nothing.

On a phone the Clean section has one row, **How to clean**, in place of the rows,
framed like the other sections of the card and under the buttons (during a clean under "This clean"): it names the settings in one line ("Vac & Mop, suction: max,
water: 5, ×1"). A tap on it opens the sheet **How to clean** from the bottom of
the screen, with every setting as a group of options (the same choices as the
rows, the same water slider). A choice applies at once and the sheet stays open;
the notice of a choice the vacuum did not take shows at the top of the sheet. The
title, the notice and Clean stay in view while the settings scroll between them.
While the vacuum is docked or idle, **Clean** at the bottom of the sheet starts
a clean and closes it; during a clean the sheet has no Clean. Close, Esc or a tap
beside the sheet close it, and the focus goes back to that line. It
is dimmed and opens nothing while the rows would be; a vacuum whose settings the
card cannot change shows the line without a way on. The card reads the mode while
the sheet is open, as it does while the rows are on screen.

- **SmartPlan** and **Customize** set suction, water, passes and route
  themselves: under Mode the card says so, and shows no other row, except in
  Customize the [settings of each room](#settings-of-each-room).
- A vacuum with **Vac followed by Mop** reports that mode like Vac & Mop, so
  while the settings are shown the card asks the vacuum for its mode (a read,
  which changes nothing): when they come on screen, when a setting changes and
  when core's state of the vacuum turns to cleaning (also when it resumes from a
  pause; a clean that starts while a read runs gets one more read after it). Until the vacuum has told the mode,
  Mode shows a dash and "The vacuum hasn't told the mode yet.", it and the
  passes cannot be changed, and the other rows work. A tap on Mode or on that
  line asks the vacuum once more; if it answers busy or not at all, Mode stays
  as it was: tap again a little later. A tap on Mode while the card reads the
  mode on its own waits for that read and asks once more only if it did not tell
  the mode. A choice tapped while a read runs waits for it and is then sent
  once. A tap right after "The vacuum hasn't told
  the mode yet." or while another open card reads the mode may be told the
  vacuum is busy: tap again. A mode changed in the app while the vacuum is docked, that changes no
  value, shows the old mode until the settings are opened again or a clean
  starts.
- The passes of a vacuum that does not keep them (it takes them with each clean)
  are not shown: a clean of chosen rooms from the card cleans each room once on
  such a vacuum.
- A choice shows a ring in its row, with the new value, until the vacuum's
  value changes, at most 10 seconds after the vacuum took it; one the vacuum does not take ends at its answer. You can
  change other settings meanwhile: the card sends the changes one after another, in the
  order of your taps, and the ring of a change that waits its turn is dimmed. Tap
  another value of the same setting, and only the last one goes. After a change
  of the mode the suction, water, passes and route wait until the vacuum has taken
  it, as they depend on the mode. Until all is sent and shown, Clean, Resume and
  the Dock's buttons that start something are off; Pause, the way to the dock and
  a Stop stay on. Pause and "End and go to the dock" drop the changes not sent yet.
  A change is also dropped, with a notice, when it could not go within a minute,
  the connection was lost, the mode changed or the vacuum does not offer it any more. The rows are also off, dimmed, while the robot updates, builds
  a map or is in an error (then the section shows them beside its buttons and note); dock
  work, a clean and a pause change nothing.
- When the vacuum does not take a choice, a notice in the warnings says what
  happened: "The vacuum didn't confirm the new suction. Check what is set now.", "The vacuum is busy. Try again in a moment.", "Couldn't change "Suction"." (in a state where
  the robot refuses settings, for example while it is driven by hand), "The change
  of "Water" was not sent. Try again." (it was dropped before it went), or, for a mode whose values went partly through, "Changed:
  Suction. Not confirmed: Water and route.". The card sends nothing again. The
  notice shows also when the value changed meanwhile, and goes with the next
  choice of that setting or tap of a button, or when the vacuum's state changes or
  the connection comes back; the answer to a choice that a newer one of the same setting followed
  gives none (a change of the [settings of the rooms](#settings-of-each-room) always tells its answer). Each setting has its own notice.
- A mode button also sends the suction, water and route you last had in a
  regular mode, as the app does, so that a mode comes back with them. The card
  keeps them in memory only.
- A vacuum whose settings cannot be changed shows the rows as values only.

#### Settings of each room

In **Customize** the vacuum cleans each room with settings of its own. On a vacuum that has
them, the card shows a row **Room settings** under Mode (on a phone in the sheet How to
clean). Changing them and cleaning rooms with them were tried on one real vacuum, a Saros 10R; the
settings of zones on a simulated one only.

![Settings of each room, one room open, wide layout](images/card-room-settings-wide-light.png)

- The row counts the rooms without settings ("1 not set"). Open, it lists every room of the
  map with its mode, suction, water, passes and route in one line. A room without settings
  says "Not set", and what it would get where Clean starts the rooms with their settings, or once you open it.
- Tap a room to change it: all its choices open at once and each applies at once. The first
  change of a room without settings saves all of its choices. The card sends changes one after another and
  puts the ones that wait together; Clean waits until they are saved.
- The settings can be changed while the vacuum is docked or idle and has no clean open; during
  a clean, or while the dock works, you can only look at them.
- They are saved over the Roborock cloud. While the vacuum itself is off the cloud and Home
  Assistant is not, they cannot be saved from the card. When Home Assistant has no connection
  to the cloud either, the card tries your local network, where the vacuum usually does not answer.
- If the settings changed meanwhile, in the Roborock app or on another dashboard, the card
  sends nothing, shows the new ones and says so.
- **Suggest settings**, above the row Room settings, suggests settings for all rooms at once. It takes the
  place of the settings and changes nothing on the vacuum until you tap **Save**.
  - **Quicker**, **Usual** and **More thorough** differ only in the passes. Each shows about how long
    the cleaning takes, without the time at the dock, once the past cleans tell enough.
  - Each room shows its suction, water and passes as small levels, and why: its kind ("Max:
    kitchen"), its floor, how often it is cleaned, settings that it keeps, or what is usual in your home. What would
    change is in colour, with a dot before it. A room that the vacuum only vacuums is never suggested water.
  - Tap a room to see all reasons and what it has now, to change it, or to **Leave as it is**.
  - After a few cleans the suggestion goes by how the vacuum cleans in your home; until then it is a basic one.
  - Some vacuums keep settings for at most 16 rooms. The card says how many rooms to leave as they are.
  - A clean that begins, another mode, choosing Zones, another map or changed rooms on it close the suggestion without
    saving. If the settings were changed elsewhere meanwhile, the card says so and you save again.
- **Delete the room settings…**, the last row of the list, deletes the settings of all rooms, which cannot be
  undone. Only administrators of Home Assistant can do it, whatever the options on who can change settings say; for
  others the row is dimmed, with a line that says so. A page names the rooms, and its red button works only once you turned on the switch
  "I understand that this cannot be undone".
  - The vacuum first switches to **Vacuum**, then the settings are deleted. You can choose another mode afterwards.
    Schedules and routines that use Customize then clean these rooms with the defaults.
  - Settings of rooms that are not on this map, if the vacuum keeps any, go too.
  - The page closes, and the switch is off again, when you close the sheet, open another tab or leave the page.
  - They are deleted over the Roborock cloud only: without it the mode changes and the settings stay.
  - If only the mode changed, the card says that the settings are still there: turn on Customize and try again. If the
    vacuum did not confirm the deletion, it says that too. It never tries again by itself.
- "Not read" means that the vacuum did not tell its settings: tap the row to ask again. Without
  the rooms of the map (see [Choosing rooms](#choosing-rooms)) there is no row.

Clean in Customize:

- **Chosen rooms** are cleaned with their settings, on a vacuum that takes such a start. A line
  under the buttons names the chosen rooms without settings, which get the default ones. While
  the settings are not read, Clean is off.
- **Zones** have one set for all of them, **Zone settings**, in the place of Room
  settings. It starts with the defaults, is kept by the card only until the page is loaded
  again, and changes nothing on the vacuum until you tap Clean. On a vacuum that offers water off or
  suction off as a level, such a choice also changes the mode shown, as Vacuum with water is Vac & Mop.
- **Whole home** goes as before. A line names the rooms without settings, for which the vacuum
  itself decides. On a phone it is there only once the settings were read, that is
  after you opened the sheet.
- When the card or the integration has seen that the mode changed before the start, nothing
  is started and the card says so. A change made in the Roborock app that Home Assistant has not
  read yet is not seen: the start still goes, with the settings shown.

#### Choosing rooms

While the vacuum is docked or idle, "What to clean" at the top of the Clean
section (on a phone in the Clean section under the buttons) offers **Whole
home** and **Rooms**. With Whole home the map has the names of the rooms on it (read only).
In Rooms:

- the names of the rooms, on the map already, become buttons, and the line "Tap rooms to choose
  them" stands over its corner until one is chosen. A tap inside a room, or on its name, chooses it; a
  second tap takes it back. A tap on an obstacle's pin still opens its photo.
  With the keyboard, Tab reaches each room's name and Enter or Space chooses it.
- A chosen room has a check before its name, or its number in the
  [cleaning order](#cleaning-order), and a ring inside its walls; the other rooms are grey. The order
  of the taps does not count, as in the Roborock app, which sends the same
  command: the vacuum cleans the rooms in the order stored in it. Only in Customize, on a
  vacuum that starts rooms with [settings of their own](#settings-of-each-room), the card sends the rooms with a
  number first, by it, and then the others in the order of the taps.
- Clean names what it cleans: "Clean: Bedroom, Living room", from three rooms
  "Clean: 3 rooms". With no room chosen it reads "Choose rooms" and is off.
- A tap on Clean sends the rooms through the integration
  (`roborock_dashboard/control`, `app_segment_clean`) with the passes shown in
  the settings, where the vacuum takes passes with a room clean; otherwise, and
  in Vac followed by Mop, each room is cleaned once. In Customize, on a vacuum with such a
  start, each room goes with the passes of its own settings.
- When the map changes (another floor) or its rooms change (divided or merged
  in the app, which gives them a new version), the choice is cleared and Rooms
  stays: choose the rooms again. If the rooms changed after the tap on Clean,
  the card says "The map changed. Choose the rooms again.", sends nothing and
  clears the choice.
- While the integration has no rooms of the map (a rotated map, or no map
  data yet), Rooms is off with the line "The rooms of the map are not known
  yet." If that happens in Rooms (also for a moment while the card reads the
  rooms again, after a reconnect), Rooms stays chosen, the chosen rooms are
  cleared and Clean is off until the rooms are back and you choose again; the
  card never switches to the whole home on its own.
- On a narrow map a long room name is cut with an ellipsis where it would reach
  the next name; its full name is its label. The pins of the obstacles are not on the map while you choose rooms or
  their order; they come back with Whole home.
- In Customize the rooms are cleaned with [settings of their own](#settings-of-each-room).
  A vacuum without such a start takes them as in any other mode. If the card or
  the integration sees that the mode turned to Customize or to another one just before the start,
  nothing is started and the card asks you to check it; a change in the Roborock app that Home
  Assistant has not read yet is not seen.

The card asks the integration for the rooms of the map when it first shows the
controls (also when they turn on), after every reconnect, when it switches to
another vacuum and when the rooms change. After a reload of the integration, which may not know the rooms yet,
it asks again, three times in all. It asks the vacuum nothing for them.

#### Cleaning order

A vacuum that keeps an order of the rooms has **Order** at the right of the head
of the Clean section (on a phone, of the section with the settings), while it is
docked or idle. It opens the map with the stored numbers:

- A tap on a room without a number gives it the next one; a tap on a numbered
  room takes its number, and the later ones move up. With the keyboard, Enter
  or Space does the same.
- **Start over** removes all numbers, **Cancel** leaves without saving.
- Rooms without a number are cleaned last; with no number at all the vacuum
  chooses the order itself.
- **Save** sends the order to the vacuum, over the Roborock cloud, which usually takes
  about a second. If the vacuum does not confirm it, open the order again to see what it
  keeps. While the vacuum itself is off the cloud and Home Assistant is not, neither this
  nor the [settings of each room](#settings-of-each-room) can be saved from the card.

The card asks the vacuum for the order as you tap Order; the ring on it says
that the editor is coming. Where the order cannot be read, the editor does not open and the card says so.
If the rooms of the map change while you edit, the editor closes. In Rooms the
chosen rooms show their numbers instead of the check, counted among the chosen
ones; a room without a number keeps the check.

#### Drawing zones

Where the integration can place a zone on the map (it knows how the map lies in
the vacuum's own coordinates), "What to clean" also offers **Zones**. In Zones:

- On a wide or medium card you draw on the map itself: drag on the map to draw
  a zone, drag a corner to resize it, drag inside it to move it, and its ×
  removes it. Add zone, in the map's lower left corner, puts a 2 m square in
  the middle of the part of the map you see (beside the other zones where
  there is room, else in the middle over them), for a touch screen or the
  keyboard. Zones snap to the vacuum's 5 cm
  grid, so the size shown is the size the vacuum gets. While you draw, a drag of
  the mouse no longer moves the map, nor does one finger on it; two fingers still move and zoom it, and one
  finger beside a map that you moved or zoomed moves it. A zone dragged onto the
  empty margin beside the map can be partly or completely hidden; zoom out to see all of it.
- On a phone the zones stand on the map, and **Edit zones** ("Add zone" while there is none) opens the map full
  screen to draw them with a finger. **Done** keeps them, the close button drops
  the changes.
- Each zone shows its number and its size in metres. At most five zones go in
  one clean.
- With the keyboard, Tab reaches each zone: the arrow keys move it, Shift with
  the arrow keys resizes it, Delete removes it.
- A zone with a side under 0.5 m, or one that covers no room of the map, turns
  orange with "too small" or "no room", and Clean is off ("A zone is too small",
  "A zone covers no room") until you fix it. With no zone Clean reads "Draw a
  zone".
- Clean reads "Clean: 2 zones" and sends the zones through the integration
  (`roborock_dashboard/control`, `app_zoned_clean`) with the passes shown in the
  settings; in Vac followed by Mop each zone is cleaned once. In Customize they
  go with the [Zone settings](#settings-of-each-room).
- Another map, a change of its rooms or a reconnect clears the zones, as it
  clears the chosen rooms; Zones stays chosen. If the vacuum refuses the zones,
  the card says why (the map changed, a zone too small or outside the map, too
  many zones, or the mode turned to Customize) and sends nothing else.
- When the vacuum is doing something else (it cleans, returns, washes the mop,
  or a clean is not finished) as the rooms or zones reach it, the card says "The
  vacuum is busy now. Try again when it's free."

#### Adding an area

While the vacuum cleans, **Add an area** in "This clean" sends it to one more
place right away; then it goes on with the rest. A vacuum that cannot do this
has no such button. It is off while the rooms of the map are not known or there is no map.

- Drag on the map to draw the area. It has the handles, the size and the keys of
  a [zone](#drawing-zones); a new drag replaces it. **Add an area** in the map's
  lower left corner puts one in the middle of the part of the map you see, for
  touch and the keyboard. On a phone the map opens full screen for it.
- **Clean this area** sends it through the integration
  (`roborock_dashboard/control`, `app_start_replenish_clean_area`). It is off
  without an area, for one with a side under 0.5 m ("The area is too small") or on
  no room ("The area covers no room"), and while the vacuum is paused or on its way
  to the dock. **Cancel** drops the area; Pause and End stay where they were (on
  a phone after Cancel).
- The area stays in its place of your home while the map grows. While the card
  waits for the rooms of a new map, the area is hidden for a moment and nothing
  can be sent.
- While an added area is being cleaned, the new one replaces it; the card says so.
- If the vacuum refuses it or does not answer, a notice says why and the area
  stays for another try. When the clean ends or the map changes to another one,
  the drawing closes, also with a notice.

### Warnings

Warnings come first: at the top of the list, and at the top of the page on a
phone. They are: not enough clean
water, the clean water tank empty, the dirty water tank full, an error of the
vacuum and an error of the dock. Errors are worded by the card, in the
card's language, as in History ("Vacuum: Main brush jammed"; in Polish an error
of the vacuum has no such word before it, as many names already begin with
"Robot"); an error the
card has no name for shows Home Assistant's words. A code that the
integration does not know says "Unknown error. Check it in the Roborock app."
(or "Unknown dock error. …"). A code that the library lacks but the Roborock app
names (for example 46 or 57) has its name in History and in the timeline, but on
Now it reads "Unknown error", as core gives no number there. When the dock's
error says the same as a tank
warning, it is shown once. Without a warning nothing takes their place, and a
warning that comes or goes changes nothing else: the map keeps its zoom and the
steps stay open.

Many warnings carry a line of advice under their name, what to do first, for
example "Take the brush out, remove hair and clean its ends." under a jammed
main brush. The water tank warnings have one too. An error without advice reads
as its name alone, and History and the timeline show none: the error is past
there.

Under the warnings, in plain text and with no icon, stands what the vacuum reports of its
map: that the dock is not where the map shows it, or that the map has changed a lot. Neither
is a fault. The card cannot change the map: check it in the Roborock app.

### While the vacuum cleans

- "This clean, since 11:41" is a section of its own: the room being cleaned, or
  the state of the vacuum if the room is not known, in large type, and how far the
  clean is on its right with a thin bar below, where the robot reports it. While
  the robot is in a zone of a zone clean, the room reads "Zone cleaning", as in
  the Roborock app. Under them the area and the duration of the clean, each only
  once the robot reports it: at the [start of a clean](entities.md#when-a-clean-starts)
  they are not known yet, and the section then holds only the room and the start
  time, if known. After a clean of the whole home, rooms or zones that you started
  from the card, the section shows from the robot's first step, also while the dock
  still prepares it (attaching or washing the mop before it leaves): the state
  of the vacuum in large type and the dock's steps in the timeline, while the
  pill of the header may still read Docked, as the core Roborock integration
  reports it. If the robot does not start after all (it goes back to charging
  or reports an error), the card shows what it showed before. On a trip to the
  dock and while the dock works, the large line says that instead of the room
  ("Going to wash the mop", "Going to empty the bin").
- While the clean is paused and the vacuum tells it, a line under the figures says in about how
  many minutes the vacuum may end the clean by itself, or that it may do so soon. It is not
  there while Home Assistant does not reach the vacuum.
- Under them stand the [buttons of the clean](#controls): skipping the place,
  [adding an area](#adding-an-area), emptying the bin, washing the mop and going back to cleaning. A tap sends one
  command for what the card showed. After Skip the buttons come back with the new
  place, at most 10 seconds after the answer. If the vacuum is already somewhere
  else, nothing is skipped and a notice says so.
- The "Timeline" section shows the steps of the clean, with their times, running
  down in time: the oldest on top, the newest at the bottom, with the note
  "since 11:41, all steps". A step such as the start of a room
  carries the smaller steps that followed it. The start of a clean says what
  kind it is (the whole home, a zone or chosen rooms), and a second line names
  the cleaning mode asked for, then its suction, water, route and passes (one pass is not said). The
  start of a room says only what differs from what was said last, for example "Suction: max", and nothing
  where all is the same; back to one pass it says "Passes: 1". The room being cleaned has all its settings. A room
  whose settings the vacuum did not tell says "Settings not known"; of several such rooms in a row only the first one says it, and the one being cleaned. A start in SmartPlan reads just
  "SmartPlan" and one with custom settings is named alone. The start of the room being cleaned reads "Kitchen, in progress".
- All steps are shown, without a button for earlier ones. Where the list scrolls
  it follows the newest step, and its title stays in place.
- "Before that" (the cleans before this one) stays while the
  vacuum cleans, and so does the row Maintenance of the [Dock](#this-clean-and-dock).
- During a clean of chosen rooms, also while it is paused, the rooms that are not
  among those the robot reports for the clean are grey on the map. In such a clean and in one of the
  whole home a ring marks the room the vacuum is in. The names of the rooms stay on the map,
  read only. Nothing on it can be tapped but the
  obstacles, and no choice of rooms is drawn, also when Clean or Resume comes back
  during the clean (a mop wash, a recharge on the dock). The ring goes by the
  vacuum's place on the map, which may lag a map refresh, while the state
  names the room of the clean's current step, so the two may differ for a
  moment. There is no ring while that place is in no room or in a room outside the clean,
  and while the vacuum is on its dock or on the way to it.
  No room is grey in a whole-home, zone or spot clean. The rooms of the clean come from the map the vacuum last sent,
  so they show with its next map refresh. Until then the rooms you chose stay
  marked as the rooms of the clean from the moment you tap Clean; they go if
  the clean is refused or ends, or after a minute if it never starts.

The robot reports far more steps than are worth reading, so the card follows
what the Roborock app shows. It also points out problems, marked in your theme's
warning colour (darker in a light theme, so that it can be read): a robot error
by name, and a mop wash that did not finish with the reason. A skipped room, zone
or added area has the icon of Skip ("Skipped: Kitchen") and is no warning, as the robot does not say
who skipped it. An area added during a clean reads "Added area" in the header,
in "This clean" and in the timelines. Some steps carry a second line, such as the mop wash
mode or the settings of a clean or a room. The mop water of a room shows as its
range name and the step of the robot's slider, for example "low, 5", as the
setting rows name it; a value outside the slider shows its name or its number. A mop wash mode the app does not name gets no second line.
A change of settings during a clean is a step of its own at its time, also in the middle of a room, when the
vacuum tells it; one that it does not tell shows at the next room, by what differs there. The step names what changed, as the app does: the
cleaning mode (for example "Vac & Mop" or "SmartPlan"), the suction, water and
route it switched to, or the number of passes, and whether it was changed by
hand or by voice. A switch to another mode lists the new mode's settings and
passes after its name, except for a smart or custom mode, which is named alone.
A change to exactly the same settings, and a change that carries no setting,
are not shown.
The dock's water steps have their own titles: the on-board dirty water tank
draining, autonomous mop washing at the dock, and the robot water tank
refilling. The names of the suction, water and route settings follow the
Roborock app for a model with a vibrating mop (water values 0 to 9 still come
from that table); the app may word them differently for other models. On a vacuum
without the mode Mop the lowest suction reads "gentle", not "off (mop only)",
and a step with it and water is "Vac & Mop". The
Polish texts are the card's own wording, not the app's: one name for each mode
everywhere, for example "Odkurzanie i mopowanie".

A vacuum without the live clean timeline shows "This clean"
and says that it reports no steps (see
[Robot support](entities.md#robot-support)).

### Between cleans

The state of the vacuum is the pill of the header. While the dock cleans its tray or
drains the vacuum's tank (see [Maintenance](#maintenance)) it says so, and the Stop in
the Dock section ends it. The [map](#map) is in the
middle, and the last clean in the [clean history](entities.md#clean-history) is
a section of its own on the right: its title "Last clean", a headline with the
day and time it began, the area including repeated passes and the duration (for
example "Today, 16:15, 25 m² in 15 min"), and how it ended, as an icon with its
word. "Details" opens that clean in the history. Below the headline are its
steps as the history has them: its last room with the newest small steps, and
"Show earlier" for the rest on a phone, while a wider card shows all of them.
They are read from what the integration stored, without asking the robot (for the
clean that just ended, from the steps it read while the clean ran, maybe without
the last ones of the dock), so
they are missing while the timeline of the clean has not been read yet or cannot
be read, and for a robot without timelines of past cleans. Where something stands under
them that they would push down (on a phone, and in three columns that scroll), steps that come
later show only when you open Now again; "Details" has them before. While the history is
still empty the card says so, or that older cleans are being loaded.

"Before that" lists the three cleans before the last one, each with its day and
start time (today, yesterday, or a short date such as "Sat 13.06, 10:00", with
the year at the end for an older year), area and duration, how it was started,
and an icon for how it ended (a check mark or a warning triangle); select one to
open it in the history. A "History" link beside the title opens the tab. With no
History tab the rows are not buttons and there is no link.

### Next clean

When your vacuum keeps its [schedule](#schedule) itself, "Next clean" stands above the last clean: when the vacuum
starts next by itself ("Today, 21:00", "Tomorrow, 07:30", or a day further with its date, up to
7 days ahead), what it cleans and in which mode. The time is that of the vacuum's own clock. "Schedule"
beside the title opens that clean in its tab. Cleans whose time the card cannot read are
counted in a line ("Not counting one set up in the Roborock app."); when there is no other, the section says only
"Set up in the Roborock app". It is not there while a clean runs or is not finished, without a clean in the next 7 days, or
when the schedule or the vacuum's time zone could not be read. The schedule is read when "Now"
comes on the screen, at most every 10 minutes, so a change made in the Roborock app can show up later.

### This clean and Dock

"Now" shows what the core Roborock integration's own entities tell about the
vacuum and its dock in sections of their own: "This clean" while it cleans, and the
Dock. The values are read-only; the Dock has buttons for dock
actions (see [Controls](#controls)) and a row that opens [Maintenance](#maintenance).

| Section | While the vacuum cleans | Between cleans |
| --- | --- | --- |
| This clean | The room, how far the clean is, its area and duration, and the buttons of the clean (see [Controls](#controls)) | – |
| Dock | The row Maintenance | Charging, while the vacuum waits for [off-peak hours](#settings) to charge to full, and from when, if known; time left of drying the mop, while it dries; the floor cleaning solution, while it is empty or removed; the buttons of the dock's actions (see [Controls](#controls)); the row Maintenance |

- **Maintenance** says in one line how the parts are: how many to replace or to clean, else how many
  soon, else "State of the parts unknown" while Home Assistant does not tell it for at least one part, else "Everything is fine".
  It turns amber when a part is due. A tap opens the parts in Settings.
- **Floor cleaning solution.** While the core Roborock integration's sensor of
  the dock reports it, the Dock reads "Floor cleaning solution: empty or
  removed". It is information, not a warning: nothing appears at the top of Now.
  The sensor cannot tell an empty container from one that was taken out. If you
  do not use the solution and want the row gone, disable that sensor ("Cleaning
  fluid" of the dock) in Home Assistant.
- A value that Home Assistant does not have (no such entity on your vacuum, or
  one that is disabled, unavailable or unknown) is left out, and so is a section
  with nothing in it. Only a part whose sensor is unavailable or unknown stays, and says "no data". The state and the battery are not repeated: they are in
  the header.

The values come from the entities of the core Roborock integration on the
vacuum's device and on its dock device; nothing is asked of the robot for them.

### Map

"Now" shows the map of the vacuum: in the middle of its zones.
Between cleans it is the vacuum's current
map, not the map of the last clean. The card draws it itself, from the map that the core Roborock
integration holds, so it changes when that integration reads a new one:

- **Rooms** each have one of ten colours, calm by default or vivid (see [Adding it](#adding-it)). As long as your rooms stay the same and there are up to
  ten, each has its own, the same in Now, Schedule and History; adding or removing rooms, or having more than ten, can change a room's colour. Where the vacuum knows what a
  floor is made of, it has planks or tiles. Darker spots are where the vacuum saw something stand.
- **Carpets** are hatched, and **furniture** is a grey shape, with an icon where there is room for it.
- **Dirty places** are soft brown areas with a brown icon in the middle: dots for dry dirt, a drop for wet. Under the map
  stands how many there are of each. The card shows those that the vacuum tells with its map; when it tells them is up to the vacuum. A tap on one is a tap on the room.
- **The way** of the vacuum is there during a clean, not between cleans: a faint line where it cleaned, dots where
  it only drove, and a lighter floor where it mopped.
- **The zones** of a zone clean are dashed, and a blue pin with a white dot marks the place that you sent the vacuum to, while that job runs.
- **The vacuum** lies on top of everything, and its dock is drawn from above: a green
  tower with a bolt, and the light ramp that the vacuum stands on.

The colours are the card's own, in a light and in a dark theme. The map options of the core Roborock integration do not
change this map; they still change its own image entity.

In some cases the card shows the picture of that image entity instead, as it did before 0.22.0: when the
integration cannot make a drawing of the map (for example of a rotated one), refuses it or is older than the card, when
the browser is too old for it (Safari before 16.4, Firefox before 121, Chrome and Edge before 105), and when the drawing arrived damaged or cannot be drawn. See
[Troubleshooting](troubleshooting.md#the-map-is-a-picture-or-looks-wrong). The maps in History of
cleans and patrols that were kept before 0.22.0 are pictures too ([Map of the clean](#map-of-the-clean)).
On a picture the rooms you did not choose dim instead of turning grey, and the ring of a clean is there only in a
clean of rooms and goes by the core integration's current room sensor.

The core integration reads the map when the state changes, and right after a
clean the robot's own map may still show it where the clean ended. So once
per clean, from about 20 seconds to a minute after the robot starts charging
on its dock, Roborock Dashboard asks the core integration to read the map once
more, so that it shows the robot on its dock (see
[Troubleshooting](troubleshooting.md), the lines that start with `Map of`). It does the same when the vacuum says that it
saved its map, for example after you changed a zone in the Roborock app or as its dock
starts to dry the mop.

Where the map stands goes by the width of the card, see
[Where things stand](#where-things-stand). In a card the map is as high as its
width gives it, up to a cap: 28 rem (448 px at the default text size) in one
column, 30 rem in the side column (from 700 px inside the card; it does not grow
with the window) and, in three columns (from 1300 px), the larger of 28 rem and
the height of the window less 14 rem. So that a scrollbar cannot make the card jump to
and fro, it returns to a narrower layout only 24 px below the width at which it
took the wider one, also the three columns from 1300 px. In a
[panel view](#panel-view) the map is as large as its place holds instead.

The map is drawn without the empty space around the rooms. If a picture has empty, transparent margins, the card cuts them
off, all but a small border, so the map is drawn as large as its room allows. A
picture without such margins, or one that the browser does not let the card
read, is shown whole.

The browser remembers the shape of each map (not that of a past clean), so that nothing below the map moves while
it loads. The first time it shows a map, and when the map has a new shape, the
page may still move once.

The whole map is drawn a little smaller than its place on the card holds it
(four fifths of it), in the middle, with a margin all round. Zooming starts from
that size: the map can be made smaller, down to half of it, and larger, up to about
6 times (6.25 times the map as drawn, which is 5 times the place it has).
The three buttons, on a small rounded bar inside the map in the lower right corner of that whole place, which they do
not leave when the map is zoomed, zoom in, zoom out and show the whole map
in the middle again. Zooming in or out with them stops at the whole map on the way. The margin makes it less likely that they cover a corner of the map: it
clears them where the place is about 400 px high or more; on a lower map the
corner of the map may still lie under them; move the map to see it.
The frame is as wide as the map's place on the card (in a
[panel view](#panel-view) as high as its column too); the whole map lies in the
middle of it, and a zoomed one spreads into the empty sides. You can move the map
in every direction at any size, also past its edges, until half of it (or of the frame, if that is
smaller) is left across or down, so it never leaves your sight, and down only so far that the upper half of a
small map stays clear of the buttons. Once it is zoomed or moved, the
Tab key reaches the map as well, before its pins (if it has any) and its buttons, and the arrow keys move it by a tenth
of the frame. Zooming enlarges the map the card already has, which stays sharp, and asks Home
Assistant for nothing. While you move or zoom the map, what is drawn on it stands still and taps do nothing. Pins keep their size, so on the smaller whole map they lie
closer together, and more of them join into groups until you zoom in. On a map made
still smaller a name, or the days since the last clean, is left out where it does not fit its room.

The zoom is remembered: it stays when the map is redrawn, when you look at the
history and back and when the page is loaded again. It is kept in the browser,
so each device has its own, and for each map apart; showing the whole map
forgets it. The zoom is a share of the whole map as it is drawn now, so a zoom
that was remembered before the margin was added looks 20% smaller. A frame of
another size, as after turning a phone, shows the same place as far as it can
and keeps it. In a browser that does not let the card
store anything, it lasts only until the page is loaded again.

With a mouse, hold Ctrl and turn the wheel over the frame to zoom at the pointer
(a pinch on a touchpad does the same in most browsers), drag the map to
move it and double-click it to show the whole map again; a click that ends in a
drag is not a double-click. Without Ctrl the wheel scrolls the page as usual,
except in a [panel view](#panel-view) whose columns scroll on their own: there
the page does not scroll, and the wheel alone zooms the map, though turning it
sideways does not. On the way out the wheel stops at the whole map; turn it again after a moment to make the map smaller.

On a touch screen, pinch the map with two fingers to zoom and move it, and drag
a map that you zoomed or moved with one finger. One finger on the whole map in the middle
scrolls the page as usual, and a pinch on the map does not zoom the page. A
double tap does nothing; to show the whole map again, pinch it back to about that size or use
its button.

A click or tap on an [obstacle pin](#obstacles-on-the-map) opens it. A drag or a
pinch that starts on a pin moves the map as anywhere else and opens nothing, and
a double click on a pin does not show the whole map.

The card asks for the map only while the card can be seen: it is on the
page and in view, in a browser tab that is shown, and Home Assistant is
connected. The rest holds for the picture, which also needs an open panel with a map. While Home Assistant restarts or the Roborock
integration reloads, it does not have the map for a moment, and it counts a
request for it then as a failed login, which can ban the address if you set a
limit for that. The address of the picture also carries a token that changes
every few minutes, and an old one is refused. The card therefore sends no
request otherwise, and when it is seen again it asks for the current picture
only. A map that cannot be loaded is left out.

There is no map when the vacuum has no map yet. The map that the card draws needs no image entity. Only where
the card needs the picture, it is missing while core's image entity of the map is disabled or not available (enable
it under Settings > Devices & services > Roborock; see [Troubleshooting](troubleshooting.md)).

#### Map layers

The button in the upper right corner of the map opens a menu with a switch for each layer:

- **Room names**, **Obstacles**, **Furniture**, **Floors and carpets** and **Dirty places** are on until you hide them. While something is hidden, the button
  says so ("Hidden: obstacles"). The last three are there only when the map has some of it. Without the floors and
  carpets a room has its plain colour. In Rooms and while you edit the cleaning order the names stay on the
  map whatever the switch says, as they are the buttons there. What is hidden is also gone from the map that a phone
  opens full screen to draw zones or an area. What you hide is kept in the browser, for each vacuum, so
  each device has its own.
- **When cleaned** is off each time the page is loaded. It colours each room by the days since it
  was last cleaned: 0–1, 2–3, 4–6, and 7 or more, from dark to light, with the words under its name
  ("today", "3 days", "not once since 30 Nov"). The days are the calendar days of Home Assistant's
  time zone, the same as in [Statistics](#statistics). "Not once since" is a room that no clean
  recorded since that day has cleaned; it is coloured by the days since then. A hatched room has **no
  data**: Home Assistant does not know since when it has the cleans of that room, a later clean did not
  tell which rooms it cleaned, or the room was split or merged on the map. After such a later clean
  Statistics still tells the last day that is known, while the map says no data. No data never means
  "long ago". In a low room the name and the words stand on one line ("Hallway · today"), or the words alone. On a narrow
  map a name, and on a very narrow one the words, can be cut off; zoom in on the map to read them in full.
  The furniture, the floors, the carpets and the dirty places are not drawn meanwhile.
- **No-go zones and walls** is off until you turn it on, and is then kept in the browser like those
  above. It draws the no-go zones (red, with a no-entry sign), the no-mop zones (violet and dashed, with a
  crossed drop) and the virtual walls (a red line with a bar at each end). A zone that is small on the
  screen has no sign. One that reaches past the map is drawn on beside it, as far as the frame goes; zoom out or
  move the map to see the rest. Under the map stands how many there are of each; "no data" means that the
  map did not tell that kind, not that there are none. The card only shows them: you
  change them in the Roborock app. While the vacuum rests, the map usually shows the change within 10 to 40
  seconds, or up to 70 seconds when Home Assistant reaches the vacuum only over the Roborock
  cloud. A second change right after one that is already shown, or one made while the dock still works after a
  clean, takes longer. During a clean, it shows with the next map that Home Assistant reads. The switch is there only when the map
  has any, or did not tell one of the kinds; without it, there are none or the map told nothing of them. Where the
  map tells them, the layer also shows the zones in which the vacuum treats a carpet as a plain floor (dotted, with a
  crossed rug) and thresholds (a ladder in the doorway), each counted under the map where there are some.

While When cleaned is on, the button under the map **Select those not cleaned for 7 days** chooses
Rooms and exactly those rooms; nothing is sent until you tap Clean. It is there only when there are such
rooms and you could choose rooms by hand. The layer itself changes nothing in What to clean, and asks
the vacuum for nothing: the days come from the cleans that Home Assistant has recorded.

A tap on the map closes the menu and does nothing else; so do Escape, wherever the focus is in the card, and the button. The maps of
History and Schedule, and the map during a patrol, have no such menu. While the rooms of the map are not
known, or with `controls: false`, the menu has only Obstacles and, where the map has any, No-go zones
and walls.

### Obstacles on the map

The map shows a pin where the robot saw each obstacle, its tip on the spot,
while the vacuum cleans and between cleans, but not while you choose rooms or their order. A pin has the colour and symbol of
its kind, for example orange with a paw for a pet, brown for pet waste and blue
for a cable; red with a traffic cone is an obstacle without a more precise kind. Pins
are larger on a larger map and keep their size when you zoom.

Pins that would cover each other become one pin with their count (more than 99
reads "99+"). Zooming in separates those that can be separated.

Select a pin to see the obstacle in the [photo viewer](#the-photo-viewer): its
name, how sure the robot was, if it said so, and its photo. For a pin of several
obstacles, "Previous photo" and "Next photo" and the strip of photos step
through them. The viewer stays open when a clean starts or ends, and closes when
its obstacle leaves the map.

A photo that is [saved](photos.md) shows at once. Otherwise the integration asks
the robot for that one photo, which can take a while ("Loading…"); with saving
off it is [shown and not saved](photos.md#a-photo-from-the-map). Instead of the
photo the viewer may say:

| Text | Meaning |
| --- | --- |
| No photo | The obstacle has no photo, the robot has none or answered with an error, or it is no longer on its map. |
| The vacuum is busy. Try again in a moment. | Another request to a vacuum is in the way, the robot did not answer in time, the request failed in Home Assistant (no connection, say), or the vacuum's photo requests are [paused](photos.md#when-the-robot-does-not-answer) because it did not answer several times. Select the pin again a little later. |
| The photo is not available now | It cannot be asked for or loaded right now, for example because the robot is offline. |

The robot has photos only of its newest clean. There is no pin close to the
dock, and none for an obstacle you ignored in the Roborock app. A vacuum with no
pins at all may have no obstacles on its map (see
[Troubleshooting](troubleshooting.md#common-checks)).

The core Roborock integration can draw obstacles into its own picture of the map
("Obstacles" and "Obstacles with photo" in its options, off by default). Only where the card shows that
picture can they double the pins; turn them off there.

## Schedule

The second tab lists the cleans that the vacuum starts by itself at a set time, whether you set them here or in the
Roborock app, by their time. Here you can add, change and delete them, and turn them on and off.
The card shows the tab when your vacuum keeps its schedule itself. Some vacuums keep it in the Roborock app
instead, among them those of the US region: such a vacuum shows the tab after a restart of
Home Assistant until it has answered for the first time.

Each row has the time and the days (or the one date), what is cleaned and in which mode, and a switch. A
line under it says when its time has passed or why it cannot be turned on and, in the warning colour, when a room of it is no longer on the map or
why the vacuum does not accept it and whether you change it in the Roborock app (with a triangle). Patrols and cleans that the
card cannot read are listed too, as set up in the app. Schedules of [routines](#routines) are not here.

Tap a row to see the clean: when it starts, what it cleans, and its rooms on the map. From 700 px the
clean stands beside the list, and the next one is shown first; on a phone it takes the
place of the list. The rooms are shown only while the vacuum is on their map. Looking at them changes nothing of
what [Clean](#choosing-rooms) will clean.

### Setting a clean

"Add" opens an empty form, and a clean that can be changed here opens as one. In it you choose

- **When:** a time, and either "Chosen days", at least one day of the week, or "Once". A line under them says which
  date comes next. A clean that runs once has no date to choose: it is the next time the vacuum's clock shows that
  hour, at least 2 minutes from now, so nearly always today or tomorrow. "Once" is not there while the time zone of the vacuum is not known.
- **What:** the whole home, or rooms that you tap on the map the vacuum uses now, and the mode with its suction,
  water, route and passes, as for [a clean](#cleaning-settings). SmartPlan is there for the whole home only.
  Customize cannot be chosen: of a clean of the whole home that has it, only the time and the days can be changed here.

Nothing goes to the vacuum until you tap "Save". A saved clean is turned on, so for one that is off the button reads
"Save and turn on". "Cancel" drops the changes. The form keeps them while you look at another tab, but not
when the page is loaded again; until you save or cancel, the other cleans wait.
A line under "Save" says what is still missing. The vacuum holds 10 cleans, not counting patrols, and two of
them cannot be set for the same time on the same day.

After "Save" the integration reads the clean back from the vacuum, which usually takes a few seconds and at most about a
minute and a half. The form waits meanwhile, with a ring in the button. If all is well the clean is then
open; else a line at the top of the tab says what happened. It stays until you save again, cancel, change that
clean, open another one, tap "Add" or, on a phone, go back to the list, also
through a lost connection and while the card shows another vacuum. On a phone, where the list is not beside the form, a second line
says what the vacuum has now, when that is not what you set:

| The card says | What to do |
| --- | --- |
| "The schedule changed meanwhile, so nothing was saved." | Somebody changed this clean. What you changed is still in the form: compare it with what the vacuum has now, and save again. If you had changed nothing, the form shows the clean as it is now. |
| "This clean is no longer in the schedule." | Somebody deleted it. What you set is still in the form, and saving adds it as a new clean. |
| "This time has passed. Check the date and save again." | The time was less than 2 minutes away, or already over, as the vacuum was asked. The form shows the date that comes next: save again, or choose another time. If the date stays the same and saving fails again, the clock of your phone or computer is wrong by some minutes: correct it. |
| "The map changed. Choose the rooms again." | The rooms of the map were changed. The time, the days and the mode are still there. |
| "The vacuum saved a different time or place than you chose, so the card turned this clean off." | It will not start. Check it and save again, or delete it. |
| "The vacuum saved a different time or place than you chose and didn't confirm turning it off." | It may start at a time or in a place that you did not choose, so delete it. |
| "Saved, but the vacuum changed some of the cleaning settings." | The clean is saved. Look at its mode, suction, water, route and passes. When the line also says that the clean is off, it will not start until you turn it on. |
| "Saved, but this clean is off." or "Saved, but the vacuum still does not accept this clean." | It will not start as it is. Turn it on, or choose its rooms again. |
| "The vacuum didn't confirm the change." | It may be saved or not. The form stays as it is; a second "Save" is of the same clean and makes no second one. Once the vacuum shows the clean as you set it, the form and this line go by themselves. |

When the card could not confirm a save, look at the clean in the schedule before you rely on it.

Setting a schedule here has not been tried on a real vacuum yet, only on a simulated one: look at the first one in the
Roborock app.

The vacuum skips a clean when its battery is below 20% or it is already cleaning.

### Turning a clean on or off, and deleting it

The switch of a row turns the clean on or off. It moves once the vacuum has the change; until then a ring turns in it
and the other switches wait. Some cleans can only be turned off here: one whose time has passed (save it in its form for the next date), one with a room that
is no longer on the map, and one that runs once while the time zone of the vacuum is not known. One that the vacuum
does not accept has no switch. "Delete" in an opened clean asks first, as it cannot be undone. When something goes
wrong, a line at the top of the tab says so. After "The vacuum didn't confirm the change" look at the schedule before
you try again: the card reads it again, and never sends a change twice.

With the option [Who can change the settings of the vacuum](entities.md#options) set to administrators only, the others
see the schedule with "Add" and the switches dimmed, and cannot change or delete a clean. Turning on a patrol also needs the right to change the camera's
settings, as it drives through your home with the camera. With `controls: false` the tab shows the schedule only.

All times are those of the vacuum's own clock. When it is set to another time zone than Home Assistant, a line
above the list says which one and what time it is there. "Couldn't read the
schedule." has "Try again" beside it; the card never shows a schedule it could not read as empty.

## History

A switch at the top chooses what is shown: "Cleans", "[Patrols](#patrols)" when the vacuum
has made one, or "[Statistics](#statistics)". The card keeps the choice
while you change its tabs, not when you leave the dashboard view; a clean opened from
"Now" shows the cleans. Choosing another part closes what was open.

Above the list, "In total" shows the number of cleans, the area and the time
that the core Roborock integration counts over the life of the vacuum, each only
if Home Assistant has it (with none of them there is no such section). The time
is in whole hours, as in the Roborock app, from one hour on; below that, and in a
unit the card does not know, it is worded as Home Assistant words it. It stays
in place while the list scrolls under it; in a card narrower than 700 px, where
the page scrolls, it is simply the first thing, and it goes with the list when
a clean is open.

The past cleans of the [clean history](entities.md#clean-history), in one list
grouped by day under a small label (Today, Yesterday, then the date), the newest
first. A row shows the time the clean began, the area including
repeated passes and the duration, and below them how it was started. At the
right of the row an icon says how the clean ended: a check mark in a circle for a completed one, a warning triangle for an
interrupted one; on a phone an arrow follows it, as the row opens the clean in
place of the list. The clean shown beside the list has its row tinted. Screen
readers hear the result of every clean, and the day as they enter its cleans.

The list starts with the 20 newest cleans, and "Show older" adds 20 more. While
the history is first being filled, "Loading older cleans" stands above it. If
older cleans cannot be loaded, the list stays, says that it may be out of date
and offers "Try again", as it does when the history cannot be read at all. How many cleans are kept is set in the
[options](entities.md#options).

### Patrols

A patrol (video, pet or object) is not a clean: it has a list of its own, is never the
"Last clean" on "Now", and "In total" is not shown above it. "Recorded patrols" stands there
instead: how many patrols Home Assistant has recorded, since which day, and their total time ("at
least" when a patrol did not tell its time). The Roborock app may show another number, as the
vacuum counts for itself. A row
shows the time it began, the kind of patrol, how long it took and how it was started, and
the same icon as a clean for how it ended.

An opened patrol shows its time, how it was started, its type, why it ended and its error,
and its timeline if the robot recorded one. Above them stands the map of the patrol, kept as
that of a [clean](#map-of-the-clean): only the picture, with the route the vacuum drove.
Under it the card says "The recorded route of a patrol may be incomplete.": the vacuum
does not always record all of it. Without a kept map the card says "No map of this patrol is
kept." and shows no map of today, as a patrol cleans nothing on it.

If the vacuum took photos on the patrol, "Show photos" stands under its map, with their number. Tap it to get
them from the vacuum; the card never asks for them by itself. Tap a photo to see it large. The
photos are not saved in Home Assistant: they are not in the tab Photos and have no star, and after 10 minutes
the card gets them from the vacuum again. When the vacuum no longer has them, or some of them,
the card says so; how long it keeps them is not known. When the vacuum did not send them, or one could not be
loaded, the card says that too: tap "Show photos" again. After two places in a row without photos the card
stops asking, and "Show photos" stays for the rest. So far one photo of one search for pets was tried with a real
vacuum, everything else with a simulated one. A map that was kept before version 0.21.0 does not tell of the photos.

Cleans and patrols count
together towards the length of the history set in the [options](entities.md#options), and
"Show older" adds to both lists.

### Statistics

"Cleans over time" shows the cleaned area of the last eight weeks or months as bars, the
newest at the right. A week starts on Monday, and the striped bar is the week or month that
still goes on. Tap a bar, or move with the arrow keys, for its figures: the number of cleans, the
area, the time, the interrupted cleans, the mop washes, the bin emptyings, the avoided obstacles
and, if there were any, the patrols. A patrol counts for no other figure.

"Rooms" shows when each room was cleaned last, the one that has waited longest first, and
how often in the last 30 days. From three cleans on it adds the time that the vacuum usually takes there.

- A room counts as cleaned when the vacuum finished it in 30 seconds or more, not when it was
  skipped, only entered, or when the clean was ended in it.
- The time of a room is only that of cleaning: pauses, trips to the dock, washing and charging do
  not count. Cleans that had left the history before version 0.21.0 keep the time counted before.
- With more than one map, the rooms stand under the name of their map, the current one first.
- "Not once since" stands at a room that no clean of the data has cleaned. When a clean did not
  say which rooms it cleaned, that room says "no data" instead, and a line under the
  rooms says that some dates may be too old. The line is not there when every room was cleaned
  after that clean.
- A room that you split or merged is counted anew. "Counted since" says from which day. The card
  sees this by the size of the room on the [maps of past cleans](entities.md#options). With "Keep
  maps of past cleans" turned off, it may miss such a change, or the room may stay at "no data"
  although it is cleaned. Turn the option on, and the room counts again from its next clean.
- "Zones" is the last row. A clean of zones counts for no room.

"Most frequent obstacles" and "Errors" show in how many cleans of the last 30 days the vacuum
met each of them, five at most. Several of one kind in a clean count once. Both need three
cleans that tell it. Without an error the card says in how many cleans there was none.

"When to replace parts" says about when the filter and the brushes are due and the sensors want
cleaning, the soonest first. It is an estimate, from the hours that each part has left and from how
much the vacuum cleaned per day in the last eight weeks. It needs four weeks of data, at least five
cleans in those eight weeks and one within the last 28 days. The parts of the dock are not in it, as they count uses and not hours.

The figures come from the cleans that Home Assistant has [kept](entities.md#clean-history), not
from the counters of the vacuum, so they differ from "In total". "Data since" says when they
begin, and before that there is no bar. "At least" stands before a figure that the vacuum did
not give for some of the cleans, and a dash where it gave none. The days are those of
Home Assistant's time zone. The statistics ask the vacuum for nothing.

### Beside each other

From 700 px inside the card, as in a panel view, the list and one clean stand
side by side, on the same [three zones](#where-things-stand) as "Now":

| Width inside the card | Layout |
| --- | --- |
| below 700 px | The list, or the clean you selected: "‹ History" back to the list, the day and time of the clean, its map, its details and its [timeline](#timeline). |
| 700 to 1299 px | The list in a column on the left; on the right the [map of the clean](#map-of-the-clean), with the details and the timeline under it. |
| from 1300 px | Three columns: the list; the map of the clean with its day and time and its details under it; the timeline. A clean without a timeline takes the two right columns. |

As with the [map](#map), the card returns to fewer columns only 24 px below
those widths. The list scrolls by itself under "In total", also in a card, the
two at most as high as the window less 14 rem (at least 28 rem, never higher than the window), and stays
where you scrolled it when a new clean arrives; when you open the history again,
it shows the row of the clean you opened. In a [panel view](#panel-view) the map
stays in view while the details scroll. In three columns of a panel view whose
window is too low for the map with the details under it (16 rem of map), the
day and time and the details move to the third column above the timeline and
scroll with it. They come back under the map only when the window has grown
well beyond that height (about 150 px more than where they moved, so that the
card does not flip at the edge); opening another clean measures again.

Until you select a clean, the newest one is shown, and its row is marked. A clean
that arrives later does not take its place while the list holds the shown one. The
card reads this clean from the history only and never makes the integration ask
the robot for it: if its timeline has not been read yet, select its row to ask
for it, which may show "Loading…" while the integration asks the robot. When the
card is narrowed to one column, that clean is closed again, while a clean you selected
stays open. While the history is loading, empty or cannot be loaded, "In total"
(when there is one) and the notice of the list stand alone across the card (with the switch
above them they stay in the column of the list);
from 700 px a clean you opened meanwhile stays beside them, below that the clean
replaces "In total", the list and the notice until "‹ History".

### Details of a clean

Select a clean to see its details, four tiles and then rows, with a dash for a
value the robot did not report. Finish reason and Error are there only when they tell something:

| Detail | Meaning |
| --- | --- |
| Area | The cleaned area including repeated passes, as in the Roborock app. |
| Time | The cleaning time and the time of day the clean ended, for example "15 min, until 09:00". |
| Mop washes | The number of mop washes the robot recorded. |
| Bin emptying | The number of times the dock emptied the dust bin, if the vacuum reports a number; otherwise "Yes" or "No". |
| Started from, Type | How it was started and what was cleaned. |
| Finish reason | Why it ended, only for a clean that was not completed. |
| Passes | The number of passes the robot recorded. |
| Error | The robot error recorded for the clean by name, only when there was one or when it is not known. |

Above them are the day and time the clean began and whether it was completed or
interrupted, as an icon and its word. In one column "‹ History" returns to the
list (screen readers hear "Back to History"); the opened clean stays
open while you look at "Now". Open details follow the history: if the record
changes, as after its [second read](entities.md#clean-history), they show the new
values. A clean that cannot be read right now says so; open it again later.

### Map of the clean

Beside or above the details the clean shows its map: the floor plan as the robot drew it
then, with the path it cleaned, from the picture the integration
[kept](entities.md#clean-history) when the clean finished, and a pin where the
robot saw each obstacle. Zoom it as the [map](#map) of "Now" (buttons, Ctrl and
the wheel, a pinch, a double click). Its zoom is remembered only while the page
stays open (a clean you open again shows it as you left it) and is lost when the
page is loaded again; a clean you open for the first time starts with its whole
map. In a [panel view](#panel-view) the map
fills its place and stays in view while the details scroll, and the wheel alone
zooms it, as on "Now"; elsewhere the wheel scrolls the page and Ctrl with the
wheel zooms. On a phone it is at most half the window high.

The map of a clean or patrol that the integration kept with version 0.22.0 or later is drawn by the card, as the [map](#map) of "Now": the home as the
vacuum knew it then, the names of its rooms, its carpets and furniture, the dirty places, the whole way, the zones of a zone clean, and the vacuum
where it was at the end. After a clean of rooms the other rooms are grey. An older one stays the picture that was
kept, and so does a map that is rotated in the Roborock app or cannot be drawn.

A pin opens the obstacle in the [photo viewer](#the-photo-viewer) as on "Now",
with the photo saved for it if the integration has it ([photos](photos.md)),
otherwise "No photo": also a photo saved after the clean was read, and "No
photo" for one deleted since. A saved photo can be added to favorites and
deleted there. The card never asks the robot for the photo of an obstacle of a
past clean.

The clean that just ended can get its map while the dock still empties or
washes: the integration has to have read that the clean's task ended. Opened
earlier, the clean gets no map then; tap **Try again**.

With the option "Keep maps of past cleans" on, the integration reads and keeps
the maps of the cleans of the history that the robot still lists in the
background, also after a restart. When you select a clean
that has none yet, and the integration says it may still get one, the card asks
for it once, which may make the integration ask the robot: an empty frame with
"Loading…" keeps its place meanwhile. A clean for which the integration says
there is none (for example with the option off) is not asked for. The clean that is
[shown by itself](#beside-each-other), and a clean after a change of the history,
asks for nothing. Where there is no kept map to show, a line says why instead, never
with the map of another day or floor. Where a tap can help there is a button under
it: one tap asks once, the button is dimmed and says "Loading the map…" meanwhile,
and nothing is asked again by itself, but once when the connection to Home Assistant comes back. The card editor's preview has no button. For a
patrol the texts say "patrol".

| Text | Meaning | Button |
| --- | --- | --- |
| The map of this clean could not be loaded now. | The integration was busy or could not get it now, or its picture could not be loaded. | Try again |
| The map of this clean is not loaded yet. | It may still be read from the robot, and nobody has asked, as for the clean shown by itself. | Load the map |
| No map of this clean is kept. | None was kept or can be read. | none |
| Keeping the maps of past cleans is switched off. | The option is off and no map of this clean was kept. | none |

### Timeline

"Timeline", below the details or, in three columns, beside them, shows the steps of
the clean, chosen and worded as [while the vacuum cleans](#while-the-vacuum-cleans),
but all of them at once, from the first, and with no room marked as being
cleaned. In three columns of a panel view its title stays in place and only the
steps scroll; in a lower window it scrolls with the details above it. In place of the
steps it may say:

| Text | Meaning |
| --- | --- |
| The vacuum recorded no steps for this clean. | The timeline was read and holds no step the card shows. |
| The timeline has not been read yet. | It can still be read. The open clean shows it when it arrives. |
| The timeline is not available. | It will not be read, for example because the robot no longer remembers the clean or reading it failed too often (see [Timeline of a record](websocket.md#timeline-of-a-record)). |

A robot without timelines of past cleans (see
[Robot support](entities.md#robot-support)) has no such section.

The clean that just ended shows the steps the integration read while it ran,
without waiting for the dock; they may lack the last steps of the dock until the
timeline of the past clean is read.

The [history](entities.md#clean-history) reads the timelines in the background.
Selecting a clean whose timeline is still missing also asks the robot for it,
unless [something stands in the way](websocket.md#what-is-read-from-the-robot),
such as a running clean; the newest clean that is
[shown by itself](#beside-each-other) asks for nothing. The card shows "Loading…"
while it waits for the answer, which can take a while. A change of the history can show the details
before that, with "The timeline has not been read yet."; for a clean that was not
stored yet that is what usually happens, as soon as the clean is stored. The card
does not ask again on its own for a timeline that did not come: open the clean
again later.

## Photos

The saved [obstacle photos](photos.md) of the vacuum.

The card has this tab while photos of the vacuum are saved, also after saving
or the photos on the vacuum were switched off. Without saved photos it has
the tab only if more can come: the vacuum supports obstacle photos, "Save
obstacle photos" is on in the [options](entities.md#options), and obstacle
photos are not known to be off on the vacuum (the [settings](#settings) of its
camera, or the Roborock app). The
integration reads that setting from the status that the core Roborock integration
already has, with each of its updates (within a poll, 30 to 60 seconds when the
robot is idle); only for a robot whose status lacks it does it ask the robot,
with saving on, at most every 10 minutes. Until it is known, the tab is there. A
vacuum that supports obstacle photos also keeps the tab
while the saved photos cannot be read, so that the tab can say so. The tab
follows these as they change. It appears once
the card has the data of the vacuum, and is left out if that data cannot be
loaded. A tab you have open is not taken away: after the last photo goes, it
says why no more come (see below), and it is gone once you choose another.

The photos are grouped by the day they were saved, the newest first, as the
cleans of History are. Each tile shows its photo with the name of the obstacle
and the time on a dark band (on a phone the name only, three square tiles in a
row), and a star if it is a favorite; screen readers also hear the time, how
sure the robot was, and "favorite". The filters in the section "Show" (beside
the photos on a wider screen, above them on a phone) choose which ones you see,
each with how many photos it holds:

| Filter | Shows |
| --- | --- |
| All | Every saved photo. Always there. |
| Favorites | The favorites. Always there; while photos are saved, the one filter that can be empty (with none saved, All shows 0 too). |
| A kind of obstacle ("Obstacle type": Cables, Footwear, Pet, …) | The photos of that kind; Cables has one cable and several. Only kinds with at least one photo have a filter, in the order of their names, "Other" last (obstacles the robot did not name, or whose code this version does not know). When the last photo of the kind you chose goes, its filter goes and the card shows All. |

Under the filters one line says why no new photos come while photos are listed:
"Saving is off. …" or "Obstacle photos are off on the vacuum, so no new ones
come."

On a wide screen (three columns, from about 1300 px of the card) the photo of
the chosen filter that is shown stands beside the photos, its tile ringed: at
first the newest, and the one you select after that. The arrow keys step
through the filter while the focus is in it, and "Open full view" in the
corner of the picture opens it in the [photo viewer](#the-photo-viewer) over
the window; when that closes, the photo shown last stays beside the photos and
the focus is back on "Open full view", as long as that photo is still in the
filter. If it left it (you removed its star in Favorites), the next photo of
the filter, else the one before, is shown beside the photos instead and the
focus goes to its tile (with none left, to the first filter). In a card on such a screen the photos
scroll on their own beside it, at most as high as the window less about 14rem,
so that the photo stays in view. On a narrower screen there is no photo beside
them: select a photo to see it in the viewer, over the list, with the photos of
the chosen filter to step through. The list stays as it was under it; when the
viewer closes, the photo shown last has the focus. If the card becomes narrower
than three columns, the photo beside the list goes (an open question with it)
and the focus, if it was there, moves to its tile; a viewer open over the
window stays.

Any user who can sign in to your Home Assistant can add photos to favorites and
remove them; [administrators can delete them](photos.md#who-can-see-and-delete-them),
or everybody with the option for it. Other open cards show the change too, and a photo
shown in the viewer that is deleted elsewhere or expires closes it.

If a change cannot be saved, the card says so with a code:

- In the viewer: "The change could not be saved", "This photo was already
  deleted." when it was gone, or "Only a Home Assistant administrator can delete photos." It goes when you make another change of the photo
  or close the viewer.
- Over the list, when the answer comes after you left the photo, also on another
  tab: one notice for each such photo, which names it while it is listed, as in
  "The change to the photo "Pet, 11:00" could not be saved". When only an
  administrator may delete, it is just "Only a Home Assistant administrator can delete photos.",
  said once also for several photos. These go when you open a photo or choose a
  filter.

The links of the pictures stop working after a day and when Home Assistant
restarts. When a picture does not load, the card asks for new links by itself,
and its frame stays empty meanwhile, also in the viewer. If the new link does
not load either, the frame says "The picture could not be loaded", and screen
readers hear "picture not loaded" with its tile.

Instead of photos the panel may say the first of these that applies:

| Text | Meaning |
| --- | --- |
| No photos are saved. This vacuum does not send obstacle photos. | The vacuum supports no obstacle photos, or the installed Roborock library cannot ask for them, and none of it is saved any more, whether the last one was deleted or expired. Seen only while the tab stays open. |
| Saving is off. Turn on "Save obstacle photos" in the options of the Roborock Dashboard integration. | No photo is saved and the [option](entities.md#options) is off. Seen only while the tab stays open. |
| No photos are saved. Obstacle photos are off on the vacuum. | No photo is saved and the robot's last answer was that it takes no photos of obstacles, which you turn off under Camera in [Settings](#settings) or in the Roborock app. Seen only while the tab stays open. |
| No photos yet. They appear after a clean in which the vacuum saw an obstacle. | Everything is on and nothing is saved so far (see [what is saved](photos.md#what-is-saved-and-when)). |
| The photos cannot be read. See the log of Home Assistant. | The list of saved photos cannot be used (see [Troubleshooting](troubleshooting.md#common-checks)). |
| No photos in this filter. | There are photos, but none that the chosen filter shows. |

### The photo viewer

One viewer shows a photo wherever it is opened: from a pin of the map of "Now",
from a pin of the [map of a past clean](#map-of-the-clean), and from
[Photos](#photos). It shows the kind of the obstacle, its name, the day and time
the photo was saved and how sure the robot was ("Today, 19:24, accuracy 92%"),
the photo whole, and, for several, "Previous photo" and "Next photo" over it,
where it is among them ("2 of 5") and a strip of the photos around it (at most
seven, four on a full screen). The arrow keys step too while the viewer has the
focus, and on a touch screen a swipe to the side does.

On a phone (a window up to 600 px wide or up to 500 px high) it fills the screen
and "Back to the map" or "Back to photos" closes it; on a larger screen it is a
popup, closed with its button, the Escape key or a click beside it. In a low
window the viewer scrolls as a whole; nothing inside it scrolls.

A photo that Home Assistant [saved](photos.md) has two buttons, also with saving
off:

- "Add to favorites" keeps a photo from expiring; "Remove from favorites" lets it
  expire again. If a photo would be
  [deleted outside favorites](photos.md#favorites-and-delete), the card asks
  "Outside favorites, this photo will be deleted. Remove it from favorites?"
  first.
- Where only administrators may delete photos and you are none, "Delete" is dimmed,
  with "Only a Home Assistant administrator can delete photos." beside it. "Remove from favorites"
  is dimmed too for a photo that would be deleted at once.
- "Delete" asks "Delete this photo?" and then removes it for good. In the first half second a question takes no tap
  on its first button, so that a double tap deletes nothing. From Photos
  the viewer then shows the next photo, else the one before, and closes after
  the last one; beside the list the next photo is shown and its tile gets the
  focus, and after the last one of Favorites nothing is shown there and the focus
  goes to the first filter. The last photo of a kind takes its filter with it:
  the card shows All, beside the list its newest photo, in the viewer the photo
  after the deleted one. From a pin the obstacle stays and says "No photo" for the rest of that
  view (opened again, a pin of the current map asks the robot again); the
  integration does not save that photo again.
- A photo that is deleted elsewhere while a pin shows it says "No photo" and
  "This photo was already deleted."; the viewer of Photos closes instead, and
  beside the list of Photos the next photo is shown.
- A change that is refused is told under the picture, with its photo ("This
  photo was already deleted." where the photo is gone), and goes when you close
  the viewer, also after a step to another photo (beside the list: when another
  photo is shown there, or it goes). One for a photo you were not
  looking at, or that came after you closed the viewer, shows above the photos
  instead.
- While a change of a photo is being saved, these buttons wait for it, also
  when you close the viewer, open another tab or open the photo again
  elsewhere, so a double click does not undo it.
- If you close the viewer while the change is being saved and the photo then
  leaves the list (deleted, or out of Favorites), the focus moves to the photo
  next to it; the page is not scrolled.

A photo from a pin that is shown but not saved says "This photo is not saved" in
their row, under the picture. A pin without a picture (on the map of a past
clean, one whose photo is not saved) says only "No photo". While the card cannot tell (the list of saved photos loads, failed or
cannot be read), it shows neither.

## Settings

The last tab holds settings that the Roborock app has too, in the groups Dock,
Carpets, Floors, Vacuum and Camera, and the last group, [Maintenance](#maintenance), has the parts. Choose the group in the list at the left, or above the sections on a narrower
card. The card shows only what your vacuum and its dock have; a vacuum with none of these settings has
Maintenance alone, without a list.

Dock:

| Section | Setting | What it is |
| --- | --- | --- |
| Mop washing | When to wash | After each room, or every so many minutes of a clean. |
| | Water amount | How much water a wash uses. |
| | Water temperature | Whether the dock heats that water. |
| | Floor cleaning solution | How much solution the dock adds. |
| Emptying the bin | When to empty | Never by itself, after a clean, or during a clean too. |
| | Strength | How strongly the dock empties the bin. |
| Mop drying | When to dry | Only by hand, after washing the mop, or every day at a time you set. |
| | Drying time | How long it dries. |

Carpets:

| Section | Setting | What it is |
| --- | --- | --- |
| Carpets | On carpets | Vacuum only (with the mop lifted), vacuum and mop, only cross, or avoid. |
| Vacuuming carpets | Carpets first | Vacuums the carpets before the other floors. |
| | Stronger suction | Full suction on carpets. |
| | Deep cleaning | Goes over a carpet lengthwise and crosswise. |
| | Side brush on carpets | Keeps the side brush down on carpets. Long pile may tangle in it. |
| | Keep away from wires | Leaves out wires and small things at the edges of carpets. |

The section Vacuuming carpets is there only with "Vacuum only". Another choice hides it,
and the vacuum turns some of its settings off.

Floors:

| Section | Setting | What it is |
| --- | --- | --- |
| Driving and mops | Driving direction | Automatic, along the floorboards (the floor direction set in the Roborock app), or crosswise. |
| | Leave the mops at the dock | Takes the mops off before a clean that only vacuums or starts with carpets. |
| | Extending side brush | Reaches into corners. |
| | Extending mop | Mops closer to walls. |
| Thorough cleaning | Narrow gaps | The side brush reaches into gaps under appliances. |
| | Mop dirty places again | Washes the mop and mops a dirty place once more. |
| | Heavy dirt | Cleans more thoroughly where it sees heavy dirt or stains. |
| | Around pet things | Stronger suction around pet things marked on the map. |
| Avoiding obstacles | Fewer collisions | How far the vacuum keeps from furniture: Off, Balanced or Careful; some vacuums have only Thorough and Careful. |

Vacuum:

| Section | Setting | What it is |
| --- | --- | --- |
| Sound and voice | Volume | How loud the vacuum speaks. |
| | Voice assistant | The vacuum listens for voice commands, and Roborock collects and uses the voice recordings. You can turn it off here; turning it on is possible only in the Roborock app. |
| | Voice assistant light | When off, it stays dark. It is also lit while the assistant waits for a command. |
| Buttons and lights | Child lock | The buttons do nothing while the vacuum stands. While it moves, any of them stops it. |
| | Button lights | Whether the buttons are lit. |
| | Status light | A light on the vacuum shows what it is doing. |
| Battery | Off-peak charging | Charges fully only in the hours you choose. Outside them the vacuum may stand on the dock without charging. |
| | Position with an empty battery | If the vacuum runs flat away from the dock, the map shows where it stopped. |
| Quiet hours | Do not disturb | The hours, every day, in which the vacuum is quieter. |
| | Quieter voice, Dimmed lights, No emptying of the bin, No mop drying, No resuming of a clean | What is different in those hours. These rows are there only while Do not disturb is on. |

Camera:

| Section | Setting | What it is |
| --- | --- | --- |
| Obstacle recognition | Recognition | The vacuum recognizes obstacles with its camera and avoids them. Turning it off turns both photo settings off too. |
| | Careful around pets | Keeps away from pets and their mess. Turning it off turns Pet photos off too. |
| | Fill light | A light that comes on by itself in the dark. Without it the vacuum recognizes obstacles less well. |
| Photos | Obstacle photos | The vacuum takes photos of what it avoids. Turning it off turns Pet photos off too. [Photos saved](photos.md) in Home Assistant stay. |
| | Pet photos | The vacuum takes photos of pets it meets during a clean. |

What went off with another setting stays off when you turn that one on again: turn it on
separately. On a vacuum whose camera settings the integration cannot change, the group
shows its values as text only, on some vacuums that of Recognition alone.

A tap on a row opens its values under it, and a tap on a value applies it at once;
there is no Save. A setting that is only on or off is a switch: a tap changes it at once. "At a set time" asks for a time first and is sent with "Set", and
"At set hours" asks for both ends of the hours; an end before the start is on the next day.
Volume opens a slider: it is sent when you let go. Its keys work as those of the
[water slider](#cleaning-settings).
You can change several settings one after another, as with the
[cleaning settings](#cleaning-settings): each shows a ring until the vacuum has taken
it. Pause and "End and go to the dock" do not drop these changes. No setting can be changed while the vacuum updates or is
offline. Some rows wait, dimmed with their values, and the card says why:

- "Available once the clean is over." All of Carpets and Thorough cleaning wait for the
  end of a clean, also a paused one or one that goes on after charging, and so does Camera, but for the fill light. The other settings can be changed during a clean.
- "Turn on map saving in the Roborock app first." The vacuum
  saves no map, and without one it does not take the settings of carpets.
- "Turn on obstacle recognition first." Fewer collisions and the photos need Recognition: turn it
  on in the group Camera, or in the app where the card only shows it. "Care around pets needs recognition." says the same of Careful around pets.
- "Pet photos need obstacle photos." and "Pet photos need “Careful around pets”.": turn that one on first.
- "Photos can be turned on only in the Roborock app, after you agree to them there." The vacuum has no
  consent to take photos, and the card never gives it. On some models, and on a vacuum that somebody shared with you,
  the card cannot turn photos on even with the consent. Photos that are on can be turned off here.
- "Live video waits to be confirmed on the vacuum." Somebody opened live video in the app, and it
  waits for a press of a button on the vacuum. Until then nothing of the camera can be changed.
- "This can be changed only in the Roborock app.", right under one row: the voice assistant is off,
  and only the app can turn it on. A setting of recognition can say it too.

"Only a Home Assistant administrator can change these settings.", above the sections: the
[option](entities.md#options) "Who can change the settings of the vacuum" is set to
administrators, and you are not signed in as one. For Camera it is "Who can change the settings of the camera",
which is set to administrators from the start. You see the values as plain rows, and
Maintenance and everything outside this tab work as before.

When the vacuum does not confirm a change, a notice at the top of the tab
says so and the row shows what the vacuum reports.

Home Assistant's own integration has all of Camera and nine of the other values: when to wash and the water
amount, the two of emptying the bin, Fewer collisions, Volume, Child lock, Status light and Off-peak charging. The others are read from the vacuum when you open the tab or another group or come back to the page, one after another; a row
shows a dash until its value comes. "Not read" means it did not: tap the row to ask
again. With `controls: false` the tab shows the values only.

Good to know:

- A change made in the Roborock app while the tab is open shows for the values
  that Home Assistant has within 30 to 60 seconds, and for the others only when you
  open the tab or its group again or come back to the page, and not sooner than 10 seconds
  after the last read: come back once more if you were quicker. An option of Camera that you changed here and then set
  back in the app can take up to about 2 minutes.
- A dimmed row of Camera goes by what Home Assistant read last, so after the clean, or after
  live video no longer waits, it can take up to about a minute until you can change it.
- A row that never opens, with the controls on, only shows its value: the card does not know which values
  your vacuum or its dock takes. Change it in the Roborock app.
- The time of drying, of off-peak charging and of the quiet hours is the vacuum's own time of day; the card sends no time zone.
- Off-peak charging needs at least 6 hours. The card says so and does not send a shorter time.
- When the vacuum does not answer on the local network within 10 seconds, the setting is sent
  again over the cloud. It is the same value, but it would undo a newer change made in the
  app within those seconds. The settings of the drying, what do not disturb silences, those of the camera, and those
  that wait for the end of a clean, are not sent again after such a silence. After an error,
  such as a local connection that fails at once, they too may go a second time over the cloud.
- "Floor cleaning solution" may also show on a dock that can take the solution module but
  does not have it; the setting then does nothing.
- While the mop dries by a schedule that the card cannot show, such as one for some
  days of the week only, "When to dry" has no time and cannot be changed here. Change
  it in the Roborock app.

### Maintenance

The last group has the parts and, if your vacuum can do them, two jobs of the dock. The row Maintenance of the
[Dock](#this-clean-and-dock) on Now opens it. The parts come from the core Roborock integration's own entities,
so opening this group asks the vacuum for nothing.

- **Parts** read as in the maintenance screen of the Roborock app. The filter,
  the main brush, the side brush and the sensors show the share of their life
  left on the right (150, 300, 200 and 30 hours; rounded up, as the app does),
  below the name the hours left of its life, rounded up too, for example "108 of
  150 h left", and a thin bar of the same. Past its life it says the hours used ("used 31 h of 30 h"). The dock's brush and strainer count uses instead of hours: their
  share left and the bar. A part past its life reads "Replace", with an empty
  bar; for the sensors and the strainer it reads "Needs cleaning". The parts that are due come first, then those due soon. On a
  dock with a cleaning tray, going by the library's description of the dock
  type, the strainer is called "Cleaning tray". A time in a unit the card does not know is shown as Home Assistant words
  it, without a share. A part whose sensor has no value, or has it in such a unit, says "no data" in the place of its share; without a value
  its row opens only how to clean it. Those stand after the ones due soon. "Home Assistant does not tell the state of the parts now." stands there when no part has a value.
- A part with 20% or less left turns amber and says "Replace soon" on a line of
  its own, the sensors and the strainer or tray "Clean soon".
- **How to clean a part.** Tap its row (on the dock or during a clean) and a tile under it says
  how, one part at a time; a second tap or Esc closes it. These are short general hints: the
  manual of your vacuum comes first. The filter and the brushes, also the dock's, wear out, so for
  them the card adds "Don't reset the counter after cleaning only: it shows how worn the part
  is."
- **Resetting a counter.** Under the hint the card asks "Part replaced? The counter starts
  again, and this cannot be undone." with "Reset the counter" and "Cancel"
  (Esc or a second tap on the row also closes it). Reset it after you replaced the part, or
  cleaned the sensors, the strainer or the tray. It is the only control that
  asks first. The row shows a ring until the new value comes, at most about 10
  seconds after the vacuum confirmed; a part that was at 100% keeps its value,
  and a part shown without a share keeps the ring for the full 10 seconds.
  If the vacuum does not confirm, a notice under the row (at the top of the other groups and of Now) says
  "The vacuum didn't confirm the reset. Check whether the value changed."; the
  card sends nothing again. The notice goes with the next control you tap, when
  the state of the vacuum changes or the connection is ready again, and also when
  the value of that part then goes up, which says the reset went through; while
  you open the question of that row again,
  the question stands in its place. "This counter can't be reset from the card." means that the
  core Roborock integration gives no counter of that part. With
  `controls: false` a row opens the hint alone.

#### Cleaning the dock

Two buttons start a job of the dock:

| Button | What it does |
| --- | --- |
| Clean the tray | Cleans the tray where the mop is washed. Takes about a minute. |
| Drain the vacuum's tank | Drains the water from the vacuum, for example before moving it. Takes 5 to 10 minutes. |

A tap starts the job at once, without a question. While it runs, its button is "Stop",
and the other job, Clean and the routines wait. If the mop is drying, the drying starts
over after either job.

A line under the buttons says why they are off: the vacuum has to be on its dock with
no unfinished clean, the dock must have finished what it does, and the dock's dirty water
tank must not be full or missing, which only draining needs. The integration asks the vacuum
again right before it starts a job, so a tap may still be refused; a notice then says why.
They are off without such a line while the vacuum is offline, as the top of the card says,
and for the moment that another tap or a changed setting is on its way.

Good to know:

- While the dock does one of them the vacuum itself says that it washes the mop. The card
  names the job once Home Assistant has read which one it is, usually within a few seconds. Until then
  it says "Washing the mop"; the job can be stopped with "Stop washing" in the
  Dock section of "Now".
- When the vacuum does not confirm, the job may have started all the same: look at the
  dock before you tap again. The card sends nothing a second time.
- With `controls: false` there are no such buttons, and a part opens how to clean it alone.

## Panel view

In a [panel view](https://www.home-assistant.io/dashboards/panel/) the card is
the whole page. From 700 px inside the card, in a window at least 650 px high,
it fills the window below the header of Home Assistant and the page does not
scroll. What does not fit scrolls on its own:

- "Now": the [three zones](#where-things-stand) scroll as follows. The list on
  the left (warnings, Clean, "This clean", the Dock) scrolls
  as one, the warnings staying at its top; what you reach with the Tab key
  comes into view below them. The map stays where it is: its frame fills its
  place, and the whole map in it is as large as the place holds and stays wholly
  on the screen. The timeline of a running clean, or the last clean's steps,
  scrolls below its title: the title and the note ("since 18:22, all steps") stay
  where they are. In the narrow column on the right of the map (below 1300 px) the
  map gives way last: it keeps at least 16 rem, and the timeline at least 10 rem
  of steps under its title; where both do not fit, the whole right column scrolls
  as one, its title with it. In three columns (from 1300 px) "Before that" stays
  under the timeline or the last clean, which keeps the room that is left; the next clean stays above the last one.
- "Now" with many warnings in a low window: where what is below the warnings
  would have less than 10 rem, the whole list scrolls as one, the warnings with
  it, so that nothing scrolls inside something else that scrolls.
- "Now" without a map: the line that there is none stands where the map was, and the
  timeline or the last clean takes the rest of that column.
- "History": the list of cleans scrolls on its own; the
  [map of a clean](#map-of-the-clean) stays where it is and fills its place, and
  the wheel over it zooms; the details and the timeline of the clean scroll
  together, beside the map from 1300 px and under it below that, where the map
  keeps at least 16 rem as on "Now". Without a map its line stands at the top and
  the details take the rest of that column.
- "Photos": the photos, below the tabs, which stay.
- "Schedule": the list, and the details of the clean; the map stays.
- "Settings": each of its columns.

A window lower than 650 px, for example a 1920×1080 screen at 150% display
scaling, is not filled by the card: the page scrolls instead of the columns, as
it does for a card. In the side column (below 1300 px) the right column, below the
map, scrolls as a whole when the map's 16 rem and the title of the timeline or the
last clean would leave its steps less than 10 rem; at the default text size that
is a window up to about 720 px high, and a larger text makes it higher. Where
a very large text in a low window would leave the right column less than
10 rem under a map of 16 rem, the map gives way instead, down to a little over
half of the column, so that both stay usable. The
window of a 1920×1080 screen at 125% scaling (about 1536×730) is a panel view:
three columns, which hold the steps without scrolling the column as a whole; with
the side bar of Home Assistant open the content is about 1250 px, the side column,
and a docked "Now" scrolls its right column as a whole only below about 721 px of
window height.

While the vacuum cleans, the steps stay at the newest one. Scroll up to read
earlier steps and they stay where you left them; scroll back to the end to follow
again. That holds also when the window gets narrower or wider and the right
column scrolls instead of the steps, or the other way round: that one then
starts at its top, and a new step does not move it. A list that scrolls already
stays where you put it when its size changes. A new clean starts at its newest
step.

Each part that scrolls can be reached with the Tab key and scrolled with the
arrow keys.

Elsewhere the page scrolls as usual: in other views, in the card editor, in a
narrower card and in a lower window.

## Wet-dry vacuums

Of a Roborock wet-dry vacuum (A01 protocol, "Dyad") the card shows what it does and, on your tap only, starts and
stops the work of its dock, changes the dock program and resets the counters of the filter and the roller (see
[Buttons and the dock program](#buttons-and-the-dock-program)), and changes the [suction and the water](#suction-and-water)
of a clean and the [settings of the vacuum](#settings-of-the-vacuum). Its [recorded cleans](#recorded-cleans) are in the History tab.
With `controls: false` there is nothing to change and no Settings tab, and `room_colors` does nothing there. The integration itself
asks the vacuum for values that it does not tell by itself: after a start of the integration, after Home Assistant lost its
connection to the Roborock cloud, after a change that the vacuum did not confirm, and when a change needs a value that the
vacuum has not told. Without an answer it tries again later, three times in all, at least 10 minutes apart. A model
without known modes (below) is not asked.

On a real F25 Ultra the water, the intensity smart and deep, and the start, pause and resume of a self-clean were tried;
everything else, also the suction and the water of a clean and the settings, and every other model, only on a simulated vacuum. What each model has follows the Roborock app's own
table (compared with the app plugin). For a model that the table does not know, or that the app does not offer, the card
shows no mode, no dock program, no buttons and no settings.

To add it, choose the vacuum in the editor, or give its `device` in YAML (see [Adding it](#adding-it)).

On its dock after a clean, wide layout:

![Wet-dry vacuum on its dock, wide layout](images/card-wet-dry-wide-light.png)

In a pause of a clean, on a phone:

![Wet-dry vacuum in a pause of a clean, on a phone](images/card-wet-dry-phone-light.png)

The Settings tab, wide layout, with a schedule from the Roborock app and the choices of the cleaning solution open:

![Settings of a wet-dry vacuum, wide layout](images/card-wet-dry-settings-wide-light.png)

### What it shows

The card has the tabs **Now**, described here, **History** ([below](#recorded-cleans)) and **Settings**
([below](#settings-of-the-vacuum)). A vacuum without settings, or a card with `controls: false`, has no Settings tab.

- **The head**: the name of the device, its state (Docked, Cleaning, Paused, Off the dock, Self-cleaning, Self-clean paused,
  Docked · drying, Scheduled, Handheld vacuuming, Combo mode) and its battery level. It does not show whether the vacuum
  charges. A state that the card does not know shows with its number.
- **Warnings**: the error of the vacuum and, for the errors that the card knows, what to do.
- **A drawing** of the vacuum, on its dock or on the floor where that is known.
- **Dock**: how long the self-clean has run, or how far the drying is, else how the last drying ended. Below it the
  dock program: the water and strength of the self-clean and the kind of drying. The program is not shown during a
  drying. While a schedule set in the Roborock app is on, it stands above the program
  ([below](#the-schedule-from-the-app)).
- **This clean**, while the vacuum cleans: since when, the mode, the time worked, and suction and water on a model where
  you can choose them. In a pause you can [change them](#suction-and-water) there.
- **Timeline**, while a clean goes on: when the vacuum was lifted off the dock (where that was seen), then the cleaning
  and the pauses in turn, each with its time and how long it took. A pause is a time off the dock without cleaning; the
  head says "Paused" then, and "Off the dock" when no clean is open. The time worked in **This clean** does not count the
  pauses.
- **Clean**: the mode that is set on the vacuum and, where you can choose them, its
  [suction and water](#suction-and-water). Not shown while it cleans (also in a pause), self-cleans, dries, is
  used by hand or in Combo mode, nor in a state that the card does not know.
- **Last clean**: its day, time and length, and its steps: the clean, with its lifting and pauses as in Timeline, then the self-cleans and dryings that followed
  it, each within 2 hours of the step before. "No self-clean" shows once the vacuum has been on its dock for 3 minutes
  without one, or 10 minutes after the time of a [schedule](#the-schedule-from-the-app) that was still to come; "Self-clean not known" when one could have been missed. A clean, self-clean or drying that was seen from
  start to end and took under 30 seconds is left out; a lift that short takes no self-clean from the clean before it. A clean that stops off the dock is still the same one for as
  long as the vacuum does nothing else off the dock or on it, also while it sleeps in a pause, and Home Assistant keeps
  its connection and is not restarted. The last time off the dock before the dock is its end, not a pause.
- **Earlier**, on wider cards only: up to three cleans before that one.
- **Parts**: the filter and the roller, the hours left of 100 and the percent. From 20% it says "Replace soon", at 0%
  "Replace".

A phone shows one column, a card of medium width two, a wide one three. In a [panel view](#panel-view) the columns can
scroll on their own, as those of a robot.

How the drying ended is told only as far as it was seen: "Dried" (complete, and on the dock since), "Last drying:
complete", "Drying stopped" (with the percent where the vacuum tells it) or "Was drying until" (nobody knows whether it
was complete). A vacuum lifted off its dock and put back after a complete drying shows "Last drying: complete".

### The schedule from the app

The Roborock app can set a time at which the dock cleans the vacuum by itself. While it is on, **Dock** has the row
**Schedule from the app** with its time and days, or its date for one that runs once: "At 14:00, every day, if you cleaned
before." The **Settings** tab says the same under "Self-clean when docked".

- **The card only shows it.** Change it or turn it off in the Roborock app.
- **It is no promise.** The vacuum starts it only if you cleaned before, and the card does not know whether it will.
- After a clean without a self-clean, **Last clean** says "The dock may start at 14:00." when that time comes within 24 hours after the
  vacuum was docked. "No self-clean" shows only when 10 minutes have passed after it and nothing started; History and the statistics wait as long.
  Once it could be said, it stays when you lift the vacuum for a moment and put it back.
- **A change made in the app can show late**, as the vacuum tells it only at some times: usually after
  a restart of Home Assistant or a reload of the integration at the latest.
- The vacuum does not tell its time zone, so the card takes the time as that of Home Assistant.
- No row means that the schedule is off, that there is none, or that it is not known. Where the card shows the setting
  "Self-clean when docked", it says in the last case that a schedule may still start the dock.
- **While the schedule is not known, "No self-clean" still shows after 3 minutes**, although the schedule may start the dock later.

This was tried on a simulated vacuum only, not yet on a real one.

### Recorded cleans

The **History** tab has the cleans that Home Assistant recorded since version 0.23.0, as the vacuum keeps no list of
them. Opening the tab, a clean or the statistics asks nothing of the vacuum and changes nothing on it.

The list with a clean open, wide layout:

![Recorded cleans of a wet-dry vacuum, wide layout](images/card-wet-dry-history-wide-light.png)

The list on a phone:

![Recorded cleans of a wet-dry vacuum, on a phone](images/card-wet-dry-history-phone-light.png)

**List** shows the cleans by day, the newest first, 50 at a time; **Show older** adds more. A clean that still goes on is
not in it. Each row has the time, how long the vacuum cleaned (without the pauses), the mode, and what became of the self-clean and
of the drying after it:

| Word | Meaning |
| --- | --- |
| **done** | It ran. |
| **stopped** | It was seen to stop before its end. |
| **ran later** | It ran before the next clean, but began more than 2 hours after this one. It then has a row of its own. |
| **not yet** | It still runs, or it is too early to say that there is none, also while the [schedule from the app](#the-schedule-from-the-app) may still start it. |
| **none** | There was none, and nothing is known to have been missed. |
| **not known** | None was seen, but one may have been missed. |

**None** is said only when Home Assistant heard the vacuum all the time up to the next clean. A restart of Home Assistant
or a lost connection to the Roborock cloud before the next clean or self-clean therefore turns "none" into "not known". Cleans from
before version 0.26.0 never say "none", as the versions before it did not note whether something may have been missed. One limit: when the
vacuum loses its Wi-Fi in a pause off its dock, that looks like falling asleep, and a self-clean in that time is missed
without a word of it.

"Settings changed" after the mode means that the mode, the suction or the water was changed during the clean; the mode is
the last one. A self-clean or a drying that belongs to no clean, for example one that you started by hand hours later, has a quieter
row of its own.

A tap on a row opens it, on a phone in place of the list and else beside it, where the newest one is open at first. It
shows the cleaning time, the mode, the suction and the water (not when the settings were changed), the battery level at the
start and at the end, the pauses, the first error that came, and the timeline. What is not known is left out. "At least" before a time
means that its start or its end was not seen.

**Statistics** has:

- **Cleans over time**: the time cleaned in each of the last weeks or months; tap a bar for its cleans and time. "No data" means that
  no clean was recorded in it but one may have been missed; 0 that there was none.
- **Last 30 days** (or since the first record, while that is younger): the average time of a clean that was seen from start
  to end, and how many cleans had no self-clean, of those of which that is known (one that ran later is a self-clean too). How many more are not known stands below.
- **Since the first record**: the cleans, their time and all self-cleans, also stopped ones and those that belong to no clean.

![Statistics of a wet-dry vacuum, wide layout](images/card-wet-dry-statistics-wide-light.png)

A clean counts to the day it began. The list goes by the time zone of your browser, the statistics by that of Home Assistant.

What you opened stays while you look at another tab, until the page is loaded again. This tab was tried on a simulated vacuum only, not yet
on a real one.

### Buttons and the dock program

The buttons stand in **Dock** and fit what the vacuum does:

| The vacuum | Buttons |
| --- | --- |
| On its dock | Self-clean, Dry |
| Self-cleaning | Pause, Stop |
| Self-clean paused | Resume, Stop |
| Drying | Stop drying |

A model whose self-clean cannot be paused has no Pause and no Resume. A tap sends one request, once, and the button
turns until the vacuum answers. Nothing is sent again, also not after a lost connection. **Not confirmed** ("The vacuum
didn't confirm...") means that no answer came in time: the vacuum may have done it all the same, so look at it before
you tap again. The integration judges the state itself; where it is not sure what the vacuum is doing, for example
before a Stop, it says so and sends nothing.

A start needs a battery level, the same limits as in the app. A button that has to wait for it says why under the
buttons.

**Dock program** opens the choices that the model has: the water of the self-clean, its intensity and the kind of
drying. Each choice is sent as you tap it. The vacuum also uses them when a self-clean or a drying starts by itself. On
some models the water and the intensity can be changed during a self-clean, for the next one. With the option "Who can
change the settings of the vacuum" set to [administrators only](entities.md#options), only an administrator can change
the program; the buttons and the resets stay for everyone.

A tap on a part asks whether to reset its counter, after you have replaced it. A reset cannot be undone.

### Suction and water

On a model whose suction and water can be chosen, **Suction** and **Water** open their choices in **Clean** while the
vacuum is on its dock, or off it without a clean, and in **This clean** while a clean is paused. While it cleans the card only
shows them. The mode itself is chosen with the button on the handle, not in the card:

| Mode | Suction | Water |
| --- | --- | --- |
| Auto | Eco (Gentle on some models), Standard, Turbo | Low, Medium, High |
| Sponge | the same | always low |
| Max, Eco, Hot water, Steam | fixed | fixed |

A change is for the mode that is on, and the vacuum keeps it for the next cleans too. When you changed the mode in a
pause, **This clean** also shows the mode that is on now, next to the one you cleaned in. A tap sends one request, once, as
the buttons do, and the old value stays until the vacuum tells the new one. Every signed-in user may change them; the
option "Who can change the settings of the vacuum" does not cover them. If the card does not take a change, it says why
under the row:

- **The vacuum didn't confirm the change**: no answer came in time. It may have been changed all the same, so check
  what is set.
- **The vacuum has to be asked for its current settings first**: the vacuum has not told what is set now, so nothing
  was changed. See [When a value is not known](#when-a-value-is-not-known).
- **This setting has changed**: the mode or the value is not the one you saw any more, for example after a press on the handle.
  Nothing was sent. Check it and choose again.

This was tried on a simulated vacuum only, not yet on a real one.

### Settings of the vacuum

The **Settings** tab has what the vacuum does by itself, its light and its sound. It shows only what your model has:

| Setting | Choices | Models |
| --- | --- | --- |
| **Self-clean when docked** | on, off | all that the card knows |
| **Dry after a self-clean** | on, off | all but a few of those whose suction can be chosen |
| **Cleaning solution** | Off, Low, Standard, High | those whose suction can be chosen, and most with fixed suction and water; not those with a turbo drying |
| **Wheel assistance** | Light, Medium, Strong | those whose suction can be chosen, and most with a turbo drying |
| **Dirt light** | on, off; on one model Off, When spraying or lying flat, Always | those with a hot water or steam mode, and most with a turbo drying |
| **Start when unlocked** | on, off | those with fixed suction and water, where the vacuum tells that it has it |
| **Volume** | 0% to 100% | all that the card knows |
| **Screen off at night** | Off, or the hours from and to | those with fixed suction and water, but not those with a turbo drying |

The F25 Ultra has the first five and the volume. Good to know:

- **A schedule set in the Roborock app** stays as it is, also when you turn the self-clean when docked off here, and may still
  start the dock. The card [shows it](#the-schedule-from-the-app) but cannot change it.
- It is **not known whether turning on "Self-clean when docked" starts the dock at once** when the vacuum was put on its dock
  without a self-clean. Before you turn it on, make sure that the dock may run.
- With **Start when unlocked** the vacuum starts as you tilt the handle.
- **Screen off at night**: within the hours the screen turns off a minute after charging starts. Both ends go together
  with a tap on Set. Turning it off keeps the hours for the next time.

A tap sends one request, once, as the buttons do. The old value stays, with a ring, until the vacuum tells the new one. The
volume goes when you let go of the slider. A change that you tap while another one is on its way is not sent, and the card says so,
also once the other one is done: choose it again. If the card does not take a change, the notice at the top of the tab says why:

- **The vacuum didn't confirm the change of ...**: no answer came in time. It may have been changed all the same, so check
  what is set now.
- **The vacuum has to be asked for its current settings first**: see [When a value is not known](#when-a-value-is-not-known).
- **This setting has changed**: the value is not the one you saw any more. Nothing was sent.

A change made in the Roborock app shows only when the vacuum tells it, so the card may show the old value for some time.
A volume that is not known has no slider until the vacuum tells it.

While there is no connection to the vacuum the rows are dimmed, and a sentence above them says why. The same goes
while it is not known what the vacuum is doing. One that fell asleep off its dock wakes when you dock it or turn it on.

With the option "Who can change the settings of the vacuum" set to [administrators only](entities.md#options), only an
administrator can change these settings, as the dock program; anyone else sees the values. The suction and the water of a
clean stay for every signed-in user.

All of this was tried on a simulated vacuum only, not yet on a real one.

### When a value is not known

After a restart of Home Assistant or a lost connection the vacuum may not have told yet what is set: a setting then says
**Unknown**, the suction or the water shows a dash or the value from before, and the hours of the screen can show those from
before too. When you choose one, nothing is changed, but the integration asks the vacuum for its values. Choose again once the answer is there, usually in a moment.

The integration asks at most every 10 minutes. If it asked less than 10 minutes ago, waiting alone may not help: it asks
again at the next message of the vacuum after that time, or when you tap once more then. That tap is refused too; choose
again once the answer is there.

### No connection

"No connection" means that the vacuum said it went offline. That happens when it sleeps, usually about 5 minutes after it
was taken off its dock and left alone, and when it loses Wi-Fi; the card cannot tell these apart. The drawing turns grey,
a line under the name says when the vacuum was last seen, and the mode, the dock program and the past cleans stay as
remembered. An error from before is a plain row "Last error" with its time.

A vacuum that goes to sleep in a pause of a clean does not end that clean: the head says "No connection", while "This
clean" and the timeline stay, with the pause still going on, in place of Dock (with the dock program), Clean and Last
clean. Put back on the dock or used again, the vacuum wakes and
the clean ends or goes on. If it was the Wi-Fi that was lost in the pause, a self-clean or a drying of that time is not
known here, and the card may say that there was no self-clean.

After other breaks, such as a restart of Home Assistant or a lost connection to the Roborock cloud, the card looks the
same but shows no state in the head, only the "Last seen" line, until the vacuum tells its state again. "Waiting for the vacuum." means that there is nothing to show yet; see
[Troubleshooting](troubleshooting.md#common-checks).

### What is recorded

The vacuum keeps no list of its cleans. The integration records each clean, self-clean and drying from the messages of
the vacuum, so recording starts when the integration is installed, or updated to a version that records, and the card
shows nothing from before. It records also while no card is open. The records stay until you remove the integration, at
most 10,000 cleans, self-cleans and dryings per vacuum; the oldest go first.

A clean can be missed or cut short: while Home Assistant or the integration is not running, while the vacuum or Home
Assistant has no connection. The card then says "Last recorded clean" where a newer one may have been missed, and "end
unknown" or "at least" where only a part was seen.
The time of a clean whose start was missed is that of the first message of it. Known limits:

- A loss of Home Assistant's connection to the cloud of less than about 2 minutes can pass unseen, as can any while all
  entities of the core Roborock integration for this vacuum are disabled. An end may then be recorded late.
- With all those entities disabled, core does not ask the vacuum for its state, so after a sleep it shows only at the
  next change.
- After a restart the mode and the dock program are unknown until the vacuum sends them or answers.

## Texts and values

- The card is in Polish if Home Assistant is, otherwise in English. The state of
  the vacuum is worded as Home Assistant words it. Of a wet-dry vacuum the card
  words the states itself, as Home Assistant has no words for some of them.
- Colours, fonts and the roundness of the frames come from your theme, in light
  and dark.
- Room names of the current clean come from the current map of the vacuum, those
  of a past clean from the map it was made on, with the names that map has now. A
  room without a name there is shown by its number ("Room 16").
- In the steps of a zone clean the zones read "Area", or "Area 1", "Area 2" and
  so on when the clean has more than one, as in the Roborock app.
- A value the robot did not report shows as "–". A step or a code the card does
  not know is shown with its number, for example "Unknown (7)".
- Days and times are those of the time zone of your browser. A day of another
  year is shown with the year.

## When there is no data

The card says what is wrong: no vacuum chosen, an entity that does not exist or
is not a vacuum of the Roborock integration, or data that could not be loaded.

After a lost connection or a restart of Home Assistant the card asks for its
data again by itself, and once more when the integration has finished loading.
Until then it may show the last data it had or say that there is none yet. If a
message about missing data stays, reload the browser page.

The [troubleshooting page](troubleshooting.md#the-card) lists what the card
writes to the browser console.

## How it is registered

You do not have to add a resource yourself. The integration serves the card as one file, at
`/roborock_dashboard/roborock-dashboard-card.js` (a JavaScript module) and
registers it automatically:

- If your dashboard resources are managed in the user interface, it is added as
  a dashboard resource. The address carries the integration version
  (`?v=<version>`), and the existing resource is updated after an update of the
  integration, so browsers fetch the new file. Reload the browser page after an
  update.
- If your dashboard resources are defined in YAML, they cannot be edited, so the
  card is added as an extra frontend module instead.

Releases include the built card. A copy of the source without a built card still
works, but the card is missing and a warning is logged (see
[Troubleshooting](troubleshooting.md)).

Removing the integration does not remove a resource it added; delete it under
Settings > Dashboards > Resources.

## Later versions

Features arrive in later versions. Planned, not available yet:

- more statistics.
