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
title, but on a phone), 16 (the card's name, a headline, a record's title on a phone), 14 (text and section titles), 13
(small chrome) and 12 (labels, times, details).

The state pill of the header has a radius of 13px and `4px 10px` of padding, so
that a long state that wraps never touches its edge, and in the dark theme its
primary text is the strong ink of the card (`--rr-primary-ink-strong`, the
70% of the primary mixed with 30% of the text colour), which holds 4.5:1 on its tint where the
raw primary does not. Secondary text (the battery, the tabs that are not open)
comes from the theme: the boards draw `#a8a8a8`, which is illustrative, and
Home Assistant's dark theme has `#9b9b9b`.

The map, in "Now" and in "History", is drawn straight on the card, with no
panel of its own behind it and no frame radius; its zoom pill sits inside it, and in "Now" the button of its layers in the upper right corner. A box of the zones that scrolls fades out over its
last 24 px, to what lies behind it, while more lies below it; a board draws
that (a mask on the scrolling region) exactly where its own region holds more
than it shows, as it stands: the list of `now-cleaning-wide` and `now-cleaning-rooms-wide` (with the
controls' Clean section of a later stage), `now-cleaning-medium`,
`now-no-map-medium`, `now-dock-work-wide`, `now-docked-wide`, `now-docked-zones-wide`,
`now-docked-medium` and `now-docked-cramped-medium`, the timeline of
`now-cleaning-medium`, the last clean of `now-docked-wide`,
`now-docked-zones-wide` and `now-docked-medium`, and Details of
`now-docked-cramped-medium`. In History the same: the list ("List of cleans")
of `history-wide`, `history-wide-cramped`, `history-wide-no-map`,
`history-wide-no-timeline` and `history-medium`; the clean ("Clean") of
`history-medium` (the heading, the facts and the timeline scroll as a whole,
under a map that does not scroll) and of `history-wide-cramped` (the third
column). The first column of `history-statistics-medium` (the sections under the
switch) fades too; in `history-statistics-wide` all three columns fit.
Where all fits (the timeline of `now-cleaning-wide`,
`now-cleaning-rooms-wide`, `now-no-map-medium`, and of `history-wide` and
`history-wide-no-map`, whose steps fit their region) the region is drawn without
it. In the three columns of History only the steps of the timeline scroll, its
title staying in place.

The days of the History list are group labels, not headings: a quiet 12 px label
per day above its rows, with a divider above every day but the first. The list
is grouped per day and each group is named by its label (a group with
`aria-labelledby`), so that a screen reader announces the day when it enters its
rows; there is no heading per day. A clean's result is its icon and its word,
as on Now's last clean, not a pill; the chevrons of a row on a phone are in the
secondary colour; the back link of an opened clean reads "‹ History".

The design (the spec of a change) wins over a board. A board that the built card
deliberately leaves is changed in the same pull request
([FRONTEND.md](../../../FRONTEND.md), rule 10). The one exception is History's
three columns, where the board wins over the spec's zone table (owner,
2026-12-10): the spec puts all of the clean in the third column, which at
1440×900 would always scroll, while `history-wide` puts the map, the heading and
the facts in the middle column and the timeline alone in the third. Where a
lower window leaves the middle column less than a map of 16 rem with them,
the heading and the facts move into the third column above the timeline, which
then scrolls as a whole (`history-wide-cramped`); the spec's table follows the
board.

## Status

A change compares only the boards of the tabs and widths it touches (the table
below), and names only the differences that it introduces or leaves in what it
changes.

## Stages

Each board has a stage, in the table below and in [boards.json](boards.json):

- `now`: the card shows it;
- `redesign`: the approved target, being built; the card does not show it yet;
- `later`: a later stage.

## The card review of release 0.21.0

These boards show the changes that the owner accepted after a review of the whole card. The card has them:

- no pins on the map in Rooms and Order;
- "Suggest settings" right under Customize, dots before the changed values of the suggestion;
- on a phone "This clean" above the Clean section, and the state pill always on its own row under the name;
- the parts say what is left, those that are due first;
- the settings once in the timeline, then only what changes (`history-timeline-settings-wide`);
- Finish reason and Error only where they tell something;
- "of the clean" under the share;
- one filter Cables in Photos;
- new wording of notes, warnings and names, also "How to clean" for the row that opens the settings on a phone.

The icons are new too, on every board that has them: the dock (a dock with the vacuum on its plate, while To the dock and End and go to
the dock keep the house with an arrow), emptying the bin, washing and drying the mop, the parts, Settings (a cog), Carpets, Floors,
Avoiding obstacles, Obstacle recognition, the timeline, the route, the area, a zone without mopping and furniture that can trap the vacuum.
A vacuum on its dock has the bolt beside its battery. A room skipped has the icon of Skip among the steps
(`now-clean-actions-wide`). No board draws a clean paused there (the icon of Pause), the row of a cleaning tray among the parts, nor an obstacle of an unknown kind (a red pin with a traffic cone).

## The drawn map

`now-map-{rest,choose,clean,zones,target,limits-drawn,no-rooms,aged,dirty,menu,vivid}-{phone,wide}` are the approved boards of the map that the card
draws itself in place of core's picture, on Now and Schedule, and `history-map-*` in History. The boards of whole screens and of states
draw it too, in the state that each one shows, made of the card's own components and of the same made-up house; for the map itself these ones count.
No board draws core's picture any more, which the card shows only where it has no drawing.
Each of these `now-map-*` and `history-map-*` boards has the map alone, without its buttons (but `menu`), and with the legend of what it shows, in the dark theme and below it in the light one, as its colours are of its own in both. They are
made of the demo page `card/demo/map.html` (its HTML with the styles in use), which draws the made-up house with the card's own components:

- **Floors** in ten colours, none beside itself while one is free: the calm set, and on `now-map-vivid-*` (in the state of
  `rest`) the set of `room_colors: vivid`. Straight walls, a line of the card's colour in an open door, and darker spots
  where the laser saw something stand. A map without rooms has one colour.
- **What the floors are made of**: planks along the room or across it, or tiles, also in a room that is grey; a floor that the vacuum does not know is plain.
- **Carpets** are hatched, inside the walls only, all of them as one shape. **Furniture** is a grey shape at its own angle, over the way of the robot,
  with an icon as large as the glyph in a pin (on a phone, where the pins are smaller, a little larger) at every zoom, where the piece is as large as it, or where a narrower one has room for it beside the names, the pins and the
  other icons. The icon is flat: dark, and in the dark theme light on a grey room and, on a map with rooms, outside every room. A piece of an unknown kind has no icon.
- **Chosen rooms** (`choose`) keep their colour and have a ring inside their walls; the others are grey. In a clean
  (`clean`) the rooms of the clean keep it, and the ring is of the room of the robot.
- **The way** of a clean: faint where the robot cleaned, dotted where it only drove, and lighter floor where it
  mopped. On a phone all lines are thinner.
