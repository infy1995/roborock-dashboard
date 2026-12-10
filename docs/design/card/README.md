# Mockup boards of the card

The boards in this folder show the approved target of the card: what each tab
looks like at the widths the card is used at. Each board is one static HTML
page at a fixed size, with invented data (no real robot, map or photo; the robot
is the demo's "Demo robot"); open it in any browser. The boards are drawn in
Home Assistant's dark theme; the light theme is compared with them for the
layout only.

The surfaces are the theme's: the card is the theme's card colour, a section is
that colour mixed with 5% of the text colour (`--rr-section`, `#262626` in the
dark theme) and a tile or a neutral pill 10% (`--rr-tile`, `#303030`), without
borders. The card and every section have 16 px of padding. A warning is a block
of the warning colour at 12% over the section, its text in the raw warning
colour in the dark theme (`--rr-warning-ink-strong` in the light one), and has
no `role="alert"`. Type sizes: 24 (the running room and its share, a record's
title), 16 (the card's name, a headline), 14 (text and section titles), 13
(small chrome) and 12 (labels, times, details).

The state pill of the header has a radius of 13px and `4px 10px` of padding, so
that a long state that wraps never touches its edge, and in the dark theme its
primary text is the strong ink of the card (`--rr-primary-ink-strong`, the
70% of the primary mixed with 30% of the text colour), which holds 4.5:1 on its tint where the
raw primary does not. Secondary text (the battery, the tabs that are not open)
comes from the theme: the boards draw `#a8a8a8`, which is illustrative, and
Home Assistant's dark theme has `#9b9b9b`.

The map of "Now" is drawn straight on the card, with no panel of its own behind
it (the boards of "Now" had a dark one; the History boards, which come with
their own stage, still do). A box of the zones that scrolls fades out over its
last 24 px, to what lies behind it, while more lies below it; a board draws
that (a mask on the scrolling region) exactly where its own region holds more
than it shows, as it stands: the list of `now-cleaning-medium`,
`now-no-map-medium`, `now-docked-wide`, `now-docked-zones-wide`,
`now-docked-medium` and `now-docked-cramped-medium`, the timeline of
`now-cleaning-medium`, the last clean of `now-docked-wide`,
`now-docked-zones-wide` and `now-docked-medium`, and Szczegoly of
`now-docked-cramped-medium`. Where all fits (the timeline of
`now-cleaning-wide`, `now-cleaning-rooms-wide` and `now-no-map-medium`) the
region is drawn without it.

The design (the spec of a change) wins over a board. A board that the built card
deliberately leaves is changed in the same pull request
([FRONTEND.md](../../../FRONTEND.md), rule 10).

## Status

The redesign of the card is being built. Until it is released, the card differs
from the boards marked `redesign`. A change compares only the boards of the tabs
and widths it touches (the table below), and names only the differences that it
introduces or leaves in what it changes.

## Stages

Each board has a stage, in the table below and in [boards.json](boards.json):

- `now`: the card shows it;
- `redesign`: the approved target, being built; the card does not show it yet;
- `later`: a later stage.

## Later stages

Some boards show regions that come in a later stage. They are the target, but
the card does not have them yet, so a comparison skips them:

- the controls section (Clean, Whole home, Rooms, Zones, the settings, To the
  dock): `now-docked-wide`, `now-docked-medium`, `now-docked-zones-wide`;
- the rooms of a running room clean on the map (`now-cleaning-rooms-wide`): the
  clean's rooms in full colour and the other rooms dimmed as on the zones
  boards and the room cleaned now ringed in the primary colour (the robot's
  position on the map, which may lag a map refresh and can be wrong in a
  hallway), read-only (no order numbers, no tap), only while a room clean runs,
  also one started in the Roborock app; nothing dims for a whole-home, zone or
  spot clean;
- the room choice on the map: `now-docked-wide`, `now-docked-medium`,
  `now-docked-phone`;
- the zones on the map with Add zone: `now-docked-zones-wide`,
  `now-docked-zones-phone`;
- the station buttons of the Dock section (Empty the bin, Wash the mop, Stop
  drying): every `now-docked-*` board;
- with the controls (a later stage): the action buttons under the map, first
  on a phone (Pause and To the dock in `now-cleaning-phone`, the start row and
  the Clean section in `now-docked-phone` and `now-docked-zones-phone`), and
  `now-settings-sheet-phone` as a whole (the settings sheet How to clean).

[boards.json](boards.json) names them per board (`later`).

## The boards

The demo state is a scenario of the card demo (`card/demo/fake-hass.ts`), shown
in English. Wide boards are compared with the panel view at 1440×900, medium
boards with the panel view at 900×1000, phone boards with the card view 390 px
wide at its full height. The board of a low window, `now-docked-cramped-medium`,
is the card area of a window 700 px high at 1280 px (644 px under Home Assistant's
56 px header): the map at its 16 rem and the last clean too short for its steps,
so Szczegóły scrolls as a whole. Where a block of Szczegóły scrolls on its own
(the Timeline, the last clean), its title, note and headline stay in place and
only the list of steps below them is the scrolling region. The two `now-cleaning-section-*` boards show the card
in a section of a normal (sections) dashboard on a desktop, the page around it
drawn quietly: the card is as tall as its content, the page scrolls as a whole
and no column scrolls on its own. The narrow board uses the phone layout, with
the map as high as the card view allows (`max(28rem, window height - 14rem)`
from 700 px, 28rem below); the wide one (1200 px) uses the medium arrangement:
a side column next to the map, the timeline under the map. They are
compared with the card view 500 and 1200 px wide, in a window 900 px high.
[boards.json](boards.json) holds the same table for the
guard.

| Board | Title | Size | Demo state | Stage |
| --- | --- | --- | --- | --- |
| [now-cleaning-wide](now-cleaning-wide.html) | Now, cleaning | 1440×900 | `cleaning`, panel | redesign |
| [now-cleaning-medium](now-cleaning-medium.html) | Now, medium layout | 900×1000 | `cleaning`, panel | redesign |
| [now-cleaning-phone](now-cleaning-phone.html) | Now on a phone | 390 wide | `cleaning`, card | redesign |
| [now-cleaning-section-narrow](now-cleaning-section-narrow.html) | Now in a narrow section of a dashboard | 1440 wide page, card 500 wide | `cleaning`, card, 500 px wide in a 900 px window | redesign |
| [now-cleaning-section-wide](now-cleaning-section-wide.html) | Now in a wide section of a dashboard, medium arrangement | 1440×1206, card 1200 wide | `cleaning`, card, 1200 px wide in a 900 px window; the card view in a wide section uses the medium arrangement | redesign |
| [now-no-map-medium](now-no-map-medium.html) | Now without a map, medium layout | 900×1000 | `no-map`, panel | redesign |
| [now-no-map-phone](now-no-map-phone.html) | Now without a map, phone | 390 wide | `no-map`, card | redesign |
| [now-docked-wide](now-docked-wide.html) | Now, docked | 1440×900 | `long-clean`, panel | redesign |
| [now-docked-medium](now-docked-medium.html) | Now docked, medium layout | 900×1000 | `long-clean`, panel | redesign |
| [now-docked-cramped-medium](now-docked-cramped-medium.html) | Now docked, medium layout in a low window | 1280×644 | `long-clean`, panel (a window 700 px high) | redesign |
| [now-docked-phone](now-docked-phone.html) | Now docked, phone | 390 wide | `long-clean`, card | redesign |
| [now-docked-zones-wide](now-docked-zones-wide.html) | Now docked, zones | 1440×900 | `long-clean`, panel | redesign |
| [now-docked-zones-phone](now-docked-zones-phone.html) | Now docked, zones, phone | 390 wide | `long-clean`, card | redesign |
| [now-cleaning-rooms-wide](now-cleaning-rooms-wide.html) | Now, cleaning, the rooms of the clean | 1440×900 | none | later |
| [now-settings-sheet-phone](now-settings-sheet-phone.html) | Settings sheet on a phone | 390×844 | none | later |
| [history-wide](history-wide.html) | History | 1440×900 | `past-map`, panel, History tab | redesign |
| [history-medium](history-medium.html) | History, medium layout | 900×1000 | `past-map`, panel, History tab | redesign |
| [history-phone](history-phone.html) | History on a phone | 860 wide (two screens of 390) | `past-map`, card, History tab: the list, then the fourth row opened | redesign |
| [photos-wide](photos-wide.html) | Photos, grid | 1440×900 | `photos`, panel, Photos tab | redesign |
| [photos-medium](photos-medium.html) | Photos, medium layout | 900×1000 | `photos`, panel, Photos tab | redesign |
| [photos-phone](photos-phone.html) | Photos on a phone | 860 wide (two screens of 390) | `photos`, card, Photos tab: the grid, then the first photo opened | redesign |
| [photo-viewer-wide](photo-viewer-wide.html) | Obstacle photo | 1440×900 | `photos`, panel, Photos tab, the first photo opened | redesign |
| [system](system.html) | Card system | 1440 wide | none | redesign |
| [system-light](system-light.html) | Card system, light theme only | 1440 wide | none | redesign |

## Comparing the card with the boards

`scripts/wsl_mockup_guard.sh` puts each board beside the demo in its state, in
the light and the dark theme, as PNG files outside the repository; a board
without a demo state is rendered alone. It does not fail on a difference:
whoever runs it looks at the pictures. How to run it is in
[CONTRIBUTING.md](../../../CONTRIBUTING.md#mockups); when to run it is rule 10 of
[FRONTEND.md](../../../FRONTEND.md).
