# Contributing

The project rules, for people and coding agents, are in
[AGENTS.md](AGENTS.md); the modules, the data flow and the history storage are
described in [ARCHITECTURE.md](ARCHITECTURE.md), and how the card looks and
behaves in [FRONTEND.md](FRONTEND.md).

## Branches

All work happens on `develop`: start your branch from it and open the pull
request against it. `main` holds only releases. It stays the default branch, so
GitHub proposes it as the base of a new pull request; change that to `develop`.
Pull requests into `develop` are squash-merged. Only a release goes into `main`
(see [Releasing](#releasing)): the `release-source` check fails every pull
request into `main` whose head is not the `develop` branch of this repository (a
fork's `develop` fails too).

What follows from `main` being the default branch:

- The links to `blob/main` and `raw.../main` in the README and the issue forms
  show the released state. Keep them on `main`; the link to a new page works
  from the next release.
- GitHub reads `.github/dependabot.yml` and the pull request template from
  `main` and runs the scheduled workflows there, so a change to them takes
  effect with the next release.
- Dependabot's version updates target `develop`. Its security updates would
  always target the default branch and ignore the settings of `dependabot.yml`,
  so `release-source` would fail on them. They stay off in the repository's
  settings; the Dependabot alerts are on. Make the bump an alert asks for in a
  pull request of your own into `develop`. A package that Home Assistant pins
  waits for its next release.

## Development flow

Python tests (Python 3.14.2 or newer 3.14):

```bash
python -m venv .venv
. .venv/bin/activate
pip install -r requirements_test.txt   # or: uv pip install -r requirements_test.txt
pytest --cov --cov-report=term-missing --cov-report=json
python scripts/check_coverage.py   # the minimums, see Coverage below
```

Dashboard card (Node.js 20 or newer):

```bash
cd card && npm ci && npm run verify
```

`requirements_test.txt` is the same file CI installs. Home Assistant and its
tests are supported on Linux and macOS, so on Windows use WSL.
`scripts/wsl_test.sh` and `scripts/wsl_card.sh` are the maintainer's WSL
shortcuts for the same commands (a virtual environment and build directory
outside the repository; set `REFRESH=1` to rebuild it from the pins, and
`PYTHON_VERSION` to override the interpreter); they are not required.
`wsl_test.sh` copies the working tree fresh to
`~/.cache/wsl-builds/roborock-dashboard-py` and runs pytest there, because
reading the checkout from `/mnt/c` is several times slower. Pass paths relative
to the repository root, run one at a time, and expect reports such as
`.coverage` and `coverage.json` in the copy, not in the checkout. A run without
arguments also checks the coverage minimums; a run of some tests only shows
their coverage.

The whole suite runs in several processes at once (`pytest-xdist`, which the test
plugin installs), in CI, in the release and in `wsl_test.sh` (`WORKERS=0` for
one process). Without the script add `-n auto` to `pytest`. So a test
shares nothing with another one: no fixed port or path, and files only under
`tmp_path`, which is also Home Assistant's configuration folder
(`hass_config_dir` in `tests/conftest.py`). A test that waits for a thread or a
timer waits for what it brings about (`until` in `tests/live_helpers.py`), not for
a number of turns of the loop.

`python-roborock` is pinned to the version required by the Home Assistant
release that the test plugin pins, because the integration runs on core's copy
of the library. The `--constraint <URL>` line of `requirements_test.txt` holds
Home Assistant's own `package_constraints.txt` of that release, so the tests
install the package versions Home Assistant ships and a new release of a
package it leaves open cannot break CI. The release in the URL must equal the
plugin's. It is written in the long form on purpose: Dependabot would look for
a `-c` URL as a file of the repository and fail. The CI and Release workflows
install through `scripts/install_requirements.py`, which fetches that file with
GitHub's API and the job's token, because raw.githubusercontent.com limits
runners by address (HTTP 429).

Dependabot bumps `pytest-homeassistant` (with the other Python packages; a new
year's release, such as 2027.1.0, comes in a pull request of its own). It never
bumps `python-roborock` or the image tag in `dev/compose.yaml`.
`tests/repo/test_ha_pins.py` fails until `python-roborock` equals the version
that the installed Home Assistant's roborock manifest requires, the release in
the `--constraint` line equals the installed Home Assistant version and so does
the image tag, and the failing tests name the versions. So on a Home Assistant
bump take the `pip` pull request and commit `python-roborock`, the release in
the `--constraint` line and the image tag there by hand, set to the versions the
tests name. Set the `--constraint` line first: after a plugin bump the old
constraints can make `pip install` itself fail with a version conflict, before
the test can name the fix. After such a commit Dependabot no longer rebases that
pull request, and `@dependabot recreate` would drop the hand edits.

Dependabot leaves TypeScript at 6.0 until `typescript-eslint` accepts a newer one
(the `ignore` in `.github/dependabot.yml`).

The minimum Home Assistant version (`homeassistant` in `hacs.json`, repeated in
the README) follows the version policy in [AGENTS.md](AGENTS.md#code).

The tests run against the Home Assistant release that `pytest-homeassistant`
pins in `requirements_test.txt`: the plugin that Home Assistant publishes
itself, whose version is the Home Assistant release it installs. The image in
`dev/compose.yaml`, `python-roborock` and the `--constraint` line follow that
release, and
`tests/repo/test_ha_pins.py` fails when they do not (see the Dependabot
paragraph in [Development flow](#development-flow) for the workflow). The
plugin replaces `pytest-homeassistant-custom-component`, which has no release
for Home Assistant 2026.11 or newer. Do not install both, as their fixtures
overlap.

The `ha-beta` workflow (`.github/workflows/ha-beta.yml`) runs the Python tests of
`develop` on the newest Home Assistant on Tuesdays and Thursdays, betas included,
and ends in seconds while there is nothing newer than the pins. It changes no pin
and is not a required check; GitHub tells of a failure by e-mail. A failed
"Install" step means that the packages of the beta do not fit together yet. A
failed test is looked at before that release comes out: the fix goes into
`develop`, and when it does not work on the pinned release too, it waits for the
pull request that bumps it. `test_core_compat.py` also fails on purpose when a
newer `python-roborock` brings what we work around. "Run workflow" on `main`
takes one release by name, for example the minimum of `hacs.json`. GitHub takes
the schedule and that button from `main` only, so a change of the workflow counts
from the next release on; the scripts and tests it runs are those of `develop`.
Locally:

```bash
python scripts/ha_beta_requirements.py requirements_beta.txt --last-beta   # needs gh
python scripts/install_requirements.py requirements_beta.txt   # in an environment of its own
pytest -n auto --ignore=tests/repo
```

The card bundle is not committed; run `npm run verify` in `card/` (or
`scripts/wsl_card.sh`) to lint, test (with the coverage minimums) and build it before
copying the integration into Home Assistant. Without it the integration still
loads, but the dashboard card is missing.

A development Home Assistant in Docker is described in `dev/README.md`.

User documentation lives in `docs/` (the README is the short page shown in
HACS and the Marketplace); a pull request that changes behavior updates the
matching page there, and `tests/repo/test_docs.py` checks the links.

Ruff's rule set is in `pyproject.toml`. Fix what it reports; a `noqa` needs a
reason on the same line.

`mypy` (run in the repository root) checks `custom_components` and `scripts`
in strict mode; its settings are in `pyproject.toml` and its version is pinned in
`requirements_test.txt`. Tests are not type-checked yet.

CI (`.github/workflows`) runs ruff, mypy, the Python tests, the card checks and
the [browser tests](#browser-tests) of the card. The hassfest and HACS
validation workflows run only on GitHub; they cannot be run locally. A new push
to a pull request cancels the older runs of CI, CodeQL, hassfest, HACS and `ha-beta`; their
runs on `develop` and `main` are not cancelled. Every job has a `timeout-minutes`,
and every Python test a limit of 120 seconds (`timeout` in `pyproject.toml`), on
the simulated vacuum of 30 unless the test names its own. The log of the Python
tests names the 25 slowest. The `card` job also zips the
integration as a release does and checks the zip
(`scripts/check_release_zip.py`).

CodeQL scans the workflows, the card and the Python code
(`.github/workflows/codeql.yml`: pushes and pull requests of `main` and
`develop`, and weekly); GitHub's code scanning posts the required check
`CodeQL` from its results. The repository's CodeQL **default setup** (Settings,
code security) must stay off: while it is on, GitHub rejects the results of a
workflow.

Optional [pre-commit](https://pre-commit.com/) hooks (`.pre-commit-config.yaml`)
run ruff (with fixes), ruff format, mypy, `scripts/check_versions.py` and basic
file checks. The ruff, mypy and version hooks use the tools of the active
environment, so run `pre-commit install`, `git commit` and
`pre-commit run --all-files` with it activated. CI does not use pre-commit; it
runs its own steps and never fixes anything. On Windows run them on the whole
checkout with `wsl -- bash -l scripts/wsl_precommit.sh` (after
`scripts/wsl_test.sh` has made the environment) instead of installing the git
hook; the script also sets up git for line endings and for worktrees made on
Windows.

Test fixtures must follow the policy in `tests/fixtures/README.md` (enforced by
a test).

Most integration tests fake core's coordinator (`tests/live_helpers.py`), which
is fast and pins one condition at a time. A test that needs core itself (its
vacuum and map entities, its coordinator's updates, the library's channel and
map parser, or a whole scenario from start to end) uses the `simulated` fixture
instead: core's real Roborock integration on a simulated vacuum (`tests/sim/`,
see [ARCHITECTURE.md](ARCHITECTURE.md#tests)). Its clock is frozen at
2026-12-07T19:30:00+00:00; move it with `freezer.tick(...)` and
`async_fire_time_changed(hass)`, as nothing times out by itself. Polling is off
on the simulated core entry: a test updates core with
`coordinator.async_refresh()`, so a core poll that arrives while one of our
requests runs is not exercised. A new command core or the integration sends
goes into `tests/sim/commands.py` (`READ_ONLY`, or for a write `WRITES`: core's
on a tap by hand, ours taken from the `sends` of the rows of `control.RULES`,
see [AGENTS.md](AGENTS.md#scope-and-safety)) with an answer in
`tests/sim/vacuum.py`. The robot starts with no past cleans, unless a module
overrides the `simulated_vacuum` fixture with one that
`tests/sim/history.py` `build_history(vacuum, days)` gave the past of a home
before Home Assistant starts (`ROBOT_KEEPS` listed records, 22, made up, and
older cleans counted in the summary only; the history takes them as its silent
backlog and fills one request per core update). A clean is run
with `tests/sim/script.py`: `Script(hass, simulated, freezer)` and its steps
(`start`, `wash_mop`, `enter`, `room_done`, `recharge`, `cover`
(for a home without rooms), `finish`, `empty_dust`, `warn`, `dock`, and `clean`
for a whole room clean), each of which moves the clock, refreshes core once
(`dock` refreshes it `DOCKED_UPDATES` + 1 times) and waits for the
integration's reads; the rooms, the obstacles and the map are those of
`tests/sim/house.py` (`MapState.obstacles` replaces the house's on one map, as
`HOUSE.moved()` does for the moving one), and the robot answers `get_photo` for
their photos with drawings (`tests/sim/photos.py`), for any id: the library's
blob channel waits only for a photo frame, so a refusal would hang until the
frozen clock is moved past its timeout. Core redraws its map only
while a clean runs or the state changes, so change the map during a clean. Our
entry has the default options; a test that wants others overrides the
`simulated_options` fixture, for example
`@pytest.mark.parametrize("simulated_options", [{CONF_SAVE_PHOTOS: True}])`.
A module of simulated tests overrides `hass_config_dir` with `tmp_path` (the
fixture checks it), so that no test finds the photo and map files of another.
The fixture turns the websocket heartbeat off (a step moves the clock by
minutes), and the `subscribe` fixture with `tests/sim/websocket.py` reads a
subscription until a payload fits, within a wall-clock limit. Connect a
websocket client before the clock moves by hours: its access token expires.
The `simulated_start` fixture moves the start back, for a test that plays hours
and wants to end by the frozen instant.

A wet-dry vacuum has a setup of its own, `setup_simulated_wet_dry` (`tests/sim/core.py`), with or without a robot
beside it. `SimulatedWetDry.push` sends values as the vacuum does, `WetDryScript` plays whole runs (each step moves
the clock), and `until` waits for what they set off. A test asserts on `queries` that core's polls and our one query
are all that was asked. What was written is in `commands`: a test that sends one sets `expects_commands`, else the
fixture fails it. `answers` makes the vacuum do a command at once, not at all or at `confirm()`, and `refuse` makes it
leave out a data point.

#### Scenario snapshots

`card/demo/scenarios/` holds what the integration sends in the scenarios of
`tests/sim/scenarios.py` and `tests/sim/wet_dry_scenarios.py`, frame by frame, for the card's demo (see its
[README](card/demo/scenarios/README.md)). The folders are generated, and
`tests/integration/test_scenario_snapshots.py` fails while they differ from what
the scenarios give now: the JSON by value, the pictures by their pixels. After
such a change run

```bash
wsl -- bash -l scripts/wsl_snapshots.sh
```

(without WSL: `ROBOROCK_UPDATE_SNAPSHOTS=1 pytest -k scenario_snapshots`) and
commit the result with the change. A Home Assistant bump may bring another
Pillow or map parser that draws the maps differently; regenerate in that pull
request.

The brand icons in `custom_components/roborock_dashboard/brand/` are
placeholders, generated by `scripts/make_icon.py`.

### Card demo

A demo page shows the card in a browser without Home Assistant or a robot. It
mounts the real card element with a stand-in for `hass`. The states cleaning,
with a step that arrives, long clean, map of a past clean, a clean added to the
history, no map, obstacle photos and obstacles on the map serve the
[scenario snapshots](#scenario-snapshots): what the integration sent on the
simulated vacuum, with its times moved so that they are as old now as they were
when recorded (`card/demo/scenarios.ts`). So do all states of a wet-dry vacuum
(`card/demo/wet-dry.ts`). "Next update" steps to the next frame.
A request that a snapshot lacks is reported as an error. The other states, among
them those with a failing request or a refused change of a photo, are made from
`tests/fixtures/websocket/` and a past clean of the snapshots. No state refuses
the photo of a pin: the unit tests pin that. Run it with

```bash
cd card && npm ci && npm run demo
```

and open <http://127.0.0.1:5180>; edits show up at once. In WSL,
`wsl -- bash -l scripts/wsl_demo.sh` serves it from a copy outside the
repository, so restart it to pick up edits; stop it with Ctrl+C. Its copy is
not the one of `wsl_card.sh`, so both can run at once.

The switches above the card pick the state (cleaning, idle, a zone clean, a
robot that reports little, no live support, no map or a broken one, loading and
failing requests, the first fill and an empty history, older cleans or one clean
that cannot be read, a timeline that arrives late, no vacuum or a missing one, a
vacuum of another integration, an integration that does not answer), the
language, the theme, the width and the view (`card`, or `panel` for the card as
the panel view of Home Assistant gives it). "Lose connection" cuts the
connection for five seconds: what is asked meanwhile fails, and on its return
the card subscribes again (the battery level drops by one). "Next update", off
while the connection is lost, sends what comes later in the states that change:
the end of the clean, the time it began, a second zone, a map that loads, a timeline that
arrived, an integration that answers. The address keeps the switches, for
example `?state=cleaning&lang=pl&theme=dark&width=280px`.

The theme colours are copies of Home Assistant's default theme and `ha-card` is
a plain box, so check the final look in a real Home Assistant
([dev/README.md](dev/README.md)). The demo is not part of the card bundle or of
the test coverage; `npm run verify` type-checks and lints it, and runs its unit
tests (`card/demo/*.test.ts`), which mount the card on every state and fail on a
render or console error.

### Browser tests

The specs in `card/e2e/` use the card in a real browser (Playwright, Chromium, and
WebKit for the phone), in a desktop window and an emulated phone, against the
states of the demo page.
They cover what only a browser shows: the layout at the widths Home Assistant
gives the card, what scrolls, the look in each language and theme, the keyboard
focus, what a click, a wheel or a touch hits, the map out of view and after a
lost connection, and that the built bundle shows a card. What the card says in
each state, and every condition behind it, belongs with the unit tests.

Keep them few. A spec belongs here only when it needs a real browser: the
geometry of the layout, which element a click or touch hits, real focus,
scrolling, touch. A condition, a branch or a state that a unit test can pin
stays in the unit tests, which are fast. Write one spec per behaviour, not one
per width or per condition, and parametrise only where the layout really differs
(the card view and the panel view, a narrow and a wide map). The rule is in
[AGENTS.md](AGENTS.md#tests).

A click while the card moves, as its first data or a picture comes, can be lost, and the
spec then fails now and then on a slow runner. `openDemo` and `openTab` of
`card/e2e/card.ts` therefore wait until the card stands still: open the page and its tabs
with them, not with a plain `goto()` or `click()`, and call `ready` before a click after
anything else that loads. A spec about what shows until then opens the page with
`wait: false`.

They do not cover a real Home Assistant, the integration or a robot: all but the
bundle test run against the demo page, and the widths are numbers measured once
(`card/e2e/widths.ts`). Real phones are not covered either. The screenshots are saved to be looked at; nothing is compared with
them.

Run them with

```bash
cd card && npm ci && npx playwright install --with-deps chromium && npm run e2e
```

`npm run e2e` builds the bundle first; what follows `--` goes to
`playwright test`, for example `npm run e2e -- layout`. The screenshots are in
`card/e2e-screenshots`, the report in `card/playwright-report`.

In WSL, `wsl -- bash -l scripts/wsl_e2e.sh` runs them in the Playwright
container (it needs Docker), so no browser is installed into WSL; arguments go to
`playwright test`. The image follows the version of `@playwright/test` in
`card/package-lock.json`, so an update of it downloads a new image on the next
run. The script runs a copy outside the repository and prints where its
screenshots and report are.

In CI the `e2e` job installs only Chromium's headless shell and relies on the
system libraries of the runner image (no `--with-deps`, which runs apt). It
uploads the screenshots and the report as the artifact `card-browser-tests`, also
when a test fails, and keeps it for 14 days.

The `webkit` job runs the tests of the phone once more on WebKit, the engine of
every browser on an iPhone (`card/playwright.webkit.config.ts`). Tests with moving
or two-finger touches (`touchSession` in `card/e2e/card.ts`) are skipped there:
Playwright makes those in Chromium only. It is WebKit on Linux, so what iOS itself
adds, such as its keyboard or the edges of the screen, still needs a real iPhone.
Its artifact is `card-webkit-tests`. The job uses the script of WSL, in the same
container, as other fonts make the texts wider on WebKit. Locally (with Docker, in
WSL with `wsl -- bash -l`):

```bash
bash scripts/wsl_e2e.sh --config playwright.webkit.config.ts
```

The `e2e-updated` check of a pull request into `develop` fails when it changes
`card/src/` (not counting `*.test.ts`, `*.test.tsx` and `card/src/testing/`) but
nothing in `card/e2e/`. Add or update a spec; only when there is nothing to see,
add the `no-e2e` label instead (adding or removing it runs the check again). Pull
requests of `dependabot[bot]` pass. The check takes its script from the base
branch, so a change to `scripts/check_e2e.py` takes effect after it is merged.

### Mockups

The boards in `docs/design/card/` show the approved target of the card: static
HTML pages with invented data, opened in any browser. Their
[README](docs/design/card/README.md) says what each board shows and which
regions show a later stage. A change of what the card shows starts on them
([FRONTEND.md](FRONTEND.md), rule 10).

`wsl -- bash -l scripts/wsl_mockup_guard.sh [board ...]` puts each board beside
the demo in the board's state; it does not compare them, whoever runs it looks
at the pictures. A board is named by its file name, with or without `.html` or a
path; without arguments it takes every board. It renders each board and the
demo at the same size, in the light and the dark theme, in the Playwright
container of the browser tests, and writes the two side by side as PNG files
outside the repository. A phone board that shows two screens is 860 wide and
stands beside two shots of 390. It fails only when a board or its demo state
cannot be rendered, also when boards.json names a state, view or theme that the
demo does not have. At the end it prints the folder, a new one under
`~/.cache/wsl-builds/roborock-dashboard-guard/` per run, which also holds
`notes.txt` (what each board was compared with, and text that is cut off or
wraps), `run.log` and `demo.log`. Old folders there are not pruned; remove them
by hand. It shares the lock of `wsl_e2e.sh`, so it waits instead of running
beside the browser tests. CI does not run it, and `scripts/mockup_guard.mjs` is
a tool outside the card, so the card's lint does not check it.

## Coverage

Coverage shows what no test runs; it does not show that a test would notice a
mistake. The project used to require 100% of every line and branch. That made
every small helper need a test of its own, and some tests were written only to
run a line. They pinned how the code was written rather than what it does, and
they kept the number high without catching more bugs. So coverage now has
minimums, and the effort goes where a bug would hurt.

| | Lines | Branches | Where it is set |
| --- | --- | --- | --- |
| Python, all measured code | 85% | 80% | `[tool.roborock_dashboard.coverage]` in `pyproject.toml` |
| Python, each critical module | 95% | 95% | `tiers.critical` there |
| Python, each strict module | 100% | 100% | `tiers.strict` there |
| Card, all of `card/src` | 85% (statements 85%, functions 80%) | 80% | `coverage.thresholds` in `card/vite.config.ts` |
| Card, each critical file | 95% (statements and functions too) | 95% | the globs there, with `perFile` |

The Python and card numbers are measured apart, and lines apart from branches:
coverage.py's own `fail_under` mixes the two, so `scripts/check_coverage.py`
checks them from the JSON report instead. It also fails when a listed module is
missing from the report, so a renamed file cannot drop out of its tier. The card
has no such guard: Vitest checks nothing for a pattern of
`card/vite.config.ts` that matches no file, so a renamed critical file of the
card needs its pattern changed with it.

The critical modules are those where a bug costs most or shows least:

- Python, strict: `photo_view.py` (serves photos without Home Assistant's auth
  check), `websocket_photos.py` (signed links, the user's changes of saved
  photos), `util.py` (`short_id`, which keeps device ids out of logs),
  `diagnostics.py` (the download a user attaches to a public issue),
  `control.py` (the allowlist of what may be written to a vacuum),
  `parsing/clean_modes.py` and `parsing/device_settings.py` (the app's setting
  rules, which decide the values a control writes), `parsing/camera_status.py` (the
  word of the camera, which also holds live video and the consents), `parsing/dock_task.py`
  (whether the dock may be told to do a job), `parsing/wet_dry_commands.py` (the
  allowlist of what may be written to a wet-dry vacuum), `wet_dry_control.py` (when a
  request to one is sent, once, and what counts as done), `parsing/room_settings.py` (the
  settings of each room, a table that a change writes whole), `parsing/schedules.py`
  (what a schedule means, how far it may be edited, and what a save writes), and
  `statistics.py` (a wrong figure looks like a right one).
- Python, critical: setup and unload (`__init__.py`), the state of the robot
  and the request gates (`manager.py`, `live.py`, `map_bound.py`, `schedules.py`,
  `activity.py`, `record_retries.py`, `options.py`) and that of a wet-dry vacuum
  (`wet_dry_manager.py`), the entities that change a setting
  of the dock (`select.py`), the one door to `python-roborock`
  (`source.py`), the parsers of what the robot sends (`parsing/`, among them
  `parsing/map_rooms.py`, the room grid and frame the card places rooms and
  zones by), the history
  and its file (`history*.py`), the rows kept for good (`clean_rows.py`,
  `row_store.py`, `wet_dry_store.py`), the photos and their files (`photos.py`,
  `photo_store.py`, `media_source.py`), the websocket commands
  (`websocket.py`, `websocket_wet_dry.py`), and the scripts that gate pull requests and releases
  (`scripts/check_*.py`).
- Card: the websocket client and the hooks that hold the card's state
  (`src/data/`), the shapes and places of the drawn map (`src/map/`) and its
  components (`src/ui/map-drawing.tsx`, `src/ui/map-moving.tsx`, `src/ui/furniture.tsx`), what turns payloads into text (`src/format/`), the card's
  configuration (`src/card/config.ts`), the pins of a map
  (`src/ui/obstacles.tsx`), asking for an obstacle's photo and starring and
  deleting it from a pin (`src/ui/pin-viewer.tsx`), the one photo viewer with
  its focus, star and delete (`src/ui/media-viewer.tsx`), starring and deleting
  photos (`src/panels/photos/`), zoom and pan of the map (`src/ui/zoom*.ts`), and the
  icon map, one glyph for each meaning (`src/ui/icons.ts`), and the blocks of
  tiles, rows, parts and cleans that Now and History share (`src/ui/blocks.tsx`),
  and the three zones every panel is laid out in and what scrolls in them
  (`src/ui/panel-layout.tsx`), and the line "no map" of Now and History
  (`src/ui/no-map-line.tsx`). Panels reuse these blocks and never copy them
  ([FRONTEND.md](FRONTEND.md), rule 12).

The rest (entities, the config flow, the release helpers, layout and
presentation of the card) only has the overall minimums. With today's suites
every module is still at or near 100%: the minimums are floors, not targets.
Do not delete a test that guards behaviour to get closer to them.

A valuable test:

- states what the user, Home Assistant or the robot sees, not how the code gets
  there: a payload, an answer, a log line, a file on disk, a request to the
  robot, an element on the page;
- tries the edges: a value missing or `null`, a wrong type, an empty list, the
  largest allowed value and one beyond it, a timeout, a refused request, a
  cancelled task, a write that fails, a restart in between, two changes at once;
- fails when the behaviour breaks. Before trusting a new test, break the line it
  guards and watch it fail;
- reaches into private attributes only where nothing observable says the same,
  and then says why.

A test is not worth keeping when another test with the same setup asserts the
same thing, when it only checks that code runs or that a fixture exists, or when
it copies a table of the source back (a type checker, or the import itself,
already fails). Remove such a test only with that reason in the pull request.

Leaving code uncovered, or excluding it with `pragma: no cover` or
`v8 ignore`, needs a written reason next to it, such as a branch only another
platform takes or a guard that cannot be reached through the public interface.
"It is hard to test" is not one for a critical module.

To see the reports:

```bash
# Python: in WSL from a copy (also checks the minimums), or in a venv
wsl -- bash -l scripts/wsl_test.sh
pytest --cov --cov-report=term-missing --cov-report=json && python scripts/check_coverage.py
pytest --cov --cov-report=html          # htmlcov/index.html, line by line
# Card: the text report, and the minimums of vite.config.ts
cd card && npm test
npx vitest run --coverage --coverage.reporter=html   # card/coverage/index.html
```

The Summary tab of a CI run shows the counts of the Python tests and of the
browser tests (tests, passed, failed, skipped, duration, the failed ones listed).
They come from JUnit files that the jobs write (`junit-python.xml` from pytest,
`card/junit-e2e.xml` from the Playwright `junit` reporter; both gitignored) and
`scripts/test_summary.py`, which never fails a job when a file is missing. The
card's own summary is Vitest's.

```bash
python scripts/test_summary.py "Python summary" junit-python.xml   # markdown on stdout
```

Mutation testing (changing a condition on purpose and seeing whether a test
fails) is a way to check that the critical modules are well tested rather than
only run; it has no required score. It is not part of CI.

## Rules

The rules for changes (coverage, checks, commits, changelog, private data) are
in [AGENTS.md](AGENTS.md). Python coverage spans the package and `scripts/`,
except the dev-only icon generator `scripts/make_icon.py`, which is omitted on
purpose. Keep private data out of issues too.

For security reports see `SECURITY.md`.

## Quality scale

`custom_components/roborock_dashboard/quality_scale.yaml` records, in Home
Assistant core's format, how the integration meets each rule of the
[quality scale](https://contributors.home-assistant.io/core/quality-scale/):
`done`, `todo` or `exempt`, with a comment where it helps. It claims no tier:
the manifest has no `quality_scale` key. hassfest checks the file only for core
integrations, so `tests/repo/test_quality_scale.py` does it here: the rules are
those of the installed Home Assistant (as core's roborock integration lists
them), each has a valid status, and `exempt` and `todo` say why. When the scale
changes, a Home Assistant pin bump fails that test; add the new rules with a
status in the same pull request.

## Changelog entries

`CHANGELOG.md` (the file at the repository root) is only for users: its entries
are shown in Home Assistant's update dialog and on the GitHub release page. A
pull request adds an entry under `## [Unreleased]` for what a user notices or
needs to know. That includes technical changes that reach users, such as a new
minimum Home Assistant version or a library update that fixes a bug. Pick the
Keep a Changelog heading: `### Added` for something new, `### Fixed` for a fix
and `### Changed` for other changes users notice. Several entries under one
heading are fine.

Everything else, such as CI, tests, refactors, tooling, branches and contributor
docs, gets the `no-changelog` label and no entry. What contributors need to know
about it is described in this file, [ARCHITECTURE.md](ARCHITECTURE.md) or
[AGENTS.md](AGENTS.md).

The `changelog` check passes when the pull request changes `CHANGELOG.md`, has
the `no-changelog` label (adding or removing the label runs the check again) or
was opened by a bot account such as `dependabot[bot]`; if a bot's update reaches
users, add the entry yourself. The runs of this check, of `e2e-updated` and of
`pr-title` for one pull request wait for each other (`queue: max`) instead of
cancelling one another. The release bump and the pull request from
`develop` into `main` change the changelog, so they need no label (for a fix of
a failed release see [Releasing](#releasing)).

Write entries for users: what changed for them, in plain words, not what you did
in the code. Good: `Event entity "Clean timeline" per vacuum, firing one event
for every step of the live clean timeline.` Weak: `update the manager
listener`.

## Releasing

Versions follow [Semantic Versioning](https://semver.org/). While the card and
the API are unstable the version stays at 0.x, and breaking changes bump the
minor version. After 0.9.0 comes 0.10.0; releasing 1.0.0 is the repository
owner's decision. Commits follow Conventional Commits so the changelog can be
written from them; `CHANGELOG.md` uses the Keep a Changelog format.

The version lives in one place, `version` in
`custom_components/roborock_dashboard/manifest.json`. The card build reads
it from there (`card/package.json` keeps a fixed private `0.0.0`).
`scripts/check_versions.py` checks that it agrees with the newest released
heading in `CHANGELOG.md`; while the changelog has no released section yet it
is not compared. CI runs the check, and the release workflow runs it with
`--tag`, which also requires a released changelog section equal to the tag.

Only the repository owner can publish a release: the release job runs only when
the workflow was triggered by the owner. The rulesets of `develop` and `main`
require a pull request and green checks (on `develop` also `pr-title`) from
everyone but repository admins, who may bypass them; on `main` they may do so
only in a pull request, so nobody can push to it directly. `develop` also forbids
deletion and force-push to everyone. Only the owner, the one collaborator, has write access and so can
merge. `.github/CODEOWNERS` enforces nothing: it asks the
owner to review a pull request by someone else that changes the version, the
changelog, the rule files, the pins and configuration, the workflows or the
scripts.

Releasing is bumping the version and bringing `develop` into `main`; no tag is
created by hand. To release, with the changes already on `develop` and listed
under `## [Unreleased]` in `CHANGELOG.md`:

1. On a new branch from `develop`, run the bump script (here for 0.2.0):

   ```bash
   python scripts/bump_version.py 0.2.0
   ```

   (On Windows, run it in WSL.)

   It checks that the version is a plain `X.Y.Z` greater than the current one,
   writes it to `manifest.json`, moves the `## [Unreleased]` entries under a
   new `## [0.2.0] - <today>` heading, leaves a fresh, empty
   `## [Unreleased]` on top and prints the commit message. It refuses, and
   changes nothing, when `## [Unreleased]` has no entries: with nothing for
   users there is nothing to release.
2. Tidy the new section of `CHANGELOG.md` for its readers: the entries were
   written one pull request at a time and become the release notes. Keep them
   short and in plain words, say what the user gets and what to watch out for,
   put entries about the same thing together and leave the details to `docs/`.
   Drop nothing a user needs to know. Then review the changes to
   `CHANGELOG.md` and `manifest.json`.

   Also bring the screenshots and the wording of `README.md` and
   `docs/card.md` up to date with the card and the integration as they are
   in this release: retake the pictures in `docs/images/` from the card demo
   (for the README in dark only: Home Assistant shows it too, where a picture cannot
   follow the theme; the views of the card guide in light), and check that what the README and the
   card guide say the controls do still matches the card. Keep the pictures
   small (optimised PNG) and made of demo data only.
3. Commit as `chore(release): 0.2.0`, open a pull request into `develop` with
   that title and squash-merge it.
4. Open a pull request from `develop` into `main`, titled
   `chore(release): publish 0.2.0` (not the title of step 3, so that `main` does
   not show two identical lines), and merge it with **Create a merge commit** (never
   squash or rebase), keeping the pull request title as the title of the commit
   and leaving its body empty. The workflow does the rest.

From the merge in step 3 until the pull request into `main` is merged, merge
nothing else into `develop`: it would join that pull request, also after it was
opened, and be released while its entry, if it has one, stays under
`## [Unreleased]`. Nothing has to be merged back from `main`, because everything
on it comes from `develop`; do not use "Update branch" on the pull request into
`main`. A squash or a rebase would break this: `main` would get commits that
`develop` does not have, and the next release pull request would conflict.

Tags are plain `vX.Y.Z`. Pre-release tags such as `v0.1.0-rc.1` are not
supported and fail the version check by design (HACS needs a real release, so
even the first one is a plain `v0.1.0`).

A push to `main` that changes `version` in `manifest.json` starts
`.github/workflows/release.yml`. A read-only job compares the version before and
after the push (`scripts/version_changed.py`); when it is unchanged, or release
`vX.Y.Z` already exists, the workflow ends without publishing. Otherwise the
same job checks that the versions match, runs ruff and the Python tests (with
the coverage minimums), builds the card bundle, zips the contents of the integration folder
as `roborock_dashboard.zip`, checks that zip (`scripts/check_release_zip.py`: all
files, the version, the card) and extracts the changelog section as notes. A
red build ships nothing. A second job, the only one with write access, then
creates the GitHub release `vX.Y.Z` (and the tag, on the merge commit) with the
zip and the notes. The release body is the curated `CHANGELOG.md` section on
top, followed by a collapsed "What's Changed" block (an HTML `<details>`
element, closed by default) with GitHub's generated list: the title and author
of every pull request merged since the previous release, and "New
Contributors". The "Full Changelog" compare link stays visible below the block.
The release job asks the API for the generated notes (starting after the latest
release other than the one being released) and `scripts/release_notes.py`,
which the release job checks out from the released commit (it is the only file
checked out there; nothing built by the build job is run), puts the pieces
together; when no pull request was merged, there is no block. Keep HTML out of
PR titles, because it could break the collapsed layout. Pull requests into
`develop` are squash-merged, so each PR title becomes one commit and one line in
that list (the release's own pull requests can show up there too); write PR
titles as Conventional Commit lines (for example
`feat: add the current clean card`), with a type from the Conventional
Commits list (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`,
`build`, `ci`, `chore`, `revert`), an optional scope and no `<` or `>`: the
`pr-title` workflow
([`.github/workflows/pr-title.yml`](.github/workflows/pr-title.yml)) fails the
pull request otherwise, and fixing the title re-runs it. It is a third-party
action pinned to a commit. The commit body stays empty and the
description stays on the pull request page. HACS installs the zip
(`zip_release` in `hacs.json`), so the bundle never has to be committed.

GitHub keeps only one pending run per concurrency group, so a newer release run
replaces one that is still waiting behind a running one. Avoid pushing several
version bumps within a few minutes; a lost run is retried with "Run workflow"
(below).

If a release fails part-way (for example a flaky step), or does not start at
all after the merge into `main`, use "Run workflow" for the Release workflow on
`main` in the Actions tab; it releases the version currently in `manifest.json`
unless that release already exists. For example, the very first push did not
trigger the path filter, so the first release had to be started manually.

If something has to be fixed first, the fix takes the same way as the release:
a pull request into `develop`, then another one from `develop` into `main`,
titled `chore(release): publish X.Y.Z` and merged with a merge commit. The version is
not released yet, so keep it. If users need to know about the fix, put its entry
into the `## [X.Y.Z]` section instead of `## [Unreleased]`; otherwise the pull
request into `develop` gets the `no-changelog` label. The one into `main` needs
that label too when `CHANGELOG.md` is not among its changes. Merge nothing else
into `develop` until the pull request into `main` is merged. That merge does not
change `version`, so it releases nothing by itself (if the fix touches
`manifest.json`, a run starts and ends with nothing to release): use
"Run workflow" on `main` afterwards.

If other changes have reached `develop` since the failed release, they would be
part of it too. Choose one of two ways:

- Ship them in `X.Y.Z`: as part of the fix, move their entries, if they have
  any, from `## [Unreleased]` into the `## [X.Y.Z]` section, then continue as
  above.
- Release the next version instead (a patch version, or a minor one for a
  breaking change): merge the fix into `develop` like any other pull request and
  release as usual (steps 1 to 4), which needs at least one entry under
  `## [Unreleased]`. `X.Y.Z` is never published, and the release notes hold only
  the new section, so in the bump pull request move the entries of `## [X.Y.Z]`
  into it and remove the old heading.

Fixes after a release go out as a patch version: they go into `develop` with an
entry under `## [Unreleased]` and are released with everything else there.