- **The robot** lies over everything, at least 19 px large on a phone and 24 px elsewhere, with a halo during a clean; the dock is drawn from above, a green tower with an upright bolt behind the robot and a light ramp under it (the shape and its colour chosen by the owner on 2026-12-27).
- **The zones of a clean** (`zones`) are dashed as those that the user draws, while it runs; a pin in the primary colour with a white eye (`target`) shows the place that the robot is on its way to. A pin of several obstacles is slate, not in that colour. On a phone the pins are drawn smaller (26 px) than what takes the tap (32 px).
- **A zone without carpets**, where the robot treats a carpet as a plain floor (`limits-drawn`), is dotted and of no colour, with a crossed rug (accepted by the owner on 2026-12-27). A threshold is a ladder in its doorway. The legend counts both.
- **Dirty places** (`dirty`, accepted by the owner on 2026-12-27) are soft brown areas with a brown disc in the middle, dots for dry and a drop for wet, and
  the legend under the map says how many. The disc is darker than on the accepted picture (#693d16, not #7a4a1e), so that it or its ring has 3:1 on every floor.
- **The menu of the layers** (`menu`, its rows accepted on 2026-12-27) with all its switches; Furniture, Floors and carpets and Dirty places are each there only when the map has some.
- **A past clean in History** (`history-map-{phone,wide}`, not yet seen by the owner; `map.html?state=history`, with the zoom buttons) has the
  same map, as the vacuum knew it then: its names and pins, the dirty places, the whole way, faint, and the vacuum at rest where the clean ended. In the card the map is lower by the legend under it. There is no
  ring and nothing to tap but the pins. A patrol has no pins. Cleans and patrols from before 0.22.0 keep their picture, which no board draws.
- **When cleaned** (`aged`) fills the rooms with the colours of its steps, hatched for no data, without the spots, the patterns, the carpets, the furniture and the dirty places. The walls are near-black with a white edge
  on both sides in both themes, and so is the thinner line of an open door (accepted by the owner on 2026-12-27). Its pins are left out here.
- The names are today's, dark on the floors, with a halo of 3 px in the colour of the floor under them, the lighter one where the vacuum mopped (not with When cleaned); on a phone the two lines of a low hallway, and a name wider than its room, reach over the walls as today.

## The group Maintenance

Parts stand in Settings and not on Now, which has one row that leads there. Every other board of Now and Settings follows these:

- **The row on Now** (`now-maintenance-states-wide`): the last row of the Dock section, always there, with a
  toolbox, "Maintenance", a 12 px line and a chevron, at least 48 px high under a 1 px line. A tap opens Settings at the group Maintenance.
  The line is the first that applies: what is due ("To replace: 1, to clean: 1", or one of the two alone), what is due soon, 20% or less left ("Soon to replace: 1, to clean: 1",
  alone "To replace soon: 1" or "To clean soon: 1"), "State of the parts unknown" when a part or all of them have no value,
  else "Everything is fine". Only what is due stands out: the warning triangle and the line in amber on the
  warnings' tint, a tile of 8 px corners without the line above. No warning at the top of Now says the same again.
- **While a clean is open** the Dock section holds the row alone: after This clean, on a phone and a narrow card after
  the timeline. With `controls: false` there is the row, and a line of the dock such as the drying, without the buttons.
- **The group** (`settings-maintenance-wide`, `-medium`, `-phone`): the last one of the list, with the same toolbox.
  They draw four parts and, on a phone, two lines of groups; the demo has a fifth part, the tray, and three lines.
  The section Parts (`settings-parts-states-wide`), then Cleaning the dock with the two jobs, the tray and the tank, which leave the
  group Dock; side by side from the medium form.
- **Its states** (`settings-maintenance-states-wide`): with `controls: false` the parts alone; on a vacuum without
  settings the tab is there for the parts, without the list of groups; "Home Assistant does not tell the state of the parts now." when no part has
  a value; when only some have none, "no data" in the place of the percent, without a bar, after those due; and at 320 px a part past its hours, whose word stands beside the name so that the hours keep one line. The jobs while they run are in `settings-states-wide`.

## State pill

The state pill names the room of the clean's current step, the room that the
headline of "This clean" names ("Cleaning · Hallway"), only while the vacuum
cleans or a clean is paused ("Paused · Hallway"), with the clean open. A zone
clean, a clean without a room in its live data, a returning, docked, idle or
failed vacuum, and a state that outlives its clean (cleaning, or a paused return
to the dock, after the clean ended) say the plain state. The recorded no-map demo has no room in its live data, so its pill
and its headline are plain there: that is the recorded data, not a rule.

While the dock works (`now-dock-work-wide`), the pill says
what the dock does instead of Home Assistant's "Docked" or "Returning to dock":
with core's state Docked or Returning and a dock state of the live data that
the card knows, "Washing the mop", "Emptying the bin", "Docking", "Going to
wash the mop", "Attaching the mop" or "Detaching the mop", in the primary tone
as cleaning is. On the way to the dock it names the reason, when the vacuum tells it: "Going to put the
mop on", "Going to take the mop off", "Going to change the mop" or "Going to charge", else "Going to the
dock"; and on patrol or driven by hand "Patrol" or "Manual control" (`now-patrol-states-wide`). A job of the dock's own, which the vacuum calls a wash, has its own words, "Cleaning the
tray" or "Draining the vacuum's tank" (`settings-states-wide`), and the Stop of the Dock
section reads only "Stop" then. Docked with core's mop drying switch on, it reads "Docked ·
drying", in the quiet tone with the green dot (every `now-docked-*` board,
which draws the mop drying). Any other state keeps Home Assistant's words
("Docked", "Charging"), as does a dock state the card does not know, except
that a vacuum on its dock with a clean still open (it recharges in the middle
of the clean) says "Charging · clean unfinished"
(`now-controls-states-wide`, `now-unfinished-phone`; "Docked · clean
unfinished" where the robot is full or does not report charging). One
function gives the label to the pill and to "This clean" (rule 12 of
[FRONTEND.md](../../../FRONTEND.md)). The settings boards
(`now-settings-sheet-phone`) draw a docked robot that does not dry, while the
demo state `settings` has the drying switch on, so the card shows "Docked ·
drying" there: a difference of the demo's data, not of the design.

On a phone and in a narrow card the pill always has the row under the name to itself, whatever it says, and Find the vacuum
and the battery stand beside the name. So the header is 60 px high in every state and nothing below it moves: a row of 32 px, 2 px, the
pill of 26 px. The round button of 40 px reaches 8 px into the card's padding above. A state too long for the whole width keeps one line
and ends in an ellipsis. No board draws that: it takes a very long name of a room, or on a phone
of 320 px the longest state in Polish ("Ładuje się · sprzątanie niedokończone"). On wide and medium cards the pill stays beside the name.

## This clean

"This clean" keeps the progress of the open clean: its headline (24 px) with
the share, the bar, and the area and time as tiles, at every width. The
headline names the room of the current step while it cleans or is paused
("Hallway"), "Zone cleaning" in a zone clean, and otherwise the same label as
the state pill, from the same function: while the dock works during the clean
"Washing the mop" (`now-dock-work-wide`), never "Docked". The share stands at the
right of the headline, and under it on a line of its own "of the clean" (13 px,
secondary), so that it is not taken for the battery; then the bar. Otherwise the same words in the
pill and the headline cannot contradict each other. The pill stays the short
current state on every tab; the steps of the clean stay in the timeline.
An unfinished clean (docked, recharging, the clean still open) has the headline
"Unfinished", while the pill says "Charging · clean unfinished", with the share, the bar, the area
and the time as when paused (`now-unfinished-phone`).
No phone board draws the dock's work during a clean: the phone has the same pill
and the same headline, which wraps.

## Later stages

Some boards show regions that come in a later stage. They are the target, but
the card does not have them yet, so a comparison skips them:

- the rest of the controls, placed as [The controls](#the-controls) below says:
  `now-controls-states-wide` as far as it draws the station buttons. The
  buttons (Clean, Pause, Resume, To the dock, End and go to the dock, their
  pending form, the notice and `controls: false`), the setting rows of wide
  and medium cards (Mode, Suction, Water, Passes and route, docked and in the
  running form, a setting pending and its notices) and What to clean with
  Whole home, Rooms and Zones are built and compared;
- what release 0.14.0 adds (see [The 0.14.0 boards](#the-0140-boards)) is built:
  the actions of This clean and adding an area. The cleaning order (Order, the
  numbers of the chosen rooms) is built; the room choice is compared with
  `now-rooms-states-wide`, where with no order stored a chosen room has a check;
- the station buttons of the Dock section (Empty the bin, Wash the mop, Stop
  drying): every `now-docked-*` board. On a phone What to clean below the
  action row with Whole home, Rooms and Zones, the line How to clean and the
  settings sheet How to clean (`now-settings-sheet-phone`) are built.
- the row Maintenance of the Dock section and the group Maintenance of Settings, on every board: see
  [The group Maintenance](#the-group-maintenance).

## The 0.13.0 boards

Three boards of states, each at 1440 wide in columns of 340 px, with no demo state
to compare with (a made board, compared by hand):

- `settings-parts-states-wide`: the section Parts in the group Maintenance of Settings. Every part
  is a button that ends in a chevron (also while a clean runs); a part at 20% or
  less, above 0, turns amber: the icon, the bar, the percent alone at the right
  and the words "Replace soon" (sensors and the tray: "Clean soon") on a line of
  their own under the hours left, or right under the name without them, at every
  width; at 0 the value is "Replace" or "Needs cleaning". The line under the name says what is left
  ("108 of 150 h left"), as the bar does; only past its hours a part says "used 31 h of 30 h". The parts that are
  due come first, then those due soon, then the others in the order of the app. A tap opens a tile
  under the row (one row at a time) that starts with how to clean the part, in the text colour
  (`settings-parts-phone` too); under a line come, on the filter and the brushes only, also the dock's, the
  12 px sentence not to reset the counter after cleaning, and the question, with "Reset the counter" and "Cancel";
  sending shows the ring in the first pill and dims the second; no answer (or a
  refusal) closes the question and puts the notice once, on a tile
  in the warnings' tint under the row, in the question's place, also in the narrow
  card. With `controls: false`
  the rows are buttons too and the tile has the hint alone; a second tap or Esc closes it.
- `now-routines-find-wide`: the Routines section (a pill with a play glyph per
  routine, the pills wrap and a long name wraps in its pill; dimmed while Clean is
  disabled; the ring while a tap is sent; no section without routines, with a
  clean open or in an error) and the Find the vacuum icon: a round 40 px button
  (`IconButton`) at the right of the header before the battery, in every state
  and on every tab, the ring while it is sent, the notice "The vacuum didn't
  confirm; it may have made a sound." in the warnings' look under the tabs (on the tab
  that is open, until the next try or another tab), and no icon for a vacuum that
  is offline. The icon is the glyph `mdiMapMarkerRadius`.
- `now-warnings-states-wide`: the advice under an error or a warning, a second
  12 px line in the same ink, in the warnings block of Now only (History and the
  timeline show none); an error without advice looks as it does today; one block
  holds all the items; the missing floor cleaning solution is no warning but a quiet row
  "Floor cleaning solution: empty or removed" in the Dock section; at a phone width.

## The 0.14.0 boards

Five boards of states, with no demo state to compare with (made boards, compared
by hand).

- `now-clean-actions-wide` (also drawn into `now-cleaning-*`, `now-paused-phone`,
  `now-no-map-*` and `now-dock-work-wide`): the actions stand inside This clean,
  under the room, the progress and the tiles, with no heading of their own, as
  the pills of the Dock section, wrapping (a long name wraps in its pill): Skip
  (it names the room, "Skip this zone" or "Skip the added area"; none while the
  place is not known), "Add an area" (with the grid of the map), "Empty the bin"
  (not when only mopping) and "Wash the mop" (not when only vacuuming). The only
  room of a clean has a line that the clean will end. Paused: Empty the bin and
  Wash the mop only. On the way to the dock with the clean open: the single pill
  "Back to cleaning"; Pause stays, and End too, except on the way to charge; paused there, the main button reads "Back to
  cleaning" instead of Resume and the panel has no pill. While the dock works:
  only "Stop emptying" or "Stop washing". A pill that sends has the ring and the
  other pills wait, except a Stop. The notices are the warnings of the controls. None with
  `controls: false`. In the timeline a skip is a small step ("Skipped:
  Bedroom") and an added area is a place like a room ("Added area").
- `now-order-wide`, `now-order-phone`: cleaning order. With the
  order open Routines and the Dock stay below it (on a phone with Last clean between
  them, named in a line); while it is saved their starts wait and a Stop does not. The other two states draw only
  the order parts. "Order" stands at the
  right of the head of the Clean section, over What to clean, as "History" does
  on "Before that": only docked or idle, so it never squeezes the three
  segments, at any width. It opens the map with numbers (the disc of a check,
  with the number; no room is dimmed) and the hint "Tap the rooms in cleaning
  order". On wide and medium cards the Order section stands in the place of the
  Clean section: the note, Save, Start over, Cancel. On a phone Save and Cancel
  take the action row under the map and the Order section holds the note and
  Start over. Saving: the ring on Save, the rest waits. Not confirmed: the map
  leaves the order and the warning stands first.
- `now-add-area-wide`, `now-add-area-phone`: one rectangle, with the zones'
  handles and size, no number and no cross (Cancel drops it). On wide and medium
  cards the map stays in its place and This clean holds the note, "Clean this
  area" and "Cancel" in the place of its actions. On a phone the map opens full
  screen with the two buttons under it. "Clean this area" waits for a rectangle;
  while an added area is cleaned a second line says that the new one replaces it;
  a clean that ends closes the drawing with a warning. While nothing is drawn,
  the map says "Drag on the map to draw an area" and
  "Add an area" in the map's lower left corner puts a rectangle in the middle of
  the shown part of the map, for touch and the keyboard; one at a time, so it is
  not drawn once a rectangle exists.

## The 0.15.0 boards

The Settings tab, the last tab: the settings of the dock and its maintenance.
Built: the settings of the dock, its two jobs and the tab bar.

- `settings-phone`, `settings-medium`, `settings-wide`: three sections, Mop washing,
  Emptying the bin and Mop drying, in one column or in two (where they
  stand: [The 0.16.0 boards](#the-0160-boards)). A row names a
  setting and its value and opens its values right under it, at every width, one
  row at a time; a value may have a 12 px description, the current one has a check.
  A tap applies it at once, with no Save. Rows and values are at least 44 px high.
- `settings-states-wide`: the states. Drying at a set time is sent by "Set" only.
  Changes made one after another go in turn: the row being sent has the ring, a row
  that waits its turn has it dimmed, and the other rows stay usable. A value being read is a dash in a dimmed row; one that
  was not read says "Not read", and a tap asks again. A notice stands at the top of
  the tab, over all columns. In Cleaning the dock (now of the group Maintenance) each action has its sentence above its
  pill and asks no question first; while it runs, a line over that sentence says
  what happens, the pill is Stop and the other action is dimmed. One line at the bottom of the section
  says why the actions are dimmed, or that drying starts over. What the vacuum does
  not have is not shown; `controls: false` draws plain rows, and Maintenance without these actions.
- `tabs-phone`: the tab bar of a phone and a narrow card, 52 px high, with the icon
  (20 px) above the label (12 px) and the 2 px line under the current tab; with
  five tabs, with four on a vacuum without schedules, and at 320 px. The tabs have equal shares; a
  tab grows past its share only when its label, with 2 px at each side, needs it (the bars of 390 px draw 4 px), and
  the others share the rest, so that no label is cut or touches the next one. From the medium form the
  bar stays as it is, with Settings last.

## The 0.16.0 boards

The Settings tab gets groups: Dock, what the tab had before, Carpets and Floors.
All of it is built.

- `settings-wide`, `settings-medium`, `settings-phone`: the list of groups, Dock
  chosen. On the wide card it stands at the left, 240 px wide, a section of its own with
  buttons of 44 px (icon and name), beside two columns: Mop washing,
  then Emptying the bin and Mop drying. On the medium card and the phone it is a line of
  pills 40 px high above the sections, which wraps; the medium card has Mop washing
  beside the rest, the phone the three sections in their order. The chosen group is
  tinted in the primary colour.
- `settings-carpets-wide` (the choice open), `settings-carpets-phone`: the section
  Carpets with the one choice "On carpets" and a line on what another choice does, and
  Vacuuming carpets with five switches, there only with Vacuum only.
- `settings-floors-wide`, `settings-floors-medium`, `settings-floors-phone`: Driving
  and mops, Thorough cleaning and Avoiding obstacles; from the medium form the first
  beside the other two.
- A switch: the whole row is the button, at least 56 px high, with a 12 px description
  under its name that is always there. One being read is a dimmed dash; one not read says
  "Not read" and has the read-again icon, as every row of the tab, which
  `settings-groups-states-wide` does not draw.
- `settings-groups-states-wide`: the states of both groups. During a clean the rows
  that wait for its end keep their values, dimmed, with one sentence at the top of
  their section; Fewer collisions waits the same way while the vacuum does not
  recognize obstacles. A switch being sent shows the new value with the ring.
  `controls: false` draws the values as text.
- No board draws a vacuum that saves no map (`settings-no-map`: the rows of the carpets
  wait as during a clean, with another sentence), one with two levels of fewer collisions
  (`settings-two-levels`: Thorough and Careful), Carpets on the medium card (Carpets
  beside Vacuuming carpets), and a group that only
  administrators may change on a card of its own (`settings-admins`; its rows are on the boards of states of Vacuum and Camera: plain rows with their values, one line above the columns).
- The heads: a rug (Carpets), a vacuum cleaner (Vacuuming carpets), a steering wheel
  (Driving and mops), sparkles (Thorough cleaning) and an arrow over a dot (Avoiding obstacles).

## The 0.17.0 boards

Two boards of states, with no demo state for the guard (made boards, compared by hand).
All of it is built.

- `now-room-settings-wide`: the settings of each room and of the zones, in the mode Customize.
  Room settings is one row under Mode, whose value counts the rooms not set; open, it lists the
  rooms with their settings in one line, and a room opens all its choices at once. A choice on
  its way has the ring, while the option that the vacuum has stays pressed. The water in a line is
  its step alone ("water: 15"), as in the line How to clean of a phone. The note about rooms not set, or
  that the settings were not read, stands under both buttons, as the card's other notes there. While the vacuum is not free
  the rooms are dimmed but keep their chevron, as they still open. In Zones the row is Zone
  settings, one set for all the zones, with its summary in view. On the panel, where the open list makes
  the section higher than its column, Clean and To the dock stay at the bottom of the column while the rest scrolls behind
  them, which no board draws, as these are as high as their content.
- `now-room-settings-phone`: the same in the sheet How to clean, whose head and Clean stay
  while the rest scrolls between them; the note is under Clean there.
- The rows keep the 1 px line of the card's setting rows between them, which the boards do not
  draw. No board draws the rooms being read (a dimmed dash), a map with one room, a vacuum
  without them in Customize, a closed room with a change on its way (the ring in its row), the Zone settings
  while the robot's modes are not known (a dash, or "Not read"), a start refused because the mode changed, and on a phone
  the rooms not read, not free or with a change on its way.
- Suggest settings under Customize and Delete the room settings under the list come with release 0.21.0 (The 0.21.0 boards, below).
- The icons: a door (Room settings) and a square with handles (Zone settings).

## The 0.18.0 boards

The Settings tab gets the groups Vacuum and Camera, both built: the list of groups on
every `settings-*` board has all five.

- `settings-vacuum-wide`, `settings-vacuum-medium`, `settings-vacuum-phone`: Sound and
  voice, Buttons and lights and Battery, beside them Quiet hours, on a phone last: they
  grow as they are turned on and move nothing else. On a phone the groups take two rows.
- `settings-vacuum-states-wide`: the states. With do not disturb off, what it silences is not
  there. "At set hours" opens two fields and one "Set", which sends both ends; a line under them
  says that the period ends the next day, that the ends are equal, or that it is too short.
  "Set" goes under the fields where there is no room beside them. The volume is a slider that opens under
  its row and stays open. One line over the group says that only administrators may change it.
  The voice assistant can be turned on only in the Roborock app: while it is off its row waits,
  dimmed, and says so right under it, as any row does that alone waits for the app.
- No board draws a volume between two steps (`settings-volume-odd`: the row says 33%, the
  slider starts from 35%), nor what do not disturb silences on a vacuum that does not tell
  all of it (plain rows with On or Off).
- `settings-camera-wide`, `settings-camera-phone`: Obstacle recognition and Photos, five
  switches. What goes off with an option is told in its note, only where the vacuum has it.
- `settings-camera-states-wide`: why the options wait. One line over a section, that of its
  first row that waits; the one that photos are turned on only in the Roborock app stands
  there too, not at its row, as it names the photos. An option that is on can be turned off,
  but for a clean, live video that waits to be confirmed, and a user who may not.
- No board draws a camera that is only shown (such as in the state `cleaning`): the row
  Recognition alone, On or Off as text, with no line over it.
- The heads: a robot vacuum (Vacuum), a loudspeaker (Sound and voice), a finger on a button
  (Buttons and lights), a battery with a clock (Battery) and a moon (Quiet hours);
  a camera (Camera), a traffic cone (Obstacle recognition) and the pictures of the tab (Photos).

## The 0.19.0 boards

The tab Schedule, second after Now, and the section Next clean on Now. The card shows
all of it. In one thing it differs on purpose: for Once the boards of the states close the gap of the days,
while the card keeps their place, so that nothing of the form moves with the choice.

- `schedule-wide`, `schedule-medium`, `schedule-phone`: the list, the map and the form, where Now has
  its columns. A switch acts at once; the rest of a row opens the clean, whose changes wait for Save. In the medium
  layout When and What stand side by side under the map (under each other where a column would be
  narrower than 260 px) and Delete stands beside Cancel. That row, over a line, stays at the bottom of the view while
  the form scrolls behind it, once the form is in view: under a map that fills a low window it is below the fold.
  The question of Delete stands in that row too, which then stays there only in a window of 650 px or more, in the panel view 780 px. On a phone the form takes the place of
  the list, with "‹ Schedule" as the way back, the map in What only for Rooms, and Save and Cancel at the bottom of
  the window, with the line that says what Save waits for under them. A clean that is only shown has its switch in the list there, one step back. A chosen room has a check, never a number: the order of
  the taps does not count. The boards draw the second clean, opened by a tap; by itself a wide card opens
  the one that starts next.
- `schedule-states-wide`: the states of the list, the notices after a change (at the top of the tab, over all columns, one at a
  time), an opened clean that is only shown (plain rows without icons, as the facts of History) and Next clean. A
  clean that the vacuum does not accept has a triangle in place of its switch. Why a clean cannot be
  turned on stands under its row and in the opened clean; that it can be turned off, on or deleted here is said only where it can. The rows of the
  boards of states leave the note under the list out where it says nothing about the state.
- `schedule-form-states-wide`: the form: what Save waits for, one line under it; Once; what can be
  changed of a clean in Customize; the refusals. While changes are not saved every switch waits, also that of the opened
  clean: it would change the clean that Save is about to replace, and Save would be refused.
- The boards share one week: it is Monday, 7 December, in the evening, so the next clean is 07:30 on Tuesday.
- Next clean stands over Last clean in Details, on a phone between Routines and Last clean. It is on every
  `now-docked-*` board, whose demo state is `schedules`. The other boards of Now do not draw it: during a clean, a pause or an
  unfinished clean there is none, and the boards of states show only their own section.
- The other boards show four tabs: a vacuum without schedules, or one that keeps them in the Roborock app, has no
  tab Schedule, so they are right as they are.
- On a phone the card has the map of an opened clean that is only shown under What, not in it: one map
  serves every width.
- The light theme: the opened row and the chosen days are the tint and the ink of the primary color, the border of the time
  field and the track of a switch that is off are the control gray, warnings and the question of Delete take their
  inks. `system` and `system-light` have a sample of each.
- The lines of the form that come and go (the nearest date, what Save waits for) keep their place when empty, which the
  boards do not draw; on a phone the second one also says why the way back waits.
- On a phone the notice of a Save that the vacuum has otherwise has a second, smaller line with what the vacuum has now, as the
  advice of a warning on Now. No board draws it.
- No board draws a wide card with the whole home chosen (the map without a choice and without its hint), a medium or phone form
  that is only shown, the states on a phone, the values of a row of What open (as in Clean on Now), a vacuum whose time zone is not known (no Next clean and no
  Once), nor one that has the tab but takes no changes of its cleans (feature 114 missing).
- No board draws the form of a clean that runs once and whose date has passed: "This time has passed." stands in the place of the days,
  and the line of the date reads "After saving: Tuesday, 8 December" in place of "Next: …".
- The icon: a calendar with a clock (Schedule, When and Next clean).

## The 0.21.0 boards

The suggestion for the rooms, deleting their settings, the layers of the map, when
each room was cleaned, and what the card says while the vacuum patrols, is driven by
hand or goes to its dock; and the hint on how to clean each part, the no-go zones and the walls on the
map, and the map and the photos of a patrol. Of these the card shows the suggestion, the deletion of the settings, the layers of the map, when each room was cleaned, what it says on patrol, driven by hand and on the way
to the dock (`now-patrol-*`), the recorded patrols, the map of a patrol, the hints on the parts (`settings-parts-*`) and the no-go zones and the walls (`now-map-limits-*`); the others not yet.

- `now-room-suggestion-phone`, `now-room-suggestion-wide`,
  `now-room-suggestion-states-wide`: "Suggest settings" stands right under the line of
  Customize and above Room settings, whether that row is open or not, tinted, as Clean is the main button. It is not there for zones, nor while the
  settings of the rooms are not read. The suggestion takes the place
  of the list: on a phone in the sheet, with the way back and Save and Cancel at its
  bottom, on wide and medium cards in the place of the Clean section, as the editor of
  the order does. Nothing is sent before Save.
- **A changed value** has a dot before it, not its colour alone, and the line under the goals ends with "A dot marks a change."; without a
  change there is neither. A changed mode or route says in words what it is now. With the whole home chosen a room without settings says "Not set" alone in the list, as the vacuum decides there.
- **The goals**: Quicker, Usual and More thorough change only the passes, each with its
  time inside ("about 65 min", the cleaning only); without enough data there are no
  times, and the line under them says only that nothing goes to the vacuum until Save. A goal
  equal to Usual is dimmed, with a line that says why. In a section of 280 px
  "More thorough" breaks into two lines.
- **A room of the suggestion**: its name, one reason under it, and at the right the
  suction (four bars), the water (three bars; nothing for a room that stays dry) and the
  passes, in columns, so that the rooms can be compared. What differs from now is in the
  primary ink and the rest is gray; what the bars do not show (the mode, the route) is
  told in words under the reason: "Mode: Vac & Mop (now Mop)". The bars have their values as
  accessible names. An opened room has all its reasons, "Now: …" with "Leave as it is",
  and the choices of now-room-settings.
- States: a room changed by hand ("Changed by you") or left ("No change"), basic
  settings without a history, nothing to save, the settings changed meanwhile (the notice
  stands first in List, on a phone at the top of the sheet) and saving.
- `now-room-reset-phone`, `now-room-reset-wide`: "Delete the room settings…" is the last
  row of the list, in the red of Delete, only when a room has settings. It opens a page of its own: the
  warning, the switch "I understand that this cannot be undone", the button, which waits
  until the switch is on and is red then, and Cancel, which has the focus. The mode is Vacuum
  afterwards. Where only the mode changed, a warning says so and what to do.
  For a user who is no administrator the row is dimmed, with one sentence right under it that
  says why, and opens nothing.
- `now-map-layers-phone`, `now-map-layers-wide`: one button of 44 px in the upper right
  corner of the map, 8 px from its edges as the zoom pill, opens a menu of three switches:
  Room names, Obstacles and When cleaned. The card has more, each only on a map
  that has some of it, which the menus of these boards leave out: `now-map-menu-*` has them all. With something hidden the button says it
  ("Hidden: obstacles") and is tinted, also with the menu closed. In Rooms and Order the
  names are there whatever the switch says, as they are the buttons, and the button does
  not name them. The hint of Rooms wraps beside the button, down to 150 px; where a long
  button leaves it less (most phones, and a narrow map of a wide card) it stands under the button.
  It goes with the first room chosen, so that it covers no room for long.
- `now-when-cleaned-phone`, `now-when-cleaned-wide`: the layer When cleaned colours the
  rooms in one hue from dark (0–1 days) to light (7 days or more), hatched without data,
  with the words under the name ("today", "3 days", and "7+ days" for a room not cleaned once since the data began), which are there also with the
  names hidden. They take two lines at most, and are cut where those are not enough. In a room too low for two lines, as the hallway of `now-when-cleaned-phone`,
  both stand on one line ("Hallway · today"), or the words alone, which no board draws. The steps are
  even in lightness, and the words have 4.5:1 or more on each, as on the hatching. On the two light steps the words are near-black without a shadow, on
  the others white, where the names on the floors of the drawn map are dark.
  The legend and "Select those not cleaned for 7 days (2)" stand right under the map, on a wide map in one line;
  in the panel view under the lower edge of the map's box, where its buttons stand, not at the end of a high column.
  The layer changes nothing else: Clean stays as it was. Select chooses Rooms and these rooms, each with a check, so the pins go, as always in Rooms;
  the other rooms are not dimmed, as their colours say something. The button is not there
  at 0. A room not cleaned once since the data began has the step of that time, and counts
  as not cleaned for 7 days when the data are that old; "no data" never counts.
- `now-patrol-phone`, `now-patrol-states-wide`: on patrol and while driven by hand no
  button but Find the vacuum (no Clean, Pause or To the dock, no What to clean, Order,
  Routines or buttons of the dock); a sentence with the info icon stands in their place and the
  settings wait, dimmed. On patrol only the plan of the last map stays (floors, carpets, furniture without icons and the dock), with
  the zoom pill and a line under it: no robot, room names, pins, choice of rooms or button of the layers, as
  the vacuum does not tell which map it is on. Driven by hand it keeps its names and layers. The state pill on the way to the dock names the reason. In
  Mop, more than 72 hours after the last clean, a plain 12 px line stands over Clean, never a warning.
- **A past map that is not shown** (`history-map-not-loaded-wide`, `history-map-not-loaded-phone`): where History
  has no kept map to show, never the map of today, only the line with the info icon stands, without a frame: on a
  phone under the heading, else at the top of the middle column. Where a tap can help, the pill "Try again" or
  "Load the map", 44 px, stands under it (the first and third state of the boards); after the tap it stays with the
  ring, "Loading the map…" (the second). "No map of this clean is kept." and saving switched off have no button
  (`history-wide-no-map` draws the first of them).
- Recorded patrols and the map of a patrol (`history-patrols-wide`, `history-patrols-wide-photos`,
  `history-patrols-wide-no-map`, `history-patrols-phone`): see Patrols below.
- `now-map-limits-phone`, `now-map-limits-wide`, `now-map-limits-cleaned-wide`: the layer "No-go zones and
  walls", the last switch of the menu, off at first, and only there when the map has any
  (`now-map-layers-*` draw a map without them). On, it tints the button; it is never named in "Hidden: …".
  The shape says the same as the colour: a no-go zone has a full red outline and the no-entry sign, a
  no-mop zone a dashed violet outline and a crossed drop, a virtual wall is a thick red line with a bar
  at each end. All have a dark edge, for light and dark rooms, and a light tint, never hatching, which
  means "no data". Lines and signs keep their size at every zoom, and a zone narrower than 24 px has
  no sign (the small one of the living room on a phone). They lie under the
  names and the pins, over the floors (also coloured by When cleaned), the dock and the robot stand over them, and a tap goes through to the room.
- Its legend stands right under the map, over that of When cleaned: the signs with the counts, only of the kinds
  that the map has, and "From the last reading of the map. You can change them in the Roborock app."
  No board draws the layer in Rooms, Zones or during a clean, where it is the same, nor on the full
  screen where zones are drawn: there it stays when it is on, without its switch. Nor does one show a kind
  that the map did not tell, nor a zone that reaches past the map (demo state `limits-past-map`): the card draws it on beside
  the map to the edge of the frame, with its sign in the part that is seen. The kind that is not told stands in the legend with its sign as "No-mop zones: no data", also when the map
  has none of the others.
- `settings-parts-states-wide`, `settings-parts-phone`: the hint on how to clean a part, see The 0.13.0 boards.
- The icons: layers (Map layers) and a wand (Suggest settings and the suggestion).
- The button of the layers is drawn on every full board of Now with a map, but not on patrol. The small maps of the boards of states
  (`now-rooms-states-wide`, `now-order-*`, `now-add-area-wide`) draw neither it nor the zoom
  pill, and the full screens where zones or an area are drawn have no layers button on purpose; the maps
  of Schedule and History have none. `now-controls-states-wide` keeps its words of the way to the dock, which stay right.
- No board draws the layers during a clean, the sheet How to clean with the line before
  mopping (it stands there too, over the settings), a refusal to save other than changed settings, the
  suggestion while it is being fetched (a ring in its button) or did not come (a line under the button), more rooms than the vacuum has a place for (a line over Save),
  a room without settings until now ("No settings until now" under its reason), a Save that the vacuum did not confirm (the notice of Room settings),
  the reason of what a room keeps ("Water: as set for this room until now"), nor the line How to clean of a phone while a suggestion waits ("Suggestion for the rooms" in the place of the settings).

## The controls

The controls (start, pause, resume, to the dock, the station's actions, then
the settings, rooms and zones) have one place each, fixed for the whole stage,
so that nothing moves between its releases; a later task fills its place and
redraws a board only for a state it adds.

- **List, wide and medium** (`now-docked-*`, `now-cleaning-*`,
  `now-no-map-medium`): the Clean section is the first block of List, right
  after the warnings, in every state, also in a low window
  (`now-docked-cramped-medium`, where List scrolls). Docked or idle it holds,
  in this order, What to clean (Whole home, Rooms, Zones), the setting rows
  (Mode, Suction, Water, Passes and route; each opens its choice), Clean (it
  names what it cleans, and the map where there are several) and To the dock.
  While a clean runs or is paused, What to clean is hidden, the rows stay as
  they are when docked (nothing locks during a clean, as in the Roborock app),
  Pause or Resume stands where Clean stood and "End and go to the dock" where
  To the dock stood. A clean that is still open while the vacuum recharges on
  its dock (`now-controls-states-wide`, `now-unfinished-phone`) has no What to clean either:
  Resume (the tap continues that clean, so Clean: whole home is not offered)
  stands where Clean stood, To the dock is disabled and a note under the buttons
  says what Resume does; the Dock section has no station buttons, only the row Maintenance, while a clean is
  open, and while the dock works Resume is disabled in Clean's place.
- **A phone and a narrow card** (`now-docked-phone`, `now-docked-zones-phone`,
  `now-cleaning-phone`, `now-paused-phone`, `now-no-map-phone`,
  `now-cleaning-section-narrow`):
  the action row stands right under the map (under the No map notice without
  one): Clean and a round To the dock, or Pause or Resume and "End and go to the
  dock". While a clean is open "This clean" follows it, so that the progress is seen first, and the Clean section comes after.
  Else the Clean section follows it, one frame as on the wide card: What to
  clean while docked or idle, a divider, then How to clean as its last row.
  While a clean runs the section holds How to clean alone. The row How to clean has the
  settings icon in the primary colour, the name in the strong text with the
  settings in one line below it in the secondary text (it wraps, never cut), and
  a chevron in the text colour; it opens the settings sheet
  (`now-settings-sheet-phone`), which offers every setting as when docked,
  without Clean at its bottom while a clean runs. The card draws it as the
  boards do (the Clean section's frame with its head and the row); the difference is the summary, which is the demo
  robot's own settings.
- **The settings** (`now-settings-sheet-phone`, `now-settings-wide`): Mode,
  Suction, Water, Passes and Route work as in the Roborock app: each offers the
  options the robot offers for the chosen mode, never a fixed list, and what can
  be changed during a clean is what the app lets change then (all of it, also
  paused and while the dock works):
  as many routes or suction levels as it has, wrapping onto more lines instead of
  shrinking; a choice the robot does not have is not shown, and a mode that
  decides them itself (SmartPlan, Customize) hides Suction, Water, Passes and
  Route, which the card then never changes, and a line under Mode says so
  (Customize has the row Room settings or Zone settings instead, see the 0.17.0 boards). On
  wide and medium screens a row opens its choice right under it, one row at a
  time; on a phone they are in the sheet. A choice applies at once, with no
  Save. The boards draw the Saros 10R's options: Vac & Mop and Vac followed by Mop
  have four suction levels (Quiet to Max) and two routes (Fast, Standard),
  Vacuum adds MAX+ and has no Water, Mop has no Suction and four routes (Fast,
  Standard, Deep, Deep+), Vac followed by Mop one pass; Water is a slider of 30 steps
  with the app's marks at 5, 15 and 25, the row naming the level and its step
  ("Low, 5"; the same wording stands in the timeline of a clean, "water: low, 5").
  The modes come in the order of the Roborock app's tabs (SmartPlan, Vac followed
  by Mop, Vac & Mop, Mop, Vacuum, Customize), under the names the card already
  uses elsewhere.
- **The water slider being dragged** (`now-settings-wide`, "Water being
  dragged", and the fourth screen of `now-settings-sheet-phone`): while the
  thumb is pressed, by a mouse or a finger, the row's value (on a phone the
  label "Water: ...") follows the thumb, and a bubble over the thumb shows the
  same name and step ("Medium, 15"), so that a step can be picked under a
  finger; the pressed thumb has a ring of the accent. Nothing is sent until it
  is let go; let go without a change, the value is the robot's again. The
  bubble is new (no block of the card has one): the raised surface and the
  primary text, 12 px, over the thumb, above what lies over the track. While
  the vacuum reports no water level, or an old level that is none of the steps
  (`now-settings-wide`, "Water not reported"), the slider has no fill and no
  thumb until it is moved; after any send the thumb stays on the step sent
  until the vacuum answers, not on its old step. The bubble's point slides
  from its left edge at step 1 to its right edge at step 30, so it stays over
  the slider at the ends (drawn centred at step 15).
- **The mode not read yet** (`now-settings-wide`): core's status cannot tell
  Vac followed by Mop from Vac & Mop, so on a robot that has Vac followed by Mop the card
  reads the mode when the settings are shown. Until the first answer the Mode
  row shows a dash, no mode is chosen and a line under Mode says that the
  vacuum has not told it; Mode and Passes (one pass in Vac followed by Mop, two in Vac
  & Mop) wait, dimmed as a disabled row is, while Suction, Water and Route,
  which are the same in both, stay. It is drawn and not only "an unavailable
  row" because its value (a dash, not a mode) and the line are its own, and
  because only part of the rows wait. On a phone the sheet does the same. A tap
  on the dimmed Mode row, or on the line under it, asks the vacuum once for the
  mode (nothing new is drawn: the row stays as it is until the answer).
- **A vacuum the card cannot change yet** (`now-settings-wide`): on a model
  whose settings are not confirmed the rows show their values without a chevron
  and do not open.
- **The notices of a setting** (`now-settings-wide`, `now-settings-sheet-phone`):
  a refusal, failure, busy, timeout or partial change of a setting is the
  notice of the buttons (`now-controls-states-wide`), in the warnings first in
  List; settings pending are drawn there too: the ring in the row being sent, a
  dimmed ring in one that waits its turn, every row usable, and the rows a mode
  decides dimmed while a mode is pending. Each setting has its own notice. On a phone the sheet is modal and
  covers the warnings, so while it is open the notice stands at the top of the
  sheet, as the same warning block. A setting pending in the sheet (the third
  screen of `now-settings-sheet-phone`) shows the ring in the option chosen and
  leaves the other groups usable, as the rows do on wide and medium screens.
- **The station**: its buttons (Empty the bin, Wash the mop, Dry the mop) stand
  in the Dock section above the row Maintenance, at every width, only with the robot on the
  dock (hidden while it cleans), their starts disabled while another call waits for the
  robot (a Stop only while its own does), and only where core has the
  dock's switch. While an action runs, its button turns into its Stop (Stop
  emptying, Stop washing, Stop drying), which ends it. Only drying has a row
  above them, its time left, shown while it dries. From 0.14.0 Empty the bin,
  Wash the mop and their Stops also stand in This clean (see
  [The 0.14.0 boards](#the-0140-boards)).
- **The map**: Rooms makes a tap on a room choose it, on the map in its place at
  every width, and the room names stand on the map, never in a list beside it.
  The names are always shown, in every state and on every board that draws the
  map, read only outside Rooms (not focusable, no tap, the style of Rooms, no
  check), each at the middle of its room: the point of the room farthest from
  its edge (the largest circle that fits in it), never at an edge of an L-shaped
  room, the name centred on that point. A chosen room's check stands left of its
  name and the pair is centred on the point. With no
  grid of the map (the fifth map of `now-rooms-states-wide`) there are no names. The names of the boards stand where the card puts them: it moves a name that a pin would cover one or two of its heights down or up, else to the nearest free place of its room, and off a robot that stands, but not off one that moves or a ring, and it does not slide a chosen room's check and name sideways into the room (the pair is centred on the point and the name is cut where it would reach the next one). `now-settings-sheet-phone` marks the chosen rooms of its docked maps with the numbers 1 and 2, as the card does with an order stored (with none, checks).
  Each room on the map is also reached with Tab and chosen with Enter or Space,
  so the map is the one place to choose rooms. The order of the taps does not
  count, as in the Roborock app, which sends the same command: the vacuum keeps
  the order stored in it (only a start in Customize with settings of each room sends the
  numbered rooms first and the rest in the order of the taps). With an order stored a chosen room shows a number (its
  place among the chosen ones) instead of the check, a room with no place in the
  order keeps the check, and with no order stored every chosen room has a check
  (the two last states of `now-rooms-states-wide`; `now-docked-*` draw the
  numbers; Order, in `now-order-*`, shows and changes the order). No numbers
  during a clean.
  The states
  are on `now-rooms-states-wide`: with Whole home chosen the map has every room
  in its colour, with its room names and pins (that board draws no pins), read only, and without rooms to focus or tap; in Rooms and in Order no pins stand on the map, as they cover the rooms to tap, and they come back with Whole home; Rooms with
  none chosen dims no room, says "Tap rooms to choose them" and has Clean
  disabled as "Choose rooms"; with some chosen the hint is gone, the other rooms dim, a chosen
  room has a check, and Clean names up to two rooms ("Clean: Bedroom, Living
  room") and counts three or more ("Clean: 3 rooms"); a room reached with
  Tab has the ring of a focused pin around its name. A change of the map
  clears the choice and stays in Rooms with none chosen. While the rooms of
  the map are not known (no grid of it, or it is still being read) Rooms is
  dimmed with the line "The rooms of the map are not known yet." The card
  draws it so. Where it has only core's picture, it desaturates and lightly darkens the rooms not chosen over that. On a phone the names are smaller
  (12 px), each cut with an ellipsis where it would reach the next
  name on its line, the hint is there until a room is chosen,
  and a chosen room has the order number of `now-docked-phone` only with an order stored,
  and What to clean offers Zones only where the map has a frame. Two names on
  almost one spot are cut,
  down to nothing where the gap leaves no room (their labels stay whole), so
  that they never overlap; no board shows a name cut down to nothing, nor a map that is smaller than whole or moved past its edge. A name of two words that would be cut, or is
  wider than its room, takes two lines, and names and ages keep clear of the zoom pill and the button of
  the layers as they do of the pins, where their room has the place.
- **Drawing zones** (`now-docked-zones-wide`, `now-docked-zones-phone`,
  `now-zones-fullscreen-phone`, demo state `long-clean` with Zones chosen and
  Add zone pressed twice; on a phone through Edit zones, then Done for the
  tab): Zones draws the zones on the map in its place on wide and medium
  screens, with the hint, the handles, the × and the number and size of each,
  and Add zone in the map's lower left corner; on a phone the map in the tab
  shows them read-only with Edit zones (while there is none it reads "Add zone", with a plus, which no board draws), which opens the map full screen (Close,
  "Zones (n)", Done, the hint "Drag a finger to draw a zone", Add zone and the
  note) to draw them. The card draws them so, with these differences: the demo's
  zones are where Add zone puts them (2 m squares, the first in the middle of the
  map on the screen, the second beside it with a gap where no zone is, over
  a room), not where the boards drew them; the × is the close icon, keeping one
  meaning (FRONTEND rule 11); the number and size of a zone in the right half of the
  map are at its upper right corner, so that the edge of the map does not cut them; the
  zone line is 3 px on screen at any zoom; a
  zone the integration would refuse (too small, over no room), which no board
  draws, is in the warning colour with "too small" or "no room" after its size;
  on the full screen the hint and Add zone stand at the corners of the map's
  picture, as on the tab's map, where the board puts them at the top and the
  bottom of the screen, and the zoom buttons stand at the picture's lower right
  corner as everywhere. As in the card, a room's name stays at its
  place under a zone and the number and size stand at the zone's upper left
  corner, the size on a dark plate as the × has, so that it reads over the name; the boards draw zone 2 over
  the kitchen and the dining room.
- **The rooms of a running room clean** (`now-cleaning-rooms-wide`, demo state
  `cleaning-rooms`): the rooms the robot reports for the clean keep their colours
  and the other rooms are grey as in the choice, with near-white names; no hint; read-only (no checks, no tap). The
  room at the robot's place on the map has the ring inside its walls, also in a clean of the whole home, where no room is grey; there is none while
  the robot is on its way to the dock or at the dock's work, nor in a clean of zones. Over core's picture (demo state `cleaning-rooms-picture`), which no board draws,
  the other rooms are dimmed and the ring is only there in a room clean, on the room that core's sensor names (none without a name, or with one that two rooms have), white
  over a near-black halo, along the
  room's outer edge only (no ring round a hole of furniture in it). The grey is there only while a room
  clean runs; nothing dims for a whole-home, zone or spot clean. While it shows,
  no choice of rooms is drawn on the map, also when Clean comes back during the
  clean (dock work, a recharge on the dock) with Rooms chosen. The ring is the
  robot's position, which may lag a map refresh, while the state pill names the
  room of the clean's current step, so the two may differ. The card draws it
  so, with these notes:
  1. with the robot in a room outside the clean, or in no room, there is no ring and only the grey shows, a state no
     board draws;
  2. no board draws this state at medium, phone or section widths, where the
     card draws the same layer over its map;
  3. the recorded `cleaning` state has no rooms of the clean (its simulated
     vacuum sends none), so `cleaning-rooms` adds them and core's sensor to
     that recording;
  4. while the room clean is paused (or the robot recharges on its dock during it) the grey and the ring stay; on the way to the dock
     and at its work the grey stays and the ring goes; the board draws only the running state;
  5. with the card option `controls: false` the grey and the ring stay, as the drawing has the rooms; over core's picture the card then reads no rooms,
     so nothing dims and nothing is ringed; no board draws it;
  6. from a tap on Clean in Rooms until the robot's rooms come (core's map
     refresh, about 30 s), the card draws the rooms sent the same way, a state
     no board draws;
  7. the board's other regions (its pins and setting rows) belong to
     other stages and are not part of this comparison.
- **States** (`now-controls-states-wide`): what each state of the robot puts
  in these places, a pending button (Pause and To the dock, or End and go to
  the dock, stay enabled), an unfinished clean and the errors (in an
  error Resume stays where a clean is open and Clean: whole home comes back where
  none is, both with a note "Fix the problem first, then tap “Resume”." or "...
  “Clean”.", the settings dimmed and no To the dock; an error the card has no
  name for says "Unknown error. Check it in the Roborock app."; an offline
  vacuum has no buttons and the note "The vacuum is offline. Check that it is on and has Wi-Fi. What you see may be out of date."), the notices, which stand in the warnings first in
  List (rule 7 of [FRONTEND.md](../../../FRONTEND.md)), and the card option
  `controls: false`, which hides every control. No control asks a question
  first: each button names what it does; only the reset of a part's counter
  and Delete of a schedule ask, as they cannot be undone (`settings-parts-states-wide`, `schedule-states-wide`). No board draws these states, which
  the card shows by the same rules: an error on the way to the dock (To the
  dock, enabled, and neither Clean nor Resume, as core's start would send the
  robot to the dock), idle away from the dock with a clean open (Resume and End
  and go to the dock), "Docked · clean unfinished" (the robot full or not
  reporting that it charges) and an unknown error of the dock ("Unknown dock
  error. Check it in the Roborock app."). An error is worded by the card
  ("Vacuum: Main brush jammed"; in Polish without "Robot: "), a state by Home Assistant.

- In total (cleans, area and time of all cleans): no longer on Now; it stands
  in History's List under the switch, above the list of cleans, and stays in
  view while the list scrolls under it, at every width (every `history-*`
  board of the cleans, the list screen of `history-phone`). It counts cleans,
  so Patrols has Recorded patrols instead (below), and Statistics does not repeat it: figures of the robot
  and our own side by side would ask to be added up.
- **The switch of History** (every `history-*` board; release 0.20.0): Cleans,
  Patrols, Statistics, the block of "What to clean", at the top of the first
  column and always in the same place: 340 px wide in three columns, 280 px in
  the medium layout, the whole width on a phone. Patrols is there only when
  the history holds a patrol, Statistics only on a robot with a history;
  with one part left there is no switch. It stays while what is under it
  scrolls, but on a phone, where it scrolls with the page, and it is not on an
  opened clean or patrol there. A clean opened from Now shows Cleans.
  The boards of the cleans draw all three parts; a demo state without a patrol has two.
- **Patrols** (`history-patrols-wide`, `history-patrols-phone`): the rows of
  the cleans, with the kind of the patrol in place of the area and the time,
  and "7 min, App" under it. The result is the same icon and word as of a clean.
  Over the list "Recorded patrols, since 26 November" gives their number
  and total time from what the card recorded; it is not called In total, as the vacuum counts them for itself.
  An opened patrol has its map where a clean has it: the drawn map, with the rooms and their names,
  a thin route, the dock and the robot, without pins, a mopped band or a mark of the patrol's place,
  and right under it a 12 px line, "The recorded route of a patrol may be incomplete." Without a kept
  map (`history-patrols-wide-no-map`, the fifth screen of the phone) "No map of this patrol is kept."
  stands there with the info icon, never the map of today. No board draws the map being fetched or
  saving switched off, which are as of a clean, as are the lines with a button (`history-map-not-loaded-*`), here "this patrol".
  Where the map has photos, "Show photos (2)" stands under that line, the only thing that asks the vacuum
  for them. After the tap a row of thumbnails takes its place (`history-patrols-wide-photos`, the third
  screen of the phone): those of the viewer's strip, 88 px wide at most, 4:3, 8 px between them, four
  across on a phone and then a new line, with "The photos are not saved in Home Assistant." in 12 px under
  them. More rows than one scroll within the height of one, but on a phone and in a card. A tap opens the viewer of the card, without star and delete. When the vacuum has them no more, the info icon
  and "The vacuum no longer has the photos of this patrol." stand in place of the button (the fourth screen).
  On wide the map gives up the height for the photos from the start, so that it stays where it is at the tap. No board draws the wait, "Getting the photos from the vacuum…"
  with the ring in place of the button, nor a refusal, which is the line of a pin's photo beside the button (on a phone under it), nor what stands in the same place when photos are gone, did not come or did not load ("The vacuum no longer has some of the photos of this patrol.", "The vacuum did not send the photos, try again", "A photo could not be loaded, try again"), nor the viewer. Its facts are rows only
  (Time, Started from and Type; Finish reason and Error only as for a clean, below), as a patrol cleans nothing.
- **The facts of a clean**: the rows Finish reason and Error are there only when the clean was
  interrupted or had an error. Beside "Completed" they say nothing new, so no board draws them.
- **The settings in the timeline** (`history-timeline-settings-wide`, and every board with a timeline; the same block on
  Now and in History): the first step says the settings of the clean, all of them. A room says nothing more
  while it is cleaned with the same ones, else only what differs from what was said last; passes only when they are not one
  or go back to one. A change by hand that the vacuum tells is a step of its own at its time, also in the middle of a room; one that
  it does not tell shows at the next room. A room without its settings says "Settings not known". On Now the room in progress keeps its full description.
- **Statistics** (`history-statistics-wide`, `-medium`, `-phone`): in three
  equal columns Cleans over time; Rooms and Most frequent obstacles; Errors and
  When to replace parts. The medium layout has two, the third under the first;
  a phone has one, in this order. There are two spans of time: the period
  chosen on the bars, and the last 30 days, which the heads of Rooms, Most
  frequent obstacles and Errors name.
- **The bars** are the one new block: eight places without scrolling, the
  height is the area, the highest one 88 px. Each is a button, with its label
  108 px high and at 320 px 28.5 px wide, 4 px apart. The chosen one is the
  primary ink (`#03a9f4`) on the tint, the others 75% of that ink over the section
  (`#0c88c1`, 3.8:1; at least 3:1 in both themes); the period that goes on is hatched, chosen or not. Months are
  named by their short names, weeks by their first day: always under the chosen bar, then not under the
  two beside it, and else under every second one counted from the last ("7 Dec"). A bar has its period and its area as its
  accessible name. The bars stand above the heading, the tiles and the rows of
  the chosen period, so that they never move under the finger.
- **States of the statistics** (`history-statistics-states-wide`): another week,
  months, a week without a clean (0 and a thin line, no rows), the first week of
  the data ("Data since", and nothing before it), the very first week, figures
  known in part ("at least 9", also in a tile, and a dash where nothing is
  known, never 0), nothing yet, no patrols, no errors, the four terms of a part,
  and of the rooms: never cleaned, without data, after a split, the zones, the
  line about cleans that named no rooms, and more than one map.
- **What the vacuum says on Now** (`now-notes-states-wide`): plain 12 px lines in
  the secondary colour and one row, never a warning, as none of it is a fault.
  When the vacuum may end a paused clean stands in "This clean" under its
  figures; the hours of do not disturb stand in the line under Resume; that the
  dock or the map differs stands above the sections, after the warnings (on a
  phone above the map); that charging waits for off-peak hours is the first row
  of the Dock. The boards `now-paused-phone` and `now-unfinished-phone` show
  the same places without them.

[boards.json](boards.json) names them per board (`later`).

## The boards

The demo state is a scenario of the card demo (`card/demo/fake-hass.ts`), shown
in English. Wide boards are compared with the panel view at 1440×900, medium
boards with the panel view at 900×1000, phone boards with the card view 390 px
wide at its full height. The board of a low window, `now-docked-cramped-medium`,
is the card area of a window 700 px high at 1280 px (644 px under Home Assistant's
56 px header): the map at its 16 rem and the last clean too short for its steps,
so Details scrolls as a whole. Where a block of Details scrolls on its own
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
| [now-cleaning-wide](now-cleaning-wide.html) | Now, cleaning | 1440×900 | `cleaning`, panel | now |
| [now-cleaning-medium](now-cleaning-medium.html) | Now, medium layout | 900×1000 | `cleaning`, panel | now |
| [now-cleaning-phone](now-cleaning-phone.html) | Now on a phone | 390 wide | `cleaning`, card | now |
| [now-cleaning-section-narrow](now-cleaning-section-narrow.html) | Now in a narrow section of a dashboard | 1440 wide page, card 500 wide | `cleaning`, card, 500 px wide in a 900 px window | now |
| [now-cleaning-section-wide](now-cleaning-section-wide.html) | Now in a wide section of a dashboard, medium arrangement | 1440×1535, card 1200 wide | `cleaning`, card, 1200 px wide in a 900 px window; the card view in a wide section uses the medium arrangement | now |
| [now-paused-phone](now-paused-phone.html) | Now paused, phone | 390 wide | `paused`, card | now |
| [now-no-map-medium](now-no-map-medium.html) | Now without a map, medium layout | 900×1000 | `no-map`, panel | now |
| [now-no-map-phone](now-no-map-phone.html) | Now without a map, phone | 390 wide | `no-map`, card | now |
| [now-docked-wide](now-docked-wide.html) | Now, docked | 1440×900 | `schedules`, panel | now |
| [now-docked-medium](now-docked-medium.html) | Now docked, medium layout | 900×1000 | `schedules`, panel | now |
| [now-docked-cramped-medium](now-docked-cramped-medium.html) | Now docked, medium layout in a low window | 1280×644 | `schedules`, panel (a window 700 px high) | now |
| [now-docked-phone](now-docked-phone.html) | Now docked, phone | 390 wide | `schedules`, card | now |
| [now-docked-zones-wide](now-docked-zones-wide.html) | Now docked, zones | 1440×900 | `schedules`, panel: Zones, Add zone twice | now |
| [now-docked-zones-phone](now-docked-zones-phone.html) | Now docked, zones, phone | 390 wide | `schedules`, card: Zones, Edit zones, Add zone twice, Done | now |
| [now-cleaning-rooms-wide](now-cleaning-rooms-wide.html) | Now, cleaning, the rooms of the clean | 1440×900 | `cleaning-rooms`, panel | now |
| [now-dock-work-wide](now-dock-work-wide.html) | Now, the dock works during a clean | 1440×900 | `dock-work`, panel (the recorded `cleaning` clean with core's vacuum Docked and the live state `washing_the_mop`, no room named) | now |
| [now-settings-sheet-phone](now-settings-sheet-phone.html) | Settings sheet on a phone | 1800 wide (four screens of 390×844) | none for the guard (a board of four screens); compared by hand, card 390 wide, the Settings line opened: with `settings` (screens 1 and 4), `settings-fails` (the notice of the second screen: a choice in the sheet that the demo refuses) and a choice in `settings` (the pending state of the third). No board draws the sheet with the mode not read (`settings-unknown`): its groups without options show a dash, dimmed, as the rows of board 7 of `now-settings-wide` do | now |
| [now-settings-wide](now-settings-wide.html) | Now, the settings choice, wide and medium | 1440 wide | none for the guard (a board of many states); compared by hand with `settings` (made: a vacuum like the Saros, Vac & Mop), panel, its rows opened one by one; the other states by choices there and `settings-unknown`, `settings-readonly`, `settings-fails` (during a clean); the running rows `settings-cleaning` (the recorded clean, whose simulated vacuum has its own settings) | now |
| [now-room-settings-wide](now-room-settings-wide.html) | Now, the settings of the rooms | 1440 wide | none for the guard (a made board of states); compared by hand with `room-settings` and, for "Not read", `room-settings-unread`, panel: Rooms or Zones, the row opened, a room opened, Clean pressed for a vacuum that is not free | now |
| [now-room-settings-phone](now-room-settings-phone.html) | Now, the settings of the rooms on a phone | 1800 wide (four screens of 390×844) | none for the guard (a made board of states); compared by hand with `room-settings`, 390 wide, the Settings line opened | now |
| [now-zones-fullscreen-phone](now-zones-fullscreen-phone.html) | Zones, full screen on a phone | 390×844 | `long-clean`, card: Zones, Edit zones, Add zone twice | now |
| [now-controls-states-wide](now-controls-states-wide.html) | Now, the states of the controls | 1440 wide | none for the guard; compared by hand with the demo states `unfinished`, `error-open`, `error`, `error-unknown`, `offline` and `dock-work` | later |
| [now-unfinished-phone](now-unfinished-phone.html) | Now, an unfinished clean and an error, phone | 860 wide (two screens of 390) | `unfinished` and `error-open`, card (a board of two screens: docked and recharging with a clean open, and an error with a clean open) | now |
| [now-rooms-states-wide](now-rooms-states-wide.html) | Now, choosing rooms | 1440 wide | none | now |
| [now-clean-actions-wide](now-clean-actions-wide.html) | Now, actions during a clean | 1440 wide | none for the guard (a made board of states) | now |
| [now-order-wide](now-order-wide.html) | Now, cleaning order | 1440 wide | none for the guard (a made board of states) | now |
| [now-order-phone](now-order-phone.html) | Cleaning order on a phone | 1266 wide (six screens of 390×844) | none for the guard (a made board of states) | now |
| [now-add-area-wide](now-add-area-wide.html) | Now, adding an area | 1440 wide | none for the guard (a made board of states); compared by hand with `new-grid`, panel: Add an area (the first two states); "The clean ends while drawing" with `cleaning`, panel: Add an area, then "Next update" (there the vacuum's own warning stands above this one); no demo state has an added area being cleaned, compared by hand on a made live state | now |
| [now-add-area-phone](now-add-area-phone.html) | Adding an area on a phone | 852 wide (four screens of 390×844) | none for the guard (a made board of states); compared by hand with `new-grid`, card: Add an area (the first two states); "The clean ends while drawing" with `cleaning`, card: Add an area, then "Next update" (there the vacuum's own warning stands above this one); no demo state has an added area being cleaned, compared by hand on a made live state. On a small map the card keeps the hint, Add an area and the zoom at the corners of the picture, as the zones' full screen does, where the board has them at the corners of the free room | now |
| [now-maintenance-states-wide](now-maintenance-states-wide.html) | The row Maintenance on Now | 1440 wide | none for the guard (a made board of states); compare by hand with `idle`, `parts-soon` and `cleaning` | now |
| [now-routines-find-wide](now-routines-find-wide.html) | Now, routines and finding the robot | 1440 wide | none for the guard (a made board of states); compared by hand with `idle` (two routines) and `control-fails` (the notices) | now |
| [now-warnings-states-wide](now-warnings-states-wide.html) | Now, the warnings with advice | 1440 wide | none for the guard (a made board of states); compared by hand with `warnings` | now |
| [now-notes-states-wide](now-notes-states-wide.html) | Now, what the vacuum says | 1440 wide | none for the guard (a made board of states) | now |
| [now-room-suggestion-wide](now-room-suggestion-wide.html) | Now, a suggestion for the rooms | 1440×900 | none for the guard (it opens on a tap); compared by hand with `room-settings`, panel: Suggest settings | now |
| [now-room-suggestion-phone](now-room-suggestion-phone.html) | Now, a suggestion for the rooms on a phone | 1800 wide (four screens of 390×844) | none for the guard (a made board of states); compared by hand with `room-settings`, card: How to clean, Suggest settings | now |
| [now-room-suggestion-states-wide](now-room-suggestion-states-wide.html) | Now, the states of the suggestion for the rooms | 1440 wide | none for the guard (a made board of states); compared by hand with `room-settings` and `room-advice-basic`; the changed settings and saving on made states | now |
| [now-room-reset-wide](now-room-reset-wide.html) | Now, deleting the room settings | 1440 wide | none for the guard (a made board of states); compared by hand with `room-settings`, panel: Room settings, Delete the room settings, and with `room-settings-admins`; only the mode changed on a made answer | now |
| [now-room-reset-phone](now-room-reset-phone.html) | Now, deleting the room settings on a phone | 1800 wide (five screens of 390×844) | none for the guard (a made board of states); compared by hand with `room-settings`, card: How to clean, Room settings, Delete the room settings, and with `room-settings-admins`; only the mode changed on a made answer | now |
| [now-map-layers-wide](now-map-layers-wide.html) | Now, the layers of the map | 1440×900 | `when-cleaned`, panel view, with the menu open; the card has more rows on a map that has more, see `now-map-menu-*` | now |
| [now-map-layers-phone](now-map-layers-phone.html) | Now, the layers of the map on a phone | 1800 wide (four screens of 390×844) | `when-cleaned`, card view, with the menu open; the card has more rows on a map that has more, see `now-map-menu-*` | now |
| [now-map-limits-wide](now-map-limits-wide.html) | Now, the no-go zones and the walls | 1440×900 | `when-cleaned`, panel view, with No-go zones and walls on | now |
| [now-map-limits-cleaned-wide](now-map-limits-cleaned-wide.html) | Now, the zones and the walls with When cleaned | 1440×900 | `when-cleaned`, panel view, with No-go zones and walls and When cleaned on | now |
| [now-map-limits-phone](now-map-limits-phone.html) | Now, the no-go zones and the walls on a phone | 1330 wide (three screens of 390×844) | `when-cleaned`, card view, with No-go zones and walls on: the menu open, closed, and with When cleaned; the whole menu of a drawn map is on `now-map-menu-*` | now |
| [now-map-rest-wide](now-map-rest-wide.html) | The drawn map: the vacuum on its dock | 792 wide (two themes) | none for the guard (`map.html?state=rest`) | redesign |
| [now-map-rest-phone](now-map-rest-phone.html) | The drawn map on a phone: the vacuum on its dock | 390 wide (two themes) | none for the guard (`map.html?state=rest`) | redesign |
| [now-map-choose-wide](now-map-choose-wide.html) | The drawn map: two rooms chosen, with their numbers | 792 wide (two themes) | none for the guard (`map.html?state=choose`) | redesign |
| [now-map-choose-phone](now-map-choose-phone.html) | The drawn map on a phone: two rooms chosen, with their numbers | 390 wide (two themes) | none for the guard (`map.html?state=choose`) | redesign |
| [now-map-clean-wide](now-map-clean-wide.html) | The drawn map: a clean of two rooms, the second half done | 792 wide (two themes) | none for the guard (`map.html?state=clean`) | redesign |
| [now-map-clean-phone](now-map-clean-phone.html) | The drawn map on a phone: a clean of two rooms, the second half done | 390 wide (two themes) | none for the guard (`map.html?state=clean`) | redesign |
| [now-map-zones-wide](now-map-zones-wide.html) | The drawn map: a clean of two zones | 792 wide (two themes) | none for the guard (`map.html?state=zones`) | redesign |
| [now-map-zones-phone](now-map-zones-phone.html) | The drawn map on a phone: a clean of two zones | 390 wide (two themes) | none for the guard (`map.html?state=zones`) | redesign |
| [now-map-target-wide](now-map-target-wide.html) | The drawn map: on the way to a place | 792 wide (two themes) | none for the guard (`map.html?state=target`) | redesign |
| [now-map-target-phone](now-map-target-phone.html) | The drawn map on a phone: on the way to a place | 390 wide (two themes) | none for the guard (`map.html?state=target`) | redesign |
| [now-map-limits-drawn-wide](now-map-limits-drawn-wide.html) | The drawn map: the zones and the walls | 792 wide (two themes) | none for the guard (`map.html?state=limits`) | redesign |
| [now-map-limits-drawn-phone](now-map-limits-drawn-phone.html) | The drawn map on a phone: the zones and the walls | 390 wide (two themes) | none for the guard (`map.html?state=limits`) | redesign |
| [now-map-no-rooms-wide](now-map-no-rooms-wide.html) | The drawn map: a map without rooms yet | 792 wide (two themes) | none for the guard (`map.html?state=no-rooms`) | redesign |
| [now-map-no-rooms-phone](now-map-no-rooms-phone.html) | The drawn map on a phone: a map without rooms yet | 390 wide (two themes) | none for the guard (`map.html?state=no-rooms`) | redesign |
| [now-map-aged-wide](now-map-aged-wide.html) | The drawn map: When cleaned | 792 wide (two themes) | none for the guard (`map.html?state=aged`) | redesign |
| [now-map-aged-phone](now-map-aged-phone.html) | The drawn map on a phone: When cleaned | 390 wide (two themes) | none for the guard (`map.html?state=aged`) | redesign |
| [now-map-dirty-wide](now-map-dirty-wide.html) | The drawn map: a clean that found two dirty places | 792 wide (two themes) | none for the guard (`map.html?state=dirty`) | redesign |
| [now-map-dirty-phone](now-map-dirty-phone.html) | The drawn map on a phone: a clean that found two dirty places | 390 wide (two themes) | none for the guard (`map.html?state=dirty`) | redesign |
| [now-map-menu-wide](now-map-menu-wide.html) | The drawn map: the menu of its layers | 792 wide (two themes) | none for the guard (`map.html?state=menu`) | redesign |
| [now-map-menu-phone](now-map-menu-phone.html) | The drawn map on a phone: the menu of its layers | 390 wide (two themes) | none for the guard (`map.html?state=menu`) | redesign |
| [now-map-vivid-wide](now-map-vivid-wide.html) | The drawn map: the vivid colours of the rooms | 792 wide (two themes) | none for the guard (`map.html?state=rest&colors=vivid`, the card with `room_colors: vivid`) | redesign |
| [now-map-vivid-phone](now-map-vivid-phone.html) | The drawn map on a phone: the vivid colours of the rooms | 390 wide (two themes) | none for the guard (`map.html?state=rest&colors=vivid`, the card with `room_colors: vivid`) | redesign |
| [history-map-wide](history-map-wide.html) | The drawn map of a past clean | 792 wide (two themes) | none for the guard (`map.html?state=history`) | redesign |
| [history-map-phone](history-map-phone.html) | The drawn map of a past clean on a phone | 390 wide (two themes) | none for the guard (`map.html?state=history`) | redesign |
| [history-map-not-loaded-wide](history-map-not-loaded-wide.html) | The map of a past clean that is not shown: the line and its button | 792 wide (two themes) | none for the guard (the third state is the demo's `past-map-pending`) | redesign |
| [history-map-not-loaded-phone](history-map-not-loaded-phone.html) | The same on a phone | 390 wide (two themes) | none for the guard (the third state is the demo's `past-map-pending`) | redesign |
| [now-when-cleaned-wide](now-when-cleaned-wide.html) | Now, when each room was cleaned | 1440×900 | `when-cleaned`, panel view, with When cleaned on | now |
| [now-when-cleaned-phone](now-when-cleaned-phone.html) | Now, when each room was cleaned, on a phone | 1330 wide (three screens of 390×844) | `when-cleaned`, card view, with When cleaned on | now |
| [now-patrol-states-wide](now-patrol-states-wide.html) | Now, on patrol, driven by hand and on the way to the dock | 1440 wide | `patrol`, card view, 1400 px wide | redesign |
| [now-patrol-phone](now-patrol-phone.html) | Now, a patrol, driving by hand and mopping only, on a phone | 1330 wide (three screens of 390×844) | `patrol`, `by-hand` and `settings-mop`, card view | redesign |
| [schedule-wide](schedule-wide.html) | Schedule | 1440×900 | `schedules`, panel view, Schedule, the second row | redesign |
| [schedule-medium](schedule-medium.html) | Schedule, medium layout | 900×1000 | `schedules`, panel view, Schedule, the second row | redesign |
| [schedule-phone](schedule-phone.html) | Schedule on a phone | 860 wide (two screens of 390) | `schedules`, card view, Schedule: the list, then the second row opened | redesign |
| [schedule-states-wide](schedule-states-wide.html) | Schedule, the states | 1440 wide | none for the guard (a made board of states); compared by hand with `schedules` and, for the notices of a Save, `schedules-silent` and `schedules-elsewhere` (rooms chosen) | redesign |
| [schedule-form-states-wide](schedule-form-states-wide.html) | Schedule, the states of the form | 1440 wide | none for the guard (a made board of states); compared by hand with `schedules` | redesign |
| [history-wide](history-wide.html) | History | 1440×900 | `past-map`, panel, History tab | now |
| [history-wide-cramped](history-wide-cramped.html) | History, three columns in a low window | 1440×644 | `past-map`, panel, History tab (a window 700 px high) | now |
| [history-wide-no-map](history-wide-no-map.html) | History, a clean without a map | 1440×900 | `no-map`, panel, History tab | now |
| [history-wide-no-timeline](history-wide-no-timeline.html) | History, a robot without past timelines | 1440×900 | `idle` (a made state: the recordings have no such clean), panel, History tab: the sixth row opened, a clean whose timeline the robot does not support | now |
| [history-medium](history-medium.html) | History, medium layout | 900×1000 | `past-map`, panel, History tab | now |
| [history-phone](history-phone.html) | History on a phone | 860 wide (two screens of 390) | `past-map`, card, History tab: the list, then the fourth row opened | now |
| [history-timeline-settings-wide](history-timeline-settings-wide.html) | The settings in the timeline | 1440 wide | none for the guard (a made board of states) | now |
| [history-statistics-wide](history-statistics-wide.html) | History, the statistics | 1440×900 | `statistics`, panel, History tab, Statistics chosen | now |
| [history-statistics-medium](history-statistics-medium.html) | History, the statistics, medium layout | 900×1000 | `statistics`, panel, History tab, Statistics chosen | now |
| [history-statistics-phone](history-statistics-phone.html) | History, the statistics on a phone | 390 wide | `statistics`, card, History tab, Statistics chosen | now |
| [history-statistics-states-wide](history-statistics-states-wide.html) | History, the states of the statistics | 1440 wide | none for the guard (a made board of states); compared by hand with `statistics` (another week, months, a figure known in part), `patrols` (the first week) and `empty-history` (nothing yet) | now |
| [history-patrols-wide](history-patrols-wide.html) | History, the patrols | 1440×900 | `patrols`, panel, History tab, Patrols chosen | now |
| [history-patrols-wide-photos](history-patrols-wide-photos.html) | History, the photos of a patrol | 1440×900 | `patrols`, panel, History tab, Patrols chosen, Show photos tapped | now |
| [history-patrols-wide-no-map](history-patrols-wide-no-map.html) | History, a patrol without a map | 1440×900 | none for the guard (no demo state); compared by hand | now |
| [history-patrols-phone](history-patrols-phone.html) | History, the patrols on a phone | 1330 wide (five screens of 390 in two rows) | `patrols`, card, History tab, Patrols chosen: the list, then the first row opened, its photos, and the second row whose photos are gone; the last by hand | now |
| [photos-wide](photos-wide.html) | Photos, grid | 1440×900 | `photos`, panel, Photos tab | now |
| [photos-medium](photos-medium.html) | Photos, medium layout | 900×1000 | `photos`, panel, Photos tab | now |
| [photos-phone](photos-phone.html) | Photos on a phone | 860 wide (two screens of 390) | `photos`, card, Photos tab: the grid, then the second photo opened | now |
| [photo-viewer-wide](photo-viewer-wide.html) | Obstacle photo | 1440×900 | `photos`, panel, Photos tab, the first photo opened | now |
| [photo-viewer-pin-phone](photo-viewer-pin-phone.html) | Obstacle photos of a pin on a phone | 390 wide | `obstacles`, card, the grouped pin opened, then Next | now |
| [photo-viewer-no-delete-wide](photo-viewer-no-delete-wide.html) | Obstacle photo, delete for administrators only | 1440×900 | `photos-admins`, panel, Photos tab, the first photo opened | now |
| [photo-viewer-no-delete-phone](photo-viewer-no-delete-phone.html) | Obstacle photo on a phone, delete for administrators only | 390 wide | `photos-admins`, card, Photos tab, the second photo opened | now |
| [photos-wide-states](photos-wide-states.html) | Photos, the states of the viewer and of the tab | 1440 wide | none | now |
| [settings-phone](settings-phone.html) | Settings on a phone | 390 wide | `device-settings`, card, Settings tab | now |
| [settings-medium](settings-medium.html) | Settings, medium layout | 900×1000 | `device-settings`, panel, Settings tab | now |
| [settings-wide](settings-wide.html) | Settings | 1440×900 | `device-settings`, panel, Settings tab, "When to empty" opened | now |
| [settings-carpets-wide](settings-carpets-wide.html) | Settings, carpets | 1440×900 | `device-settings`, panel, Settings tab, Carpets, "On carpets" opened | now |
| [settings-carpets-phone](settings-carpets-phone.html) | Settings, carpets on a phone | 390 wide | `device-settings`, card, Settings tab, Carpets | now |
| [settings-floors-wide](settings-floors-wide.html) | Settings, floors | 1440×900 | `device-settings`, panel, Settings tab, Floors | now |
| [settings-floors-medium](settings-floors-medium.html) | Settings, floors, medium layout | 900×1000 | `device-settings`, panel, Settings tab, Floors | now |
| [settings-floors-phone](settings-floors-phone.html) | Settings, floors on a phone | 390 wide | `device-settings`, card, Settings tab, Floors | now |
| [settings-vacuum-wide](settings-vacuum-wide.html) | Settings, vacuum | 1440×900 | `device-settings`, panel, Settings tab, Vacuum | now |
| [settings-vacuum-medium](settings-vacuum-medium.html) | Settings, vacuum, medium layout | 900×1000 | `device-settings`, panel, Settings tab, Vacuum | now |
| [settings-vacuum-phone](settings-vacuum-phone.html) | Settings, vacuum on a phone | 390 wide | `device-settings`, card, Settings tab, Vacuum | now |
| [settings-vacuum-states-wide](settings-vacuum-states-wide.html) | Settings, the states of the vacuum | 1440 wide | none for the guard (a made board of states); compare by hand, Vacuum opened, with `settings-dnd-off` (the hours opened, their ends typed), `settings-unread`, `settings-admins`, and `device-settings` for the rest | now |
| [settings-camera-wide](settings-camera-wide.html) | Settings, camera | 1440×900 | `device-settings`, panel, Settings tab, Camera | now |
| [settings-camera-phone](settings-camera-phone.html) | Settings, camera on a phone | 390 wide | `device-settings`, card, Settings tab, Camera | now |
| [settings-camera-states-wide](settings-camera-states-wide.html) | Settings, the states of the camera | 1440 wide | none for the guard (a made board of states); compare by hand, Camera opened, with `settings-no-recognition`, `settings-camera-no-consent`, `settings-camera-no-photos`, `settings-clean`, `settings-camera-busy` and `settings-admins` | now |
| [settings-maintenance-wide](settings-maintenance-wide.html) | Settings, maintenance | 1440×900 | `device-settings`, panel, Settings tab, Maintenance | now |
| [settings-maintenance-medium](settings-maintenance-medium.html) | Settings, maintenance on a medium card | 900×1000 | `device-settings`, panel, Settings tab, Maintenance | now |
| [settings-maintenance-phone](settings-maintenance-phone.html) | Settings, maintenance on a phone | 390 wide | `device-settings`, card, Settings tab, Maintenance | now |
| [settings-maintenance-states-wide](settings-maintenance-states-wide.html) | Settings, the states of maintenance | 1440 wide | none for the guard (a made board of states); compare by hand with `settings-none`, and at 320 px with `device-settings` | now |
| [settings-parts-states-wide](settings-parts-states-wide.html) | Settings, the parts in Maintenance: resetting a counter | 1440 wide | none for the guard (a made board of states); compared by hand with `parts-soon` (its rows opened, a reset sent) and `parts-fails` (the notice) | now |
| [settings-parts-phone](settings-parts-phone.html) | Settings, the hints on the parts on a phone | 1330 wide (three screens of 390×844) | none for the guard (a made board of states); compared by hand with `parts-soon`, card view (a row opened; the third screen with `controls: false`) | now |
| [settings-groups-states-wide](settings-groups-states-wide.html) | Settings, the states of carpets and floors | 1440 wide | none for the guard (a made board of states); compare by hand with `settings-clean`, `settings-no-recognition`, `settings-sending` and `settings-unread`, and with `device-settings` for the rest | now |
| [settings-states-wide](settings-states-wide.html) | Settings, the states | 1440 wide | none for the guard (a made board of states); compare "The tray is being cleaned" by hand with `dock-task` | now |
| [tabs-phone](tabs-phone.html) | The tab bar on a phone | 852 wide (bars of 390 and 320) | none for the guard (a made board) | now |
| [system](system.html) | Card system | 1440 wide | none | now |
| [system-light](system-light.html) | Card system, light theme only | 1440 wide | none | now |

## Wet-dry vacuums

What the card shows of a wet-dry vacuum: the tabs Now and History, and Settings where the vacuum has settings and the card its controls.
The first seven boards below were drawn before the tab bar: it stands under their head as on the boards of the suction and water
and of the settings, which win over them in that. The first five are of the first, read-only form of Now, without
buttons, where a row that opens something later only shows its value (no chevron, a neutral icon); the two boards of the
dock controls add the buttons of the section Dock, the dock program and the parts that open. The drawing stands in the place of the map; it is on the
dock or on the floor only while that is known, and grey without either when there is no connection. The names on them are
names of models, the data is invented. While a clean goes on, its Timeline stands at the top of the column of the cleans (on a
phone under This clean): when the vacuum was lifted off the dock, then the cleaning and the pauses in turn. Off the dock in an
open clean the pill says "Paused". A vacuum that sleeps in a pause keeps This clean and the Timeline under "No connection". The last clean lists the same steps before its self-clean and drying.

| Board | Title | Size | States | Stage |
| --- | --- | --- | --- | --- |
| [wet-dry-now-phone](wet-dry-now-phone.html) | Wet-dry vacuum, Now on a phone | 1672 wide (four cards of 390) | docked, cleaning, self-clean, drying | now |
| [wet-dry-now-states-phone](wet-dry-now-states-phone.html) | Wet-dry vacuum, the other states of Now on a phone | 1672 wide (nine cards of 390) | paused off the dock, asleep in a pause, after a break in the data, no connection, an error, no clean recorded, a series without suction and water, an unknown model, a hand vacuum | now |
| [wet-dry-docked-wide](wet-dry-docked-wide.html) | Wet-dry vacuum docked, wide | 1440 wide | docked | now |
| [wet-dry-cleaning-wide](wet-dry-cleaning-wide.html) | Wet-dry vacuum cleaning, wide | 1440 wide | cleaning | now |
| [wet-dry-docked-medium](wet-dry-docked-medium.html) | Wet-dry vacuum docked, medium layout | 900 wide | docked | now |
| [wet-dry-dock-phone](wet-dry-dock-phone.html) | Wet-dry vacuum, the dock and the parts on a phone | 1672 wide (eight cards of 390) | docked, the dock program open, a part open, self-clean, self-clean paused, drying, battery too low for steam, waiting and then no answer | now |
| [wet-dry-dock-wide](wet-dry-dock-wide.html) | Wet-dry vacuum docked, the dock program open, wide | 1440 wide | docked, the dock program open | now |
| [wet-dry-cleaning-settings-phone](wet-dry-cleaning-settings-phone.html) | Wet-dry vacuum, suction and water on a phone | 1672 wide (six cards of 390) | docked in Auto with the suction open, docked in Sponge, docked in Steam, cleaning, off the dock without a clean, paused in a clean | now |
| [wet-dry-now-tabs-wide](wet-dry-now-tabs-wide.html) | Wet-dry vacuum, Now with the tabs, wide | 1440 wide | docked in Auto, the water open | now |
| [wet-dry-settings-phone](wet-dry-settings-phone.html) | Wet-dry vacuum, Settings on a phone | 1672 wide (six cards of 390) | awake on the dock, a model with fixed modes with the hours of the screen open, asleep, not an administrator, one value not known, a change on its way with the one before not confirmed | now |
| [wet-dry-settings-wide](wet-dry-settings-wide.html) | Wet-dry vacuum, Settings, wide | 1440 wide | docked, the cleaning solution open | now |
| [wet-dry-settings-medium](wet-dry-settings-medium.html) | Wet-dry vacuum, Settings, medium layout | 900 wide | docked, the volume open | now |
| [wet-dry-schedule-phone](wet-dry-schedule-phone.html) | Wet-dry vacuum, the schedule of the app on a phone | 1672 wide (six cards of 390) | Now with a schedule for every day and for one day, Settings with it on, off, not known and for one day | now |
| [wet-dry-history-phone](wet-dry-history-phone.html) | Wet-dry vacuum, History on a phone | 1672 wide (five cards of 390) | the list to its end, an opened clean with changed settings and an error, the statistics, the statistics of the first week, nothing recorded | now |
| [wet-dry-history-wide](wet-dry-history-wide.html) | Wet-dry vacuum, History, wide | 1440 wide | the list with the newest clean open | now |
| [wet-dry-history-medium](wet-dry-history-medium.html) | Wet-dry vacuum, History, medium layout | 900 wide | the list with the newest clean open | now |
| [wet-dry-history-statistics-wide](wet-dry-history-statistics-wide.html) | Wet-dry vacuum, Statistics, wide | 1440 wide | the statistics by week | now |

For the section Dock (its buttons, the dock program and the notes under them) and for the parts, the two boards of the
dock controls win over the five others, which still show both read-only. For the section Clean and for the suction and the water in This clean the two boards of suction
and water win: they are rows that open, and under them the notes. No board shows a pause in which another mode was chosen on the handle: the row of the mode stands over them then, as in Clean. In all else the five others hold,
also for the steps of Last clean, which the boards of the suction and water show as one step.
On the boards of the settings a row that waits keeps the old value beside the ring, and a value that is not known can be opened. No demo
state covers these two, nor a user who is not an administrator. No board shows the light with three choices (one model: a row that opens
a list, as the cleaning solution), a card with `controls: false` (no tab Settings, and Now as on the first five boards),
a volume that is not known (a plain row), a model with two sections (the two columns of a robot's settings), the sentences over the rows but that
of the vacuum that sleeps and that for administrators (no connection, not known what the vacuum does: the same line), the notice of a change
that was not sent as another one was on its way (as that of one not confirmed), nor an error over Settings (the section of Now, over the rows).
No demo state covers a mode with fixed suction and water (Steam), a self-clean that is paused, a battery too low to start, or a button that waits and gets no
answer; an open dock program, an open part and an open suction or water are reached from `wet-dry-docked` by a tap.

The boards of the history follow the card where it goes by the History of a robot: a chevron only on a phone, lines between the days, Show older
under the list, the value of the error beside its name, and the head and the tabs over an opened clean on a phone.
The boards of Now and Settings show two tabs, without History. No board shows the words
"ran later" and "not yet", a model without known modes, the statistics on a medium card (the bars at the left, the other two under each other at the right), "No data"
of a week or month, nor a history that cannot be read (its sentence alone), one that was refused (as a robot's, with "Try again")
or one of an integration older than the card (the sentence to restart Home Assistant). No demo state covers "ran later", "not yet" with a self-clean on its way, or
the first week.

For the row "Schedule from the app" of Dock and for the note under "Self-clean when docked" the board of the schedule wins over all the others, which
have no such row and the note of a schedule that is not known. Any vacuum that told a schedule that is on has the row; one without known modes is never asked for it, but may tell it by itself. Two
differences are left: "The dock may start at 14:00." is smaller on the board than on the card, where it has the size of "No self-clean", and the battery is
at 100% there and at 80% in the demo. No board shows a schedule on days of the
week ("Mon–Fri"), "The dock may start tomorrow at 14:00.", the row without the dock program under it (during a drying, or on a card whose
vacuum tells no program), nor a medium or a wide card with it: the same row in the same section. No demo state covers a schedule for one day, one on days of
the week, nor one that is not known on a model with settings.

The guard shows the demo states `wet-dry-*` beside them. Three states have no board: the vacuum came back after a break and did not tell
its state yet (`wet-dry-not-told`: grey, without a pill, with the line of when it was seen), a clean without a self-clean
(`wet-dry-no-self-clean`) and one after which nobody knows (`wet-dry-self-clean-unknown`), both a line under the steps of the last
clean. The card writes a day and its time as that of the robot does, with a comma ("Today, 18:22").

## The photo boards

The photos stand on the same three zones. List is one section, "Show": All and
Favorites (with the star) always, then one filter per kind of obstacle that has
at least one photo (the two kinds of the robot for cables, "Cords/wires" and "Wire", are one filter, "Cables", while a photo keeps its own name and the statistics their two rows), each with its count, under the label "Obstacle type", the
kinds by name (the names the tiles use, but for Cables) and "Other" last, so that a button never
moves as photos come; 40 px rows, on a phone 40 px chips that wrap onto as many
lines as the kinds need (a row that scrolls sideways would be a scrolling box
in the page). No line says that saving is on; where saving is off, or the
Roborock app's photos are off while photos are listed, one 12 px line stands
under the filters. List is 340 px in three columns and 280 to 340 px at the
side, as on Now and History. Where the filters are more than the window is high
(10 rows at 1440×644), List scrolls as the region "Show" and fades.

Stage is the region "Photos": the photos by day in tiles of 4:3 at least 9.5 rem
wide with 8 px between them (four across at 1440, three on the side column),
the day a quiet group label with a divider above every day but the first, as in History. It holds more than it shows and fades
at its bottom edge. On a phone the tiles are square, three across, with the name
only. A tile has its caption on a dark band (white 12 px text on 60% black, 5.7:1
over a white photo) and, if it is a favorite, the favorite yellow on a dark
see-through disc (55% black, 24 px, 6 px from the corner; the yellow keeps 3.4:1
on it over a white photo). The tile of the photo shown has a 3 px primary ring
drawn inside it, because the region scrolls and nothing may stand out of it.

In three columns Details is the photo shown, on the card's own surface with no
section (rule 3 of [FRONTEND.md](../../../FRONTEND.md)): the picture, the button
"Open full view" in its corner, the heading, the line "Today, 19:22, accuracy
88%" and the pills. On the side column there is no Details: Stage takes the
whole right column and a tap opens the viewer. The viewer over the card is the
one that a pin of the map opens too. Star and delete are pills with the action's
words and their icons ("Add to favorites", "Remove from favorites", "Delete") at
every width; Close, Back, Previous, Next and "Open full view" are round icon
buttons, Previous and Next dimmed (`aria-disabled`, still focusable) at the
ends. The viewer's header, and the strip where a photo has no picture, draw
the kind's glyph as the map's pins do: white on a disc in the kind's colour
(those colours keep 3:1 with white; the kind's colour on a neutral disc did
not in the dark theme, 1.7:1 to 2.6:1). A photo that is not saved has no pills and says "This photo is not saved";
where saving is off a saved photo keeps both. For a user who may not delete photos
Delete is dimmed (`aria-disabled`, still focusable) and the row of the pills says
"Only a Home Assistant administrator can delete photos." with the info icon, on a phone on a line
of its own (`photo-viewer-no-delete-wide`, `photo-viewer-no-delete-phone`); "Remove
from favorites" is dimmed too, with the same one sentence, where only its star keeps
the photo, which no board draws. The strip shows at most seven
photos of the shown filter around the shown one (four on a phone), without a
label or a hint for keys. The full screen of the viewer follows the window (up
to 600 px wide or 500 px high), not the card. `photos-wide-states` draws every
state of the viewer and of the tab (the questions of Delete and of "Remove from
favorites" alike, as both may lose the photo: the text at 14px, the first pill in
the ink of an error with an outline and a 16px icon), and the overlay in a low window, where the
dialog is the one box that scrolls and fades.

The favorite yellow (`#fdd835`) is not a theme color, a named exception of rule
4 like the map's marks; on a light surface, as text or an icon, it takes
`--rr-favorite-ink` (the yellow 40% mixed with the text color: 4.9:1 on a light
section, 4.7:1 on the favorite tint; 55%, as the warning ink, would be only 3.3:1).

## Comparing the card with the boards

`scripts/wsl_mockup_guard.sh` puts each board beside the demo in its state, in
the light and the dark theme, as PNG files outside the repository; a board
without a demo state is rendered alone. It does not fail on a difference:
whoever runs it looks at the pictures. How to run it is in
[CONTRIBUTING.md](../../../CONTRIBUTING.md#mockups); when to run it is rule 10 of
[FRONTEND.md](../../../FRONTEND.md).
