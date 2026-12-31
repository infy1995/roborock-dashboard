# Card look and behaviour

The contract of the dashboard card in `card/`: how it is laid out, how it looks,
how it words things, what it shows in each state and how it is used. Read it
before changing the card or what it shows, and keep it: a pull request that
changes one of these points updates this file, and a new lasting rule of the
card goes here. How the card is built is in
[ARCHITECTURE.md](ARCHITECTURE.md#dashboard-card); what users see is in
[docs/card.md](docs/card.md).

The numbered rules are kept by every change; the other points say what the card
does today.

## Layout

1. **One width.** The header, the tabs and every panel live inside one content
   width, at most 100rem, centred. A panel never sets its own page width; it
   lays itself out by the width it gets. The header holds the name, the state
   and, at its right end, Find the vacuum and the battery. On a phone the state always has
   the row under the name to itself, in one line, and these two stand beside the name, so that the header is as high in every
   state; on a wider card they take a line of their own where a long state leaves no room.
2. **Scrolling.** A column has one scrolling area, never two scrollbars stacked.
   Where a column has room, opening more of one section does not move the
   others.

- Columns follow the width of the card (the forms `narrow`, `split`, `medium`,
  `wide`) and, for three columns, its width again (`full`: from 1300px of
  content, in the wide form). The stylesheet places one tree (rule 8), so
  nothing loses its state when the width changes.
- "Now", Schedule, History, Photos and Settings stand on three zones (`PanelLayout` of
  `card/src/ui/panel-layout.tsx`). In Schedule (second after "Now", only while the vacuum
  keeps schedules that the card can show; the open tab stays, with a notice) List holds the section of
  the cleans, Stage the map with the rooms of the shown one, and Details When and What,
  which stand side by side on a `medium` card where each has 260px. From `medium` the next clean is shown by itself, else
  the first; on a phone a clean opens in place of the list, its map last and only with rooms of the
  current map, in the form inside What and only for Rooms. Without a clean to show the section stands alone, across the panel. The line about
  the clock of the vacuum stands once, above the zones. In Photos List holds the section "Show" with
  the filters (on a phone above the photos), Stage the photos by day in tiles
  (the refusals that no viewer shows above them), and Details, in three columns
  only, the photo shown beside them (`MediaViewer` inline); on the side column
  Stage takes the whole right column and Details is empty and has no room (its
  wrapper stays, one tree). While the photos load, failed or cannot be read, the
  notice stands alone across the panel, without zones; with none saved the
  filters stay and Stage says why. In History
  List holds the totals of all cleans and below them the list of cleans, which
  scrolls under them (on a phone, with a clean open, the way back instead of
  both). The switch Cleans, Patrols, Statistics (`HistoryViews`, a
  `RadioTabs`) stands first in List, above the totals, in the same place and as wide at every width, and stays
  while what is under it scrolls (on a phone it scrolls with the page). Patrols is there where the
  history holds one, Statistics with an integration that has them; with one part there is no
  switch. "In total" stands above Cleans only; above Patrols stands "Recorded patrols, since 26 November"
  in the same tiles (number and total time of what the integration kept, which is not the vacuum's own count). Statistics (the class `zones-statistics`) has columns of
  one width, three on a wide card and two on a medium one: "Cleans over time" in the first,
  "Rooms" and "Most frequent obstacles" in the second, "Errors" and "When to replace parts" in the
  third. On a medium card the sections of the third stand in the first, under "Cleans over time", and
  scroll with it. A section without its figures is left out, and what is not known is never shown as
  none.
  The chosen week or month stays while another part or a failure stands in its place, until
  History is left; a focus whose bar or section goes moves to the chosen bar, else to the notice.
  Choosing another part closes the opened record,
  a record opened from "Now" shows Cleans, and each part has its own newest record beside
  the list and starts at its top (its place is not kept). Stage holds the map of the shown clean, or a line at its top (no map, or
  the notice of a record that loads or failed), and Details its heading, its
  facts and its timeline, in this order; while no clean is shown and none is listed (the history loads,
  failed or is empty) and there is no switch, the totals and the notice of the list stand alone
  across the panel, without zones, and a clean opened meanwhile keeps its
  zones. In Settings
  (the last tab, there once the live data is) one group is shown at a time: Dock, Carpets, Floors, Vacuum, Camera or, always and last, Maintenance.
  With another one beside Maintenance the list of groups (`GroupList`) stands before the zones, one element
  that CSS alone places: 240px at the left on a `wide` card, 40px buttons above the sections on
  others, which take a second row where one does not hold them, and never scroll sideways. The card remembers the group by vacuum, and only the shown group is read. A zone is a column of sections. Of the dock: Mop washing,
  then Emptying the bin and Mop drying; of the carpets Carpets, then Vacuuming carpets; of the floors Driving and mops,
  then Thorough cleaning and Avoiding obstacles; of the vacuum itself Sound and voice, Buttons and lights and
  Battery, then Quiet hours, whose rows grow and go with do not disturb and so stand last; of the camera Obstacle
  recognition, then Photos; of Maintenance the parts, then Cleaning the dock. The columns are equal, two on a `medium` and a `wide` card, without the map's proportions; a section
  without rows is not drawn, and a column that is empty lets the next one move to the
  left. The notices stand above the zones, over the list of groups and all columns. In "Now" List holds what is to be read
  (the warnings first, then Clean and the routines under it, then "This clean" while cleaning, the Dock, and "Before
  that" below the three columns); Stage the map, or
  the line that there is none; Details the timeline of the running
  clean, or "Next clean" and the last clean, and "Before that" in three columns. Their forms:
  - one column (`narrow`, `split`): no box of its own, the blocks in the order
    the boards give each state. Cleaning: the warnings, the map, the buttons, "This clean", the line How to clean, the
    timeline, the Dock, "Before that". Docked: the warnings, the map, Clean and the
    routines, "Next clean", the last clean, the Dock, "Before that";
  - the side column (`medium`, and `wide` below 1300px): List on the left
    (30% of the width, 280 to 340px), the map above Details on the right;
  - three columns (`wide` and `full`): List and Details 340px, the map in
    the middle, 20px between them. History follows its board there
    (`history-wide`): the map, then the heading and the facts under it in the
    middle column (12px between them), the timeline alone in the third; Details
    has no box of its own then, the stylesheet places its blocks, and the DOM
    keeps their order for Tab. Where a lower window would leave the map less
    than 16rem with its legend, with them (`cramped`, measured by History's `arrange`), the
    heading and the facts move into the third column above the timeline, which
    scrolls as a whole, and come back only when the window has grown by about
    150px more than where they moved (the bound is one way, decided by measured
    heights, so it never flips at the edge); opening another clean measures
    again. A clean without a past timeline takes
    two columns, the clean in all of the right part. On a phone History's
    order is the way back, the heading, the map, the facts, the timeline.
- In a panel view that fills the window the page does not scroll; the zones
  do, in a window at least 650px high (`TALL` of `card/src/ui/form.ts`). In a
  lower one the view is not fixed: the card grows with its content and the page
  scrolls, as a card does (for example at 150% display scaling on a 1080p
  screen). A box that scrolls on its own is a named region the keyboard reaches
  (`useScrollRegions` of `card/src/ui/region.ts` names exactly the boxes the
  stylesheet lets scroll, and never a wrapper without a box of its own,
  `display: contents`, whatever its overflow).
- What scrolls in that view today: in "Now" List (the region "Now"), with the
  warnings fixed at its top and never over the focus; Stage never, the map fills
  it and stays in view; in Details the list of steps of its block (the region
  "Timeline", or the last clean's steps), below the block's head, which stays in
  place (the title and note, the last clean's headline), above "Before that" and under "Next clean", which
  both keep their height. In the side column the map gives way
  to Details last, down to 16rem for the map and 10rem of steps below the head
  of the block (`--details-floor`); where 16rem would leave Details less than
  10rem in all (a large text in a low window), the map gives way first, down to
  55% of the column (`--map-floor`), so that both rows stay usable. Where Details cannot keep that (`cramped`,
  for example a window 700px high), it scrolls as a whole, its block with it, as the region "Details of the clean" (not "Details", the name of the button), and the panel itself does not scroll.
  Where the warnings leave List less than 10rem below them (`crowded`), List
  scrolls as one, the warnings with them. A running clean's timeline follows its
  newest step; its title and note stay in view above the steps. A cramped
  Details of three columns follows the end of the steps, and "Before that" below
  them is there to scroll to. A timeline without steps yet shows its notice, which
  is no list that scrolls; without steps the timeline or the last clean needs its own height in place of the 10rem, else Details is cramped. A box of the zones that scrolls fades out at its bottom edge (24px, to what lies behind it, in a light and a dark theme; a mask, so it takes no click and adds no scrolling box) while more lies below it, and not at its end or where all fits (`data-more` of `ui/region.ts`).
  "History": List, the totals and the list of cleans (the region "List of
  cleans"), which scrolls on its own under the totals beside the clean also in a
  card, the two at most as high as the window less 14rem (at least 28rem, never
  more than the window), the page
  scrolling around it, and grows by 20 with every "Show older"; Stage never,
  the map fills it and stays in view, and the wheel over it zooms, as on "Now".
  In three columns only the steps of the timeline scroll (the region
  "Timeline"), below its head, which stays in place, and the map takes what
  the heading and the facts leave it; cramped, Details scrolls as a whole in
  the third column (the region "Clean", the steps then not on their own), and a
  focus in the steps goes to it and back. In the side column Details, the
  heading, the facts and the timeline of the clean, scrolls as a whole (the
  region "Clean"; nothing inside it scrolls on its own); the map takes about
  55% of the right column, at least 16rem with its legend, and gives way as "Now"'s does
  (`fitMap`). Without a map frame its line stands at the top of Stage: in the
  side column Details takes the rest, in three columns the heading and the
  facts follow right under the line (the facts as high as their content), and
  cramped, which only a very large text in a low window gives, the line stands
  alone in the middle column, the one empty band the card has. In a card that
  is not fixed the same arrangement stands, never cramped, the timeline as high
  as its steps; the page scrolls the clean and the wheel over the map scrolls
  the page (Ctrl zooms);
  on a phone the map is at most half the window high. "Photos": List (the
  region "Show"), where the filters do not fit; Stage, the grid (the region
  "Photos"), which scrolls on its own in a fixed view from its top (it holds no
  map); Details (the region "Photo") as a whole, where the photo beside the grid
  does not fit (measured in 340 px: 357 px plain, up to about 398 px with a
  refusal and a question, in English and Polish; the smallest Details of a fixed
  view in three columns is about 470 px, so it still fits and no fixed view of
  today makes it scroll). In a card in three columns the grid scrolls on its own beside its
  photo, capped as History's list (one rule), so that the photo stays in view;
  in a card on the side column and on a phone the grid is as tall as its tiles
  and the page scrolls. "Settings": each of its columns on its own, from its top,
  as a region named by its sections ("Emptying the bin, Mop drying"); it has no
  map, and the notices of the settings stay above the columns. "Schedule": List and Details, each on
  its own; the map stays, and on the side column keeps its floor as in History.
- The whole map is drawn at 0.8 of the size its view fits it in, in the middle,
  with a margin (a tenth of that box) on every side; zooming goes on from
  there, out to half of it and in, and the largest magnification on screen is 5 times that box (6.25
  times the map as drawn). A remembered zoom is a fraction of the whole map as
  drawn. Pins keep their size, a twentieth of that box, from 32 to 56px, and
  pins that lie close join into groups. Where a pin lies at the edge of the map
  in a fixed view, it may reach over the padding of the panel
  (`.fixed > .panel:has(.map-pin)` only), so that its marker is not cut off; in
  the side column, which is at the right edge of the card, its map is 8px
  narrower for that (`padding-inline-end` of Stage), as the picture lies a
  little beyond the whole map.
- The three zoom buttons of the map are one pill inside the map, in the lower
  right corner of the full box the view fits the map in (not of the smaller map,
  nor of a view that is larger than that box), 8px from its edges, on every
  screen, and stay there when it is zoomed: the section's colour at 92%, radius
  12px, 4px of padding and gap, borderless buttons 36px square. The margin makes
  it less likely that they cover a corner of the map: it clears them where that
  box is about 400px high or more; on a lower map the corner is partly inside the
  pill, and zooming moves a pin out.
- The button of the map's layers (`MapLayers`, `ui/map-layers.tsx`) stands in the upper right corner of
  the same box, 8px from its edges, 44px high, in the same look as the zoom's pill, and takes the tint of a
  pressed chip while something is hidden, or When cleaned or No-go zones and walls is on. The hint of the map stands
  beside it, or under it where it would have less than 150px. Its menu is a list of switches (`SettingRow`):
  a new layer is one more entry of its `items`. It closes by its button, by Escape
  anywhere in the card (but where something nearer or an open dialog takes the key) and by a press on the map,
  which then does nothing else, whether it is a tap, a drag or a double click. A layer that the browser remembers is one more field of
  `USUAL` in `data/map-view.ts`. Only Now has it, not on patrol, nor the full screens where zones or an area are drawn.
- The map moves freely in every direction at any size, also whole or smaller and past
  its edges, until half of it, or of the view where that is smaller, is left on each
  axis, so at least a quarter of the smaller of the two stays in sight (`clamp` of
  `ui/zoom.ts`). Downwards the view counts only to the top of the zoom buttons: the middle of a map
  that is smaller than the view never goes below it, so the upper half is not under them; a larger map keeps their height in view above the middle in
  the same way. A map that is
  not enlarged keeps its corners of 8px. A mouse drags it at any size, the whole map only once the press
  strays, and nothing while zones are edited. One finger scrolls the page while the map is whole in the middle, and moves the
  map once it was zoomed or moved, as do the arrow keys (the tab stop is there only then);
  two fingers always zoom and move it. "Show the whole map" is on whenever the map is not
  exactly whole in the middle, plus and minus are off only at the limits, and a press of them that
  reaches or passes the whole map stops there, in the middle. Fingers that made the map
  another size and bring it back to within 5% of the whole one leave it whole in the
  middle; fingers or a mouse that only moved the whole map leave it where it is, but in the middle when
  it lies less than 24px from there. A press of the mouse on a name or a pin of the whole map moves it only
  from 24px on, so a shaky click still counts. The wheel stops at the whole map
  on the way out, and goes further once it rested for a quarter of a second.
  The layer a zoom transforms has `will-change` only during a gesture (a drag, a pinch, a
  turn of the wheel): kept, the enlarged picture would be drawn blurred.

### Wet-dry vacuums

The one card shows a robot or a wet-dry vacuum: with `entity`, or a `device` that has a vacuum entity of core, the
robot; with any other `device` the wet-dry vacuum. The view of the latter (`card/src/wet-dry/`) keeps the numbered rules
of this file; what this file says of the map, the tabs and the controls is of the view of a robot. It differs in three points: it words the states of its vacuum itself (see
Content); a value that is not known has no row or words, not a dash (but for the suction and the water, below), and a section without a row is left out; and an
unknown state or mode shows its number. It has besides:

- It has the tabs Now and History (`TabBar`), and Settings where its vacuum has settings and the card its controls. Now is
  first after each load, and nothing of it is stored. A reload of the integration or a lost connection leaves the open tab;
  settings that go for good while they are open bring back Now. The points below are of Now but where they name another tab.
- History is that of a robot in its parts: `EntryRow` by day, the opened entry in the place of the list on a phone and beside it on
  the others, the newest at once. A wide card has three equal columns: the list, the heading with the tiles, the steps; a medium one two.
  A row says what became of the self-clean and of the drying, each by its icon and a word, never by a colour or an icon alone. "None"
  stands only where it is sure, and in the primary text colour; what nobody knows is "not known". What ran without a clean has a quieter
  row, without these words, and no tiles when opened. A clean whose settings were changed says so and has no suction and water. At the end
  of the list stands since when cleans are recorded.
- Its Statistics are those of a robot in their parts too (`PeriodChart`, the rows of figures), with the switch List and Statistics over them:
  the cleans over time, the last 30 days, all since the first record. A wide card has the three beside each other, a medium one the last two under each
  other at the right. A week or month without a clean says "No data" where one may have been missed, and 0 only where not. The figure of cleans
  without a self-clean names of how many that is known, and a line how many more are not.
- List or Statistics, the opened entry and the chosen week or month stay through another tab and a reload of the integration, until the
  page is loaded again or the card shows another vacuum; choosing List or Statistics closes the entry. An opened one of an older page
  stays open though the list comes back without that page. What comes back takes the focus only where the panel had it as it went (of the statistics
  the chosen bar), and so does the sentence in the place of a list that goes as it is read anew. A first read that was refused has "Try again", as in the History of a robot,
  but where the integration does not know the command: then it is older than the card, and the sentence says to restart Home Assistant.
- Settings has the sections Dock, Vacuum and Sound (Sound and screen where the vacuum has hours for it), only those with a row: three columns
  on a wide card, Dock beside the other two on a medium one, and the two columns of a robot's settings where there are two.
  The rows are those of `SettingList`, one open in the whole tab. They stay open to a tap while a request is on its way: a
  change tapped then, or without a connection, is not sent, then or later, the notice over the tab says so, and a slider goes back to
  where the vacuum is. That notice stays once the other request is done, until the next one or a change of that value, other than to
  what the request on its way asked of the same setting; one that failed has its own notice instead. A tap on the value that is on its way already does nothing. A step of the arrow keys goes with the value that the card shows as it is sent. The row of the request keeps the old value with the ring until the answer.
- A value of Settings that is not known says "Unknown" and can be tried, for which the integration asks the vacuum; only the volume has
  no slider then. A switch with such a value, or with a code that is neither on nor off, is a list of the two.
  A vacuum that cannot be asked now has its rows dimmed under one sentence, which says how to wake one that sleeps, or that it is not known what the vacuum is doing; for a user who may not
  change them they are plain, under the sentence for administrators alone.
- It has no link and no service. What it asks of the vacuum goes by `roborock_dashboard/wet_dry_control`, on a
  tap only: one request, once, never again after silence or a lost connection, and nothing waits in a queue. With
  `controls: false` there is nothing to tap: no buttons, the program and the parts are plain rows, and the mode, the
  suction and the water are one plain row of Clean and the tiles of This clean, as with an integration that does not tell what
  may be changed.
- The buttons of Dock are those the state says, in this order: Self-clean and Dry; Pause and Stop; Resume and Stop; or
  Stop drying. While a request is on its way they are those of the tap, all waiting, the tapped one with the ring. One
  that the battery holds back says why in a line under the buttons, once where two wait for the same.
- The dock program is one row of Dock under a line. It opens, with a chevron, while something of it may be changed,
  else it is plain text. Open it holds a `Choice` for each setting of the model and a line that says what a change is
  for (none during a self-clean where only the drying can be changed); a setting that waits for the next self-clean says so once. A user who may not change it gets that sentence
  alone. It stays open after a choice and closes by a second tap or Esc, or once nothing may be changed, not as the card takes another width. A change
  goes with the value that the user saw.
- Clean has a row for the mode, plain, with the note that it is chosen on the handle, and under it Suction and Water
  (`SettingRow`), which open a `Choice` in place by the rules of the program (`OpeningRow` serves both), one of the two at
  a time. One closes also with another mode and as the rows move between Clean and This clean, where they stand in a pause of a clean in
  place of its tiles. There the headline has the mode of the clean; when another one is on by now, the row of the mode stands over
  them, also where that mode is fixed. What cannot be changed says why, once: the water of Sponge is a plain "Low" with a note, the other modes
  have only the sentence that both are fixed, and while the vacuum cleans a line under the tiles says when they can be changed.
  Asleep in a pause the tiles stay; without a connection the rows are plain. A value that is not known is a dash here, as a row
  that may be tried needs one. The values are called the same in a row, a choice and a tile.
- While a request is on its way both rows wait: the ring is on the choice, or on its row once that is closed, the other row
  is dimmed, and the old value stays until the vacuum tells a new one.
- A row that opens (the program, the suction, the water) is scrolled into view where it is not whole in it, as a part's tile below.
- A part's row opens the question of its counter (`PartList`) while the vacuum can be asked, else it is plain text. A
  reset on its way keeps its question until the answer. An opened tile that is not whole in view is scrolled into it,
  at once and no further than that (`reveals` of `PartList`, off on a robot's card); the half second below covers
  what that moves.
- What a request left to say stands where it was tapped: over the buttons, under the row of the program, the suction or the water, or under the part
  (the part notice of a robot's card). That of Dock and of those rows has the warning ink and triangle without the tint, as on the boards
  (the one exception to rule 7). A notice whose place has gone stands in the warnings. It goes with the next tap, once
  what the vacuum does or what was to change changes, or once what it says of the vacuum no longer holds (that something was not known: at a message of the vacuum, but not in the first 10 s, so that it can be read).
- A focus that loses its button or choice in Dock as the state changes goes to the first button there, else to the
  program's row, the Dock section, This clean or the panel, the first that there is. One lost by the suction or the water
  goes to a row of Clean, else of This clean, else to This clean or the panel, never to a button of the dock.
- What comes where a tap was just made waits half a second for a tap (`useSwapGuard`, strict, over the whole panel,
  for the rows as they open and close and for the list of parts): the buttons of another state, a notice, what of the
  program, the suction and the water may be changed, and their notes. Here Pause and Stop wait too (see Controls).
- The drawing of the vacuum (`WetDryDrawing`) has the place of the map. It stands on its dock or on the floor only
  while that is known; the brush is in the primary colour while it works, with air beside it while it dries.
- What each state shows is one table in code, `sceneOf` of `card/src/wet-dry/scene.ts`. While the state is not that of
  now (no connection, or a break until the vacuum tells its state) the drawing is grey and without the dock
  and the floor, there is no clean that goes on, no counter and no bar, and an error is a plain row of
  Dock with its time; the mode and the dock program stay, as remembered. A small line under the name says when the vacuum was last seen.
  One exception: a vacuum that went offline in a pause of a clean sleeps, and that clean goes on. This clean and Timeline
  stay, with the pause "so far", instead of Dock, Clean and Last clean, also as it wakes until it tells its state; the head,
  the line and the drawing are those of any state that is not of now.
- One order on a phone: the warning, the drawing, Dock or This clean, Timeline, Clean, Last clean, Parts. On a medium card
  two equal columns: the drawing, Dock or This clean and Parts, then Clean, Timeline, Last clean and Earlier. On a wide one
  three: Clean and Parts, the drawing with Dock or This clean, then Timeline, Last clean and Earlier. Earlier is not on a
  phone. Timeline stands only while a clean goes on, so never together with Last clean. Its column on a medium and a
  wide card follows the newest step until the user scrolls away, as Details of a robot's Now, and nothing in it is drawn
  anew between the two widths.
- The schedule of the app is a row of Dock over the dock program, only while it is on, and never a button, as the card cannot change it. One that is off or
  not known has no row; Settings says under "Self-clean when docked" what is known. Its time is written as the schedule has it,
  never through a time zone, unlike all other times of the card, which are in that of the browser. Whether "The dock may start" is
  for tomorrow goes by the days of Home Assistant's zone. From that time until "No self-clean" may be said the line is empty.
- A clean is shown by its steps where it was lifted off the dock or paused, and while it goes on: "Lifted off the dock"
  (where it was seen), then "Cleaning" and "Paused" in turn, each with its length, in seconds below a minute, the last
  one of an open clean "so far". A clean that is over without either is one step, as a self-clean or a drying. The mode is
  on the first cleaning of a clean that is over; one that goes on tells it in This clean. Off the dock in an open clean
  the pill says "Paused", else "Off the dock".
- Last clean lists the steps that are over; the one that goes on is told by Dock. That there was no self-clean, or that
  nobody knows, is a line under its steps, said only once it is so.
- Its times are worked out when the card is drawn, at every update of Home Assistant, as those of the robot: nothing in it ticks.

## Look

3. **One section.** Every section of every panel, present and future, is the
   shared section component: its surface, spacing and title. A section is a
   filled surface without a border (`--rr-section`: the card's own colour a
   little towards its text), 16px of padding, 12px between its head and its
   content and between sections, its title 14px/500 in the primary text colour
   with its icon in the secondary one, and optionally a note (12px, secondary)
   and an action at the right of the title. The title keeps its words whole; on
   a narrow card the note wraps. No own frames, no divider lines as
   section borders, no own title styles, no frame inside a frame. The warnings
   are the one variant: a block without a head, in an opaque tint of the warning
   colour, one item per warning with its own icon (the warning triangle, or the
   battery for a low battery, rule 11) and its text in the strong warning ink;
   it is a named group, not a landmark and not a live region. Lists inside a
   section may have thin lines between their rows. The one exception to "no
   frame inside a frame": a tile (`StatGrid`) in a section is a tinted area
   without a border (`--rr-tile`, a little more towards the text), radius 8px;
   the tile under a part's row says how to clean it and holds the question of its
   reset, and one that says its reset failed has the warnings' tint.
   Not sections: the header and the tabs, the heading and summary of a panel,
   the map, the photo viewer (over the card or in its place), and the heading
   of a clean in History.
- How a clean ended has one look wherever its headline stands (the last clean
  of "Now", a clean in History): its icon and its word, 13px, beside the
  headline (`ResultMark` and `CleanHeadline` of `ui/blocks.tsx`), never a pill.
  History's heading is 24px, on a phone 16px as that of an opened schedule; its facts are one section without a title, the
  tiles (Area, Time "15 min, until 09:00", Mop washes, Bin emptying, a dash
  where not reported) and then the rows (Started from, Type, Passes; Finish reason only
  of a clean that was not completed, Error only where there was one or it is not known), the tiles in one row and the rows in two columns under the map
  of three columns, 2×2 and one column elsewhere (below 248px of room the tiles stand one
  under another, so that no label breaks inside a word). A patrol cleans nothing: rows
  only (Time, Started from, Type, the other two by the same rule).
- A part with 20% or less left, and more than none, is due soon (`soon` of
  `data/facts.ts`): its icon, percent and bar turn amber, the percent stands
  alone at the right, and an amber 12px line of its own says "Replace soon" (the
  sensors and the strainer or tray "Clean soon"), under the hours left or right
  under the name of a part without them. One form at every width. The line under the name says what is left, as the
  bar and the percent do ("108 of 150 h left"); only a part past its life says "used 31 h of 30 h". At none left
  it says "Replace" or "Needs cleaning". The parts that are due come first, then those due soon, then those without a share, the rest in the order of the app. A part whose sensor has no value, or a unit
  that is none of a time, says "no data" in the place of the percent and has no bar; without a value its row opens the hint alone. When no part has a value one sentence stands in place of the rows. These words stay with `controls: false`.
  In a narrow card (under 330px of room) the word of a due part stands beside its name and the hours have the line under both.
- **The row Maintenance** (`MaintenanceRow`, the boards `now-maintenance-states-wide`) ends the Dock section of "Now" whenever the live data
  is there (not while it loads or is unavailable), also with `controls: false`; during a clean it is all that the section has. It says the first that applies: what is due,
  what is due soon, that the state of a part (or of all) is unknown, that everything is fine. Unknown is never told as fine. Only what is
  due is amber, with the triangle, and no warning at the top says it again. A tap opens the group Maintenance of Settings, the focus on its button.
- The days of a list (`DayGroups` of `ui/blocks.tsx`, History's cleans and
  Photos' tiles) are groups under a quiet 12px label in the secondary colour (a
  group label, not a heading), with a divider above every day but the first.
  A day is one group also when its items are apart in the list (the day
  "none" of the times beyond the browser's dates, at both ends); what steps,
  finds a neighbour or counts the rows goes in that order of the screen
  (`inDayOrder`): Photos' steps beside the grid and in the overlay, History's
  rows.
- History's list is one section: the cleans grouped per day (`DayGroups`), none
  between the rows; a row has 8px of padding
  and a radius of 8px (in every list of cleans its first line, the area in the
  time, is 500), the shown one a tint of the primary colour (16%) with its
  time in the strong primary ink. On a phone a row ends in a chevron in the
  secondary colour, as it opens the clean in place of the list. The row of a patrol
  is the same, with its kind in the first line and "7 min, App" in the second.
- The header is the vacuum's name (16px), its state in a pill (`Chip`, 26px high,
  13px: the primary tint while it cleans or returns, the warning tint for an
  error, otherwise neutral with a dot, green while docked; a long state wraps on a wider card, and on a phone (`narrow`, `split`) keeps one line and ends in an ellipsis where the whole width is too narrow, with its whole text in `title` and for assistive technology; while it cleans or a
  clean is paused with the clean open (`active`), and the live data names a room,
  the state is "Cleaning · Kitchen" or "Paused · Kitchen", the room of "This clean" through the one helper
  `cleanTarget`; no room without one in the live data, never in a zone clean, nor
  when returning, docked, idle or in error, nor once the
  clean has ended, though the state still reads cleaning or paused, as a paused
  return to the dock does; the helper `roomShown` decides) and the battery at the
  right, drawn and then its percent (the word "Battery" is for assistive
  technology only; the text turns to the warning ink at 20% and below). A docked
  "Now" (between cleans) has no heading of the state: the pill says it. One function, `stateLabel` of `format/labels.ts`, words the
  state for the pill and for the headline of "This clean" alike (no copy of it): with core's state docked or
  returning and a dock state of the live data that it knows (washing the mop, emptying the bin, docking, going
  to wash the mop, attaching or detaching the mop; with the live `dock_task`, "Cleaning the tray" or "Draining the
  vacuum's tank" in place of washing the mop, which is all the robot says then) it says what the dock does, in the primary tint with the
  plain dot (on the way to the dock why it goes there, `dockReason`: to wash, put on, take off or change the
  mop, to empty the bin or to charge, "Going to the dock" where it gives no reason, and the wash where the vacuum does not tell
  reasons, as the state says "going to wash the mop" for all of them). On patrol and driven by hand (`isPatrol`,
  `isDrivenByHand` of `data/facts.ts`) it says "Patrol" and "Manual control" before any word of Home Assistant, in the same
  tint, unless the vacuum is unavailable; docked with core's mop drying switch on (the switch alone, not the time left) it says "Docked ·
  drying", neutral with the green dot; a docked vacuum with a clean open (the live `clean_open`) says "Charging
  · clean unfinished" while it charges below full (core's sensor of charging on, or the live state `charging`)
  and "Docked · clean unfinished" otherwise (dock work wins over it, it wins over drying); otherwise Home
  Assistant's words. While it cleans or is paused the
  headline still names the room or "Zone cleaning"; on a trip to the dock, also paused on it, and while the dock
  works it says the state (`now-clean-actions-wide`, `now-dock-work-wide`). On a
  phone (`narrow`, `split`) a tab is 52px high with its icon (20px) above its label
  (12px), and the tabs share the row equally; one whose label needs more, with 2px at
  each side, takes it and the others share the rest, so no label is cut, also with five tabs at 320px
  (`tabs-phone`). From the medium form they are 44px high, with
  14px of padding, 4px between them and 6px between the icon and the label. The
  current tab's icon and label are in the primary ink with a 2px line under it.
- The type has five sizes: 24px for the running room and its share and the title of an opened clean on a wide or
  medium card, 16px (the name, a headline, on a phone that title), 14px (the body, a
  section's title), 13px (the small chrome: the pill, the battery, an action
  link) and 12px (labels, times, notes, detail lines). An action that is text alone has one look: the primary ink,
  13px.
- What is chosen among the values of a setting has the tint and the ink of the primary colour, as a chosen day, a
  pressed chip and an opened row. What waits for a moment is dimmed by one variable, `--rr-waiting`; what this user
  may only read is not dimmed at all.
- The photo viewer (`MediaViewer`, `ui/media-viewer.tsx`) is one look for every
  photo, from a pin of a map or from Photos: a header with the kind's glyph in
  white on a disc of the kind's colour (as the pins draw it), the name (16px)
  and the line "Today, 19:24, accuracy 92%" (12px); the picture whole in a
  black frame of 16:9 (4:3 on a full screen), at most 60% of the window high,
  with Previous and Next over it (round, white on a dark see-through disc,
  `aria-disabled` and dimmed at the ends, still focusable) and the position in a
  pill under them; one row under the picture, as high as the pills, with
  "Add to favorites" (the outline star, neutral and outlined) or "Remove from
  favorites" (the filled star, the favorite ink on its tint) and "Delete", pills
  with the action's words at every width, or the line "This photo is not
  saved", and beside dimmed pills (on a phone under them) the line of who may
  delete; a strip of at most seven photos around the shown one (four on a full
  screen), 88px of 4:3 wider and an equal quarter on a full screen, the shown one
  ringed. Close and Back are `IconButton`s (round, 40px, without a border);
  Previous and Next are too, 48px over the picture (44px on a phone), and so is
  "Open full view" (`openLarge`, the fullscreen glyph) of the photo beside the
  grid of Photos. Inline, beside the grid in three columns, the viewer stands on
  the surface of Details without a box (not a section): the picture first, 4:3
  as wide as the zone, radius 8px, with "Open full view" in its lower right
  corner (8px), white on the dark disc of Previous and Next; then the name and
  the line, and the row of the pills; no glyph of the kind, no Previous, Next,
  position or strip (the arrow keys step through the filter). The star of a starred photo on a tile is the
  favorite yellow on a dark see-through disc (55% black, 24px, 6px from the
  corner), which keeps 3:1 over a light photo and a dark one.
- The tiles of Photos: the picture in 4:3 (on a phone square, three in a row
  with 4px between them; wider as many of at least 9.5rem as fit, 8px apart),
  radius 8px, the caption on a dark band at its bottom (white 12px on 60%
  black, 5.7:1 over a white photo: the name and the time, on a phone the name
  only), the star as above; the tile of the photo shown beside the grid has a
  3px ring in `--rr-primary-ink` drawn inside it (what stands out of a region
  that scrolls is cut off), and `aria-current`. The ring is an inset shadow of
  a layer over the picture, not the outline, so that the keyboard's focus
  stays visible on that tile: its outline is drawn inside the ring, with 2px of
  the photo between them. The focus of a tile (plain and ringed) is
  `--rr-photo-focus`: the primary colour in a light theme, white in a dark one,
  where the primary colour is the ring's (the owner's decision); 3:1 on the
  zone, and in a dark theme on the tile's empty frame too (the look spec
  measures it; the light primary is 2.6:1 on the empty frame, kept as it is).
- The filters of Photos: in the section "Show", All and Favorites (its star in
  `--rr-favorite-ink`), then under the 12px label "Obstacle type" (a divider
  above it) one per kind that has a photo, by name in the card's language,
  "Other" last (the types `obstacle` and `unknown`); each a 40px row with its
  name at the left and its count at the right (`--rr-muted-on-tint`), named
  "Cables, 5" (one filter for the two kinds of cable, while a photo and the statistics keep the kind); the pressed one tinted and in `--rr-primary-ink-strong`, one rule
  with the shown clean of History. On a phone the same buttons are 40px chips
  that wrap, in the same section. In a card too narrow for a chip (160px) each
  stays inside the section: its sides narrow from 14px (below a list of 250px),
  the count goes under the name, and the name wraps between words and after a
  slash ("Fabric/paper balls"); a card of 320px and wider has a list of at least
  250px, so its chips keep the 14px sides. One 12px line under them says why no
  new photos come while some are listed (saving off, or the photos off in the
  Roborock app).
4. **Theme.** Colours come from theme variables; the colours of marks on the
   map, the favorite yellow (`--rr-favorite`, `#fdd835`, the owner's
   decision), the white focus of a photo tile in a dark theme
   (`--rr-photo-focus`, the owner's decision) and the grey of the controls of
   Settings, the border of the time field and the track of a switch that is off
   (`#8a8a8a` in both themes, as on the boards; no theme variable gives it in both), are the exceptions. So are the
   colours of the map that the card draws itself (`--rr-map-*`, a set for each theme by the card's `dark`; the boards
   `now-map-*` under The drawn map): a name on it has 4.5:1 on the colour of every floor and of a room that is not chosen, also where the vacuum mopped, and in every state but When cleaned an opaque halo, 3 px wide, in the colour of the floor under its middle, so that no line of a pattern, a carpet or a piece of furniture touches a letter. The floors have ten colours in two sets, a calm one (the default) and a vivid one (the card's option
   `room_colors: vivid`, on the card as its `vivid` attribute), each for both themes. A room's colour goes by its id (the id less 16, modulo ten), never by its size: with the same rooms, and up to ten of them, each has a colour of its own, the same on Now, Schedule and every map of History, without a shared memory. When rooms are added or removed a room may get another one
   (one whose preferred colour no lower id prefers keeps it). With more than ten, a room that comes when all are used keeps the one that the card's last drawing gave it while no neighbour has it, else takes one that as few neighbours have as can be (`huesOf`). Its lines keep their width on the screen, and forced colours leave it and the names on it as they are. The type takes the theme's family in fixed sizes. The
   radius is the theme's card radius, at most 12px; in a panel view, which makes
   its card square, the radius the theme keeps aside. Light and dark both work,
   with text at 4.5:1 and icons and nodes at 3:1 against their background (the
   look spec measures it). The colours of a meaning as text or icon are the inks
   defined once on the host (`--rr-warning-ink`, `--rr-primary-ink`,
   `--rr-success-ink`, `--rr-favorite-ink`: the favorite yellow 40% mixed with
   the text in a light theme, 4.9:1 on a section and 4.7:1 on its tint): in a light theme the theme's colour mixed with the text
   colour, because the plain warning orange is only 2:1 on white; in a dark theme
   (`hass.themes.darkMode`) the theme's own colour, as on the boards (the owner's
   decision: darkened in light only). The one exception is `--rr-error-ink`
   (the answer of a delete or an unstar question): the error red 75% mixed with
   the text colour in both themes, as the plain red is under 4.5:1 in both
   (darker on a light card, lighter on a dark one). Text on a tint of its own colour uses a
   stronger ink (`--rr-warning-ink-strong` on the warnings and the error pill;
   `--rr-primary-ink-strong` on the primary pill, a lighter mix in a dark theme,
   where the raw colour is 4.25:1 on its tint). The secondary text on a section
   or a tile, which are darker than the card, is `--rr-muted-on-tint` (60% of it
   mixed towards the primary text; Home Assistant's own #727272 is 4.34:1 on a
   light section); inside a section `--secondary-text-color` is set to it. The
   surfaces `--rr-section` and `--rr-tile` are mixed from the card's colour
   (`--ha-card-background`, else `--card-background-color`), so the card matches
   its neighbours on a dashboard, and a section stands apart from the card by at
   least 1.1:1. Decoration, such as a bar, a dot or the battery's icon at 20% and
   below, may keep the raw colour.
5. **Rows.** In rows of a list the label is on the left and the value on the
   right, in the same place in every row; values are short enough that they
   never push labels around.

<!-- A new list, so that Markdown keeps the number 11 (rules 8 to 10 follow in
Checking) and does not renumber this rule as 6. -->

11. **One icon per meaning.** An icon is one of `ui/icons.ts`, drawn with `Icon`: a glyph of Material Design
   Icons, or one drawn by us on the same 24px grid (`ui/own-icons.ts`) where it has no good one;
   each meaning has one icon wherever it appears, and no icon serves two
   meanings. An icon may name a specific case of a general meaning where it fits
   better, drawn in the colour of that meaning; the case now is low battery,
   whether reported as an error or as a step of a timeline: a battery in the
   warning colour in place of the warning triangle. The glyphs of `ui/kinds.ts` (obstacle kinds and their fallback) are
   not reused for another meaning. The traffic cone is the one glyph in both files, for one meaning, an obstacle in general:
   Obstacle recognition, the most frequent obstacles and the pin of an obstacle without a more precise kind. How a clean ended is an icon (a check in a
   circle, or a warning triangle), never a dot or a text tick. A tab has its icon
   before its label, on a phone above it; the icon is decoration and the label names the tab. The
   battery keeps its drawn icon, which fills to the level, and while it charges is slimmer with a bolt beside it, which never covers the level.
   The dock itself (`station`: its section, its group, its jobs) and the way to it (`toDock`: To the dock, End and go to the dock) are two
   meanings, as are the strainer of a dock and the tray that stands in its place (`partLook` picks the name and the icon of a part). "A room or a clean
   started" (a play triangle) and "this clean, now running" (a play triangle in a
   circle) are two meanings; the triangle stands else only on what starts the vacuum. What a clean does (the section
   Clean, What of a schedule) is a spray bottle (`cleaning`). A room skipped and a clean paused have the
   icons of Skip and Pause as steps of the timeline too; a step without an icon of its own
   has a neutral dot, and the zoom buttons of a map are a plus and a minus.
   The outline star (`star`) is the action "Add to favorites"; the filled star
   (`favorite`) marks a starred photo, the pill "Remove from favorites" and the
   Favorites filter.
   The settings of each room are a door (`rooms`), what the card suggests for them a wand (`suggest`), when each was cleaned a sofa (`roomStats`),
   the errors of many cleans a circle (`errors`), not the triangle of a warning, and when the parts are
   due a wrench with a clock (`partDates`), those of the drawn zones a square with
   handles (`zoneSettings`), which is not the drawing of a zone.
   Where a board draws another glyph for a meaning, the board changes (the main
   brush is a roller, as the broom is an obstacle kind; the Timeline title is
   stops on a line, as the clock is the time).
12. **Reuse the components.** Every part of the card is built from the shared
    blocks: `ui/blocks.tsx` (tiles, rows, parts, cleans, the days of a list
    `DayGroups`, `IconButton`, `FigureList`: things by their name with a figure at the right and small lines under it, and
    `PartLine`, the inside of the row of a part, a button with a chevron or an `li` that opens nothing),
    the box of a card with the classes of its layout `ShellFrame` (`ui/shell-frame.tsx`), its head `Header` with the
    state in a pill `StatePill` (`ui/header.tsx`), the battery `Battery` (`ui/battery.tsx`) and the tabs `TabBar` (`ui/tab-bar.tsx`),
    `Section`, `PanelLayout`, `Icon`, `Timeline`, `MapPicture`, the one photo
    viewer `MediaViewer` with the one `Picture` of the card
    (`ui/media-viewer.tsx`: no other `<img>` of a photo in `ui/` or the panels; the
    map's own `MapPicture` has the only other), the one modal
    `ModalDialog` (`ui/dialog.tsx`: no other `<dialog>` in `ui/` or the panels), the one list of
    warnings and notices `WarningList` (`ui/warnings.tsx`, one row of it `WarningRow`, with `TabNotices` for the notices above
    the zones of a tab), the way back of what opens in place of a list on a phone `Back` (`ui/back.tsx`), the row of a
    thing that opens and has a switch of its own `EntryRow` (`ui/setting-list.tsx`), the question before
    what cannot be undone `Question` (`ui/question.tsx`: a part's counter, Delete of a schedule, and in the photo viewer Delete and the
    star that alone keeps a photo; `danger` for what is deleted), Save and Cancel of a draft
    `SaveRow` (`ui/save-row.tsx`: the order, the suggestion for the rooms, the form of a schedule; Cancel has no icon anywhere, as the × closes or removes), what a button of Room settings opens over them
    `RoomPage` (`ui/room-page.tsx`: the suggestion and the deletion, in the place of the Clean section or in the sheet of a phone), the choice of one of a
    few things side by side as radio buttons `RadioTabs` (`ui/radio-tabs.tsx`: What to clean, how often a clean of the schedule runs, what History shows, weeks or months, the goals of a suggestion with a `note` under each; its arrow keys are `onRadioKey`), a value as a level that a list compares `Level` (`ui/level.tsx`: an icon and a few bars, with the value in words as its name), one figure over time as bars of which one is chosen `Bars` (`ui/bars.tsx`: the statistics),
    the weeks or months of a statistic with their switch and the figures of the chosen one `PeriodChart` (`ui/period-chart.tsx`, with `usePeriodFocus`, which keeps the focus on them), an entry
    of a list of History `EntryRow` of `ui/entry-row.tsx` (`RecordRow` of `ui/blocks.tsx` is that of a clean of a robot; the one of `ui/setting-list.tsx`
    has a switch beside it) with the place, the focus and the opened entry of such a list, `useListPlace`, `useOlderFocus`, `useShownEntry` and `focusList` (`ui/list-place.ts`), a list or figures that were refused with "Try again" `RefusalNotice` with `useRefusal` (`ui/refusal.tsx`), the one choice of a
    setting `SettingChoice` (`ui/settings.tsx`: chips or the water slider, for
    the rows and the phone's sheet `SettingsSheet`; its chips alone are `Choice` and the block around them `ChoiceGroup`, `ui/choice.tsx`), the list of parts whose rows
    open a tile with the question of the counter `PartList` (`ui/part-list.tsx`: one row open, Esc, the focus, the notice of a
    failed reset), the choices of one row under their names `RowChoices` around `SettingChoice` (in the sheet, a room
    and the zones), the row a mode adds
    under Mode, `OwnRow` (`ui/room-settings.tsx` has the two there are), the ring and the button of the controls
    `Spinner` (`ui/icon.tsx`) and `ActionButton` (`ui/controls.tsx`), the one zone editor
    `ZoneLayer` with its full screen `MapDialog` (`ui/zone-editor.tsx`, over
    `MapPicture`'s overlay and its corner of tools; `ZonesDialog` for the zones,
    `AreaDialog` of `ui/added-area.tsx` for an area added to a clean), the menu of the map's layers
    `MapLayers` (`ui/map-layers.tsx`), what is drawn over the map and cut off a little
    beyond its edge `MapCut` (`ui/room-choice.tsx`; the zones further out, with room for their handles and ×), the no-go zones and the walls `LimitsLayer` with their
    legend `LimitsLegend` (`ui/map-limits.tsx`), the dirty places with theirs (`ui/dirty-places.tsx`), and the legend both are made of,
    `MapLegend` (`ui/map-legend.tsx`)
    and the focus and scroll helpers (`ui/focus.ts`, `ui/stick.ts`). When a panel needs something that
    another panel already shows, it is extracted into one shared component that
    both use, never copied. A panel has no CSS of its own that repeats the
    styles of a shared block. A new shared block comes with its tests and a
    coverage tier of its own in `card/vite.config.ts`.
    What Home Assistant tells the card lives apart from what it draws: its element
    (`CardElement`, `card/frame.tsx`). The box, the head with the pill, and whether the columns scroll on
    their own (`useFixed`, `ui/fixed.ts`) serve the view of a robot and that of a wet-dry vacuum alike. The card is registered once, by `registerCard`
    (`card/register.ts`), also when Home Assistant loads the resource twice.

## Content

6. **Numbers.** Where the Roborock app shows the same thing, numbers read like
   the app (a part's percent left and whole hours used, the total cleaning time
   in whole hours); otherwise as Home Assistant words them.
7. **Warnings.** Warnings are visible without scrolling and take no space when
   there are none. In "Now" they are the first block of List (on a phone, the
   first of the page), and in a fixed view they stay at the top of List while
   the rest scrolls, never over the focus. The one
   notice outside them is Find the vacuum's, under the tabs, as its button is on
   every tab. A warning whose cause the card names may carry advice, what to do
   first: a second line of 12px in the same ink, under its name and part of the
   same item (`format/advice.ts`, `advice.*`). Only warnings have it, not
   notices, History or a timeline; without advice a warning is its name alone.
   What is not a fault is not a warning: the missing floor cleaning solution,
   which a home may never use, is a plain row of the Dock section. So is what the
   vacuum says of itself (`notes` of the live payload): when it may end a paused
   clean is a line of This clean under its figures, what it reports of its map a
   line of its own under the warnings (on a phone above the map), the wait for
   off-peak hours a row of the Dock. They are plain secondary text without an icon,
   a colour or a role, take no space when there is nothing to say, and say "may"
   and "reports": the card does not know it better than the vacuum.
- **The Dock section** always has the row Maintenance, last, and while a clean is
  open nothing else. Else it has above that what there is to say, in this order: the row "Charging" while the vacuum waits for
  off-peak hours, the time left of drying the mop, the row "Floor cleaning
  solution: empty or removed" while core's sensor says so (no colour, no icon,
  no advice; no row without the sensor or its value), and the station's buttons.

- Texts live in the card's translations, in English and Polish, the same keys in
  both. States of the vacuum are worded by Home Assistant, errors by the card
  (`error.*`, `dock_error.*`; Home Assistant's words only for a name the card
  lacks). A wet-dry vacuum is the exception: the card words the states of
  its vacuum itself (`wet_dry.phase.*`), as core lacks some of them.
- Plain wording: short, no codes except with an error. The English texts use the
  words of the Roborock app where it has one; the Polish ones say the same
  naturally and clearly (what the thing is, what happened), without copying the
  app's translation.
- A value the robot or Home Assistant did not report is a dash, never 0; an
  unknown code or step shows its number.

## States

What the card does today, in every panel:

- **Loading:** a notice, "Loading…", in place of what is not there yet; what was
  shown stays while a new read is on its way.
- **No data:** a notice that says why (no vacuum chosen, an entity that is
  missing or not a Roborock vacuum, an empty history, no photos and why none
  come). A part with nothing to show is left out, also a tile or a section. A
  part read on its own (the steps of the last clean) is left out while it loads
  and after a failed read.
- **What is under the steps of the last clean** (on a phone the Dock and "Before that", in three columns "Before that")
  does not move as they come. While the history or the steps are read (at most `STEPS_WAIT_MS`, 2 s, each) it is not drawn and takes no
  tap, unless the keyboard is in it. Once a wait was too long it is not left out again for the same clean; after a slow history
  only the headline still moves it. Steps that come after it was drawn without them (a timeline still to be read, a failed or
  slow read) stay out until "Now" is off the screen or opened again; "Details" has them meanwhile. Not where nothing
  is under them, nor in a fixed view, where "Before that" stays at the bottom (it can still move in a cramped Details). A step or two that a later read
  of the same clean adds is shown at once.
- **Failed read:** where a read fails, data shown before stays while it is
  asked for again, and what then shows depends on the read:
  - Older cleans of the history: the list stays, with a notice in the alert
    role, without a code, that it may be out of date, and "Try again"; the
    card also asks again when the connection returns or the integration comes
    up.
  - A new read of a record after a change of the history (an open clean in
    History, or the steps of the last clean on "Now"): what is shown stays,
    and the failure is only logged.
  - The first read of the steps of the last clean on "Now": no notice; the
    steps are left out and the reason is logged.
  - Any other read (the live data, the history, an open clean, the photos),
    also one repeated after a reconnect: a notice in the alert role in place
    of the data. `not_found` and `unavailable` have words of their own,
    without the code (for Statistics, When cleaned and an open clean, which nothing asks for again by itself, `unavailable`
    says to come back in a moment, `later` of `ErrorNotice`); any other code is named. While Home Assistant is away it
    says the card asks again by itself; it does, without timers.
- **Missing picture:** an empty frame keeps the room of a map that comes back by
  itself; a photo that cannot be loaded says so in its frame.
- **The map of a past clean (History):** in Stage, the map as it was
  kept, with the pins of the obstacles the robot saw and the dirty places it found, whatever the layers of Now. It is drawn as that of Now (the boards `history-map-*`), with its names, the dock, the
  whole way, faint, and the robot at rest, but without a ring, the bright end of the way, the layers and any tap on a room; after a
  clean of rooms the others are grey, and a clean of zones has its zones. A record from before 0.22.0, and one that cannot be drawn,
  has its kept picture. While it is not known which of the two, the frame is kept empty, so that nothing below moves, also as the legend of the dirty places comes with the drawing: the map gives up its height, in a view that is not fixed by a border under the map. The one exception: at the first map of a page it may move a little on a phone, as its shape is not known yet. One drawn before
  on the same page is there at once. Its zoom is kept in memory
  only, apart from the zoom of "Now", for as long as the page is open: a clean
  opened again in the same session returns as it was zoomed, and a reload
  forgets it. While it is asked
  for (a clean the user opened, whose map the integration may read from the robot)
  an empty frame keeps its room, with "Loading…" under it. Where no kept map is shown, never a map of today or of another floor, only the
  plain line with the info icon (`NoMapLine`) stands, without a frame: on a phone under the heading, else at the top of Stage. Where a tap can help, the pill
  stands under the line (`AskPill`, 44px, the read-again icon), not in the card editor. The line says:
  "The map of this clean could not be loaded now." with "Try again" (the integration was busy, refused or answered that it is still to come, or the kept
  picture did not load); "The map of this clean is not loaded yet." with "Load the map" (the record says so and nobody asked, as for the newest clean shown by
  itself); "No map of this clean is kept." or "Keeping the maps of past cleans is switched off." without a button. For a patrol it says "this patrol".
  One tap sends one request and nothing is sent again by itself, but once after a new connection for an opened clean whose map is still to come. While it is on its way the line stays and the pill is dimmed with the ring and
  "Loading the map…". The focus stays on the pill as its label changes; when the pill goes (the map came, or there is none) the focus goes to the
  map, else to the heading (not to the line, which its live region tells); when a picture that did not load takes the focused map away, it goes to the pill, where there is none to the heading. The card asks on
  its own only once for each clean it is opened, never for the newest clean it shows by itself and never after a push of
  the history. The map of a patrol is asked for and shown the same way, without pins, with
  "The recorded route of a patrol may be incomplete." in 12px under the map's frame.
- **The photos of a patrol** (`panels/history/patrol-photos.tsx`), under that line where its map has any and
  not in the card editor: the pill "Show photos (2)", 44px, the only thing that asks the vacuum for them. While
  they come it says "Getting the photos from the vacuum…" with the ring. One place is asked after another, and what came
  shows at once as a row of the thumbnails of the viewer's strip (88px at most, four across on a phone, wrapped), with
  "The photos are not saved in Home Assistant." in 12px under it once the button is gone. A place the vacuum has no photos of any more is left out and the same tap goes on; two in a
  row end it, and the button stays while places are left. When some came or are left and others are gone, one line beside
  the button (or in its place) says "The vacuum no longer has some of the photos of this patrol.", also when a place has fewer than
  the map counted. Photos that did not come although the vacuum confirmed (`not_sent`) are no gone ones: the tap goes on (they count among the two in a row), their
  place stays and is asked for last, and the line says "The vacuum did not send the photos, try again" ("… all the photos …" when some came). Any other refusal stops at once, says itself beside the
  button with the words of a pin's photo, and leaves the button for the photos that are left; so does a picture whose link
  no longer works: its view closes, the line says "A photo could not be loaded, try again", and a focus that was there goes to the button, or to the photo it was opened from while that is still there. When none came and no place is left, the info line "The vacuum no longer has the
  photos of this patrol." stands in place of the button. A tap on one opens the photo viewer without the row of the pills, the kind's glyph and the accuracy:
  the kind of the patrol and when it began. In a fixed view the map gives up the height of one row and
  the button under it from the start, so that it does not move at the tap nor when the tap ends: that line wraps under the button only on a phone, and more than one row scrolls there on its own (the region "Photos"). They have no pins and are not in Photos.
- **The pins of a past clean.** A pin in History asks the robot for nothing: it opens the photo
  the integration saved for it, or says "No photo". While the record itself
  loads or failed, its notice stands at the top of Stage, as the line without a
  map does, and Details is empty; the zones stay when the record comes.
- **The photo viewer:** a saved photo (in the list of saved photos) has star and
  delete, also with saving off; a picture from a pin that is not saved says "This
  photo is not saved" in their row, and a pin without a picture ("No photo", as
  one of a past clean whose photo is not saved) says nothing there; while the
  card cannot tell (the list loads, failed or cannot be read) it shows neither.
  In place of a picture it says
  "Loading…", "No photo", "The vacuum is busy. Try again in a moment." or "The photo is not
  available now" (a pin; a new link of the same photo, from the list, is still
  tried), or keeps an empty frame while new links are asked for
  and then says "The picture could not be loaded" (Photos). A refusal shows in
  the viewer with its photo ("This photo was already deleted." for `not_found`)
  and goes with it when the viewer closes, also after a step to another photo
  (the photo beside the grid of Photos: when another photo is shown there or it
  goes; under an open overlay it leaves that to the overlay);
  one that was never shown there (answered for a photo not shown, or after it
  closed) shows over the photos. A saved photo that is deleted elsewhere while a
  pin shows it says the same as one deleted here, "No photo", with "This photo
  was already deleted.", as the board "Already deleted" draws it. A
  delete is applied when it is answered or the list drops the photo, never on
  the click: from a pin the obstacle then says "No photo" for the rest of that
  view (one that the list dropped comes back if the delete is then refused and
  the list has it again), from Photos the next photo is shown, else the one
  before, else it closes. A question of a delete or an unstar goes when the
  viewer closes. Where the integration says that this user may not delete photos
  (`can_delete_photos`; the card never looks at the user) Delete is dimmed
  (`aria-disabled`, still focusable, described by the line) and the row says once
  "Only a Home Assistant administrator can delete photos."; "Remove from favorites" is dimmed
  too where only its star keeps the photo. An open question goes with the right,
  and a refusal for that reason (`admins_only`) says the same sentence above the pills,
  in place of the line, or over the photos.

## Interaction

- **Tap targets:** buttons are at least 40px high; what draws smaller (the 36px of a choice in its track) reaches over the
  padding round it, and the days of a schedule, 4px apart, touch each other. Exceptions today: the zoom
  buttons and pins of the map (at least 32px). A zone's corner handle and its ×
  are targets of 40px at any zoom, though each draws smaller (a dot of 14px, a
  disc of 26px).
- **Keyboard and focus:** everything that can be used is reached with Tab, in
  the order of reading; a box that scrolls on its own is a region with a name.
  In "Now" and History Tab follows the zones in reading order, List, Stage,
  Details, each block in the order it has in its zone; in History the list
  (or, on a phone with a clean open, the way back, first), the map's pins and
  buttons, then the clean (its heading, facts and timeline), also in three
  columns, where the stylesheet places them. In Photos the filters, the tiles,
  then the photo beside them (its picture's "Open full view", its pills); a tap
  or Enter on a tile in three columns shows its photo there without moving the
  focus, and ← → step only while the focus is in it. A delete there shows the
  next photo of the filter, else the one before, and gives the focus to its
  tile; after the last of Favorites Details is empty and the focus goes to the
  first filter. A kind's filter that loses its last photo goes; All is shown,
  and a focus on it goes to All. The way back shows "‹ History"
  and is named "Back to History" ("Wróć do listy: Historia"): a button named
  "History" alone would be the tab's. The days of the list are groups named by
  their labels, so a screen reader names the day as it enters its rows. On a phone, where the blocks are
  reordered by CSS `order` (the order of the boards), Tab can differ from the
  order on the screen; it is the order of the zones, not of the screen (the
  owner's decision: the markup is the one tree of rule 8). The focus is shown with an outline
  in the primary colour, drawn inside where something scrolls so that it is not
  cut off (History's list, and Photos' grid where it scrolls on its own in a
  card in three columns: one rule); on a photo tile in a dark theme it is white,
  apart from the ring of the shown photo (`--rr-photo-focus`). When content goes, the focus moves to what took its place, not to
  the page; a box that stops scrolling while it has the focus (the window got
  lower and its zone scrolls instead, or the other way round) gives it to the
  box that scrolls now, not to the page; the steps of a last clean that a newer
  clean replaces give it to
  "Details" (to the headline of the last clean without a History tab), if they
  had it, and so does "Show earlier" that a wider card takes away; a routine's
  button that goes while it has it (alone, or with the section, as a routine
  started a clean) gives it to the Clean section, else the map, and never to
  another routine, also where one stays: a repeated or second Enter would start
  it and send the robot out; so does a main button or the button of the dock
  that goes while it has it (a patrol, a drive by hand, offline, the way to the dock), never to the button
  that stays; Find the vacuum that leaves the header while it has it
  gives it to the open tab.
- **Nothing jumps:** the map has its place before its picture loaded, by the proportions
  the browser remembers of it (4:3 the first time, and for the map of a past clean, which is not remembered);
  "Show earlier" opens below its button; the steps of a
  running clean stay at their end until the user scrolls away, also the timeline
  beside the map in two columns; the user's last scroll of either counts when
  a change of width makes the other one scroll, which then starts at its top
  (not where the browser kept it, which may be its end) while the user is away
  from the end; a box that scrolls already is never moved by a change of its
  size then; a new clean starts at its newest step; the history list keeps its
  place when a newer clean arrives; a warning that comes or goes, a clean that
  starts or ends and a change of width remount nothing. The exceptions in
  History: on a phone the list is not there while a clean is open; Stage and
  Details are drawn anew when another clean is shown (never when its record
  goes from loading to ready); and the zones go while no clean is shown and none
  is listed and there is no switch, when the list shows only its notice anyway. In Photos the photo
  beside the grid hides below three columns (an open question goes with it, a
  focus in it goes to its tile) and comes back wider without the focus; a
  question of it also goes when a tap, a filter or the overlay of "Open full
  view" shows another photo there, so that coming back to the photo asks
  nothing and leaves the focus where it is; a viewer open over the window stays, and the zones go while the photos load,
  failed or cannot be read. "Before that" is in one
  place at a time (under the timeline in three columns, otherwise the last of
  List); when it
  moves, a focus that was in it goes with it, to the same clean if it is listed
  there, else to the section; a focus on a clean that leaves it, as it became the
  last clean, goes to the section, or to the Details of that clean where the
  section went too.
- **The photo viewer:** over the card it is a native modal dialog that opens with
  the focus on Close (Back on a full screen). It fills the window up to 600px
  wide or 500px high (the one window-based rule besides `TALL`: a modal covers
  the window, not the card); otherwise it is a box in the middle. In a low
  window (844×390, or a browser zoom, as the card's text is in pixels and a
  larger root font alone does not make it higher) the dialog is the one box that scrolls,
  named by its title and faded at its bottom while more lies below; nothing
  inside it scrolls, the strip included. ← and → step while the focus is in it
  (never the map's keys), a swipe of at least 48px to the side on the picture
  steps, a vertical one does nothing; a click right after it opened (the second
  of the double click that opened it) is ignored. A step keeps the focus on the
  button that stepped and drops an open question of a delete or an unstar; that
  question takes the focus on Cancel and gives it back to its pill; a window
  that crosses the full-screen edge moves a focus on Close to Back, and back; after a delete the focus goes to Close
  (Back). When it closes the browser gives the focus back to what opened it;
  the card moves it only where the browser cannot be right: to the pin that
  now holds the obstacle shown last (its own pin was drawn anew), or in Photos
  to the tile of the photo shown last, else its neighbour, else the first
  filter; opened by "Open full view" in three columns it leaves its last photo
  shown beside the grid and the focus on "Open full view", while that photo is
  still in the filter; where it left the filter (its star removed in
  Favorites) the next photo of the filter, else the one before, is shown there
  and the focus goes to its tile, and where the card became narrower meanwhile
  the focus goes to the tile of the photo shown last.
- **The setting rows:** a row is a button (Enter or Space) that opens its choice
  right under it, one row at a time; a second tap closes it. A choice of a chip
  applies at once and closes the row, the focus staying on the row; the water
  slider keeps its row open. A row that takes no change now is dimmed with `aria-disabled`,
  never `disabled`, so that a focus on it stays. A push that takes the open row
  away (another mode) closes it, and a focus in it goes to the Mode row, what
  took its place; a push that keeps it keeps it open with its new options.
- **The settings sheet** (phone, `ui/settings-sheet.tsx`): the line How to clean
  (`SettingsLine`: the name over the settings in one line, a 24px icon in the
  primary ink and a 24px chevron) stands where the rows stand on wide and medium
  cards: on a phone as the row of a Clean section of its own (`part-settings`, the
  one `Section` frame with its head "Clean"), after the action row, which
  stays frameless under the map, and during a clean after "This clean"; with What to clean it will follow it after a
  divider, inside that one frame. It is a button that opens the
  sheet "How to clean", a modal `ModalDialog` from the bottom. The focus starts
  on Close, Tab stays inside, Esc, Close and a tap beside it close it, and the
  focus goes back to that line. A choice sends and keeps the sheet open;
  the notice of a setting stands at the top of the open sheet (it covers the
  warnings); Clean at its bottom, only while docked or idle, sends and closes it.
  An open suggestion for the rooms takes the place of all between its head and its bottom.
  The line waits (dimmed, `aria-disabled`) as the rows do; a read-only vacuum
  shows it without a button or a way on, and opens nothing. The open sheet counts
  as the rows on screen for the card's read of the mode. A card that leaves the
  phone forms (`narrow`, `split`) while it is open closes it, wherever the line
  stood on the page, and the focus goes to the Mode row. A focused option that a
  push takes away leaves the focus on Close, as the rows give it to what took
  their place; a tap on the mode not read yet, or its line, asks again as the
  rows do. A group without options (the mode not read yet) shows a
  dash, dimmed, not an empty strip. The head, with a notice, and Clean, with the note
  under it, stay in view (sticky) while the rest scrolls between them, and what lies
  below fades above Clean; in a window up to 500px high only Clean stays. The sheet
  tells the stylesheet how high both are (`--sheet-top`, `--sheet-foot`), so that a focus that is
  scrolled to is never left under them.

## Controls

The card has the controls of the first path (start, pause, resume and the way to
the dock and the station's actions, `card/src/ui/controls.tsx` and
`card/src/data/controls.ts`; Find the vacuum, `card/src/data/locate.ts`; the
routines, `card/src/ui/routines.tsx`) and, of the second path, the cleaning settings on
wide and medium cards (the rows of `card/src/ui/settings.tsx`, their words, calls
and read in `card/src/data/settings.ts`) and on a phone (the line How to clean and its
sheet, `card/src/ui/settings-sheet.tsx`), and the choice of rooms on the map
(`card/src/ui/room-choice.tsx`, over the grid that `card/src/data/map-rooms.ts`
asks), the cleaning order of the rooms (`card/src/ui/order-section.tsx` and
`card/src/data/order.ts`), the zones drawn on it (`card/src/ui/zone-editor.tsx`), and the area added to a
clean (`card/src/ui/added-area.tsx` and `card/src/data/added-area.ts`). These
are the rules of the controls, which the pull requests that add them keep; where each control stands is in
[the boards' README](docs/design/card/README.md#the-controls).

- **Two paths.** Start, pause, resume, to the dock and the station's actions
  call core's services with `hass.callService`, as do Find the vacuum
  (`vacuum.locate`) and a routine (`button.press`); settings, passes, rooms, zones,
  the jobs of the dock, a part's counter and a change of a schedule go through `roborock_dashboard/control`. The card writes
  to the vacuum no other way.
- **Only on a tap or a key.** Nothing is sent on mount, re-render, a push or a
  reconnect, and nothing is sent again by itself. The one exception: 5 s after a
  call that went through (not a setting, a part's counter, a change of a schedule, the order of the rooms, a skip, an added area nor Find the vacuum; a partial answer of rooms or zones
  counts, judged by its moment), if it still waits for core's state, the card
  asks once for `roborock_dashboard/refresh` (a job of the dock: unless `dock_task` is known by then, as its
  state says only that the mop is washed); a newer call replaces it, an
  unmount or a reconnect drops it, its answer shows nothing.
- **The actions of a clean** (the board `now-clean-actions-wide`) stand in
  "This clean" under the progress and the tiles, as the pills of the Dock
  section, without a heading; a long room name wraps in its pill
  (`card/src/data/clean-actions.ts` says which). Only with an open clean:
  while the robot cleans, Skip (it names the room, "Skip this zone" or "Skip the
  added area"; only with the feature and a known place), "Add an area" (only with
  the feature; dimmed while the map has no grid with a frame or no picture), "Empty the bin" (not
  while only mopping) and "Wash the mop" (not while only vacuuming), the last two
  with core's switch; a line under them says that skipping the only room of the
  clean ends it. Paused, only emptying and washing. While the dock works, only
  the Stop of what it does. On the way to the dock, one pill, "Back to
  cleaning"; paused on that way the main button reads "Back to cleaning" in
  Resume's place, there is no pill, and the header pill names no room. Once the
  clean is known to be over (the card's own End, or the timeline's last end of
  the task) there is no way back. Away from its room (a trip to the dock, the
  dock's work) the headline and the header pill say the state, not the room; docked with the clean open the headline is "Unfinished". A
  pill that goes while it has the focus gives it to the first pill left, else to
  the main button. Skip and an added area go through the control: they wait for their
  answer whatever is pushed, then until the place or the state changes, 10 s at
  most.
- **No question first.** Each button names what it does: "To the dock" while the
  robot is idle, "End and go to the dock" while a clean runs or is paused, Clean
  with what it cleans and, with several maps, the map. A setting applies when it
  is chosen. A running clean can always be paused at once. The exceptions:
  the reset of a part's counter and Delete of a schedule ask first, as they cannot be undone. The jobs of the
  dock ask nothing: the sentence over each button says what it does, and Stop ends it.
- **A part's hint and its counter** (the boards `settings-parts-states-wide` and `settings-parts-phone`, in the group Maintenance):
  every row of Parts is a button with a chevron, also while a clean runs and with
  `controls: false`; a tap opens a tile under it, one row at a time. It starts with how to
  clean the part (`PART_HINTS` of `ui/blocks.tsx`: general words of our own, never a step that
  only some models allow without saying so). With controls a line follows, then on the parts that
  wear (not `isCleaned`: the filter and all the brushes, also the dock's), in 12px, not to reset the counter after cleaning only, and the
  question, whose `role="group"` holds neither. Cancel, Esc and a second
  tap close the tile, the focus back on the row. As a tile that closes moves the rows under the
  finger, `Question` takes no tap on its first pill in the 500 ms after it appeared or came to ask about
  something else (`about`), here, in Schedule and in the photo viewer; the pill looks as always, and a key counts at once. "Reset the counter" sends
  `reset_part` once: the ring stands in its pill, the question stays and Cancel
  waits until the answer, which closes it. After an `ok` the row waits, with the
  ring in the place of its chevron, until the part's share changes or 10 s after the
  answer (a part at 100% keeps its value, and one without a share, in a unit that
  is not a time, has none to change: both wait the full 10 s), without a notice;
  every other answer is a notice (`part.*`; a lost connection as a timeout). A
  late answer gives it whatever the vacuum did or was told meanwhile, except
  after a newer reset: Pause and the way to the dock stay usable, and where one
  of them fails too each has its own notice (rule 3). Once shown it
  goes like the other controls' notices: with a newer reset, a tap of another
  control, a change of the state, or the connection ready again. One of a reset
  not confirmed (a timeout or a lost connection) also goes, everywhere, once that part's share is higher than when the reset was sent: the
  counter did start again. While it lasts
  it stands under the row of its part (`resetNotice`), where the question
  stood, and is said there alone while that row is on screen (`otherNotices` above the sections). It is the same `WarningList` on a tile in the warnings' tint, announced
  by its `role="status"`, and outside the button, whose
  name and focus stay. An open question of that row takes its place, and closing
  it gives the place back; where the row is not shown (the part is gone, another group, Now) it stands with the other notices at the top there; Schedule, History and Photos do not say it. Until
  the answer a share that ticks or a row gone for a moment changes nothing. The
  state of the vacuum neither ends the wait nor hides the question. A focus lost
  with a row that went goes to the first row.
- **Pending.** While a call of either path is pending, Clean, Resume, the
  starts of the station's actions, the routines, What to clean, Order and the reset of a
  part's counter are disabled; the settings, Pause, To the dock (or "End and go to
  the dock") and the Stop of a station's action stay enabled, except the button whose own
  call is pending: a pending button takes no second tap. A button stays pending
  until the state of core or the setting changes, or 10 s after its call ends.
  Pending lives in memory only: after a remount or a reconnect the buttons
  follow core's state. A new `hass.connection` is a reconnect too, also where no event
  said so: nothing of a call of the one before it acts on it.
- **Find the vacuum** (the board `now-routines-find-wide`): a round button in the
  header, before the battery, on every tab and in every state; none with
  `controls: false` or for a vacuum that is offline. It changes no state, so it
  stands outside the shared pending: it disables nothing, nothing disables it,
  its ring turns until the call settles (one call at a time), a success says
  nothing and asks for no refresh. A rejection is a notice under the tabs, on the
  open tab, until the next tap of it or another tab.
- **Routines** (the same board): the section under Clean, one pill per routine of
  the Roborock app; none without routines, outside docked and idle, while a clean
  is open or with `controls: false`. A routine is a call as Clean is: the same
  pending (its ring in its pill; it ends at a change of state or after 10 s), the
  same refresh, and the pills wait while Clean waits for the robot (dock work,
  updating, building a map) or while any call is pending. A rejected call says
  that the routine may have started.
- **The whole home** goes as the integration's `whole_home` control, and "Back
  to cleaning" as `back_to_clean`; core's `vacuum.start` is left to Resume (but
  for a clean that stayed on the dock, below) and to Clean in an error.
- **The gates** follow the Roborock app. No Clean or Resume while the robot is
  updating, building a map, emptying the bin, washing the mop or going to wash:
  during dock work Clean (Resume while a clean is open) and To the dock stay,
  disabled. In an error the start stays: Resume where a clean is open (`clean_open`),
  else Clean: whole home (a tap sends core's `vacuum.start` and nothing through
  `roborock_dashboard/control`, so a choice of rooms or zones is not used, the
  button says so and the whole-home tab shows); on the way to the dock (`returning`)
  core's start would send the robot to the dock, so the button is To the dock,
  enabled, with no Clean or Resume. A docked vacuum with a clean open has Resume in
  Clean's place, with no What to clean, and To the dock disabled. A note under the
  buttons (`controls.note_*`, from `controlNote`, whatever is pending) says what
  Resume continues, to fix the problem first in an error, or that the vacuum is
  offline (also core's error with the robot's own state `device_offline`), which has
  no buttons and no rows. On patrol and driven by hand there is no button either (no routines and none of the
  dock; Find the vacuum stays): a sentence with the info icon (`InfoLine`, a full text in place of the buttons) says so and where to
  stop it, over the rows of the settings, which wait, dimmed; on a phone the line How to clean does. On patrol the
  picture of the last map stays, without names, pins or a choice, as the vacuum tells no map, with `MapNote`
  under it, in Now and Schedule alike; both stay after the patrol for as long as the integration keeps that picture (`map_before_patrol`). In the mode Mop, when the newest clean (never a patrol) ended more than 72 hours ago and
  Clean could start now (`daysSinceClean`, not in an error), a plain line stands over Clean, and the same over the settings of the phone's sheet; it is advice, never
  a warning, and holds nothing back. Updating, building a map and an error dim What to clean and the
  settings. To the dock is disabled while the robot is docked; while it returns
  there is Pause only; while it goes to wash the running form stays, with Pause
  and no Resume. Without any map only the whole home can be cleaned. A station
  button is there only where core has the dock's switch and it answers (not
  `unavailable` or `unknown`), while the robot rests on its dock (core's state
  Docked) and no clean is open; it is the Dock section's own pill of 13px (the
  boards' `now-docked-*`), and the same button as Clean and Pause draws it. While
  its switch is on the button is its Stop ("Stop emptying", "Stop washing",
  "Stop drying"; for a wash only "Stop" while `dock_task` names a job of the dock; in the primary tint) and turns the switch off. A Stop never
  starts and a start never stops (`stop` and `press` of `useControls`, each checking
  the switch), and a tap does what the button read when it was pressed: a button that changed under the
  finger, the second click of a double click on a Stop, a held Enter and,
  for 1 s after a button was a Stop, any press of it do nothing (`useStopGuard`, with the
  time from `justStopped` of `useControls`, so also where the button moved; judged at the
  press, nothing is drawn for it).
  The same holds for what takes the place of something else: where Clean, the editor of the
  order and the suggestion for the rooms stand in for each other, also in the sheet, a tap or key
  on a button counts only when it began on what is there now, 0.5 s or more after that came
  (`useSwapGuard` of `ui/press.ts`), also after an answer that nobody tapped for, and for a held key.
  For a double tap there is one rule for the whole card (`useTapGuard` of `ui/taps.ts`, called by Shell), so nothing
  that opens, closes or moves needs a guard of its own: a press within 0.5 s of the release of the one before it, and within 24 px, does nothing,
  from its touch to its click, when another control stands there than at that press, or the same one for something else (by its
  name), unless that control stood under that very place already. The next quick taps are dropped too, until a pause of 0.5 s.
  Always counted are the same control again, a tap elsewhere, a tap after a scroll or a key press, a room or pin of the map right
  after a press on the map (a room, a pin or the free map; after any other control they are judged as the rest), and what
  keys and assistive technology press. A held Enter on a row of settings or a button with words presses it once (`onceHeld` of `ui/press.ts`). A switch, and a button whose name tells the state that its own tap changes (`data-toggle`: the
  star of a photo, Show earlier), stay the same control. What stops,
  pauses or sends the vacuum home is never held back so, wherever it stands: Pause, End, To the dock and every
  Stop of the dock take a tap at once. Such a button says so itself (`halts` of `ActionButton`; `HALTS` of
  `data/controls.ts` decides it for each kind and `halts` for each pill, neither of which can be left out). On the dock of a wet-dry vacuum Pause and Stop come where a start
  was pressed, so there a Pause or Stop pressed within 500 ms after the buttons or a notice changed is dropped too. The buttons are
  disabled (as Clean is) while the robot updates or builds a map. There is no
  "Mop drying off" row: the time left shows only while the dry switch is on, the
  moment its button reads "Stop drying".
  Dock work, a clean and a pause change nothing of the settings; the other
  states in which the integration refuses a setting (going to a spot, being called, locked, unknown) are not gated by the
  card and give the `refused` notice.
  The gates are for the user's sake: the integration checks its own command
  again, and core and the robot check core's services.
- **Where core's start must not go**, Resume is disabled: docked or idle while
  core's start would send the vacuum to the dock (but docked and at rest, charging or
  full, Resume is on and goes as `back_to_clean`: the clean stayed on the dock, with the same
  look, note and pending, and the notices of "Back to cleaning"); while the open clean is known
  to be over (docked, idle, paused, error); and paused or in an error (there
  Clean too) until the live data is there. It comes back with a push that says
  otherwise: the live data, the way over, a later start or resume in the
  timeline, or core's next poll closing the clean. A clean is known to be over by
  the card's own End or by a task end of the timeline, and neither counts for
  good: at the first live push 150 s (`CLEAN_OVER_MS`, longer than core's status
  can be old while its polls succeed) or more after the tap, or after the card first saw the task end,
  that still says the clean is open, it stops counting, in any state. The End is
  also forgotten when it was refused, when a push shows no open clean, and when a
  clean runs again after the state had left cleaning. Without a push nothing
  changes; there is no timer.
- **Notices.** A refusal, failure, timeout or partial change is a notice in the
  warnings (rule 7) that names what may have happened. It is the only notice:
  a service call asks the frontend for no toast of its own. "This clean can no
  longer be resumed." stays over a change of state, until the next tap, a clean
  that runs, a reconnect or another vacuum.
- **Read-only dashboards.** Controls are shown by default; the card option
  `controls: false` hides every one of them, the setting rows and the buttons of
  the parts included (their rows then open the hint alone), and the card then reads
  nothing for them. The one exception is the open Settings tab: its rows are plain
  too, but it has the integration read the values, as there is nothing to tell
  without them.
- **The setting rows** (the boards' `now-settings-wide`): Mode, Suction, Water
  and one row of Passes and route (Route or Passes alone where only one is
  there), above the buttons of Clean, as the payload's `cleaning` lists them
  for the current mode, in the order of the app's tabs. SmartPlan and Customize
  show Mode only, with the line that the mode sets the rest itself; on a robot whose rooms
  have settings of their own Customize has one more row (below). Passes the
  robot does not keep are hidden until rooms and zones send them. Values are
  named as the app names them (`valueText`: "Max", "Low, 5", "×1, standard"); a
  code without a word is its number, a value not reported a dash, a current
  value outside the options presses nothing and is named, a mode outside the
  modes is named and presses nothing. The water of a slider robot (every option
  221 to 250) is a native range with the marks 5, 15 and 25; any other list is
  chips. `editable: false` shows plain label and value rows: no button, no
  chevron, no choice. A push that removes the open row gives a focus in it to
  Mode; one that removes a focused option of a row that stays gives it to that
  row's button.
- **Several settings in a row** (the boards' `now-controls-states-wide` and
  `now-settings-sheet-phone`). A choice made while another is on its way waits its
  turn (`data/setting-queue.ts`), and a newer one of the same row replaces the one
  that waits. The row shows the last value tapped with the ring, dimmed while that value only waits (also behind
  another one of its row on its way), and can be tapped again. Only a pending mode dims rows: the suction,
  water, passes and route, which depend on it. While a choice is pending
  Clean, Resume, the station's starts, What to clean and the routines are disabled. Pause and End drop the
  changes not sent, without a notice; any other change dropped says so
  (`settings.not_sent`).
- **The settings of each room** (the boards' `now-room-settings-*`; `ui/room-settings.tsx`,
  `data/room-settings.ts`). In Customize one row under Mode, "Room settings", with its own line
  under Mode; its value counts the rooms without settings, and is empty with none. Open, it lists every
  room of the map by name, whatever is chosen on the map, with its settings in one line; a
  room without any says so, with the defaults. A room opens all its choices at once, one
  room at a time, and stays open on a choice; the first change of a room without settings
  saves the whole set, and a line says so. The ring stands on the option chosen, on the
  room's row while that is closed, and on the row of them all while it is. While the vacuum
  is not free, or a start is on its way, the rooms still open, to look at them, dimmed, with one line that says until when; they are
  dimmed too while a change of the mode is on its way. Being read is a dimmed dash, not read
  says "Not read" and a tap asks again. No row where the map has no grid of its rooms, as What to
  clean says that they are not known. A focused part that goes gives the focus to
  its room, else to the row of them all. An open room does not stay open on another map.
  The changes of all rooms share one row of the queue and one notice, and unlike that of
  another setting the answer to one is told also after a newer choice or a change of the
  vacuum's state, as a write may take a minute.
- **The suggestion for the rooms** (the boards' `now-room-suggestion-*`; `ui/room-advice.tsx`,
  `data/room-advice.ts`, `format/room-advice.ts`). "Suggest settings", the tinted button above the row Room settings, open or not, not with Zones,
  waits as the list does, and while a change of a room is on its way. What it opens takes the place of
  the Clean section on wide and medium cards, as the editor of the order does, and on a phone of
  what the sheet holds, with the way back in the head and Save and Cancel at the bottom.
  - Nothing is sent before Save, and Save is one request with the rooms that change. A
    goal changes only the passes, never of a room that the user changed or left as it is.
  - A row has the levels of the suction, the water and the passes in columns, one reason
    under the name, and in words what no level shows. What differs from now is in the primary
    ink with a dot before it, which the line under the goals explains, and its accessible name says both values. A reason names the value and why ("Max: kitchen"); a
    reason that the card does not know is left out. A goal that gives the same as Usual waits, with a line
    that says so, but not before the past cleans told something.
    What a room keeps of its settings is named (`own`), only while it still has it. Nothing is called basic
    where the room has or keeps all its settings, nor in the note over the goals. A room without a reason says
    "No change" where nothing changes, else nothing.
  - A goal shows a time only when every room has one as it is to be cleaned, dry or with water:
    never the sum of some rooms.
  - Save waits, with a line that says why, where nothing changes, where the vacuum has no place for
    the rooms or is not free. A refusal or a missing answer keeps the draft.
  - The draft is in memory only and stays while another tab is shown. It closes with
    another map or version of its rooms, another mode or vacuum, with Zones chosen and as a clean begins. Settings changed elsewhere do not close it: it is compared
    with the new ones, and a notice asks to check and save again, not where they are what a save of its own
    left. A room that became dry elsewhere stays as it is, also where the user had changed only its suction,
    passes or route: only who chooses its mode or its water gives it water. A room that the card keeps by itself
    has no "Leave as it is". On a phone
    the line How to clean reads "Suggestion for the rooms" instead of the settings while a draft waits.
    Which room is open is not kept between the sheet and the section.
  - The focus goes to its title, and as it closes back to the button that opened it.
  - Polish calls the passes "przejazdy", everywhere.
- **Deleting the settings of all rooms** (the boards' `now-room-reset-*`; `ui/room-reset.tsx`, `resetRooms` of
  `data/controls.ts`). The last row of the open list, in the ink of an error with the icon of Delete, only
  where a room has settings of its own; it waits as "Suggest settings" does. Where the integration says that this
  user may not delete them (`can_reset_rooms`; the card never looks at the user) the row is dimmed as a disabled
  row, with one sentence right under it that says why, and opens nothing. It opens a page in the
  same place as the suggestion, by the same block (`ui/room-page.tsx`).
  - What cannot be undone for several things at once asks so: a warning that names them all, a
    switch that wakes the red button, and Cancel, which has the focus. The switch is off each time
    the page opens, and goes off when the settings change under it. The page closes as the sheet closes,
    another tab opens, the card changes between the sheet and the section or the page of the browser is
    hidden, but not while it is on its way.
  - While it is on its way the button has the ring, and the switch, Cancel and the way back wait. The page stays until
    both steps are over, though the first takes Room settings away, and then closes. The changes of
    other settings wait for them.
  - A change of the mode that did not go through says what every such change says. Only the mode
    changed: a notice says that the settings are still there. Without an answer to the
    deletion, or after a lost connection, the card reads them once and says what it found, or that it is not
    known; with none left it says nothing. The notice stays until a clean runs or another setting is
    tapped. It is in memory only, so it is also lost when the page of the browser is loaded again, when
    another vacuum is chosen in the card and when the view of the dashboard is left, also between the two
    steps: the mode is Vacuum then, and nothing says that the settings stayed.
- **The settings of the zones.** With Zones chosen, on a robot that starts zones with
  settings of their own, that row is "Zone settings" instead: one set for all the zones, in
  the shell's memory by vacuum, from the defaults, its summary always in view. A choice sends nothing and has no ring; the
  row waits as What to clean does. What the robot no longer offers falls back to its default.
  The mode follows from the codes chosen (`zoneChoice`), as that of a room does from the robot's
  table: Vacuum with water is Vac & Mop, without water it is Vacuum, suction off is Mop.
- **Clean in Customize.** Rooms and zones start with these settings where the robot takes
  that, else as in any other mode. Rooms wait while the settings are not known; the
  whole home never does, and zones only while the modes of the robot are not known. A note under the buttons (in the sheet under Clean) says that the settings were not
  read, or names the rooms that will be cleaned without settings and what they get; for the whole
  home it promises nothing, as the vacuum decides. A start goes with the settings shown at
  the tap, also when it waited for a read, and no change of a room goes beside it. Where the mode went into or out of Customize during that
  wait nothing is sent, and a notice says so. One refused because the
  settings changed shows the new ones and sends nothing more.
- **The settings of the dock, the carpets, the floors, the vacuum itself and its camera** (the boards' `settings-*`; `ui/setting-list.tsx`, the
  rows and words of `data/device-settings.ts`). A row names a setting and its value,
  without an icon (its section has one). The tab shows one group at a time (rule 2, `ui/group-list.tsx`); a vacuum with one group has no
  list of them. A setting that is on or off is a switch: the whole row is
  the button (`role="switch"`), at least 56px high with a line under its name that says what
  it does, always there, and at the camera, in the same line, what turning it off turns off too, only while the vacuum has a row for that. A tap sends the opposite of what the row showed as it was pressed,
  and nothing when a push made it so before the click or the row had no value yet when pressed; a held key sends once
  (`usePress` of `ui/press.ts`, which the Stop of the dock uses too). The volume is a slider (`StepSlider`, the
  water's): the row opens it under itself and tells the step it is moved to, a release sends that step, and leaving it, also
  by Esc, sends the step the keys moved it to; the row stays open as a step is sent, and a value between two steps is told as it is, with the thumb at the nearest one. Any other row is a list: a tap opens its values right under it at
  every width, never a sheet, one row at a time across the tab; each value is a button of at least
  44px with its note under it, `aria-pressed` and a check at the one the vacuum has.
  A tap applies it and closes the row, Esc closes it, and the focus goes back to the
  row both times. A focused row that the vacuum no longer has gives the focus to the
  next row, else to the one before it, also in another section, and with no row left
  to the open tab. In the narrowest cards a name keeps its words whole and its
  value goes under it. A value the vacuum has that is none of the options presses
  nothing, and a row without options is plain. "At a set time" opens a field and "Set" under it:
  only "Set" sends, it is off while the field is empty, the check stays where it was
  until then, and a push does not change what is typed, with one exception: a new
  read of the row that fails leaves it without a value and so without options, the
  row closes and what was typed is gone. The field starts from the last
  time known. A period has two fields, From and To, and one "Set" that sends both ends: it is off while an end is
  missing, both are equal or the period is shorter than the setting takes. A line says that the ends are equal, that the
  period is too short or that it ends the next day, and nothing while an end is missing.
  In its row it reads "22:00–07:00", and Off while it is off. Opening the tab or another group, a return to the page and a new connection while it is open, has the
  integration read what core does not have of the shown group (`useDeviceSettings`; also when rows that were read turn to `unasked`, as after a reload, and at most twice more when a request brought nothing; no timer, so a return within the 10 s after the last read shows the values held): a row
  being read is a dimmed dash and no button; one not read says "Not read", and
  a tap asks for that row again and opens nothing. A change goes through the queue of
  the cleaning settings and waits as they do, but Pause and End keep it, and an error or
  dock work do not hold it back, nor does a clean where the integration does not say so. A row
  that is `blocked` (a clean is on, no map is saved, obstacles are not recognized, another option of the camera is off, live video waits to be
  confirmed) keeps its value, dimmed, and neither
  opens nor sends; the section says why once, above its rows, in the words of the first row that waits (`deviceBlockText`, which goes by the row: photos and care around pets
  have words of their own). Only what a single row waits for says so right under that
  row, not dimmed with it: `app_only`, for what can be changed only in the Roborock app (the voice assistant turned off, recognition or care around pets). That of the photos names them, and stands above their section
  as the others. A row without options only shows its value and waits for nothing: no reason of `blocked` dims it or is said, also not `admins_only` (an update or being offline dims it as any other). A change of a blocked row that waited is
  dropped at its turn, with the notice; one whose value the row shows by then, as another option took it along, goes without a word. One not read can still be asked for. Where only an
  administrator may change the group (`admins_only`, told by the integration for this user; the card
  never looks at the user) one line says so above all the columns, beside the list of groups on a
  wide card and under it on others, and no section repeats it; the jobs of the dock stay open. Under "On
  carpets" a line says that another choice hides the rows of vacuuming carpets, while
  they are there and the row can be changed. With `controls: false` there are no switches (On and Off as
  text), no dimmed rows and none of these lines. Who may only read a group reads it in the same plain rows, in full contrast and
  without chevrons, under that one line; a row that was not read can still be asked for. While the vacuum updates or is offline
  the rows keep their values, dimmed, neither open nor ask, and an open one closes;
  the header says why.
- **Next clean** (the `now-docked-*` boards, its states on `schedule-states-wide`; `NextClean` of
  `panels/now/next-clean.tsx`): a section of "Now" over the last clean, also with `controls: false`. Its headline is
  when the vacuum starts next by itself ("Today, 21:00", "Tomorrow, 07:30", "Saturday 12 Dec, 09:00"), always the
  time of the vacuum; under it what it cleans and in which mode. Cleans that are on and whose time
  cannot be read are never left unsaid: a line counts them ("Not counting 2 set up in the Roborock app."), and
  without another one the headline is "Set up in the Roborock app". "Schedule" beside the title opens that
  clean in the tab, or the list where the next one is not known; a form there with changes, or whose Save is out, stays. The section is not there without either, thus also during a clean,
  and while the schedules are not known: "Now" says nothing about it, the tab does. A focus in
  it goes to "This clean" when a clean starts, else to "Details" of the last clean; "Schedule" gives it to the
  row it opens, on a phone to the way back, and to the list where it opens no clean there.
- **The rows of the schedule** (the boards' `schedule-*`; `EntryRow`). Two targets, none inside
  the other: the switch, 56 × 44px, and the rest of the row, which opens the clean. Where there is no switch, On or
  Off stands as text, and a triangle for a clean that the vacuum does not accept, with the
  reason in the warning ink in place of what it cleans; how many of its rooms are gone from the map stands
  under what it cleans in the same ink. One that only the app can set again says that in both places, and
  nothing of turning it on. The switch acts at once and moves only with the live payload: its ring stands
  until the answer, also through a push, and the other switches and Delete wait, dimmed. There is no queue, and nothing is
  sent again (`useScheduleControls`, held by the shell, so that a change and what it has to say outlive a look at
  another tab). One that is off and cannot be turned on waits, dimmed, with the reason under the row and in the opened
  clean; an unknown reason has no words. An opened clean says that it can be turned off, on or deleted here
  only where that holds. While the rooms of the current map are not known, a clean of
  rooms does not say why it cannot be changed. Without the right to
  change the schedule one line over the list says so, all switches are dimmed and there is no Delete, no form, and Add is dimmed. With
  `controls: false` On and Off stand as text, without that line. What a change has to say stands at the top of the tab, one at a time, until the next change, the
  next version of that clean or a new connection. **Delete** stands at the end of an opened clean and asks first
  (`Question`), with the focus on Cancel; Esc and Cancel give it back to Delete. Once the clean is deleted the focus
  goes to the next row, else to the list. The rooms of a clean are drawn as Clean draws the chosen ones, but take no
  tap, and never touch what Clean will clean. Rows stay while they are read again; what
  was not read is never shown as "no cleans". A clean deleted elsewhere closes, and the focus goes
  to the row shown last, else to the first one.
- **The form of a schedule** (`panels/schedule/form.tsx`; the boards' `schedule-*`). A clean that can be
  changed here opens as the form, and Add opens an empty one, once the integration told the modes; the rest stays text. The
  form changes a draft (`data/schedules.ts`) that the shell keeps by vacuum, so it outlives another tab, another
  vacuum, another width and a reconnect; only Save sends, once. Without a change of the user's the draft
  follows the list and the map; with one it stays whatever comes, also when its clean is gone, and out of sight while the user may not change schedules, whichever clean is looked at then. While it has changes the other
  rows, Add, the way back and every switch, also that of its own clean, wait with one line
  ("Save or cancel the changes first.", under the title of the list, on a phone under Save), as a switch would give the clean another version and Save would be refused.
  Save waits only for what a line under it names (or, while the rooms of the map are not known, the line of
  What), never for a change of the user's; the place of that line, as that of the nearest date, is always kept, so that
  nothing of the form moves under a second quick tap. On a phone it names what Save waits for first, else why the way back
  waits. While a change of another clean is out Save waits too, dimmed and without a line: the ring of that clean's switch
  in the list says it (on a phone one step back). Save reads "Save and turn on" for a clean that is not on. While it is
  out the whole form waits, for up to a minute and a half, as it was sent: a push changes nothing of it. A saved clean is open
  then, without a notice unless it is off, is not accepted or has other settings than those chosen. Any other answer keeps the
  form with one notice at the top of the tab, and nothing is sent again by itself (`afterSave`): after a clean that
  changed or was stored at another time or place the next Save replaces what the vacuum has now, after one that is gone it makes a new
  clean, and after a change of the map the rooms are to be chosen again; one that was not confirmed stays the same clean. Of one
  stored elsewhere the notice says to delete it unless it is known to be off. A form without a change of the user's takes over a clean that
  somebody else changed, so that "Save and turn on" undoes nothing. Once the list has the clean as the form shows it, the form is done as after a
  saved one, also when its Save was not confirmed. What a Save has to say stays with its draft, else with its clean, through a reconnect and
  another vacuum, until the next Save, Cancel or a change of that clean here. Without a changed draft it goes also with another version of the clean and
  as the user opens another one, taps Add or goes back to the list. On a phone, where no row stands beside the form, that notice has a second line with what
  the vacuum has now ("On the vacuum now: …"), where it differs from what was set; it comes with the notice, so nothing moves later. Cancel drops the changes: a new clean gives back what was open before it and the focus
  to Add; on a phone the list comes back. On the map the rooms of the draft have checks, no
  numbers, and never touch what Clean cleans; the hint to tap them is not there while no tap is taken. On a phone Save and Cancel stick to the bottom of the
  window as the last thing of the tab, so that nothing stays under them; under the map of a medium card they stay, with Delete, at the bottom of the view
  once their column is in it (under a map that fills a low window they are below the fold). The question of Delete stands there with them, so that nothing scrolls as it comes and goes;
  only in a window lower than 650px, in the panel view 780px, they do not stay then. What the keyboard reaches stops above them, as above Clean in List while the settings of the rooms are open.
- **How often a clean of the schedule runs** (When of the form; `RadioTabs`). "Chosen days" and "Once" are a change like
  any other, and going there and back loses no day. Once has no date to choose: the line of the nearest date says it, the
  first that is at least 2 minutes away, worked out by the vacuum's clock at every drawing, never by the browser's. The form draws itself anew as each minute begins, so the
  date moves by itself, but not while its Save is out. That very date goes with Save, and the
  integration says whether it still comes next. When it does not, the form stays, with the new date and a notice; only where the clock of the
  device is wrong by minutes the date is the same one, and a second Save is refused too. The days stand unseen in their
  place meanwhile, so that nothing moves with the choice. Without the clock of the vacuum the choice is not there, but for a
  clean that runs once already, whose Save then waits with the reason. One of the app opens in the form also when its date
  has passed: "This time has passed." stands then in the place of the days, and the line of the date reads "After saving: …", as
  nothing starts then before a Save, which puts the nearest date in its place. A stored date is still to come
  today until its time, tomorrow and the day after, and any other has passed (`daysAhead`, as the integration counts): for that notice,
  the list and another clean at the same time, which counts by the day of the week of its date while that is still to come.
- **The jobs of the dock** (Cleaning the dock, in the group Maintenance; the boards' `settings-maintenance-*`; `DockJobs` of
  `ui/controls.tsx`): "Clean the tray" and "Drain the vacuum's tank", each a pill without
  an icon under a sentence of what it does. A tap sends the control once. The pill waits
  while the job is `blocked`, while the queue of the settings is not empty, while any
  other call waits, and while the vacuum updates or is offline; it keeps its ring until
  `dock_task` names a job or the wash that began is over, or 10 s after the answer. While
  `dock_task` names the job, a line over the sentence says what happens and the pill is
  Stop, neutral as on the boards: it turns core's `mop_washing` off, never on, also with a
  full queue; the other job, Clean, Resume and the routines wait. While the job is not
  named there is no Stop here, and the Dock section's "Stop washing" ends it. One
  `useStopGuard` holds both pills, so that neither starts within a second after the Stop of
  one went. One line at the bottom: why they wait (of two reasons the first of not on the
  dock, the dock at work, the dirty tank), else, while the mop dries, that the drying starts over. A notice says
  what an answer means (`actionNotice`); it is left out where the dock is known to do the
  job by then, and goes once it is. None of it with `controls: false`.
- **The notices of the settings.** Each setting has one of its own, a newer one in
  the place of its older one; they stand beside the notice of a button and of the
  reset of a part's counter. A choice that waits is pending until it is sent,
  replaced or dropped (above); one on its way until its answer, a lost connection or
  another vacuum; one answered `ok` until the shown value of its setting changes, its row
  goes, the connection or the vacuum changes, or 10 s passed. A change of the
  vacuum's state ends none of them. Every answer but `ok`, `partial`
  included, ends it at once with its notice (`settings.*`: not confirmed,
  busy, not changed, not sent, partial with both lists; a failure and a refusal of Home
  Assistant are `controls.failed_plain`, a lost connection as a timeout). The
  notice belongs to the vacuum and the moment of the choice, not to its pending
  entry: a push that ended the pending choice does not hide it; the card gone,
  another vacuum, a change of the state or connection (also one that came back
  to the same state), a newer choice of the same setting
  or a tap of a button does. A tap on the option already pressed sends nothing.
- **The unknown mode.** On a robot with Vac followed by Mop whose mode is not
  read (`mode` null), Mode is a dash, dimmed and closed, with the line "The
  vacuum hasn't told the mode yet."; rows with no options are dimmed; the others
  work. A tap on Mode or on its line (not in an error or while the robot
  updates) asks the read
  once more (`ask`), under its gates; a busy, unavailable or timed-out answer
  leaves Mode as it was and sends nothing more. A tap while the card's own read
  runs waits for it and asks once when it settles, only if it told no mode and
  the gates still hold then. Mode null on a robot without Vac followed by Mop
  is a dash, enabled, nothing pressed, no line.
- **The card's read of the mode** (`useCleaningRead`): only while the rows are
  on screen (`useVisible`) and `modes` has Vac followed by Mop; once when they
  come on screen, then on a change of the values of the live `cleaning` that
  the last answer did not bring, or when core's vacuum turns to cleaning
  (also from paused, one more read after one in flight; no other change of its entity), and on a user's tap on the unknown mode. Never on a re-render or another live
  payload, never with a call of either path pending, never in an error, without a state of the vacuum or with
  `controls: false`, at most one in flight. An answer's `cleaning` is shown
  until the next live payload; one of another vacuum is dropped. A tap while
  it runs waits for it and is sent once when it settles, whatever its answer:
  the user's request, not a timer or a retry. A mode changed in the Roborock
  app while the robot is docked, with equal values, shows the old mode until
  the settings are opened again or a clean starts.
- **The last values.** A regular mode button sends the suction, water and route
  of the last regular mode the card showed (`last`, per vacuum, in memory
  only), taken when the call goes: the regular mode shown then counts, also
  one a read that the choice waited for brought, with the values the vacuum took in that mode and does not show yet. SmartPlan and Customize send
  none.
- **The water slider** sends on release of a pointer; keys move it and send on
  Enter, on blur or 1 s after the last key, at most once per value; a push
  that changes its value (also from one value outside the steps to another),
  a block of the settings, a press of a pointer and an unmount clear that
  wait, so nothing keyed is sent during a drag, and
  nothing is sent after an unmount. A press that moves nothing fires no change
  (a click on the thumb, a drag back to where it started): its release sends
  the step shown when the keys or a drag moved it, and the first step on a
  click there while the value is outside the steps; `sent` keeps the change that may
  follow from sending twice. Only the release (or the change) of a press of
  the main button that began on the slider, while the settings were not blocked, sends;
  a push or a block of the settings ends the press, so the rest of that drag
  sends nothing, and a cancelled press drops what it moved and sends nothing,
  also by a change after it. Keys during a press start their wait only when the
  press ends, and Enter during a press sends nothing.
  No value reported (a dash) is not outside: a click alone sends nothing.
  While a press of the main button is on (not while the settings are blocked), a
  bubble over the thumb (`.setting-bubble`, the pressed chip's surface, 12 px,
  over what lies above the track) shows the step it stands on in the words of
  the row ("Medium, 15"), and the thumb has a ring of the primary colour; the
  release, a cancel, a push or a release of that pointer away from it ends
  them (not the release of another finger); a second finger on the slider
  leaves the press of the first alone. The Water row
  shows the step the slider was moved to (by a pointer or keys) until the
  robot's value comes; a press that ends without a send (cancelled, or ended
  by a push or a block) shows the robot's value again.
  `aria-valuetext` is that text too. While the robot's value is none of the
  steps (not reported, or an old level), the slider has no fill and no thumb
  (`.unset`, the boards' "Water not reported") and no bubble until it is
  moved (from there the keyboard starts at step 1, not drawn: ArrowRight gives
  step 2). The bubble's point over the thumb slides from its left edge (step
  1) to its right edge (step 30), so it never passes the ends of the slider.
  While the settings are blocked (an error, a pending mode) it takes no change;
  after a send the thumb, its `aria-valuetext` and the row stay on the step sent
  until that change ends (not on the robot's old step), then show the robot's
  value, and another step can be sent meanwhile. A
  chip's `aria-pressed` is the vacuum's value; the pending option has the ring.
- **A choice that waited for the read** is checked again against the read's
  answer when it settles: one the mode told does not offer is not sent, with the notice.
- **Where the section stops.** In an error the section shows the rows dimmed
  beside its buttons and note; while the vacuum is unavailable the section holds
  its note only, no rows, whatever settings are still held, and no read; with
  no state of the vacuum, nothing.
- **The drawn map** (the boards `now-map-*`; `ui/map-drawing.tsx`, `ui/map-moving.tsx`) of Now, Schedule and History. From below: the floors
  with their patterns, the carpets, the way, the furniture, the dirty places and the walls, the zones and walls of the layer, the icons of the
  dirty places and of the furniture, the names, drawn zones, the dock, the pins and, over everything, the robot. The robot, the dock and the icons take no tap: it is of the room under them.
  The dock is seen from above: a green tower with a white bolt, which stays upright, and a light ramp under the robot. The place that the vacuum is sent to is a pin in the primary
  colour with a white eye, over the names; a pin that stands for several obstacles is slate, so that the two are never taken for each other. On a phone the pins are drawn 26 px wide in their button of 32 px
  (`PHONE_PIN`). The icons of the furniture are flat, without an outline: dark in a room with its colour, in the ink of a grey room's name (light in the dark theme) in one that is grey and, on a map with rooms, outside every room, which goes by the painted shape of the rooms, holes that the outline fills included. In the dark theme a light band lies under the dots of the way.
  Core's picture is only the fallback, shown when there is surely no drawing: never while one is on its way, when
  the frame is kept or the last drawing of the vacuum stays. Nothing below the map moves as one takes the place of the other, as the tab or a version changes or on a reconnect: while a drawing is on its way the legend of the dirty places keeps the
  height that it had with the last one of that vacuum and map (`legendRows`, in memory only), and during a clean, once it is there, until the clean is over, also when no place is left. The one exception:
  a first dirty place that turns up, also with the first load of the page.
  A drawing that comes during a drag, a pinch or a turn of the wheel waits for its end, and no tap that began meanwhile counts.
- **Dirty places** (`ui/dirty-places.tsx`; the boards `now-map-dirty-*`): a soft brown area that moves with the map, and in its middle a
  brown disc with a white ring, 22px beside the narrowest pin, of one size at every zoom: dots for dry, a drop for wet, so the colour is never the only
  sign. The disc or its ring has 3:1 on every floor and room colour in both themes; the edge of the area has less, as it is no sign of its own.
  The names keep clear of the icon, the pins lie over it, the icons of the furniture give way to it, and of two that would lie on
  each other the first stands until the map is enlarged; one whose middle lies beside the drawing has none, as furniture there has none. No tap and no photo. The legend under the map ("Dry dirt: 1") has only the kinds
  there are and tells a screen reader; not known is no row, never 0. None on patrol, with When cleaned, on the map of a patrol and on Schedule.
- **When cleaned and the layers** (the boards `now-map-layers-*`, `now-map-menu-*` and `now-when-cleaned-*`). Hidden names
  are gone where they only read, and stay in Rooms and in the editor of the order, where they are the
  buttons; the switch keeps the user's choice, and the button does not call them hidden there. In Rooms and in that
  editor the obstacles have no pins, which would cover the rooms to tap, and no switch in the menu; they come back with Whole home. Hidden obstacles
  have no pins, names do not make way for them, and an open view of one closes. When cleaned
  (`RoomTint` of `ui/room-choice.tsx`, `WhenCleaned` of `panels/now/when-cleaned.tsx`,
  `format/room-age.ts`) colours the rooms in one hue, dark (0–1 days) to light (7 or more), hatched where it
  is not known, with the words under the names, near-black without a shadow on the two light steps, also with
  the names hidden. The words have 4.5:1 on every colour, over any place of the picture. They take a second
  line where one would cut them and no name loses by it, never a third, and end in an ellipsis where that is
  not enough; no word is broken. In a room too low for the name and its words they stand on one line
  ("Hallway · today"), and where that is wider than the room too the words stand alone (`inLowRooms`), the name being
  there for a screen reader. A name that is cut is cut inside its room (its words are not cut for that, only where the neighbours leave no place), so that nothing lies on a wall or on the colour of the next room. The boxes of two rooms never meet, as each takes the taps of its room
  (`nameBoxes`). While it is on no room is dimmed, as the colours say something: a chosen room has its check, the
  room of a clean its ring. While the figures load, could not be asked for (the shared
  `ErrorNotice`, with its reason) or cannot be read, a line under the map says so and the map stays as it was,
  never "no data". The words are of days only: never clean, dirty, fresh or overdue.
  The walls and the lines of open doors are then the same in both themes: near-black with a white edge on both sides, so that they part any two
  colours. Neither the furniture, the floors and carpets nor the dirty places are drawn, nor is the legend of these, which is gone while the figures load too; their switches stay as they are.
  The switches Furniture, Floors and carpets and Dirty places are each there only where the drawing has some of it (`planLayers`), on at first and
  named by the button while off; without the floors and carpets a room keeps its plain colour and the marks of what stands in it. The full screens follow them.
  Turning When cleaned on changes no choice; the button that selects goes to Rooms with exactly the rooms of
  its count, and is there only where they could be chosen by hand, so not while a page of Room settings
  stands in the place of Clean.
- **No-go zones and walls** (`ui/map-limits.tsx`; the boards `now-map-limits-*`). The last switch of the
  menu, off until turned on and then kept; it is there only when the map has any or one kind is not known while another is, also without the grid of the
  rooms, and the button never calls them hidden. They lie over the dimmed or coloured rooms and under the
  names, pins and drawn zones, are drawn whole also past the map, as far as the frame of its view, take no tap, and stay in the full screens where zones or an area are drawn.
  A no-go zone has a full red line and a no-entry sign, a no-mop zone a dashed violet one and a crossed
  drop, a wall a thick red line with a bar at each end, all with a dark edge and in the same colours in every
  theme; never hatched, which means "no data". Lines and signs keep their size at every zoom, and a zone narrower than 24px has no
  sign. The sign stands in the middle of its zone, or, where the frame of the whole map would cut it there, in the middle
  of the part in that frame, at every zoom; a part too small for a sign leaves it in the middle of the zone, where the
  frame may cut it. The legend stands right under the map, above that of When cleaned: the kinds
  there are with their counts, after them the zones without carpets and the thresholds, which only a drawing tells and which have no row where they are not known, and a line that they are from the last reading of the map and are changed in the
  Roborock app. The drawing itself is hidden from a screen reader, which reads the legend. Not known is
  never shown as none: a kind that is not known stands in the legend as "No-mop zones: no data", also when the
  map has none of the others; with none of the three known there is no word of them, and a switch only where the drawing has a threshold or a zone without carpets.
- **Choosing rooms** (the boards' `now-rooms-states-wide` and `now-docked-*`;
  `ui/room-choice.tsx`): What to clean offers Whole home, Rooms and Zones (see
  Drawing zones), only where Clean is offered. The room names are on
  the map of Now while the grid of its rooms is known, unless the user hid them (see When cleaned and
  the layers), each in the middle of its
  room (the label the integration gives, the room's most inner point), white, and
  grey on a room that is dimmed. Outside Rooms (Whole home, and while a room
  clean runs, whatever is chosen) they are read only: plain text, no focus, no
  tap (`pointer-events: none`, so a tap goes through to the map), no check;
  without the grid, or with `controls: false`, there are none. A name that a pin
  would cover moves one or two of its own heights down or up where that clears
  every pin and stays in its own room and off another name (`clearOfPins`), else it
  stays; it does not avoid the ring, which the boards keep
  clear (a named difference). On the map that the card draws it goes to the nearest free place of its room then, also to the side (`asideNames`; a name wider than its room
  only down or up), and keeps clear of the dock, the icon of a dirty place, the pin of the place that the vacuum is sent to and, with the zones shown, of their signs, the walls and the thresholds
  too, and of the robot only while it stands: no name runs from one that moves. With no free place it stays, covered. In the same way names and ages keep clear of the zoom pill and the button of the
  layers while the map is whole in the middle (`taken` of the overlay's place); zoomed or moved, it can be moved
  from under them. On a map drawn smaller than whole no name is cut: one that is not whole in its room is hidden, and
  with When cleaned both stand on one line where that fits, and the days stay where only they do, else the name (`wholeNames`). A chosen room keeps its check or its number, its
  button its label, and a name that is only read its text for a screen reader. A name of two or more
  words that would be cut, or is wider than its room, takes two lines, as long as no other name loses by it; the map is
  never made smaller for a name. Texts are measured in the card's font. A chosen room's check and name are not
  slid sideways into the room where they would cross a wall (a difference from
  the board). In Rooms each room's name is a
  control (Tab, Enter or Space, its name as its label, the ring of a
  focused pin), and no pins are there to take a tap. A tap adds a room or removes it; the order of the
  taps does not count, as in the Roborock app, which sends the same command:
  the vacuum keeps the order stored in it (see The cleaning order); only a start in
  Customize with settings of each room sends the numbered rooms first, by their number, and
  the rest in the order of the taps (`customRoomsCall`). The
  hint says "Tap rooms to choose them" until one is chosen. With none chosen no room is dimmed and
  Clean is disabled as "Choose rooms"; with some chosen the other rooms dim (shown
  desaturated and lightly darkened, never covered by a dark layer, so that the
  robot and its trail stay visible: `.map-rooms-dim` blends with
  saturation, `.map-rooms-shade` is the light dark layer of the same mask, and
  `.map-over` is not isolated from the picture for it; `.map-zoom` is; on the drawn map the floors of these rooms are
  grey themselves, without a mask), a
  chosen room has its number in the stored cleaning order, counted among the
  chosen rooms only, or a check where it has none (see The cleaning order),
  and Clean names up to two rooms and
  counts three or more ("Clean: 3 rooms"). Another map, a new
  `map_rooms_version` of the same map, the loss of the grid (also while it is
  read again) and the answer `refused map_changed` clear the choice and stay in
  Rooms (never a silent switch to Whole home); a grid that comes back does not
  bring the choice back. The chosen rooms are worked out while drawing, against
  the grid of the live version, so that no drawing has an older grid's rooms as
  what Clean sends. A name, its padding and check included, is never wider than
  the gap to the next name on its line, however close they are (an ellipsis
  cuts it, down to nothing; its label stays whole): names never overlap. A name
  of two rooms on almost one spot may so be cut to nothing, the accepted trade
  of a name that cannot be read against two drawn over each other. Outside
  Rooms the pins stand over the names (`.map-spot` places both). A
  name that goes while it has the focus gives it, in this order, to Rooms of
  What to clean, else the Clean section, else the map (both held with
  `tabIndex` -1, `focusFirstIfLost` of `ui/focus.ts`), never to the page. Clean of chosen rooms waits for the card's read
  of the cleaning settings in flight, as a setting does, and then sends the
  rooms as they are, or nothing if the state changed or none is chosen. A
  `refused map_changed` clears only a choice made on the version that was sent.
  A tap on the map counts only once the picture loaded, and not after a press
  that strayed, also one that came back.
  While the rooms of the map are not known Rooms is dimmed (`aria-disabled`)
  with the line "The rooms of the map are not known yet." There is no list or
  chip of rooms beside the map. The rooms come with the drawing of the map; only where
  there is none the card asks `map_rooms`, when it first shows
  the controls (also when they turn on), on every reconnect, when it switches
  to another vacuum and when `map_rooms_version` changes, and again (three times in all) when a later live
  payload still names a version that was answered with none or `not_found`, never on a timer; a grid whose version is not the
  live one is not used. Clean of chosen rooms sends the map flag, the
  version and the ids, and the passes only where the live payload says the
  rooms take them (`rooms_take_passes`) and the mode is not vac then mop;
  otherwise 1; a start in Customize with settings of each room sends the version of those
  settings instead of the passes.
- **The cleaning order** (the boards `now-order-wide` and `now-order-phone`).
  A number on a room is its place in the order the vacuum stores, also in its
  accessible name ("number 2 in the order"), never the order of the taps in Rooms; no numbers during a clean. A vacuum without the
  feature (`control_features.order`) shows nothing of it. "Order" is the text
  action in the head of the Clean section, over What to clean (on a phone in
  the head of the section of the line How to clean): only docked or idle with Clean
  offered and no clean open, dimmed while the rooms of the map are not known or
  the settings wait. The card reads the order (`clean_order`) once as Rooms
  opens, once more when the rooms' version changes while it shows, and on
  every tap on "Order" (it may have been changed in the Roborock app; the
  editor opens on that answer only), never on a push, a re-render, a timer or
  a reconnect. While a tap waits, "Order" has the ring and takes no tap; a
  change of What to clean, of the panel, of the rooms' version or of the
  connection drops the tap, and no read leaves the ring behind. A `busy` read
  keeps the numbers already known. The editor closes a Settings sheet opened
  meanwhile. An order belongs
  to one vacuum, map and version of its rooms; one that was not read (`busy`,
  `unavailable`, a failure) is never shown as "no order": Rooms keeps the
  checks and the editor does not open, with a notice. In the editor the map
  holds the numbers, no room is dimmed, the hint reads "Tap the rooms in
  cleaning order", a tap (or Enter or Space) gives a room the next number or
  takes its number, the later ones moving up; the Order section stands in the
  place of Clean with a note ("rooms without a number come last", or "the
  vacuum chooses the order"), Save, Start over and Cancel; on a phone Save and
  Cancel are the action row and the note and Start over the section below.
  Save alone writes, once; while it waits (usually about a second) Save has the ring, the
  editor and the other controls wait. No answer, or a lost connection, leaves
  the editor and forgets the order, with a notice; a busy vacuum keeps both.
  The draft lives in the shell: a tab switch keeps it; another vacuum, another
  version of the rooms (with the notice of a changed map) or a robot that is no
  longer free drops it. The editor takes the focus as it opens and gives it
  back to "Order" as it closes.
- **Drawing zones** (the boards `now-docked-zones-wide`, `now-docked-zones-phone`
  and `now-zones-fullscreen-phone`; `ui/zone-editor.tsx`): Zones is in What to
  clean only where the grid of the map has a frame (`frame` of `map_rooms`, six
  finite numbers that do not flatten the picture), as "Zones" or "Zones (n)";
  chosen and the grid gone, it stays chosen and dimmed. In the right half of the map the number and the size stand at the zone's
  upper right corner, where they would else be cut at the map's edge. A zone is kept in
  fractions of the map's picture, whatever the zoom, with its edges on the
  edges of the robot's cells of 50 mm (each change puts them there, `onCells`
  of `data/zones.ts`, which holds the zones' maths), its number and size at its upper
  left corner, and sent so, to six
  decimals; the card uses the frame only to show a zone's size in metres (one
  decimal) and to tell a zone the integration would refuse, both computed from
  the places as they are sent and rounded to cells as the integration rounds
  them, so that what shows is what the integration computes: a side under 0.5 m, or, on a map with rooms, no cell
  of a room in it. Such a zone is drawn in the warning colour with "too small" or
  "no room" after its size, and Clean is disabled as "A zone is too small" or "A
  zone covers no room"; with none Clean is "Draw a zone", else "Clean: 1 zone" or
  "Clean: n zones". At most five. On a wide or medium card the zones are edited
  on the map of Now, with the hint "Drag on the map to draw a zone; a corner
  resizes it, × removes it" (at five: "Up to 5 zones; remove one to draw
  another") and Add zone in the map's lower left corner: a drag of the mouse or
  of one finger on the map draws a zone instead of moving the map (two fingers
  still move and zoom it), a drag of a corner's handle resizes it (the opposite
  corner stays), a drag inside moves it, kept whole on the picture, and its ×
  removes it; a press that does not stray changes nothing. Add zone puts a zone
  of 2 m (at most half the picture and the part of it on the screen) in the
  middle of the part of the map on the screen, zoomed and moved or not, or else
  at the nearest place of that part, a size and a quarter of the zone away (beside it first), that no zone
  covers, one over a room first, and in the middle over the others when no
  place is free, so not over another zone only where it can (`placeZone`), for touch and the keyboard, and
  gives it the focus; a zone is reached with Tab, the arrow keys
  move it by 10 cm, Shift and the arrows move its lower right corner, Delete or
  Backspace removes it, and the focus of a removed zone goes to the zone in its
  place, else to Add zone. A zone, Add zone or Edit zones that goes while it
  has the focus for another reason (another map or rooms, a reconnect, a clean
  that starts, Zones left, the full screen closed) gives it to Zones of What to
  clean, else the Clean section, else the map (`useChoiceFocusFallback` of
  `ui/focus.ts`, as a room's name gives it to Rooms). On a phone the zones stand read-only on the tab's map,
  with Edit zones in its corner (Add zone while there is none), which opens the map over the whole window in the
  card's one modal (Close, "Zones (n)", Done; the hint "Drag a finger to draw a
  zone", Add zone, and the note "Up to 5 zones. Two fingers move and zoom the
  map."): Done keeps what was drawn there, Close drops it, and another map, a
  wider card or leaving Zones closes it without keeping anything. The room names
  stay on the map, read only, while the zones are drawn. Another map, a new
  `map_rooms_version`, the loss of the grid (also on a reconnect) and `refused
  map_changed` clear the zones as they clear the chosen rooms; rooms and zones
  are kept side by side on one grid. Clean of zones sends the map flag, the
  version, the zones (six decimals) and the live passes, 1 in vac then mop or
  without the settings read (a start in Customize with settings of the zones sends those, their
  passes among them, instead); each refusal is worded for the user
  (`map_changed`, `custom_per_room`, `too_small`, `outside_map`, `too_many`, the
  schema's `invalid_format`, and as for rooms `robot_busy`, "The vacuum is busy
  now. Try again when it's free."), never by its code.
- **Adding an area to a clean** (the boards `now-add-area-wide` and
  `now-add-area-phone`; `ui/added-area.tsx`, over the zones' layer, button and
  full screen): one rectangle with the zones' handles, size, keys and warnings
  ("too small", "no room"), without a number and a ×; a new drag puts the new
  one in its place. It opens from "Add an area" of "This clean"; while it is open
  the hint "Drag on the map to draw an area" and "Add an area" in the map's
  corner show until a rectangle exists. On a wide or medium card the note,
  "Clean this area" and Cancel stand in the place of the actions of "This
  clean", and Pause and End stay where they are; on a phone the map opens over
  the whole window with them under it, and what the controls say over them.
  A second note says that the new area replaces one that is being cleaned.
  Unlike the zones, the drawing lives through a new grid, which comes every
  minute or so while the robot cleans: it is kept in the robot's mm
  (`useAddedArea` of `data/added-area.ts`, in the shell), and the rectangle on
  the map is worked out from them on the grid of now. While there is no grid of
  the live version, or the picture on the page is not of it (`usePictureOfGrid`:
  the loaded picture has the URL of now, or was first seen with this grid, and
  has a whole number of pixels for each cell on both sides), nothing
  is drawn, no gesture is taken and "Clean this area" waits; then the rectangle
  comes back, with the focus it had. A drag under way as a grid comes is cut off
  and the rectangle before it stays. "Clean this area" sends once the mm of the
  rectangle shown, never during a drag; it waits too while the robot is paused,
  on its way to the dock or busy at it, which keep the drawing. `ok` closes the
  drawing; a refusal or no answer says its notice and keeps it. The end of the
  clean and another map close it with a notice; Cancel, Escape on a phone and
  another vacuum drop it, a tab switch and a reconnect do not.
- **The rooms of a running room clean** (the board `now-cleaning-rooms-wide`;
  `TaskRoomLayer` of `ui/room-choice.tsx`): while the live payload has
  `task_rooms` (only during a room clean, also paused) and the grid of the live
  version is there, the map dims the rooms not in it with the same dim canvas
  as the choice (`RoomDim`, one block for both, both its canvases drawn from
  the same mask), and rings one of them: the room whose name in `rooms` equals the state of core's `current_room` sensor
  (`ringRoom` of `data/map-rooms.ts`). No ring when the sensor has no name,
  when two rooms of the map have that name or when it is not a room of the
  clean. There is no hint. The ring is the outer outline of the room's cells
  (`roomOutline`: cells of no room that the outside of the grid does not reach
  by their four sides, holes of furniture, count as the room, so no ring stands
  inside it; a room in two parts has two), white over a near-black halo,
  colours that core's rooms and paths do not use (its paths are light blue), the halo 3:1
  and more against the lit rooms and the line against the dimmed ones in both
  themes; drawn with a stroke of a fixed width on screen
  (`vector-effect: non-scaling-stroke` against the grid's scale, and the
  layer's inverse zoom `--unzoom`, as the pins use it, against the zoom).
  It is read-only: no focus, no tap (pins keep theirs); the names of the rooms stand over it, read only, grey on the dimmed rooms. While
  `task_rooms` is not empty no choice is drawn on the map, also when Clean
  comes back during the clean (dock work, a recharge on the dock) with Rooms
  chosen; the choice comes back once the clean's rooms are gone. Its words are
  logged on change, without names or ids.
- **The rooms sent, until the robot's** (`useStartingRooms` of
  `ui/room-choice.tsx`; no board draws it). What the card shows right after a
  tap is the user's request, replaced by the robot's data when it arrives, and
  never kept past a refusal or a state that shows no clean: from a tap on Clean
  in Rooms the rooms sent (`roomsSent` of the controls, which changes nothing
  of what is sent) stand on the map as the clean's rooms, drawn as above (the
  others dimmed, the ring once core's sensor names one of them, read-only, no
  choice), until `task_rooms` comes, which always wins. They go at once on a
  refusal or a failure of the call, another grid (map or version), another
  vacuum, a reconnect, or the end of the clean after core's state or the live
  payload showed it open, only when that state came after the tap (a state
  that was already open at the tap does not count, so the rooms are not
  dropped by the end of an earlier clean); and `STARTING_MS` (60 s, a timer of the display only)
  after the integration took the call with no clean open since. They are kept
  in memory only, once per vacuum, and logged when shown and when they go, with
  the reason.

## Checking

8. **One tree, every width.** One tree for every width; a change is checked at
   phone, tablet, laptop and large panel widths, in English and Polish, also in
   a browser without container units.
9. **Owner sees it first.** A change of the card's look is shown to the owner in
   screenshots of the demo (synthetic data only) before its pull request.
10. **Mockup first.** A change of what the card shows starts on the boards in
    [docs/design/card](docs/design/card/README.md): they are changed or drawn
    first and the owner approves them before the change is planned. The boards
    show the approved target; their README marks each board `now` (the card
    shows it), `redesign` (approved, being built) or `later`, and the regions
    that come in a later stage. Before the owner sees the screenshots of rule 9,
    the change is compared side by side (`scripts/wsl_mockup_guard.sh`) with the
    boards of the tabs and widths it touches (the table of the README). Every
    difference that the change introduces or leaves in what it changes is fixed
    or named in the pull request with its reason. Where no board shows the
    changed state, one is drawn, or the pull request says that none exists.
    Where the built card deliberately differs from a board, the board is changed
    in the same pull request. A fix that changes no state of a board (a wording,
    an error notice that no board draws) says so in the pull request.

- Light and dark themes are checked too (rule 4). The specs take away container
  units with `withoutContainerUnits` of `card/e2e/card.ts`.
- The browser specs in `card/e2e/` hold the rules that need a real browser:
  `card/e2e/width.spec.ts` (rule 1, every tab), `card/e2e/look.spec.ts` (rule 3,
  every tab), `card/e2e/zones.spec.ts` (the zones as the boards draw them, what
  scrolls, Polish labels in the narrowest zone), `card/e2e/now-layout.spec.ts`
  and `card/e2e/panel.spec.ts`
  (rules 2, 7 and 8), and `card/e2e/history-map.spec.ts` (rule 2 for the map of
  a past clean: in a fixed view it fills Stage and stays in view while the clean
  scrolls, the wheel zooms; in a narrow card the page scrolls and Ctrl zooms; a
  tap hits a pin). The width and look specs walk the tabs by their buttons,
  so a new panel is checked by them without editing them.
  `card/e2e/settings.spec.ts` holds the columns of Settings at each form, its groups and
  a switch, `card/e2e/schedule.spec.ts` the columns of Schedule, its way back,
  Save at the bottom of a phone and of a medium card, rooms by touch, the form by keyboard and the two targets of a row on a phone, and the focus of the question of Delete.
  `card/e2e/wet-dry.spec.ts` holds the order of the sections of the view of a wet-dry vacuum at three widths, its columns in a panel view, its head and Dock with a text twice as large, the open dock program, the open suction and an open choice and the hours of its settings inside their sections and high enough for a finger, a finger along its volume that sends once and does not move the page, what opens under a row scrolled into view, a touch on a button that a notice has just moved, and of History its longest Polish rows on a phone, also with a text twice as large, and the list of a wide card that scrolls on its own and stays as another clean opens.
- `scripts/wsl_mockup_guard.sh` (rule 10) puts each board beside the demo; it
  does not fail on a difference, so whoever runs it looks at the pictures. Which demo
  state, panel and width belong to each board is in the table of the boards'
  README; how to run it is in
  [CONTRIBUTING.md](CONTRIBUTING.md#mockups).
