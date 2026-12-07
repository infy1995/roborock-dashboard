# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
While the card and the API are unstable the version stays at 0.x, and breaking
changes bump the minor version.

## [Unreleased]

### Added

- The card shows the current map of the vacuum in "Now", above the steps of a
  running clean and above the last clean when idle. On a wide card it sits
  beside them, and from 1000 px of width, as in a panel view on a monitor, it
  grows with the window while the steps or the last clean stand in a column on
  its right. It is the picture of the map that the Roborock integration of
  Home Assistant already draws (rooms, the robot and its path), so that map's
  image entity must be enabled. It is shown without the empty margins of its
  picture. The card asks for the picture only while it can
  be seen and Home Assistant is connected, and after a reconnect it waits for a
  fresh state of the map first, because Home Assistant counts a request for a
  map it does not have yet, as during a restart, as a failed login. A picture
  that cannot be loaded is left out. The details of a past clean show no map
  yet, as the picture is always the current map.
- The map can be zoomed and moved, with its buttons, the keyboard, a mouse or
  by touch. The browser remembers the zoom of each map.
- From 700 px of width the card shows the history in columns: the list of
  cleans, which scrolls by itself, beside the details of one clean, and from
  1000 px its timeline in a third column, as wide as the details. Until you
  select a clean the newest one
  is shown as the history holds it, without asking the robot, and it stays when a
  newer one arrives; selecting the shown
  clean reads its timeline if it is still missing.
- In a panel view the card fills the window and the page no longer scrolls: the
  steps, the list of cleans, the details and the timeline each scroll on their
  own when they do not fit, the map stays on the screen, and the steps of a
  running clean follow the newest one until you scroll up. A narrow card, a low
  window and other views scroll as before.
- The details of a past clean show its steps, read from the robot after each
  clean and kept with the history. Cleans already stored are filled in the
  background while the robot still remembers them. Needs a robot that reports
  clean history timelines.
- Websocket API: `roborock_dashboard/record` also returns the clean's
  `timeline_status`, `events` and `rooms` (names of the map it was made on), and
  takes an optional `fetch` (`false` answers from the history without asking the
  robot). For a stored clean without its timeline, the reply can wait while the
  timeline is read; `subscribe_history` also sends a message when a timeline
  arrives.
- Steps of a changed setting now say what changed, as in the app. Settings
  steps that changed nothing are no longer shown.

### Changed

- The history of finished cleans is now filled in while a later clean is
  already running, so in a routine every clean shows up with its steps without
  waiting for the whole routine. Clean finished events therefore fire per clean
  during a routine, which automations may notice. A very long timeline that
  cannot be read between two live updates can come a little after the clean or
  routine.
- The start of a clean and of a room names the cleaning mode first, then the
  suction, mop, route and passes; a start in SmartPlan reads just "SmartPlan",
  one with custom settings is named alone, and a pass count of 0 is left out.
  The Polish names of the settings read naturally (for example "Odkurzanie i
  mopowanie", "tryb trasy: standardowy").

### Fixed

- The timeline of a clean now shows the mop water level as a level (for example
  "level 15 (medium)") like the app's icon, instead of a bare number, no longer
  shows a number for a mop wash mode the app does not name, and titles the dock
  steps (draining, mop washing at the dock, refilling). Suction mode 5 is
  named "off (mop only)".
- The release now includes the copyright and licence notice of Preact, which is
  built into the card (`frontend/roborock-dashboard-card.licenses.md`). 0.5.0
  lacked it.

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
