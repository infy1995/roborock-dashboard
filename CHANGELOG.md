# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
While the card and the API are unstable the version stays at 0.x, and breaking
changes bump the minor version.

## [Unreleased]

### Changed

- Roborock Dashboard now requires Home Assistant 2027.1 or newer.
  Installations on an older Home Assistant stay on version 0.26.0.
- More vacuum models show the settings of the camera, as Home Assistant 2027.1 knows
  them by name. On some of them photos of obstacles can be turned off here, but
  turned on only in the Roborock app.
- Photos of obstacles are no longer offered on vacuums that recognize obstacles but have no camera to take photos.
- Some newer docks show other settings, as Home Assistant 2027.1 knows them better: washing and drying the mop and
  emptying the bin appear on docks it did not know. On a few docks the amount of wash water or "Clean the
  tray" is no longer offered, the water has two temperatures instead of three, or the cleaning solution can be set.

### Fixed

- **Ready for new states of robots in Home Assistant 2027.1.** While a robot tidies up with its arm or dances (G20S Ultra,
  G30 Space), a change of the cleaning settings is still refused, as before. Without this update it would be sent there.

## [0.26.0] - 2026-12-31

### Added

- **A History tab for wet-dry vacuums.** Every recorded clean with its time, mode, battery and timeline, and whether a
  self-clean and a drying followed. Statistics show the cleaning time by week or month, the average time and how many
  cleans had no self-clean.

  Good to know: cleans are recorded since 0.23.0 of this integration. For those from before this version the card says
  "not known" where it saw no self-clean. More in the
  [card guide](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md#recorded-cleans).
- **The schedule from the Roborock app on the card of a wet-dry vacuum.** The Dock section and the Settings tab show when
  it may start the self-clean. You still change it in the app, and a change there can show late. More in the
  [card guide](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md#the-schedule-from-the-app).
- **Two entities for automations with a wet-dry vacuum:** an event when a drying has finished, for models that tell its
  percent, and a sensor that tells when no self-clean followed the last clean. Both are off at first: enable them on the
  device page of the vacuum. Examples, also for errors of the vacuum, are in
  [Automations](https://github.com/infy1995/roborock-dashboard/blob/main/docs/automations.md#wet-dry-vacuums).

  All of the above was tried on a simulated vacuum only. If something does not work on yours, please open an issue.

### Fixed

- **"No self-clean" waits for the schedule.** When the card knows of a schedule set in the Roborock app that may still
  start the dock after a clean, it says when, and that there was no self-clean only after that time.
- **A self-clean of a wet-dry vacuum stays with its clean.** Now no longer loses it when you lift the vacuum off its dock
  for a moment and put it back.

**Before you go back to 0.25.0 or older after this update:** the older version shows no cleans of a wet-dry vacuum and
records none until you update again. What was recorded before is not lost.

## [0.25.0] - 2026-12-31

### Added

- **A Settings tab for wet-dry vacuums.** Turn the self-clean when docked and the drying after it on or off, and set the
  cleaning solution, the wheel assistance, the dirt light, the volume, whether it starts when unlocked and the hours when
  its screen turns off. The tab shows only what your model has. A schedule set in the Roborock app stays as it is.
- **Suction and water of a wet-dry vacuum can be chosen in the card**, on models that let you choose them: with the vacuum
  on its dock, off it without a clean, or in a pause of a clean. They belong to the mode that is on, which you still
  choose with the button on the handle, and stay for the next cleans. Every signed-in user may change them.

  Good to know: both were tried on a simulated vacuum only. It is not known yet whether turning on "Self-clean when
  docked" starts the dock at once while the vacuum stands on it. `controls: false` hides the tab and the choice of suction
  and water. If something does not work on yours, please open an issue. More in the
  [card guide](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md#settings-of-the-vacuum).

### Changed

- **Check this if you limited who may change the vacuum's settings:** the option "Who can change the settings of the
  vacuum" now also covers the new settings of a wet-dry vacuum. Its suction and water stay for everyone.

## [0.24.0] - 2026-12-31

### Added

- **The dock of a wet-dry vacuum can be run from the card.** Start, pause, resume and stop a self-clean, start and stop a
  drying, change the dock program (water, intensity, drying) and reset the counter of the filter or the roller. The card
  shows only what your model has, and sends something only when you tap. Set `controls: false` to hide all of it.

  Good to know: on a real F25 Ultra only the water, the smart and deep intensity, and the start, pause and resume of a
  self-clean were tried; everything else, and every other model, only on a simulated vacuum. If something does not work
  on yours, please open an issue. More in the [card guide](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md#buttons-and-the-dock-program).

### Changed

- **Check this if you limited who may change the vacuum's settings:** the option "Who can change the settings of the
  vacuum" now also covers the dock program of a wet-dry vacuum. Its buttons and counters stay for everyone.

## [0.23.0] - 2026-12-29

### Added

- **The card now also shows Roborock wet-dry vacuums** (read-only for now): what the vacuum does, a timeline of the
  clean with its pauses, the last cleans with self-clean and drying, the parts and errors. Add "Roborock Dashboard" from
  the card picker and choose the vacuum; the card fits itself to it. Nothing changes for the cards you already have, and
  nothing on the wet-dry vacuum is changed.

  Good to know: cleans are recorded from this version on, as the vacuum keeps no list of them, and one can be
  missed while there is no connection. Only the F25 Ultra was tried on a real device; if another model shows something
  wrong, please open an issue. More in the [card guide](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md#wet-dry-vacuums).

## [0.22.1] - 2026-12-27

### Added

- **Two sets of colours for the rooms of the map**: choose "Calm" (the default) or "Vivid" under "Room colors" in
  the settings of the card. The field stays empty until you choose; the colours are then the calm ones.

### Changed

- **The rooms of the map have ten colours instead of five.** With up to ten rooms each has its own, the same
  on Now, Schedule and History while your rooms stay the same. The colours change once with this version.
- **The map is easier to read**: the way of the vacuum, its drives and the furniture stand out more, most of all
  in the dark theme.

### Fixed

- **History no longer shows today's map in place of the map of a past clean or patrol.** Where the map is not
  there, a line says why. Where asking again can help there is a button: "Try again", or "Load the map" for one
  not loaded yet.

## [0.22.0] - 2026-12-27

The card now draws the map itself instead of showing a picture of it.

The new map was tried on the demo home and with the maps of one vacuum, a Saros 10R, not yet through a
whole clean at home or on every phone. If something looks wrong, please open an issue. To go back to the old map,
install version 0.21.1 in the Marketplace of Home Assistant.

### Added

- **A map drawn by the card** on Now and Schedule: sharp at every zoom, with carpets, furniture and, where the
  vacuum knows it, floors of planks or tiles. During a clean it shows where the vacuum cleaned, where it only drove
  and where it mopped, and a ring marks the room it is in.
- **The same map for past cleans and patrols in History**, with the way that the vacuum went. Maps that were kept
  before this version stay pictures. The kept maps, also in the backups of Home Assistant, are a little larger for it.
- **Dirty places on the map**, dry and wet, on Now and on the map of a past clean, where the vacuum tells them.
- **Three more switches in the map layers** on Now: furniture, floors and carpets, and dirty places. All are on until
  you hide them.
- With No-go zones and walls on, the no-carpet zones and the thresholds are counted under the map too.

### Changed

- **The map looks different.** The rooms have other colours, and rooms you did not choose are grey. The way of the
  vacuum shows only during a clean, no longer after it. The dock is green and seen from above. With When cleaned on,
  the walls are dark lines with a light edge.
- **The pins of the obstacles hide less of the map on a phone**: they are drawn smaller, with the same room for your
  finger. A pin that stands for several obstacles is dark grey.
- **The map options of the Roborock integration no longer change the map of the card.** What only they add, as
  the planned path or ignored obstacles, is not on it. They still change the image entity of that integration.
- The browser can no longer save the map on Now as a picture. Use the image entity of the Roborock integration for that.
- Where the map cannot be drawn, for example in an old browser, the card shows the picture as before.

### Fixed

- **What stands under the last clean on Now, as the row Maintenance on a phone, no longer slides down** while the steps
  of that clean load, so a tap does not miss it. Steps that come much later show when you open Now again.

## [0.21.1] - 2026-12-26

### Changed

- **Only administrators can delete the settings of all rooms**, whatever the options on who can change settings
  say. For others the row "Delete the room settings…" is dimmed and says why.

### Fixed

- **No-go zones, no-mop zones and walls changed in the Roborock app** now show on the map within about a minute
  also while the vacuum rests on its dock. Before, they showed only with the next clean.
- **SmartPlan no longer replaces your room settings in the card.** In SmartPlan the vacuum tells SmartPlan's own
  plan instead of your room settings, so the integration no longer reads them there and forgets what it read
  before. They can be changed only while the vacuum is in Customize.
- What stands below the map no longer jumps as the map loads. The browser remembers the shape of the map, so
  the page may still move once, the first time it shows a map.
- On a phone the page no longer moves sideways when a drawn zone reaches past the edge of the map.

## [0.21.0] - 2026-12-26

### Added

- **Suggested room settings.** In Customize, "Suggest settings" suggests suction, water and passes for every
  room, from its kind, its floor and how the vacuum usually cleans in your home, and says why. Choose Quicker,
  Usual or More thorough and change what you like; nothing goes to the vacuum until you save. Tried on a
  simulated vacuum only.
- **Delete the settings of all rooms**, with the last row of Room settings, after a warning and a switch to
  confirm. The vacuum first switches to Vacuum mode. This cannot be undone and needs the Roborock cloud. Tried
  on a simulated vacuum only.
- **Map layers on Now**, under a new button on the map. You can hide the room names or the obstacles; show
  "When cleaned", which colours each room by the days since its last clean, with one tap to select those not
  cleaned for 7 days; and show no-go zones, no-mop zones and walls (you still change them in the Roborock app).
  The browser remembers what you hide and whether the zones are shown.
- **More about patrols in History.** How many patrols Home Assistant has recorded, their total time and since
  when. An opened patrol shows its map with the route, also for past patrols that the vacuum still lists (kept
  with the option "Keep maps of past cleans"), and "Show photos" gets the photos the vacuum took on it, while
  it still has them. The photos are not saved in Home Assistant.
- **Now says more.** When the vacuum patrols or is driven by hand, the card says so and that you can stop it
  in the Roborock app. It names more reasons for a trip to the dock (putting the mop on, taking it off or
  changing it, charging), and in Mop mode, more than 72 hours after the last clean, says that it is worth
  vacuuming first.
- **Three dock settings for your automations**: when to empty the bin, when to wash the mop and how much water
  to use for it. The entities are disabled by default; enable them on the page of the vacuum. If only
  administrators may change the vacuum's settings, that holds here too, but automations and other calls without
  a user can always change them.

### Changed

- **The parts moved to Settings, Maintenance**, with the two jobs that clean the dock, so every vacuum now has
  the Settings tab. Now has one row that says what is due and opens them, also during a clean. Parts show how
  much is left, those due come first, and a tap on a part says how to clean it (also with `controls: false`) and
  when not to reset its counter.
- **The map moves more freely.** Zoom out to half the whole map and move it in every direction at any size,
  also past its edges; the whole-map button brings it back. On a phone one finger still scrolls the page until
  you zoom or move the map.
- **A calmer, clearer card.** New icons (a bolt beside the battery while charging), shorter and clearer texts
  in English and Polish with one name for most things, room names that keep clear of the map buttons, and no
  obstacles on the map while you choose rooms or their order. The photos in Home Assistant's Media panel use
  the same names, and Photos has one filter for all cables.
- **On phones and tablets.** The header keeps its height (a long state ends in "…", and "Now" says it in full),
  how far a clean is stands above its settings, all five tabs fit on a small phone, and Save and Cancel of a
  schedule and Clean stay in view where they used to scroll away. The zones button reads "Add zone" while there
  is no zone.
- **Less repetition.** The timeline names the settings of a clean at the start and then only what changed.
  History shows Finish reason and Error only for a clean that was interrupted or had an error.
- When the history cannot be read, "Try again" reads it again.

### Fixed

- **No more taps by accident.** The second tap of a double tap can no longer press a button that just came
  under your finger, and so start a clean, save a schedule, change a setting, reset a part's counter or delete
  a photo or a scheduled clean without your answer. Pause, End and Stop still work at once.
- **Resume works when the vacuum stayed on its dock in the middle of a clean.** This could happen after it emptied
  the bin during a clean, and only the Roborock app could go on with it. The vacuum may empty the bin once more first.
  Tried on a simulated vacuum only.
- **Room settings and room order usually save in about a second** instead of more than ten. They now go over the
  Roborock cloud at once, as the vacuum usually does not answer them on your network.
- After a reload of the Roborock integration, the rooms on the map and the open settings come back by
  themselves.
- **Statistics** counts only cleaning time for a room, not trips to the dock or pauses, and no longer counts a
  room as cleaned when the clean was ended while the vacuum was in it; rooms finished before that now count. This
  also corrects the cleans still in your history; older figures stay.

## [0.20.0] - 2026-12-25

### Added

- **Statistics.** History has a new part, Statistics. Bars show how much your vacuum cleaned in
  each of the last eight weeks or months: tap one for its area, time, interrupted cleans, mop
  washes, bin emptyings and avoided obstacles.
- **Your rooms, obstacles and parts at a glance.** Statistics also shows which room has waited
  longest for a clean and how often each was cleaned in the last 30 days, the most frequent
  obstacles and errors, and about when to replace the filter and the brushes.
- **Why the vacuum waits, on Now.** While a clean is paused, Now says when the vacuum may end
  it by itself. It also says when Do not disturb may keep the vacuum from going on after
  charging, when it waits for off-peak hours to charge to full, and when it reports that the
  dock was moved or the map has changed a lot. Each shows only if your vacuum reports it.

The statistics begin with the oldest clean that Home Assistant has kept and ask the vacuum for
nothing. The figures of the rooms and the new lines on Now were tried on a simulated vacuum
only, not on a real one yet.

### Changed

- **Patrols have a list of their own.** When your vacuum has made a patrol, the switch at the
  top of History has Patrols beside Cleans. A patrol is no longer the last clean on Now and
  no longer among the cleans.
- **Patrols no longer trigger "Clean finished".** If an automation of yours relied on that
  event for a patrol, check it.

### Fixed

- Settings read their values again when you come back to the page, and no longer while it is
  hidden.

## [0.19.0] - 2026-12-25

### Added

- **Schedule.** A new tab lists the cleans that your vacuum starts by itself, with their
  time, days, rooms and mode, and Now shows the next one. Vacuums sold in the United
  States keep their schedule in the Roborock app, so they have no such tab.
- **Set a schedule in the card.** Choose a time on chosen days or once, the whole home or
  rooms on the map, and the mode, as for a clean. You can also change the cleans you have,
  turn them on or off, and delete them.
- **Who can change the schedule.** Everybody, as before for the settings of the vacuum. With
  the option "Who can change the settings of the vacuum" set to administrators, the others
  only see it. Turning on a patrol also needs the right to change the camera's settings.

Changing the schedule was tried on a simulated vacuum only, not on a real one yet: after your
first change, look at the schedule in the Roborock app. The card tells you when the vacuum
stored something else than you chose or did not confirm the change.

### Fixed

- On an iPhone the page could be moved to the right during a clean of chosen rooms, and
  while choosing them, when the picture of the map has wide margins.

## [0.18.0] - 2026-12-24

### Added

- **Settings of the vacuum itself.** The Settings tab has a new group, Vacuum: quiet
  hours and what they silence, volume, child lock, lights, the voice assistant,
  off-peak charging and the position on the map with an empty battery. You see what
  your vacuum has. The card can only turn the voice assistant off: turning it on needs
  your consent in the Roborock app.
- **Settings of the camera.** Another new group, Camera: obstacle recognition, care
  around pets, the fill light, and photos of obstacles and pets. Turning an option off
  also turns off the ones that need it. Photos can be turned on only when you have agreed
  to them in the Roborock app, and turned off without it; both wait until the clean is
  over. Live video is never touched.
- **Who can change settings.** Two new options. One can leave the settings of the dock,
  carpets, floors and vacuum to administrators; by default everybody can change them, as
  before. The other covers the camera and is for administrators from the start. Everybody
  can still see the values and clean. The options do not cover the Roborock app, nor the
  entities and actions of Home Assistant: whoever may control the vacuum there can still
  send it commands with `vacuum.send_command`.

The new settings were tried on a simulated vacuum only, not on a real one yet: after your
first change, compare it with the Roborock app.

### Changed

- **Deleting saved photos is for administrators.** After the update other users can no
  longer delete an obstacle photo, or remove a favorite that would be deleted at once,
  unless you set the option "Who can change the settings of the camera" to all users.
  Everybody can still see the photos and add favorites, and old photos are deleted as before.

## [0.17.0] - 2026-12-24

### Added

- **Settings of each room.** In the Customize mode the card shows how each room is
  cleaned and lets you change it: mode, suction, water, passes and route. Clean chosen
  rooms, each with its own settings, or draw zones and clean them with one set of
  settings. The card says which rooms have no settings yet. You see this only on a
  vacuum that keeps settings per room.

  It was tried on a simulated vacuum only, not on a real one yet: after your first
  change, compare the rooms in the Roborock app.

### Changed

- **The settings sheet on a phone** keeps its title and Clean in view while you scroll.

## [0.16.0] - 2026-12-24

### Added

- **Settings of carpets and floors.** The Settings tab has three groups now: Dock,
  Carpets and Floors. You see what your vacuum has:
  - Carpets: vacuum only, vacuum and mop, only cross or avoid them, and how
    thoroughly they are vacuumed.
  - Floors: which way the vacuum drives, whether it leaves the mops at the dock,
    how it reaches corners and walls, and where it cleans more thoroughly.
  - Fewer collisions: how far it keeps from furniture.

  The settings of carpets and of thorough cleaning wait for the end of a clean; the
  others can be changed during it.

### Changed

- **Settings opens faster.** The values of the dock's settings appear one right after
  another; before, there was a second between them.

### Fixed

- **The gentlest suction has its name.** On a vacuum without the mode Mop, the
  card called it "off (mop only)" and the cleaning mode in the history "Mop"; now
  they read "gentle" and "Vac & Mop".

## [0.15.0] - 2026-12-23

### Added

- **A Settings tab for the dock.** Set when the dock washes the mop, with how much
  water, how warm and with how much cleaning solution, when and how strongly it
  empties the bin, and when and how long it dries the mop, also every day at a set
  time. You see the settings your vacuum and its dock have.
- **Clean the dock's tray and drain the vacuum's tank from the card.** Both are
  under Maintenance in Settings, if your vacuum can do them, and Stop ends them
  early. While the dock does one of them, the card says so instead of "Washing
  the mop".

### Changed

- **Change several cleaning settings one after another.** You no longer wait for
  the vacuum to take each one: the card sends them in turn and shows which are
  still waiting. Pause and "End and go to the dock" cancel those not sent yet.
- **The dock's Stop can be tapped while something else is being sent**, and it
  only ever stops: a tap within a second after the dock finished no longer
  starts it again.

### Fixed

- On a phone, screen readers no longer read the heading "Clean" twice.

## [0.14.0] - 2026-12-23

### Added

- **Buttons during a clean.** Under "This clean" you can skip the room or zone,
  empty the bin, wash the mop, and send a vacuum on its way to the dock back to
  cleaning. You see the buttons your vacuum and its dock support. Skipping the
  only room ends the clean.
- **Add an area during a clean.** If your vacuum can do it, "Add an area" lets
  you draw a rectangle on the map while it cleans. The vacuum cleans it right
  away, then goes on with the rest.
- **The order of the rooms.** If your vacuum keeps one, "Order" in the Clean
  section lets you tap the rooms on the map in the order to clean them, and save
  it. When you then choose rooms to clean, they show their numbers.

### Changed

- **The card and the entities follow a clean faster.** On a local connection a
  new room usually shows within 15 to 20 seconds; before, it took about 30.
- **"Clean: whole home" is followed from the start.** "This clean" shows from
  the vacuum's first move, also while the dock still prepares it.
- **Clearer names.** An area added during a clean reads "Added area" instead of
  a room number. On the way to empty the bin the vacuum's state reads "Going to
  empty the bin" instead of "Going to wash the mop". A skipped place is a plain
  step in the timeline, no longer a warning.

### Fixed

- **Resume no longer ends a clean that was paused on the way to the dock.** The
  button there is now "Back to cleaning", which tells the vacuum to go on with
  the clean.

## [0.13.0] - 2026-12-22

### Added

- **Find the robot and run your routines from the card.** A button in the header
  makes the vacuum say where it is, and the routines of the Roborock app are
  under Clean.
- **The card says what to do about a problem.** Many errors and the water tank
  warnings on Now come with a line of advice, and the Dock tells when the floor
  cleaning solution is empty or removed.
- **Look after the parts.** A part with 20 % or less left says so, and after you
  replace or clean it you can reset its counter from the card (it asks first).

### Changed

- **The totals ("In total") moved from Now to the top of History.**
- **More is kept about each clean, for statistics in a later version.** With
  "Keep maps of past cleans" on, the robot's route, the floor plan and where it
  found dirt are kept beside each map; maps already kept are completed once in
  the background, while the robot still lists the clean. A small row of figures
  per clean is kept for good, also with the option off, until you remove the
  integration. All of it is part of Home Assistant's storage, so of its backups,
  and the route and floor plan are part of the map of your home. If you go back
  to an older version and then remove the integration, delete the folder
  `roborock_dashboard/layers` and the files
  `.storage/roborock_dashboard.cleans.*` by hand.

## [0.12.1] - 2026-12-21

### Fixed

- **A vacuum that went to charge in the middle of a clean says so and offers
  Resume.** The header reads "Charging · clean unfinished" (or "Docked · clean
  unfinished"), and the button is Resume, which continues that clean. Before,
  the card offered "Clean: whole home", which resumed the clean anyway.
- **Errors are named as in the Roborock app, in the card's language.** Many
  errors had a wrong name (for example "Battery error" for temperature
  protection, "Internal error" for a dustbin or filter not installed), and some
  codes had none. An error the card cannot name now says "Unknown error. Check
  it in the Roborock app." instead of nothing. History and the timeline name
  errors, finish reasons and starts the same way: a clean started from a
  routine, the dock button or Matter no longer reads "Unknown", and the raw
  codes are in the attributes of the history event.
- **Worn sensors and the dock strainer say "Clean", not "Replace"**, as the
  Roborock app does. On a dock with a cleaning tray the strainer is called
  "Cleaning tray" (checked on a Saros 10R).
- **A change sent right after another one waits for its turn** (up to 2 seconds)
  instead of being refused, and is checked against what the first one set (quick
  changes of settings checked on a Saros 10R).
- **A clean of rooms or zones that the vacuum cannot take because it is busy says
  so**: "The vacuum is busy now. Try again when it's free." instead of "The
  vacuum can't clean these rooms now."
- **In Polish** a warning no longer reads "Robot: Robot utknął", and on a narrow
  card the title "Przebieg" is no longer split.

### Changed

- **In an error the card keeps Clean or Resume**, with a note to fix the problem
  first; the settings stay dimmed. On its way to the dock the button is "To the
  dock". An offline vacuum shows a note instead of buttons.

## [0.12.0] - 2026-12-19

### Added

- **The header says what the dock does**: washing the mop, emptying the bin,
  docking, attaching or detaching the mop, and drying. On docks that report
  these states, the state in the header and the headline of "This clean" say
  it instead of "Docked" while the dock works during a clean, and a docked
  vacuum whose mop dries reads "Docked · drying".

### Changed

- **The card follows the robot sooner during a clean.** When the robot changes
  state (returning, washing the mop, emptying the bin, back to cleaning), the
  steps of the clean are read at the update from the core Roborock integration
  that shows the new state. A room or zone clean started from the card shows
  its steps from the robot's first move, also while the dock washes the mop
  before it leaves (seen on a Saros); if the robot does not start after all, the
  card shows the previous clean's steps again. Until that clean shows (at most
  two minutes), another room or zone clean from the card is refused as busy.
  The card's Start button, the Roborock app and the vacuum's own button work as
  before. While the state stays the same, the steps are read every 30 seconds
  instead of every 15, so a step within one state, such as entering a room, can
  show later than before. On a local connection the robot is asked less often
  between state changes; on a cloud connection, where it was already read every
  30 seconds, the reads at each new state come on top.
- **The end of a clean can show sooner.** On a dock that washes the mop or
  empties the bin after a clean, the integration asks Home Assistant's Roborock
  integration to read the robot once when the dock is done, instead of waiting
  for its next update (on one Saros, core showed the end about 15 s after the
  dock was done, so this can save up to that time).

## [0.11.0] - 2026-12-19

### Added

- **Control the vacuum from the card.** The Clean section of Now has Start,
  Pause, Resume and To the dock, and "End and go to the dock" while a clean runs
  or is paused. They use the core Roborock integration's own vacuum services,
  and only when you tap them; nothing is sent by an update or a reconnect. The
  card option `controls: false` hides every control.
- **Dock actions.** The Dock section of Now has Empty the bin, Wash the mop and
  Dry the mop where the core Roborock integration has the dock's switch, while
  the robot rests on its dock. The button becomes "Stop emptying", "Stop
  washing" or "Stop drying" while the dock does it, and the time left of drying
  shows.
- **Cleaning settings.** Choose the cleaning mode, suction, water, route and
  passes, as the Roborock app offers them for your vacuum, also during a clean
  (in a sheet on a phone). A choice applies at once. The mop water of a room
  now reads like the settings, for example "low, 5".
- **Clean chosen rooms.** In Rooms, tap rooms on Now's map (or reach their names
  with Tab) and Clean cleans them, with your passes where the vacuum takes
  passes with a room clean. The order of the taps does not count, as in the
  Roborock app. A change of the map or of its rooms clears the choice, and the
  rooms you chose stay marked while the clean starts.
- **Clean zones.** In Zones, drag on Now's map to draw up to five zones, resize
  them by a corner and remove them with ×; on a phone, Edit zones opens the map
  full screen. Each zone shows its size, a zone too small or over no room is
  marked before anything is sent, and Clean cleans the zones with your passes.
  A change of the map or of its rooms clears the zones.
- **Room names on Now's map**, in the middle of their rooms, also in Whole home
  and during a clean (not with `controls: false`). In Rooms they are the buttons
  that choose a room. A name stands at the point of its room farthest from its
  edges and moves aside from an obstacle's pin where there is room.
- **A room clean shows its rooms on the map.** The rooms that are not part of
  the clean are shown desaturated and a little darker, so the vacuum and its
  trail stay visible, and the room the vacuum is in gets a white ring (from the
  core Roborock integration's current room sensor; no ring while the sensor has
  no name or when two rooms share it). Nothing is dimmed for a whole-home, zone
  or spot clean, with `controls: false`, or while the rooms of the map are not
  known. Rooms you did not choose in Rooms are shown the same way.
- **The state names the room being cleaned**, also while paused, as in
  "Cleaning · Kitchen" or "Paused · Kitchen". A zone clean and a paused return
  after the clean ended show no room.

Settings, rooms and zones are sent with the commands the Roborock app sends and
were checked on a real Roborock Saros 10R only; on other models they are
unverified live.

### Fixed

- **The steps and the map of a clean show as soon as it ends**, as 0.10.0
  promised, not only after the robot finishes its work at the dock.
- **The map is read once more after a clean**, from about 20 seconds to a
  minute after the robot starts charging, so that it shows the robot on its
  dock rather than where the clean ended.
- **The card shows the new state sooner after a tap.** About 5 seconds after
  Clean, Pause, To the dock, a dock action or a clean of rooms or zones, the
  card asks Home Assistant to read the vacuum once more instead of waiting up
  to a minute.

## [0.10.0] - 2026-12-14

### Added

- **Steps and map of a clean right after it ends**, without waiting for the
  dock to finish emptying or washing. The last dock steps may be missing. If no
  map shows, open the clean again a little later.
- **A repair in Settings > Repairs** when the core Roborock integration is
  missing or disabled.
- **Diagnostics** to attach to an issue: Settings > Devices & services >
  Roborock Dashboard, three dots menu. They hold no device ids, room names or
  photos.
- **Icons** for the event and sensor entities.

### Changed

- **Entities are unavailable while the vacuum is unavailable**, and nothing is
  read from the robot. Check your automations: one on an event entity that does
  not skip changes from `unavailable` (the documented examples do) now also
  runs when the vacuum comes back.
- **The option "Live refresh interval" is removed.** During a clean and while
  the dock works, the timeline is read no more often than every 15 seconds (the old
  default), also if you had chosen another value.
- **The diagnostic sensor "Live timeline events" is disabled by default** for
  newly added vacuums. Enable it in the entity settings if you want it.
  Existing ones stay enabled.
- **Obstacle photos are saved sooner**, before the history and the maps, so the
  next clean is much less likely to take them away. The Photos tab also follows
  the photo setting of the Roborock app faster.
- **Missing maps of past cleans are fetched**, also after installing, updating
  or restarting, for cleans the robot still lists. They come one at a time
  while the robot is idle (option "Keep maps of past cleans") and are kept in
  backups.
- **Missing data is retried without restarting Home Assistant.** If the robot
  stops answering, photo and map requests of that vacuum pause for 5 to 30
  minutes and then try again; meanwhile the card may say the vacuum is busy. A
  clean whose record or steps could not be read is retried every six hours,
  while the robot still lists it.

### Fixed

- The first clean of a vacuum that had never cleaned now fires "Clean
  finished", and until then the card says there are no cleans yet instead of
  loading them.

## [0.9.0] - 2026-12-12

### Added

- **One photo viewer for every photo.** A pin on the map of "Now", a pin on the
  map of a past clean and a photo in Photos open the same viewer. It shows the
  kind of obstacle, when the photo was saved and how sure the robot was, and
  steps with "Previous photo" and "Next photo", a strip of the photos around
  it, the arrow keys or a swipe. A saved photo can be added to favorites and
  deleted also from a pin. A photo from a pin of "Now" that is not saved says
  "This photo is not saved", and a pin of a past clean without a saved photo
  says "No photo"; a photo that was already deleted says so. A favorite's star
  is yellow.
- **Photos by kind of obstacle.** Photos has the filters All, Favorites and one
  per kind of obstacle that has photos (Footwear, Pet, Wire, …), each with its
  count; they replace "Pets" and "Other obstacles". On a phone the filters are
  chips above the photos. When saving or the photos of the Roborock app are
  off, one line under the filters says so.
- **The photo beside the tiles on a wide screen.** There Photos shows the chosen
  photo beside the tiles, with "Open full view" to see it over the window; on a
  smaller screen a photo opens over the list, which keeps its place. Deleting a
  photo shows the next one.

### Changed

- **New look.** The tabs, the section titles and the steps of a clean have
  icons; sections are filled areas in a shade of your card's colour instead of
  framed boxes, the warnings are one tinted block and the text is a little
  smaller. The header shows the state of the vacuum in a pill and the battery
  as a percent. In the lists, a check mark or a warning triangle shows how a
  clean ended. A part reads "used 42 h of 150 h" and turns to the warning colour
  when it is due. In a light theme the icons and warning colours are darker, so
  that they stay readable.
- **Three zones on every tab.** "Now" and History have the list on the left,
  the map in the middle and the timeline or the last clean on the right; Photos
  has its filters on the left, the photos in the middle and the chosen photo on
  the right. Three columns now start at about 1300 px (was 1400 px), for
  example on a laptop with the side bar of Home Assistant closed; below that
  the timeline comes under the map.
- **"Now".** "This clean" shows the room and the progress in large type; the
  parts, the totals and the cleans before it stay while the vacuum cleans, and
  the cleans before it have a link to History. The timeline keeps its title in
  place while its steps scroll. Without a map "Now" says "No map", and the zoom
  buttons sit on a small bar inside the map.
- **History.** The cleans are one list with a small label per day; on a phone
  an opened clean leads back with "‹ History". A clean shows its day and time in
  large type with how it ended, four tiles (area, time, mop washes, dust
  emptying), its other details and its timeline. In a panel view its map stays
  in view while the details scroll, and the wheel over the map zooms it.

### Fixed

- A change of a photo while the integration is not loaded says that it could
  not be saved, no longer that the photo was already deleted.
- A photo whose time the browser cannot show keeps its tile, without the time.

## [0.8.0] - 2026-12-09

### Added

- **The map of a past clean in History.** Open a clean in History and see its
  map above the details, as the vacuum drew it then, with a pin where it saw
  each obstacle. Select a pin to see the photo saved for it, or "No photo"; a
  pin never asks the vacuum for anything. You can zoom the map as the one on
  "Now"; the zoom is remembered until the page is loaded again.
- **Maps for cleans that have none.** A clean without a kept map, for example
  one that finished before 0.7.0 or with "Keep maps of past cleans" off, shows
  today's map of its floor with that said under it, or says why there is no map.
  When you open such a clean, the card may ask for its map once, which can read
  it from the vacuum.

## [0.7.0] - 2026-12-09

### Added

- **Maps of past cleans are kept.** The integration now reads the map of each
  clean that finishes while it runs, as the vacuum drew it then, and keeps it
  with its obstacle pins in Home Assistant's storage and so in its backups. The
  card shows these maps in a later release. A new option "Keep maps of past
  cleans" (on by default) turns it off: nothing is then read or stored, and the
  maps already kept stay until their cleans leave the history.

- **Obstacle photos.** Turn on "Save obstacle photos" in the integration's
  options and find the pictures your vacuum takes of obstacles and pets in Home
  Assistant's Media panel, named with the obstacle and, when the robot gave it,
  how sure it was. They are deleted after 7 days unless you change that.
- **Photo gallery in the card.** A new "Photos" tab shows the saved obstacle
  photos by day, with filters for pets, other obstacles and favorites. Open a
  photo to see it large, add it to your favorites so that it does not expire, or
  delete it. Everyone who can sign in to your Home Assistant can do both.
  Removing a photo from favorites that would have expired by now deletes it; the
  card asks first (also a day before, to allow for a clock that is behind). In
  the Media panel, favorites have a "Favorites" folder. While no photo is saved,
  the tab is there only if photos can come: the vacuum supports them, saving is
  on, and they are not known to be off in the Roborock app.
- **Obstacles on the map.** "Now" shows a pin where your vacuum saw each
  obstacle. Select one to see what it is and its photo; with "Save obstacle
  photos" off, the photo is shown and not saved. If you turned on the Roborock
  integration's own obstacle drawing, you can turn it off to avoid double marks.
- **"Now" uses a large screen.** From about 1400 px wide (a panel view on a
  monitor) "Now" has three columns: tiles on the left, the map in the middle
  and the clean on the right; they stay while a clean runs. There the cleans
  before the last one and the totals stay at the bottom, and in a window high
  enough the steps of the last clean scroll between them and its head. On a
  laptop and a phone the tiles come below the clean, and in a panel view the
  column beside the map scrolls as one list while the map stays; while a clean
  runs that list ends at the newest step and follows it. Nowhere does a part
  scroll inside another part that scrolls.
- **One look and one width.** Every part of the card stands in the same thin
  frame with a small title, in "Now", "History" and "Photos", and the header,
  the tabs and every tab are at most 1600 px wide at the browser's default
  text size (wider with larger text), in the middle of a large screen.
- **Battery icon.** The battery level in the header has an icon that fills with
  it, turns to the warning colour at 20% and shows a bolt while the vacuum
  charges.
- **Tiles with what Home Assistant knows about your vacuum and dock.** While
  cleaning: progress, area and time of the clean. Between cleans: each part as
  the Roborock app's maintenance screen shows it, the share of its life left,
  the hours used and a bar, and "Replace" for one that is due. Always, while it
  applies: the mop drying time. Warnings for the water tanks and for errors of
  the vacuum and the dock come first, before the map. They come from the
  entities of the Roborock integration; a value it does not have is left out,
  and nothing on the vacuum can be changed from them.
- **More about the last clean.** Between cleans "Now" shows the steps of the
  last clean, the three cleans before it (each opens in the history) and the
  totals of all cleans, with the cleaning time in whole hours as in the Roborock
  app. The steps are read from the saved history, without asking the robot.
- Websocket API: new commands `roborock_dashboard/photos`,
  `roborock_dashboard/subscribe_photos`, `roborock_dashboard/photo_update`,
  `roborock_dashboard/photo_delete` and `roborock_dashboard/obstacle_photo`, and
  the live payload has `has_photos_tab` and `obstacles`.

### Changed

- **A margin around the map.** The map is drawn a little smaller, in the middle
  of its place, so that the zoom buttons are less likely to cover a corner of
  it. Zoom reaches the same size on screen as before. A zoom your browser
  remembered looks 20% smaller, as it is a share of the smaller map. A map
  zoomed in only a little cannot be moved yet, so there one finger scrolls the
  page.

### Fixed

- **Zoom buttons on the map** sit at the lower right corner of the map's place,
  where in a wide window or a tall column they were beside or below it.

## [0.6.0] - 2026-12-07

### Added

- **Map of your vacuum in the card.** "Now" shows the current map with the
  rooms, the robot and its path. It needs the map image entity of the Roborock
  integration to be enabled (Settings > Devices & services > Roborock). Past
  cleans show no map yet.
- **Zoom and move the map** with the buttons, the keyboard, a mouse or your
  fingers. Your browser remembers the zoom of each map.
- **Steps of past cleans.** Open a clean in the history to see what happened,
  step by step. The steps are saved after each clean, and older cleans are filled
  in as long as the robot still remembers them. Not every robot reports them.
- **More room on wide screens.** The map is bigger, and the history shows the
  list of cleans, the details and the steps next to each other.
- **Panel view fills the window** on a large enough screen: the page does not
  scroll, the map stays in sight, long lists scroll on their own, and the steps
  of a running clean follow the newest one until you scroll up.
- Websocket API: `roborock_dashboard/record` also returns `timeline_status`,
  `events` and `rooms`, and takes an optional `fetch` (`false` does not ask the
  robot; otherwise the reply can wait while a missing timeline is read).
  `subscribe_history` also sends a message when a timeline arrives.

### Changed

- In a routine, each clean appears in the history, with its steps, while the
  next one is already running. **Check your automations:** "clean finished"
  events now fire as each clean ends, not after the whole routine. A very long
  list of steps can arrive a little later.
- The steps read more like the Roborock app: a start names the cleaning mode
  first (or just "SmartPlan"), a changed setting says what changed, and settings
  steps that changed nothing are hidden. The Polish names sound more natural.

### Fixed

- Steps show the mop water level as a level (for example "level 15 (medium)")
  instead of a bare number, no longer show a number for an unnamed mop wash
  mode, give the dock steps a title (draining, mop washing, refilling) and name
  suction mode 5 "off (mop only)".
- The download now includes the licence notice of Preact, which is part of the
  card. 0.5.0 lacked it.

## [0.5.0] - 2026-12-05

### Added

- Websocket API for the dashboard card: the live payload now includes room names
  from the current map (`rooms`), and `roborock_dashboard/subscribe_history`
  pushes clean history updates on every change. A record also says whether its
  dust emptying value is a number on your vacuum (`dust_count_supported`).
- The dashboard card shows your vacuum, in place of the placeholder: its name
  and battery, and a "Now" panel. While it cleans you see the current room, the
  area, duration and start time, and the steps of the clean with their times,
  from the oldest at the top to the newest at the bottom, with problems such as
  an empty water tank or a skipped room pointed out. The latest steps show at
  first, and a button shows the earlier ones and hides them again. Otherwise you
  see its state and the last clean. A "History" panel lists past cleans by day,
  marks the interrupted ones and opens the details of each: area, duration, how
  it was started and why it ended, mop washes, dust emptying and the error. A
  day of another year is shown with the year, and while Home Assistant is away the card says
  that it asks again by itself. The card is available in English and Polish and
  follows your theme. Choose the vacuum in the card editor; a card you added
  before asks you to do that.
- A new clean shows up sooner, usually by about half a minute: as soon as the
  robot reports that it cleans, without waiting for the next full update of the
  core integration. Taking the mop off before a clean is still not shown, and
  the area and duration appear a little later than the clean itself.

### Changed

- The integration says which Home Assistant category it belongs to
  (appliances and cleaning), so catalogs such as HACS can list it there.
- The installation steps no longer ask for a restart after the first download;
  Home Assistant asks for one with a repair after an update.
- For contributors: `npm run demo` in `card/` (in WSL: `scripts/wsl_demo.sh`)
  shows the dashboard card in a browser with made-up data, without Home
  Assistant or a robot.

### Fixed

- The record of a new clean read while the dock was still working is read once
  more after the dock has finished, so values such as the number of dust
  emptyings match the Roborock app. The "Clean finished" entity keeps what it
  fired with; the history and the card, also in the details of a clean you have
  open, show the final record.

## [0.4.2] - 2026-12-04

### Changed

- A finished clean is recorded once, when the vacuum reports its end. The
  record is no longer read a second time after the dock has finished, so the
  history keeps what the "Clean finished" event showed.
- For contributors: the WSL test script runs the tests from a copy on the Linux
  disk, which is several times faster.
- For contributors: more lint rules are checked.
- For contributors: the code and the scripts are type-checked with mypy in
  strict mode.
- For contributors: optional pre-commit hooks run the linters, the type check
  and basic file checks.
- For contributors: the tracking of clean activity moved out of the vacuum
  manager into modules of its own; behaviour is unchanged.
- For contributors: the persistence of the clean history, its retries and its
  progress messages are modules of their own; the stored files are unchanged.
- For contributors: the tests are grouped by area, into integration, parsing and
  repository tests.

## [0.4.1] - 2026-12-04

### Changed

- "Clean finished" fires within about half a minute of the end of a clean on
  vacuums with the live timeline, instead of a few minutes later when the dock
  has finished. The record is read as soon as the timeline reports the end of
  the task; if it does not, and on other vacuums, the record is read after the
  dock has finished, as before. The `roborock_dashboard/record` websocket
  command can read a record from that moment too.
- The record of a new clean read while the dock was still working is read once
  more after the dock has finished. If the vacuum then reports different values,
  the stored record and so the websocket commands have the new ones. The "Clean
  finished" entity keeps what it fired with: nothing fires or changes a second
  time.

## [0.4.0] - 2026-12-03

### Added

- Websocket commands for the clean history:
  `roborock_dashboard/history` lists the stored cleans, newest first, each with
  its result (`completed` or `interrupted`), and
  `roborock_dashboard/record` returns one clean in full. A record that is not
  stored yet is read from the vacuum if it still lists it and is not busy;
  otherwise the command answers `unavailable` and can be tried again later. See
  the websocket API page.
- "Clean finished" event entity for every vacuum: fires once for each newly
  recorded clean, as `completed` or `interrupted`, with its times, duration,
  area, passes, start type, clean type, finish reason and error code. Cleans the
  robot already listed when the history was created fire nothing; cleans caught
  up on after a downtime are reported oldest first. The automations page has a
  notification example and a Markdown card showing the last finished clean.
- Clean history: the integration now keeps the records of finished cleans of
  every vacuum in Home Assistant, including details such as the number of passes
  and the area covered with repeats. It collects them gently, one record per
  update of the core Roborock integration and only while the vacuum is not
  cleaning, so the first fill takes a while (about 10 to 20 minutes of idle time
  for 20 cleans). The history survives restarts and is deleted when you remove
  the integration. No card view lists it yet.
- The option "Cleans to keep per vacuum" now takes effect.
- With debug logging on, the log shows what the clean history does and why it
  is waiting; the messages are listed in the troubleshooting page.

### Changed

- The repository now documents its rules and architecture for contributors
  (`AGENTS.md` and `ARCHITECTURE.md`).
- "Cleans to keep per vacuum" now defaults to 30, a little more than the robot
  itself keeps (it was 100). A value you saved in the options stays.
- Roborock Dashboard now requires Home Assistant 2026.12 or newer.
  Installations on an older Home Assistant stay on version 0.3.1.
- The README offers only the Marketplace install button, as every supported
  Home Assistant version has the Marketplace.

### Fixed

- No more deprecation warning on Home Assistant 2026.12.
- The automation example for entering a room no longer runs again when only the
  entity's attributes change, such as after renaming it. If you copied it, add
  `to: ~` to its trigger.

## [0.3.1] - 2026-12-03

### Changed

- Every pull request now has to add an entry to this changelog, so each release
  lists what changed.
- The README is shorter; detailed documentation (entities, automations, the
  card, troubleshooting and the websocket API) moved to the `docs` folder,
  linked from the README.

### Fixed

- The live clean timeline now starts shortly after a clean begins, instead of
  only once the robot happens to send an update on its own.
- The timeline keeps being read while the dock finishes (emptying, mop
  handling), so these steps are no longer missing after a clean.
- The "Clean timeline" entity no longer repeats steps when the robot briefly
  ends and resumes a clean, or still shows the previous clean when the next one
  starts (unless Home Assistant or this integration restarted in between).
- The descriptions of the integration options no longer describe a history or a
  live map as if they existed.

## [0.3.0] - 2026-12-03

### Added

- Event entity "Clean timeline" per vacuum, firing one event for every step of
  the robot's live clean timeline.
- Sensors "Last clean event" (type of the latest step, with attributes) and
  "Live timeline events" (diagnostic count) per vacuum.
- Websocket commands `roborock_dashboard/live` and
  `roborock_dashboard/subscribe_live` with the live clean state, for the
  upcoming card.
- Live clean tracking: the timeline is refreshed from core's status updates,
  throttled by the option "Live refresh interval", only while a clean runs
  (plus once after it ends) and only for robots with the clean timeline
  feature; other robots get empty entities and no timeline requests.

### Changed

- Release notes show the merged pull requests in a collapsed "What's Changed"
  block; the full changelog link stays visible below it.

## [0.2.0] - 2026-12-02

### Changed

- Renamed from Roborock Clean History to Roborock Dashboard (new domain
  `roborock_dashboard`, card `roborock-dashboard-card`, repository
  `roborock-dashboard`).
- Release notes now list the merged pull requests (titles, authors, new
  contributors, full changelog link) below the changelog section.

### Added

- New icon and logo (light and dark variants), shown in the README.
- Library-shaped parsing of the clean timeline: enums, models and a converter
  from the robot's responses (groundwork for the current clean and the history).
- Clean data source protocol and a source that fetches the live timeline with
  raw commands, with contract tests for data sources.

## [0.1.1] - 2026-12-02

### Added

- Debug and warning logging for setup, attaching to the core Roborock
  coordinators, options changes and card registration (no tokens, account
  data or full device ids are logged), and the `loggers` key in the manifest so
  Home Assistant offers "Enable debug logging".

## [0.1.0] - 2026-12-02

### Added

- Integration skeleton: config flow, options flow, English and Polish strings.
- Attachment to the coordinators of the core Roborock integration (read-only;
  no commands are sent to the devices).
- Placeholder dashboard card, served by the integration and registered as a
  Lovelace resource.
- Placeholder brand icons.
- CI (ruff, tests with 100% coverage, card checks), hassfest and HACS
  validation workflows.
- Automatic releases: bumping `version` in `manifest.json` on `main` publishes
  the matching GitHub release (tests, card build and zip included), no manual
  tagging needed.
- `scripts/bump_version.py` bumps the version in one place (`manifest.json`)
  and rolls the changelog; the card reads its version from the manifest.
