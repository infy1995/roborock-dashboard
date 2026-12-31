// The styles of the shadow root. Colours and fonts come from the theme of Home
// Assistant only. Five text sizes: 24 (the title of an opened clean
// on a wide card), 16 (the name, a headline, that title on a phone), 14 (the body, a
// section's title), 13 (the small chrome) and 12 px (labels). Nothing moves.
import { TALL } from '../ui/form';
import { INSET } from '../ui/zoom';
import { MAP_DRAWING_STYLES, PHONE_PIN } from './map-drawing';

/**
 * The largest box with the proportions of the map that the view holds, in
 * container units: what the layer of the buttons fills, and what the whole map is
 * drawn `INSET` of.
 */
const FIT_WIDTH = 'min(100cqw, 100cqh * var(--map-w, 4) / var(--map-h, 3))';
const FIT_HEIGHT = 'min(100cqh, 100cqw * var(--map-h, 3) / var(--map-w, 4))';

/**
 * The fade of a box that scrolls: its last 24px go to what lies behind it. One
 * source for the zones (in the panel view only) and for the viewer's dialog.
 */
const FADE = `-webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 24px), transparent);
  mask-image: linear-gradient(to bottom, #000 calc(100% - 24px), transparent);`;

export const STYLES = `
:host {
  display: block;
  /* The colour of a meaning as text or an icon. On a light card the theme's
     colour is too faint (the warning orange is 2:1 on white), so it is mixed with
     the text colour; on a dark card (the host has \`dark\`, from
     \`hass.themes.darkMode\`) the theme's own colour is used, as on the boards. */
  --rr-warning-ink: color-mix(in srgb, var(--warning-color) 55%, var(--primary-text-color));
  --rr-primary-ink: color-mix(in srgb, var(--primary-color) 55%, var(--primary-text-color));
  /* The primary colour as text on its own tint (a pill): where the ink is under
     4.5:1 there, as the raw colour of a dark card is (4.25:1), a lighter mix. */
  --rr-primary-ink-strong: var(--rr-primary-ink);
  --rr-success-ink: color-mix(
    in srgb,
    var(--success-color, #43a047) 55%,
    var(--primary-text-color)
  );
  /* The text of the warnings, on their tint: a stronger mix than the ink, which
     is for the icon and the lines of a step (5.4:1 on the tint over white). */
  --rr-warning-ink-strong: color-mix(in srgb, var(--warning-color) 45%, var(--primary-text-color));
  /* The surfaces, all of the card's own colour (the one a dashboard gives
     \`ha-card\`), a little towards the text: a section, and a tile or a neutral
     pill on it, a little more. */
  --rr-card: var(--ha-card-background, var(--card-background-color, #fff));
  --rr-section: color-mix(in srgb, var(--rr-card) 95%, var(--primary-text-color));
  --rr-tile: color-mix(in srgb, var(--rr-card) 90%, var(--primary-text-color));
  /* The secondary text on a section or a tile, which are darker than the card:
     Home Assistant's #727272 is 4.34:1 on the section of a light card. */
  --rr-muted-on-tint: color-mix(in srgb, var(--secondary-text-color) 60%, var(--primary-text-color));
  /* The favorite yellow, not a theme colour: a named exception of FRONTEND rule 4,
     as the map's marks. As text or an icon on a light surface it is mixed with
     the text colour (40% of the yellow: 4.9:1 on a section, 4.7:1 on its tint). */
  --rr-favorite: #fdd835;
  --rr-favorite-ink: color-mix(in srgb, var(--rr-favorite) 40%, var(--primary-text-color));
  /* The error colour as text (the answer of a delete or an unstar question). The
     plain red is under 4.5:1 in both themes (4.3:1 on white, 4.0:1 on a dark
     card), so it is mixed with the text colour in both: darker on a light card,
     lighter on a dark one (6.4:1 and 5.2:1). */
  --rr-error-ink: color-mix(in srgb, var(--error-color, #db4437) 75%, var(--primary-text-color));
  /* What takes no tap for a moment: a row, a pill, the ring of a change that waits its
     turn. What is only read, as nobody here may change it, keeps its full contrast. */
  --rr-waiting: 0.6;
  /* The keyboard's focus on a photo tile: the outline's primary colour. On a
     dark card that is the colour of the ring of the shown photo, so there it is
     white (the owner's decision, a named exception of FRONTEND rule 4). */
  --rr-photo-focus: var(--primary-color);
  /* The map that the card draws: fixed colours, not the theme's (FRONTEND rule 4). The floors, the walls and the lines between rooms where there is no
     wall, what the laser saw standing in a room, the names, a room that is not chosen,
     the ring of one that is, the way of the robot and of its mop, the zones, the thresholds; the lines of
     planks and tiles, the carpets and the furniture. */
  --rr-map-floor-0: #79d5c5;
  --rr-map-floor-1: #c1b3f4;
  --rr-map-floor-2: #f2c5e3;
  --rr-map-floor-3: #cbd6b1;
  --rr-map-floor-4: #febc91;
  --rr-map-floor-5: #baf4fe;
  --rr-map-floor-6: #b6d6fd;
  --rr-map-floor-7: #a7f8cd;
  --rr-map-floor-8: #f8e1a2;
  --rr-map-floor-9: #eaaba8;
  --rr-map-wall: #56636b;
  --rr-map-open: #ffffff;
  --rr-map-marks: rgba(0, 0, 0, 0.13);
  --rr-map-name: #16191b;
  --rr-map-off: #eef0f1;
  --rr-map-off-name: #4a5257;
  --rr-map-ring: #16191b;
  --rr-map-route: #0d3b5c;
  --rr-map-route-edge: transparent;
  --rr-map-wet: 60%;
  --rr-map-mop: rgba(255, 255, 255, var(--rr-map-wet));
  --rr-map-no-go: #d32f2f;
  --rr-map-no-mop: #7b3fd0;
  --rr-map-no-carpet: #455a64;
  --rr-map-no-carpet-sign: #546e7a;
  --rr-map-sill: #0b0b0b;
  --rr-map-sill-edge: #ffffff;
  --rr-map-lines: rgba(0, 0, 0, 0.14);
  --rr-map-carpet: rgba(0, 0, 0, 0.28);
  --rr-map-carpet-edge: rgba(0, 0, 0, 0.35);
  --rr-map-piece: rgba(128, 128, 128, 0.22);
  --rr-map-piece-edge: rgba(70, 80, 88, 0.8);
  --rr-map-icon: #26323a;
  --rr-map-dirty: rgba(138, 90, 43, 0.32);
  --rr-map-dirty-edge: #8a5a2b;
  --rr-map-dirty-sign: #693d16;
  --rr-map-aged-wall: #0b0b0b;
  --rr-map-aged-rim: #ffffff;
  --rr-map-dock: #2e7d32;
  --rr-map-ramp: #b0bec5;
  --rr-map-group: #37474f;
  --rr-map-bumper: #0277bd;
  --rr-map-halo: rgba(3, 169, 244, 0.35);
}
:host([dark]) {
  --rr-favorite-ink: var(--rr-favorite);
  --rr-warning-ink: var(--warning-color);
  --rr-warning-ink-strong: var(--warning-color);
  --rr-primary-ink: var(--primary-color);
  --rr-primary-ink-strong: color-mix(in srgb, var(--primary-color) 70%, var(--primary-text-color));
  --rr-success-ink: var(--success-color, #43a047);
  --rr-photo-focus: #fff;
  --rr-map-floor-0: #3fa6a0;
  --rr-map-floor-1: #9973b9;
  --rr-map-floor-2: #dba8bb;
  --rr-map-floor-3: #9abf88;
  --rr-map-floor-4: #d68b67;
  --rr-map-floor-5: #59c2df;
  --rr-map-floor-6: #5c9ad9;
  --rr-map-floor-7: #58914e;
  --rr-map-floor-8: #d9af5a;
  --rr-map-floor-9: #b07679;
  --rr-map-wall: #eef2f4;
  --rr-map-open: #1c1c1c;
  --rr-map-marks: rgba(0, 0, 0, 0.16);
  --rr-map-name: #0f1418;
  --rr-map-off: #41474b;
  --rr-map-off-name: #eceff0;
  --rr-map-ring: #ffffff;
  --rr-map-route: #0b2a3d;
  --rr-map-route-edge: rgba(255, 255, 255, 0.4);
  --rr-map-piece-edge: rgba(255, 255, 255, 0.55);
  --rr-map-icon: #0f1418;
  --rr-map-wet: 40%;
  --rr-map-no-go: #ff5a52;
  --rr-map-no-mop: #b388ff;
  --rr-map-no-carpet: #cfd8dc;
  --rr-map-sill: #ffffff;
  --rr-map-sill-edge: #0b0b0b;
}
/* The stronger colours of the rooms, by the card's option (the host has \`vivid\`). */
:host([vivid]) {
  --rr-map-floor-0: #adcafd;
  --rr-map-floor-1: #ff9994;
  --rr-map-floor-2: #d4f795;
  --rr-map-floor-3: #ffdeb8;
  --rr-map-floor-4: #b1f0ff;
  --rr-map-floor-5: #9edd96;
  --rr-map-floor-6: #4eecdc;
  --rr-map-floor-7: #c0a7fe;
  --rr-map-floor-8: #e3adce;
  --rr-map-floor-9: #edd366;
}
:host([vivid][dark]) {
  --rr-map-floor-0: #4995e9;
  --rr-map-floor-1: #c47b7b;
  --rr-map-floor-2: #98c188;
  --rr-map-floor-3: #ff9961;
  --rr-map-floor-4: #0dc5eb;
  --rr-map-floor-5: #4c983d;
  --rr-map-floor-6: #00a7a0;
  --rr-map-floor-7: #9979c7;
  --rr-map-floor-8: #f992d8;
  --rr-map-floor-9: #caa80d;
}
ha-card {
  display: block;
  padding: 16px;
  color: var(--primary-text-color);
  font-size: 14px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
h2, h3, p, ol, ul, dl, dd {
  margin: 0;
  padding: 0;
}
h2 {
  font-size: 16px;
  font-weight: 500;
  line-height: 1.25;
}
h3 {
  font-size: 14px;
  font-weight: 500;
}
button {
  margin: 0;
  padding: 8px 0;
  min-height: 40px;
  border: 0;
  background: none;
  color: var(--rr-primary-ink);
  font: inherit;
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}
/* The name, the state in a pill, and the battery at the right edge. On a wider card the
   row wraps, so a long state takes a line of its own and is not cut. */
header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
/* On a phone the pill always has the row under the name to itself, one line that ends in
   an ellipsis where even the whole width is too narrow, so that the header is as high in
   every state. Find the vacuum (40px) and the battery stand beside the name, 8px into the
   padding of the card, which keeps that row at 32px. */
:is(.narrow, .split) header {
  display: grid;
  grid-template: minmax(32px, auto) 26px / minmax(0, 1fr) auto;
  align-items: start;
  gap: 2px 10px;
}
:is(.narrow, .split) header > .name {
  margin-top: 1px;
  line-height: 22px;
  overflow-wrap: anywhere;
}
:is(.narrow, .split) header > .state-pill {
  grid-area: 2 / 1 / auto / span 2;
  justify-self: start;
}
:is(.narrow, .split) .pill-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* The line under all these, as wide as the card: when a vacuum that is away was seen. */
.header-below {
  flex-basis: 100%;
  color: var(--secondary-text-color);
  font-size: 12px;
}
:is(.narrow, .split) header > .header-below {
  grid-area: 3 / 1 / auto / span 2;
  margin-top: 4px;
}
:is(.narrow, .split) header > .header-end {
  grid-area: 1 / 2;
  min-height: 40px;
  margin-top: -8px;
}
.name {
  font-size: 16px;
  font-weight: 500;
}
/* The word that only assistive technology reads. */
.visually-hidden,
:is(.narrow, .split) .part-controls > .section-head,
:is(.narrow, .split) .has-dock .control-dock .control-label {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
/* A small pill: a tint of its tone over the card's colour (over the section's,
   inside one), opaque, so that the text on it is measured against it. */
.chip {
  --chip-base: var(--rr-card);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  min-height: 24px;
  padding: 4px 10px;
  border-radius: 12px;
  font-size: 12px;
  line-height: 16px;
}
.section .chip {
  --chip-base: var(--rr-section);
}
.chip-primary {
  --tone: var(--primary-color);
  background: color-mix(in srgb, var(--tone) 16%, var(--chip-base));
  color: var(--rr-primary-ink-strong);
}
.chip-warning {
  --tone: var(--warning-color);
  background: color-mix(in srgb, var(--tone) 16%, var(--chip-base));
  color: var(--rr-warning-ink-strong);
}
.chip-neutral {
  --tone: var(--secondary-text-color);
  background: var(--rr-tile);
  color: var(--rr-muted-on-tint);
}
.chip-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--tone);
}
.chip-dot.success {
  background: var(--success-color, #43a047);
}
/* In the header the pill is 26px high, or on a wider card higher where its text wraps. */
.state-pill {
  height: auto;
  min-height: 26px;
  border-radius: 13px;
  font-size: 13px;
  line-height: 18px;
}
/* The level with a battery that it fills, at the right edge; the colour of a
   warning when low (the icon raw, the text in the ink). */
.battery {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
/* Find the vacuum and the battery, together at the right edge: on a wider card on a line
   of their own where the name and a long state take the first one. */
.header-end {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.battery.low {
  color: var(--rr-warning-ink);
}
.battery-icon {
  flex: none;
  width: 18px;
  height: 18px;
  /* Beside the text, which gives the line its baseline and height. */
  align-self: center;
  margin-block: -4px;
}
.battery-icon.low {
  color: var(--warning-color);
}
.battery-cap, .battery-level, .battery-charging {
  fill: currentColor;
}
.battery-shell {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
}
.battery, .secondary {
  color: var(--secondary-text-color);
  font-size: 13px;
}
/* The tabs: one line of 44px, 4px apart and 14px of padding each, the icon of a
   tab before its label; on a phone 52px, the icon above the label (below). Both in
   the colour of the tab; the current one in the primary ink with a 2px line (the
   raw colour: a line is decoration). */
nav {
  display: flex;
  gap: 4px;
  margin-top: 12px;
  border-bottom: 1px solid var(--divider-color);
}
nav button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: 44px;
  padding: 0 14px;
  border-bottom: 2px solid transparent;
  color: var(--secondary-text-color);
}
nav button[aria-current] {
  border-bottom-color: var(--primary-color);
  color: var(--rr-primary-ink);
}
/* What five tabs lack on a phone of 320px they take from the padding of the card, up to
   8px at both sides; elsewhere the row is as wide as the rest. */
.shell:is(.narrow, .split) > nav {
  gap: 0;
  width: auto;
  margin-inline: clamp(-8px, (100% - 272px) / 2, 0px);
}
/* An equal share of the row each, and never less than its label, so that five tabs
   fit a phone of 320px with their names whole. */
:is(.narrow, .split) nav button {
  flex: 1 1 0;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: max-content;
  height: 52px;
  padding: 0 2px;
  font-size: 12px;
  line-height: 16px;
}
:is(.narrow, .split) nav button .icon {
  width: 20px;
  height: 20px;
}
/* 12px between the tabs and the first block of every tab. A docked "Now" starts
   with its columns, whose first block has no margin of its own, so that the gap
   is the same whatever that block is (the warnings, the map, the clean or the
   tiles). */
.panel {
  padding-top: 12px;
}
.panel > .secondary {
  margin-top: 4px;
}
.notice {
  color: var(--secondary-text-color);
}
/* The one section of every panel (ui/section.tsx): a filled surface without a
   border (the card's colour a little towards its text), 16px of padding, 12px
   between its head and its content, and the sections of a group 12px apart.
   Rows of a list inside may have thin lines between them. Inside it the
   secondary text is the one that holds its contrast on the section. */
.section, .wide .group-list {
  background: var(--rr-section);
  /* The radius of the theme's cards, at most 12px. A panel view makes its card
     square and keeps the theme's radius aside. */
  border-radius: min(var(--restore-card-border-radius, var(--ha-card-border-radius, 12px)), 12px);
}
.section {
  --secondary-text-color: var(--rr-muted-on-tint);
  box-sizing: border-box;
  padding: 16px;
  border: 0;
}
.section + .section {
  margin-top: 12px;
}
/* The title: 14px, in the primary text colour, its icon in the secondary one. */
.section-title {
  padding: 0;
  color: var(--primary-text-color);
  font-size: 14px;
  font-weight: 500;
  /* Whole pixels, so that what scrolls below ends where its last line does. */
  line-height: 20px;
}
.section > .section-title + * {
  margin-top: 12px;
}
/* The warnings: the one variant, a tinted block without a head. The tint is
   opaque, so that a list that scrolls under it does not show through. */
.section-warning, .room-reset-warning {
  background: color-mix(in srgb, var(--warning-color) 12%, var(--rr-section));
  color: var(--rr-warning-ink-strong);
}
/* Icon and title on the left, an optional note and action on the right; 12px
   between the head and what follows. */
.section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  color: var(--secondary-text-color);
}
/* The title keeps its words whole; a long note beside it wraps instead. */
.section-head > .section-title {
  flex: 1;
  min-width: min-content;
  overflow-wrap: break-word;
}
/* The small text in the secondary colour: the note of a section head, the
   label of a day and, in Photos, the label of the kinds and the line under the
   filters. The head's note keeps the line height of the head. */
.section-note, .day-label, .photo-filter-kinds, .photo-line {
  color: var(--secondary-text-color);
  font-size: 12px;
}
.day-label, .photo-filter-kinds, .photo-line {
  line-height: 16px;
}
/* The one look of an action that is only text: the ink of every button without a fill, 13px. */
.section-action, .action {
  font-size: 13px;
}
.section-action {
  min-height: 40px;
  margin-block: -10px;
  padding: 0 4px;
}
.section-action[aria-disabled] {
  color: var(--disabled-text-color, var(--secondary-text-color));
  cursor: default;
}
/* What waits keeps its ink, as a button that waits. */
.section-action[aria-busy] {
  color: var(--rr-primary-ink);
}
.section-action > .icon {
  margin-right: 4px;
  vertical-align: -3px;
}
/* Number tiles: a tinted area without a border, as many in a row as are 120px wide. */
.stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 8px;
}
.stat {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border-radius: 8px;
  background: var(--rr-tile);
}
.stat > .icon {
  flex: none;
  color: var(--secondary-text-color);
}
.stat-label {
  color: var(--secondary-text-color);
  font-size: 12px;
}
.stat-value {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.section dl {
  border-top: 0;
}
.section dl > div:last-child {
  border-bottom: 0;
}
ol, ul {
  list-style: none;
}
.timeline {
  margin-top: 16px;
}
/* Shows and hides the earlier steps, above the list. */
.earlier {
  display: block;
  margin-top: 8px;
}
.earlier + .timeline {
  margin-top: 0;
}
.step {
  display: grid;
  grid-template-columns: 3em 28px minmax(0, 1fr);
  column-gap: 8px;
}
.step time {
  padding-top: 8px;
  color: var(--secondary-text-color);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  line-height: 21px;
}
.text {
  display: block;
  padding: 8px 0;
  line-height: 21px;
}
.step-label, .step-detail {
  display: block;
}
.big .step-label {
  font-weight: 500;
}
.small .step-label {
  font-size: 13px;
}
.step-detail {
  color: var(--secondary-text-color);
  font-size: 13px;
}
/* The column of the nodes, with the line through them from the first one to the
   last: 2px, behind the nodes, which are opaque. */
.marker {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: flex-start;
}
.marker::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: calc(50% - 1px);
  width: 2px;
  background: var(--divider-color);
}
.timeline > li:first-child > .step:first-child .marker::before,
.timeline > li:first-child > ol:first-child > li:first-child .marker::before {
  top: 18px;
}
.timeline > li:last-child > .step:last-child .marker::before,
.timeline > li:last-child > ol:last-child > li:last-child .marker::before {
  bottom: calc(100% - 18px);
}
/* A round node with the icon of the step, tinted by its kind: a room start in the
   primary colour, a problem in the warning colour, a finish in the colour of
   completed, the others quiet. The tint is mixed over the section, so that it is
   opaque and hides the line. The icon is a darker mix of the colour, so that it
   reads in the light theme too. */
.node {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  box-sizing: border-box;
  width: 28px;
  height: 28px;
  margin-top: 4px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--tone) 18%, var(--rr-section));
  color: var(--ink);
}
.node.start {
  --tone: var(--primary-color);
  --ink: var(--rr-primary-ink);
}
.node.finish {
  --tone: var(--success-color, #43a047);
  --ink: var(--rr-success-ink);
}
.node.warning {
  --tone: var(--warning-color);
  --ink: var(--rr-warning-ink);
}
.node.other {
  background: var(--rr-tile);
  color: var(--secondary-text-color);
}
/* A problem is told by the colour of its node and label and its icon; the label
   is not underlined. */
.warning .step-label {
  color: var(--rr-warning-ink);
}
/* The room being cleaned, the one thing that stands out. */
.current .step-label {
  color: var(--rr-primary-ink);
  font-weight: 700;
}
.current .node {
  box-shadow: 0 0 0 2px var(--rr-section), 0 0 0 4px var(--primary-color);
}
/* The days of a list (DayGroups of ui/blocks.tsx: the cleans of History, the
   photos of Photos): each under a quiet 12px label (a group label, not a
   heading), a divider above every day but the first. In History's one section
   the label lines up with the text of the rows, which have 8px of padding and a
   radius of 8px and no divider between them; the shown one is tinted, its time
   in the strong ink, as its 12px in the plain ink are just under 4.5:1 on the
   tint. The pressed filter of Photos has the same tint and ink. */
.day + .day {
  margin-top: 4px;
  border-top: 1px solid var(--divider-color);
}
.day-label {
  display: block;
  padding: 6px 0;
}
.cleans .day-label {
  padding-inline: 8px;
}
.day + .day > .day-label {
  padding-top: 10px;
}
.cleans ul {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cleans .record {
  grid-template-columns: 44px minmax(0, 1fr) auto;
  padding: 8px;
  border-radius: 8px;
}
.cleans .record[aria-current], .entry-row.selected, .photo-filter[aria-pressed='true'], .group-button[aria-current],
.schedule-days [aria-pressed='true'], .setting-option[aria-pressed='true'], .setting-list-option[aria-pressed='true'],
.station-action.station-stop, .part-question .part-reset, .routine.control[aria-busy='true'],
.station-action.control[aria-busy='true'], .control-tinted, .map-layers-button.changed, .bar[aria-checked='true'] {
  background: color-mix(in srgb, var(--primary-color) 16%, var(--rr-tint-base, var(--rr-section)));
}
.cleans .record[aria-current] time, .entry-row.selected .setting-label, .photo-filter[aria-pressed='true'], .group-button[aria-current],
.schedule-days [aria-pressed='true'], .setting-option[aria-pressed='true'], .setting-list-option[aria-pressed='true'],
.station-action.station-stop, .photo-filter[aria-pressed='true'] .photo-filter-count, .part-question .part-reset,
.routine.control[aria-busy='true'], .station-action.control[aria-busy='true'], .control-tinted, .map-layers-button.changed {
  color: var(--rr-primary-ink-strong);
}
/* The chevron of a row that opens the clean in place of the list: only on a
   phone, in the secondary colour (3:1 on the section). */
.record-chevron {
  display: none;
  color: var(--secondary-text-color);
}
:is(.narrow, .split) .cleans .record {
  grid-template-columns: 44px minmax(0, 1fr) auto auto;
}
:is(.narrow, .split) .cleans .record-chevron {
  display: grid;
}
.record {
  display: grid;
  grid-template-columns: 3em minmax(0, 1fr) auto;
  column-gap: 8px;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  min-height: 40px;
  padding: 8px 0;
  color: var(--primary-text-color);
  line-height: 21px;
  text-align: left;
}
/* How the clean ended: its icon, in the colour of what it means. */
.record-state {
  display: grid;
  color: var(--rr-success-ink);
}
.record-state.interrupted {
  color: var(--rr-warning-ink);
}
/* Beside the last clean the time comes with its day, on one line, in a track of the
   list that all rows share, so that the areas line up: 104px, and as much more as
   its widest day takes. Polish ones fit; an English one in September or of another
   year is up to 114px (30 Sept 2026, 08:46), by the font of the browser. The fixed
   width is for a browser without subgrid. */
.previous-clean {
  grid-column: 1 / -1;
  grid-template-columns: 116px minmax(0, 1fr) auto;
  grid-template-columns: subgrid;
}
.record.previous-clean time {
  white-space: nowrap;
}
/* The boards' 12px: at 13px the days of "Before that" would take more from the text beside them. */
.record time {
  color: var(--secondary-text-color);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.record-line {
  display: block;
}
/* What a clean did (the area in the time), 500 as the boards draw it in every
   list of cleans; how it started below it, quiet. */
.record-text > .record-line:first-child {
  font-weight: 500;
}
/* How a clean ended (ui/blocks.tsx ResultMark): its icon, in the colour of what
   it means, and its word, 13px, beside the headline of the clean
   (CleanHeadline), which wraps it under itself where the line is too narrow. */
.clean-headline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  color: var(--primary-text-color);
}
.result-mark {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--primary-text-color);
  font-size: 13px;
  font-weight: 400;
  line-height: 18px;
}
.result-mark.completed > .icon {
  color: var(--rr-success-ink);
}
.result-mark.interrupted > .icon {
  color: var(--rr-warning-ink);
}
.history > .notice:first-child:not(:last-child) {
  margin-bottom: 12px;
}
.history > .notice:not(:first-child) {
  margin-top: 12px;
}
/* The way back of an opened clean on a phone: "‹ History", 44px high, in the
   primary ink. */
.back {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  min-height: 44px;
  padding: 0;
  color: var(--rr-primary-ink);
}
.back > .icon {
  flex: none;
}
dl {
  max-width: 40rem;
  margin-top: 16px;
  border-top: 1px solid var(--divider-color);
}
dl > div {
  display: grid;
  align-items: baseline;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  column-gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--divider-color);
  line-height: 21px;
}
dt {
  color: var(--secondary-text-color);
  font-size: 13px;
}
/* The map of the vacuum. The view, which cuts off a zoomed or moved map, is as wide as the
   frame and has the proportions of the area of the picture that holds the map
   (set from the picture once it loaded, before that as the browser remembers them, else 4:3), but is no higher than
   --map-max-height. In it the whole map (.map-zoom) keeps those proportions, is
   drawn smaller than the view holds it (see below) and
   lies in the middle; the picture is placed so that this area fills it. The
   placeholder takes the place of the map while the picture is not requested, so
   the page does not jump. */
.map-frame {
  margin-top: 16px;
}
.map-view {
  position: relative;
  border-radius: 8px;
  /* The whole map is sized by the view (ui/room.ts measures the same). */
  container-type: size;
  width: 100%;
  aspect-ratio: var(--map-w, 4) / var(--map-h, 3);
  max-height: var(--map-max-height, 28rem);
  /* High enough for the buttons on the map, also with a very low map, which
     then lies in its middle. */
  min-height: calc(44px + 2 * 8px);
  /* A drag and a double click are for the map, not for selecting. */
  -webkit-user-select: none;
  user-select: none;
  /* One finger scrolls the page; a pinch is for the map, not to zoom the page. */
  touch-action: pan-x pan-y;
}
/* A mouse drags the map at any zoom, but not while zones are edited (ui/zoom-gestures.ts). */
.map-view:has(.map-zoom):not(:has(.zone-layer.editing)) {
  cursor: grab;
}
.map-view:has(.map-zoom):not(:has(.zone-layer.editing)):active {
  cursor: grabbing;
}
/* Zoomed or moved from the middle (ui/zoom.ts: isWhole), one finger drags it too, and
   the view cuts it off: \`clip\`, as the browser may still scroll \`hidden\`, past
   where a zoom ends; a browser too old for it keeps the map inside with
   \`hidden\`. Whole, nothing of the picture lies outside the view, and the pins of
   the obstacles at its edges stand out of it. */
.map-view.zoomed {
  overflow: hidden;
  overflow: clip;
  touch-action: none;
}
/* The picture, which may be larger than the whole map. */
.map {
  position: absolute;
  top: var(--img-top, 0);
  left: var(--img-left, 0);
  width: var(--img-width, 100%);
  height: var(--img-height, 100%);
  object-fit: contain;
}
/* The whole map, drawn at ${INSET} of the box the view holds it in (the layer of
   the buttons below has that box), in its middle, so with a margin of a tenth of
   the box on every side (ui/zoom.ts: INSET; ui/room.ts measures the same). Not
   centred by a transform, which a zoom sets. */
.map-zoom, .map-placeholder {
  position: absolute;
  inset: 0;
  width: calc(${INSET} * ${FIT_WIDTH});
  height: calc(${INSET} * ${FIT_HEIGHT});
  margin: auto;
}
/* The layer a zoom transforms, with the picture in it; the buttons stay as they
   are. \`will-change\` only during a gesture: kept, it would draw the enlarged
   picture blurred. */
.map-zoom {
  transform-origin: 0 0;
  /* The stacking context of the picture and the layer over it: the blend of
     .map-rooms-dim stays inside it, and so do the ranks of the pins, under the
     buttons of the map (.map-whole). */
  isolation: isolate;
}
.map-zoom.moving {
  will-change: transform;
}
/* The map keeps its round corners, as large on the screen at any size, also smaller than
   whole or moved; enlarged, the picture around it shows too, and the view clips it with
   its own. */
.map-clip {
  position: absolute;
  inset: 0;
}
.map-view:not(.enlarged) .map-clip {
  border-radius: calc(8px * var(--unzoom, 1));
  overflow: hidden;
  overflow: clip;
}
/* The layer over the picture has the box of the whole map, not the larger one
   of the picture, which would widen the page where it is not cut off. Only what
   is drawn on it takes a click; else the map does. */
.map-over {
  position: absolute;
  inset: 0;
  pointer-events: none;
  /* Not isolated from the picture: the saturation blend of .map-rooms-dim
     reaches it. The stacking context is .map-zoom's. */
}
/* What on that layer has the box of the picture (the dimmed rooms and the ring of
   ui/room-choice.tsx) is cut a little beyond the whole map, where a ring at its
   edge still fits. Without it the margins of the picture widen the page, and
   Safari lets a finger move it sideways. Not isolated either, for the blend. The zones
   are cut further out (.zones-cut). */
.map-cut {
  position: absolute;
  inset: calc(-1 * var(--cut-top, 8px)) calc(-1 * var(--cut-side, 8px)) calc(-1 * var(--cut-bottom, 8px));
  overflow: hidden;
  overflow: clip;
}
.map-cut > div {
  position: absolute;
  inset: var(--cut-top, 8px) var(--cut-side, 8px) var(--cut-bottom, 8px);
}
/* The layer of the buttons: the full box the view holds the map in, which the
   whole map is drawn ${INSET} of (the formula of .map-zoom's without that
   factor, the two must stay in step), at least as large as the buttons with their
   margin, with the buttons in its lower right corner. It lies after the zoomed
   layer and is not transformed, so the buttons do not move with a zoom. It lets
   every click through; the buttons take their own. */
.map-whole {
  position: absolute;
  inset: 0;
  margin: auto;
  box-sizing: border-box;
  width: ${FIT_WIDTH};
  height: ${FIT_HEIGHT};
  min-width: calc(44px + 2 * 8px);
  min-height: calc(44px + 2 * 8px);
  padding: 8px;
  display: flex;
  justify-content: flex-end;
  align-items: flex-end;
  pointer-events: none;
  /* Over the pins, also one with the focus. */
  z-index: 2;
}
.map-controls {
  display: flex;
  /* In a map narrower than the three side by side. */
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  box-sizing: border-box;
  padding: 4px;
  border-radius: 12px;
  /* The section's colour mixed with transparency, so that the map shows faintly
     through; not opacity, which would fade the buttons. */
  background: color-mix(in srgb, var(--rr-section) 92%, transparent);
  max-width: 100%;
  pointer-events: auto;
  /* Not the one of a map to drag, between the buttons. */
  cursor: default;
}
.map-controls button {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 36px;
  height: 36px;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--primary-text-color);
}
.map-controls button[aria-disabled] {
  color: var(--disabled-text-color, var(--secondary-text-color));
  opacity: var(--rr-waiting);
  cursor: default;
}
.map-controls svg {
  width: 20px;
  height: 20px;
}
/* An obstacle on the map (ui/obstacles.tsx): a teardrop whose tip is
   where it lies. It is --pin wide, a twentieth of the shown map from 32 to 56 px,
   and as large at any zoom: it undoes the zoom of its layer around its tip. Its
   drawing counts in units of a pin 32 px wide, so that the outline, the glyph and
   the count grow with it. Filled with the colour of its kind in every theme, with
   a white outline and glyph; several in one are slate and
   counted. */
/* A spot of the picture on the layer over it, a pin or a room's name
   (spotStyle of ui/map-picture.tsx): --x and --y are fractions of the picture,
   placed in its box as the picture is; as large at any zoom (it undoes the zoom
   of its layer around --spot-y of its height, the middle by default); it takes
   its own taps. */
/* What shows a tap at once needs no flash of the browser, which is a square around a round one. */
.map-spot, .schedule-days button {
  -webkit-tap-highlight-color: transparent;
}
.map-spot {
  position: absolute;
  left: calc(var(--img-left, 0%) + var(--img-width, 100%) * var(--x));
  /* --spot-dy: a name that stands clear of a pin (room-choice.tsx: clearOfPins). */
  top: calc(var(--img-top, 0%) + var(--img-height, 100%) * var(--y) + var(--spot-dy, 0px));
  box-sizing: border-box;
  transform: translate(-50%, calc(-1 * var(--spot-y, 50%))) scale(var(--unzoom, 1));
  transform-origin: 50% var(--spot-y, 50%);
  pointer-events: auto;
}
.map-pin {
  /* Its tip is the spot. */
  --spot-y: 100%;
  width: var(--pin, 32px);
  height: calc(var(--pin, 32px) * 42 / 32);
  min-height: 0;
  padding: 0;
  /* The lower ones over those above them (obstacles.tsx counts it), and every
     one over the rooms' names, so that a pin takes its tap first. */
  z-index: calc(1 + var(--rank, 0));
}
.map-pin svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.4));
}
.map-pin .pin-shape {
  fill: currentColor;
  stroke: #fff;
  stroke-width: 2.5;
  stroke-linejoin: round;
}
.map-pin .pin-glyph {
  fill: #fff;
}
.map-pin.group {
  color: var(--rr-map-group);
}
/* On a phone it is drawn smaller than the button that takes its tap (PHONE_PIN), its tip in the same place. */
:is(.narrow, .split) .map-pin svg:not(.pin-glyph) {
  transform: scale(${PHONE_PIN});
  transform-origin: 50% 100%;
}
.pin-count {
  fill: #fff;
  font-size: 14px;
  font-weight: 700;
}
.pin-count.small {
  font-size: 12px;
}
.pin-focus {
  display: none;
  fill: none;
  stroke: var(--primary-color);
  stroke-width: 7;
  stroke-linejoin: round;
}
/* The focus rings the outline, and its pin is above the others. */
.map-pin:focus-visible {
  z-index: 100000;
  outline: none;
}
.map-pin:focus-visible .pin-focus {
  display: inline;
}
/* The names of the rooms on the map (ui/room-choice.tsx), under the pins, and in
   Rooms the rooms not chosen dimmed by a picture of one pixel per cell of the
   grid, stretched over the map's picture without smoothing. A name is at the place
   the integration gives (the room's most inner point), as large at any zoom as the
   pins: a button in Rooms, plain text elsewhere (.read). A chosen room has a check
   in the primary colour before its name, never a number; while some are chosen,
   or on the rooms a running clean leaves dimmed, the names of the others are
   grey. The focus rings a button as it rings a pin. */
/* The box of the picture (.map), stretched: the grid spans the picture. */
.map-rooms-dim,
.map-rooms-shade,
.map-rooms-age {
  object-fit: fill;
  image-rendering: pixelated;
  pointer-events: none;
}
/* A room not chosen loses the colour of the picture (a saturation blend of the
   grey mask) and is darkened lightly, so that the robot, its trail and the pins
   stay visible. */
.map-rooms-dim {
  mix-blend-mode: saturation;
}
/* The mask's pixels are already about 0.82 opaque (alpha 210 of 255, dimMask),
   so 0.38 here leaves about 0.31 of dark, as the boards draw it (opacity .31). */
.map-rooms-shade {
  opacity: 0.38;
}
/* The room the robot is in during a room clean (room-choice.tsx: TaskRoomLayer):
   its outer outline (no ring round a hole in it) in white over a near-black
   halo, as now-cleaning-rooms-wide rings it: colours that core's rooms and paths do not use
   (its paths are light blue, its rooms pastel), so the ring never merges with a
   path in a narrow room; the halo stands 3:1 and more against the lit rooms and
   the white line against the dimmed ones, in both themes (the map's colours are
   the same in both). It is the same width on screen at every size of the map: the stroke does
   not scale with the grid's units (vector-effect), and the zoom, a transform of
   an ancestor, is undone by the inverse zoom of the layer (--unzoom of
   .map-over), as the pins undo it. */
.map-room-ring {
  overflow: visible;
  pointer-events: none;
}
.map-room-ring path {
  fill: none;
  vector-effect: non-scaling-stroke;
  stroke-linecap: square;
  stroke-linejoin: round;
}
.map-room-ring-halo {
  stroke: #0b0b0b;
  stroke-width: calc(7px * var(--unzoom, 1));
}
.map-room-ring-line {
  stroke: #fff;
  stroke-width: calc(3px * var(--unzoom, 1));
}
/* A name is at most --name-width wide (room-choice.tsx: nameWidths keeps it from
   the next name on its line) and cut with an ellipsis; its label is whole. */
.map-room {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: var(--name-width, none);
  /* What does not fit (the check of a name cut to almost nothing) is cut too,
     never drawn over the next name. */
  overflow: hidden;
  min-height: var(--name-height, 28px);
  /* Never wider than the width it is given, also one under its padding. */
  padding: 2px min(6px, calc(var(--name-width, 12px) / 2));
  border: 0;
  border-radius: 999px;
  background: none;
  color: #fff;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  text-shadow: 0 0 3px rgba(0, 0, 0, 0.85), 0 1px 2px rgba(0, 0, 0, 0.85);
  cursor: pointer;
}
.map-room-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* A name of two words where one line has no room for it. The heights here and below are
   those of ui/room-choice.tsx (nameBoxes): 16 px for each line. */
.map-room-name.long {
  line-height: 16px;
  text-align: center;
}
/* With When cleaned the words stand under the name, on the colour of the room: dark on the
   two light ones: 20 px of a name of one line, 16 px for each line of the words, which are
   one or two, and the padding. */
.map-room.aged {
  box-sizing: border-box;
  flex-direction: column;
  justify-content: center;
  border-radius: 8px;
  gap: 0;
  line-height: 16px;
}
.map-room-head {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  min-height: 20px;
}
/* In a room too low for two lines the words stand beside the name, which alone gives way. */
.map-room-head.beside {
  min-height: 16px;
}
.map-room-head.beside .map-room-words {
  flex: none;
}
.map-room.on-light {
  color: #0b0b0b;
  text-shadow: none;
}
.map-room.aged .map-room-name {
  font-weight: 400;
}
.map-room-words {
  max-width: 100%;
  overflow: hidden;
  font-weight: 700;
  text-align: center;
  text-overflow: ellipsis;
}
/* Cut after the second line. */
:is(.map-room-words, .map-room-name).long {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  text-wrap: balance;
  white-space: normal;
}
/* On a phone, where the map is narrow, the names are smaller, as the phone's
   board draws them. */
:is(.narrow, .split) .map-room {
  padding: 2px min(4px, calc(var(--name-width, 8px) / 2));
  font-size: 12px;
}
:is(.narrow, .split) .map-room.aged {
  padding-inline: 0;
}
/* On a small map its text may be left out (ui/room-choice.tsx: wholeNames): still something
   to press and to focus, and the check or the number of a chosen room whole, also where
   --name-width is less. */
.map-room.textless {
  justify-content: center;
  width: 24px;
  min-width: 24px;
  padding-inline: 0;
}
.map-room.dim {
  color: #bdbdbd;
}
.map-room[aria-disabled='true'] {
  cursor: default;
}
/* The name of a room outside Rooms: the same text, plain: no tap, no focus, so
   a tap on the map goes through it. */
.map-room.read {
  pointer-events: none;
  cursor: default;
}
.map-room-check {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--primary-color);
  color: #0b0b0b;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-shadow: none;
}
/* Not raised over the pins: they keep their taps. */
.map-room:focus-visible {
  outline: 3px solid var(--primary-color);
  outline-offset: 1px;
}
/* The top of the map: the hint at the left and the button of the layers at the right,
   and where both do not fit, the hint under the button. */
.map-head {
  position: absolute;
  inset: 8px 8px auto;
  display: flex;
  flex-wrap: wrap-reverse;
  align-items: flex-end;
  gap: 8px;
}
/* The button of the map's layers and its menu (ui/map-layers.tsx): the look of the pill of
   the zoom, tinted while something is hidden or a layer of its own is on. */
.map-layers {
  position: relative;
  display: flex;
  max-width: 100%;
  margin-left: auto;
  pointer-events: auto;
  cursor: default;
}
.map-layers-button {
  display: flex;
  align-items: center;
  min-width: 44px;
  min-height: 44px;
  padding: 0 11px;
  border: 0;
  border-radius: 12px;
  background: color-mix(in srgb, var(--rr-section) 92%, transparent);
  color: var(--primary-text-color);
  font: inherit;
  font-size: 13px;
  text-align: start;
  gap: 8px;
  cursor: pointer;
}
.map-layers-button > .icon {
  flex: none;
}
.map-layers-menu {
  position: absolute;
  z-index: 1;
  top: calc(100% + 6px);
  right: 0;
  box-sizing: border-box;
  width: 232px;
  max-width: calc(100cqw - 16px);
  padding: 10px 14px 4px;
  border-radius: 12px;
  background: var(--rr-tile);
  color: var(--primary-text-color);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.5);
}
/* Open, it lies over what follows the map; a zoomed map cuts it off, so there it scrolls. */
.map-view:has(.map-layers-menu) {
  z-index: 3;
}
.map-view.zoomed .map-layers-menu {
  overflow: auto;
  max-height: calc(100cqh - 66px);
}
.map-layers-title {
  color: var(--secondary-text-color);
  font-size: 12px;
}
.map-layers-menu .setting-row {
  min-height: 48px;
}
.map-layers-menu .setting-row + .setting-row {
  border-top: 1px solid var(--divider-color);
}
/* A short line over the top left corner of the map, as the boards draw "Tap
   rooms to choose them"; it takes no tap. */
.map-hint {
  flex: 0 1 max-content;
  box-sizing: border-box;
  min-width: min(150px, 100%);
  padding: 6px 12px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--rr-section) 92%, transparent);
  color: var(--primary-text-color);
  font-size: 13px;
  pointer-events: none;
}
/* The no-go zones, the no-mop zones and the walls (ui/map-limits.tsx), over the colours of
   the rooms and under the names. Their colours are the same in every theme, as the map's
   are, with a dark edge that parts them from light and dark rooms; the widths of the lines
   are in the markup, as they undo the size and the zoom of the map. They may reach past the
   map: the drawing has the box of the view, given in fractions of the picture, and ends
   with it, also while the view itself cuts nothing off (the whole map). */
.map-limits {
  position: absolute;
  left: calc(var(--img-left, 0%) + var(--x) * var(--img-width, 100%));
  top: calc(var(--img-top, 0%) + var(--y) * var(--img-height, 100%));
  width: calc(var(--w) * var(--img-width, 100%));
  height: calc(var(--h) * var(--img-height, 100%));
  border-radius: calc(8px * var(--unzoom, 1));
  overflow: hidden;
  pointer-events: none;
}
.limit path {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.limit > .limit-edge {
  stroke: #0b0b0b;
  stroke-opacity: 0.6;
}
.limit > .limit-line {
  stroke: #ff5a52;
}
.limit.no_mop > .limit-line {
  stroke: #b388ff;
}
.limit.no_go > .limit-line {
  fill: rgba(229, 57, 53, 0.22);
}
.limit.no_mop > .limit-line {
  fill: rgba(142, 78, 224, 0.22);
}
.limit-disc {
  fill: #e53935;
  stroke: #fff;
}
.limit-disc.no_mop {
  fill: #8e4ee0;
}
path.limit-mark {
  fill: #fff;
}
/* The legends under the map (ui/map-legend.tsx): of the zones and walls, and of the dirty places. */
.map-legend {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  line-height: 16px;
}
.legend-rows {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
}
.legend-rows > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
/* One that only keeps the height of the legend (ui/dirty-places.tsx). */
.legend-rows > .held {
  visibility: hidden;
}
.legend-rows svg {
  flex: none;
}
/* Under the map with When cleaned: what its colours mean, and the button that selects. */
.when-cleaned {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.when-legend {
  display: flex;
  flex: 1 1 260px;
  gap: 12px;
  color: var(--secondary-text-color);
  font-size: 12px;
  line-height: 16px;
  text-align: center;
}
.when-steps {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(4, 1fr);
  gap: 2px;
}
.when-legend i {
  display: block;
  height: 12px;
  margin-bottom: 2px;
  /* The light one on a light card. */
  box-shadow: inset 0 0 0 1px var(--divider-color);
}
.when-legend > :last-child {
  white-space: nowrap;
}
.when-legend > :last-child > i,
.when-steps > :first-child > i {
  border-start-start-radius: 6px;
  border-end-start-radius: 6px;
}
.when-legend > :last-child > i,
.when-steps > :last-child > i {
  border-start-end-radius: 6px;
  border-end-end-radius: 6px;
}
.when-cleaned > .when-select.control {
  flex: 1 1 270px;
  min-height: 44px;
  padding: 4px 14px;
}
:is(.medium, .wide) .when-cleaned > .when-select.control {
  flex: none;
}
/* The buttons of the map's lower left corner (MapPicture's tools): Add zone and,
   on a phone, Edit zones (ui/zone-editor.tsx). A pill of the controls on the
   section's colour at 92%, as the zoom buttons' pill, 40px high (44px on a
   phone, as the board draws it); it takes its own taps. */
.map-tools {
  position: absolute;
  left: 8px;
  bottom: 8px;
  display: flex;
  gap: 8px;
  pointer-events: auto;
  cursor: default;
}
.map-tool {
  border-color: transparent;
  background: color-mix(in srgb, var(--rr-section) 92%, transparent);
  color: var(--primary-text-color);
}
:is(.narrow, .split) .map-tool {
  min-height: 44px;
}
.map-tool[aria-disabled="true"] {
  color: var(--disabled-text-color, var(--secondary-text-color));
}
/* The zones of a zone clean (ui/zone-editor.tsx), in the layer a zoom moves: the
   layer has the box of the whole map and takes a press only while the zones are
   edited (.editing), where the mouse and one finger draw instead of moving the map
   or the page (touch-action). A zone is a dashed box of the primary colour over a
   tint of it, placed by the picture's box as a spot is (--x1 to --y2 are fractions
   of the picture); its line, its number, its size, its handles and its × keep
   their size on screen at any zoom (--unzoom). A zone the integration would refuse
   is drawn in the warning colour. A zone may lie on the margins of the picture, beyond
   the whole map: it is cut (.map-cut) so that it does not widen the page, far enough
   out for the handles and the × of a zone at the edge of the map; at the sides, that is
   the margin of the whole map in the view. A map zoomed or moved is cut by the view. */
.zones-cut {
  --cut-top: 56px;
  --cut-side: calc((100cqw - ${INSET} * ${FIT_WIDTH}) / 2);
  --cut-bottom: 24px;
}
.map-view.zoomed .zones-cut {
  overflow: visible;
}
.zone-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.zone-layer.editing {
  pointer-events: auto;
  touch-action: none;
  cursor: crosshair;
}
.map-zone {
  position: absolute;
  left: calc(var(--img-left, 0%) + var(--img-width, 100%) * var(--x1));
  top: calc(var(--img-top, 0%) + var(--img-height, 100%) * var(--y1));
  width: calc(var(--img-width, 100%) * (var(--x2) - var(--x1)));
  height: calc(var(--img-height, 100%) * (var(--y2) - var(--y1)));
  box-sizing: border-box;
  border: calc(3px * var(--unzoom, 1)) dashed var(--primary-color);
  background: color-mix(in srgb, var(--primary-color) 22%, transparent);
  --zone-ink: var(--primary-color);
}
.map-zone.invalid {
  border-color: var(--warning-color, #ffa600);
  background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, transparent);
  --zone-ink: var(--warning-color, #ffa600);
}
.zone-layer.editing .map-zone {
  cursor: move;
}
.map-zone:focus-visible {
  outline: calc(3px * var(--unzoom, 1)) solid var(--primary-color);
  outline-offset: calc(3px * var(--unzoom, 1));
}
/* The number and the size at the zone's upper left corner, as the boards draw them;
   in the right half of the map at its upper right corner, so that the label of a
   narrow zone at the edge grows into the map and is not cut (.zones-cut). */
.zone-label {
  position: absolute;
  left: 0;
  top: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 10px;
  transform: scale(var(--unzoom, 1));
  transform-origin: 0 0;
  white-space: nowrap;
  pointer-events: none;
}
.map-zone.at-right > .zone-label {
  right: 0;
  left: auto;
  transform-origin: 100% 0;
}
.zone-number {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--zone-ink);
  color: #0b0b0b;
  font-size: 14px;
  font-weight: 700;
}
/* On a dark plate, as its ×: the name of the room may stand right under it. */
.zone-size {
  padding: 2px 8px;
  border-radius: 999px;
  background: #1c1c1c;
  color: #fff;
  font-size: 13px;
}
/* A corner's handle: a white dot ringed in the zone's colour, 14px, in a target
   of 40px (FRONTEND: tap targets), centred on the corner. */
.zone-handle {
  position: absolute;
  width: 40px;
  height: 40px;
  transform: translate(-50%, -50%) scale(var(--unzoom, 1));
  touch-action: none;
}
.zone-handle::after {
  content: '';
  position: absolute;
  inset: 13px;
  box-sizing: border-box;
  border: 3px solid var(--zone-ink);
  border-radius: 50%;
  background: #fff;
}
.zone-handle[data-corner^='n'] {
  top: 0;
}
.zone-handle[data-corner^='s'] {
  top: 100%;
}
.zone-handle[data-corner$='w'] {
  left: 0;
}
.zone-handle[data-corner$='e'] {
  left: 100%;
}
.zone-handle[data-corner='nw'], .zone-handle[data-corner='se'] {
  cursor: nwse-resize;
}
.zone-handle[data-corner='ne'], .zone-handle[data-corner='sw'] {
  cursor: nesw-resize;
}
/* The × above the zone's upper right corner, clear of its handle: a dark disc of
   26px in a target of 40px. */
.zone-remove-place {
  position: absolute;
  left: 100%;
  top: 0;
  transform: translate(-50%, -50%) scale(var(--unzoom, 1)) translateY(-30px);
}
.zone-remove.icon-button {
  position: relative;
  width: 40px;
  height: 40px;
  background: none;
  color: #e1e1e1;
  cursor: pointer;
}
.zone-remove.icon-button::before {
  content: '';
  position: absolute;
  width: 26px;
  height: 26px;
  box-sizing: border-box;
  border: 1.5px solid #5f5f5f;
  border-radius: 50%;
  background: #1c1c1c;
}
.zone-remove .icon {
  position: relative;
  width: 16px;
  height: 16px;
}
.zone-remove:focus-visible {
  outline: 3px solid var(--primary-color);
  outline-offset: -4px;
}
/* The zones full screen on a phone (ZonesDialog, now-zones-fullscreen-phone): the
   one modal of the card over the whole window, its head (Close, the count, Done),
   the map in all the height left, and the note under it. */
dialog.zones-dialog {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  max-height: none;
  margin: 0;
  overflow: hidden;
}
.zones-full {
  box-sizing: border-box;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 0 max(16px, env(safe-area-inset-bottom));
}
/* Its head is the sheet's (.sheet-head and its h2), inset from the window's edges. */
.zones-head {
  padding: 0 12px;
}
.zones-done {
  height: 40px;
  padding: 0 16px;
}
/* The view fills all the height left, as a fixed view's does, and the map in it
   is as large as that holds; the hint and the buttons stand at its corners. */
.zones-map {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.zones-map > .map-frame {
  flex: 1;
  min-height: 0;
  margin: 0;
  container-type: size;
}
.zones-map .map-view {
  height: 100cqh;
  aspect-ratio: auto;
  max-height: none;
  border-radius: 0;
}
.zones-map .map-limits {
  border-radius: 0;
}
/* What stands under the map of an added area (AreaDialog, now-add-area-phone):
   the notes and the two buttons, the second as high as in List. */
.zones-head > h2:first-child {
  min-height: 40px;
  padding: 0 4px;
  align-content: center;
}
.area-foot {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 16px;
}
.area-foot .control-note {
  margin: 0;
}
.zones-note {
  margin: 0;
  padding: 0 16px;
  color: var(--secondary-text-color);
  font-size: 12px;
}
/* The photo viewer (ui/media-viewer.tsx), over the card a modal dialog with
   styles of its own: the forms of the card do not reach it. Where the window is
   small (600px wide or 500px high) it fills it, with "Back" on top; otherwise
   it is a box in the middle over the dimmed page, closed with its X. Its content
   fills it, so that a click beside it is one on the dialog itself. In a low
   window the dialog is the one box that scrolls; nothing inside it does. Inline
   (beside the grid of Photos) it is the same viewer on the surface of its zone,
   without a box of its own. */
/* The one modal of the card (ui/dialog.tsx): its box on the card's surface, the
   one box that scrolls, with the dimmed page behind it and the fade of a box that
   scrolls (as the zones'), here for the dialog, which is outside the zones. The
   viewer and the settings sheet add their place and size. */
dialog.modal-dialog {
  box-sizing: border-box;
  max-width: none;
  padding: 0;
  border: 0;
  background: var(--card-background-color);
  color: var(--primary-text-color);
  overflow: auto;
  overscroll-behavior: contain;
}
.modal-dialog::backdrop {
  background: rgba(0, 0, 0, 0.55);
}
.modal-dialog[data-scroll-name][data-more] {
  ${FADE}
}
dialog.media-viewer {
  width: min(56rem, calc(100vw - 48px));
  max-height: calc(100dvh - 48px);
  border-radius: 12px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
}
.viewer, .sheet {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
dialog > .viewer {
  box-sizing: border-box;
  min-height: 100%;
  padding: 16px;
}
.viewer-head, .sheet-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.viewer-title {
  flex: 1;
  min-width: 0;
}
.viewer-title h2, .sheet-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
  line-height: 22px;
}
.viewer-line {
  margin: 0;
  color: var(--secondary-text-color);
  font-size: 12px;
  line-height: 16px;
}
/* The row of the pills under the picture, as high as they are also without them:
   where a photo is not saved it says so there, and beside them who may delete it. */
.viewer-row {
  display: flex;
  align-items: center;
  min-height: 40px;
}
.viewer-not-saved, .viewer-denied {
  display: flex;
  align-items: center;
  gap: 6px;
}
.viewer-not-saved > .icon, .viewer-denied > .icon {
  flex: none;
}
/* The kind's glyph, white on a disc of its colour, as the pins of the map: those
   colours keep 3:1 with white in every theme. */
.viewer-kind {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  color: #fff;
}
.icon-button {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border-radius: 50%;
  background: var(--rr-tile);
  color: var(--primary-text-color);
}
.icon-button[aria-disabled] {
  cursor: default;
}
.viewer-back {
  display: none;
  background: none;
}
/* The picture whole in its frame, 16:9, at most 60% of the window high, with
   Previous and Next over it and where it is among the photos. */
.viewer-frame {
  position: relative;
  touch-action: pan-y;
}
.viewer-picture {
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  aspect-ratio: 16 / 9;
  max-height: 60vh;
  max-height: 60dvh;
  border-radius: 12px;
  background: #000;
}
/* The frame fills the box that holds it, whatever its own proportions. */
.viewer-picture > .photo-frame,
.viewer-strip-item > .photo-frame {
  width: 100%;
  height: 100%;
  aspect-ratio: auto;
  border-radius: 0;
}
.viewer-picture > .photo-frame {
  background: none;
}
.viewer-picture .photo-frame img {
  object-fit: contain;
}
.viewer-picture .photo-missing {
  color: #fff;
  font-size: 14px;
  line-height: 20px;
}
/* What there is instead of a picture, on the black of the frame. */
.viewer-message {
  margin: 0;
  padding: 16px;
  color: #fff;
  text-align: center;
}
/* Over the picture, whatever it shows: white on a dark see-through disc. */
.viewer-step, .viewer-open {
  position: absolute;
  background: rgba(20, 20, 20, 0.72);
  color: #fff;
}
.viewer-step {
  top: 50%;
  width: 48px;
  height: 48px;
  margin-top: -24px;
}
/* "Open full view" of the photo beside the grid, in its lower right corner. */
.viewer-open {
  right: 8px;
  bottom: 8px;
}
/* Beside the grid the picture fills the width of its zone, in 4:3. */
.inline .viewer-picture {
  aspect-ratio: 4 / 3;
  max-height: none;
  border-radius: 8px;
}
.viewer-step.previous {
  left: 12px;
}
.viewer-step.next {
  right: 12px;
}
.viewer-step[aria-disabled] {
  color: #8a8a8a;
}
.viewer-position {
  position: absolute;
  bottom: 12px;
  left: 50%;
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(20, 20, 20, 0.72);
  color: #fff;
  font-size: 13px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
  transform: translateX(-50%);
}
/* Star and delete: pills with the action's words. A starred photo's is in the
   favorite colour on its tint. */
.viewer-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
/* The filters of Photos on a phone are pills too, the small variant
   (photos-phone): 13px, 14px at the sides, 6px between name and count; so are the
   groups of Settings, but on a wide card. */
.pill, :is(.narrow, .split) .photo-filter, .group-button, .control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  min-height: 40px;
  padding: 0 16px 0 12px;
  border: 1px solid var(--divider-color);
  border-radius: 999px;
  font-size: 14px;
  line-height: 20px;
}
/* The filter has its colour of its own (pressed: the strong primary ink). */
.pill {
  color: var(--primary-text-color);
}
.pill.favorite {
  border-color: transparent;
  background: color-mix(in srgb, var(--rr-favorite) 14%, var(--card-background-color));
  color: var(--rr-favorite-ink);
}
/* While a change is on its way, or where only an administrator may. */
.pill[aria-disabled] {
  opacity: var(--rr-waiting);
  cursor: default;
}
.viewer-question {
  padding-top: 12px;
  border-top: 1px solid var(--divider-color);
}
/* The photos around the shown one, at most seven (four on a full screen), none
   of them cut off: the strip moves with the shown one and never scrolls. */
.viewer-strip {
  display: flex;
  gap: 8px;
}
.viewer-strip-item {
  display: grid;
  flex: 0 1 88px;
  place-items: center;
  min-width: 0;
  aspect-ratio: 4 / 3;
  padding: 0;
  overflow: hidden;
  border-radius: 6px;
  background: var(--rr-tile);
}
.viewer-strip-item > .viewer-kind, .viewer-strip-item .photo-frame > .viewer-kind {
  width: 32px;
  height: 32px;
}
.viewer-strip-item .photo-frame {
  display: grid;
  place-items: center;
}
.viewer-strip-item[aria-current] {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}
@media (max-width: 600px), (max-height: 500px) {
  dialog.media-viewer {
    width: 100%;
    height: 100%;
    height: 100dvh;
    max-height: none;
    margin: 0;
    border-radius: 0;
    box-shadow: none;
  }
  dialog > .viewer {
    padding: max(8px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
      max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  }
  .viewer-back {
    display: grid;
  }
  .viewer-close, .viewer-head > .viewer-kind {
    display: none;
  }
  dialog .viewer-picture {
    aspect-ratio: 4 / 3;
  }
  /* Four equal places, also for fewer items. */
  .viewer-strip-item {
    flex: 0 1 calc((100% - 24px) / 4);
  }
  .viewer-step {
    width: 44px;
    height: 44px;
    margin-top: -22px;
  }
  .viewer-step.previous {
    left: 8px;
  }
  .viewer-step.next {
    right: 8px;
  }
}
/* Drawn over the picture, which would cover an outline inside the view; one
   outside it could be cut off by a column that scrolls. */
.map-view:focus-visible {
  outline: none;
}
/* A layer over a picture, for what the picture would cover: the focus of the
   map's view and the ring of a photo tile (each draws its own line). */
.map-view:focus-visible::after, .photo-tile[aria-current]::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
}
.map-view:focus-visible::after {
  border: 2px solid var(--primary-color);
}
/* A picture that failed to load leaves the frame empty: it takes no room. */
.map-frame:empty {
  display: none;
}
.map-placeholder {
  border-radius: inherit;
  background: var(--secondary-background-color);
}
.steps-empty > .secondary {
  margin-top: 4px;
}
/* The steps of the section "Timeline" (StepsSection: the clean in progress and
   a past clean) start right under its head, as the boards draw them. */
.steps-list > .timeline {
  margin-top: 0;
}
/* The panel is the container whose width decides the columns of "Now". */
.panel {
  container: panel / inline-size;
}
/* The card has one content width: its header, its tabs and what every panel
   shows are at most 100rem wide, in the middle of a wider card, so that their
   edges line up. A panel lays itself out in the width it gets. */
.shell > :is(header, nav, .find-notice), .panel > :not(dialog) {
  box-sizing: border-box;
  width: 100%;
  max-width: 100rem;
  margin-inline: auto;
}
/* The notice of Find the vacuum, under the tabs. */
.shell > .find-notice {
  margin-top: 12px;
}
/* A warning: its icon (the ink of the warning) and its text, in the strong ink. */
.now-warnings li, .sheet-notice li, .part-notice li, .find-notice li, .tab-notices li, .wet-dry-notice li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  line-height: 20px;
}
.now-warnings li + li, .sheet-notice li + li, .tab-notices li + li {
  margin-top: 4px;
}
/* The advice of a warning, a second and smaller line under its name; a warning
   after one with advice stands further off, so that the two lines read as one item. */
.warning-advice {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  line-height: 17px;
}
.now-warnings li.advised + li {
  margin-top: 10px;
}
.now-warnings li > .icon, .sheet-notice li > .icon, .part-notice li > .icon, .find-notice li > .icon, .tab-notices li > .icon,
.wet-dry-notice li > .icon {
  flex: none;
  color: var(--rr-warning-ink);
}
/* A part: its name and what is left, with a thin bar of its life below. */
.part {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto 20px;
  column-gap: 10px;
  row-gap: 6px;
  align-items: center;
  padding: 6px 0;
  line-height: 21px;
}
.part > .icon {
  color: var(--secondary-text-color);
}
/* The row is a button that opens the tile under it, with a chevron at the right, in
   every row the last column. */
.part[aria-disabled='true'] {
  cursor: default;
}
.part > .icon ~ .icon {
  grid-column: 4;
}
/* A row that opens nothing is no button, and has no place for a chevron. */
div.part {
  grid-template-columns: 24px minmax(0, 1fr) auto;
}
/* In a narrow card the word of a part that is due stands beside its name alone, so that
   the hours used have the line under both and do not wrap. */
@container panel (max-width: 330px) {
  .part.due {
    row-gap: 0;
  }
  .part.due .part-text {
    display: contents;
  }
  .part.due > .icon {
    grid-row: 1 / span 2;
  }
  .part.due .part-name {
    grid-area: 1 / 2;
  }
  .part.due .part-left {
    grid-area: 1 / 3;
  }
  .part.due .part-used {
    grid-area: 2 / 2 / auto / 4;
  }
  .part.due .part-bar {
    grid-row: 3;
    margin-top: 6px;
  }
}
/* What stands right under a row, on a tile: how to clean the part with the question, or
   the notice of a reset that failed in the tint of the warnings (.section-warning). */
.part-tile, .part-notice {
  margin: 6px 0;
  padding: 12px;
  border-radius: 8px;
}
.part-tile {
  background: var(--rr-tile);
}
/* The question's first pill has the tint of a pressed chip (above), mixed with the
   tile it stands on. */
.part-tile, .part-question {
  --rr-tint-base: var(--rr-tile);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
:is(.part-tile, .part-question) p {
  margin: 0;
}
/* A line under the hint, where the question follows. */
.part-tile > p:first-child:not(:last-child) {
  padding-bottom: 10px;
  border-bottom: 1px solid var(--divider-color);
}
.part-tile > .part-keep {
  color: var(--secondary-text-color);
  font-size: 12px;
}
.part-question .station-actions {
  margin: 0;
}
.part-question .part-reset {
  border-color: transparent;
}
.part-question .part-reset[aria-disabled] {
  color: var(--disabled-text-color, var(--secondary-text-color));
}
/* Before something that is lost for good (a photo, a schedule): in the ink of an error,
   with the outline of the other pills. Neither stands on a tile. */
:is(.schedule-delete, .viewer-question) .part-question {
  gap: 8px;
}
.part-question .danger {
  font-weight: 500;
}
.part-question .danger:not([aria-busy], [aria-disabled]) {
  color: var(--rr-error-ink);
}
/* A part that is due, or soon: its icon and the words in the warning colour. */
.part:is(.due, .soon) > .icon:first-child, .part.soon > .part-left, .part-soon {
  color: var(--rr-warning-ink);
}
/* What a part due soon says: a line of its own under the hours used. */
.part-soon {
  font-size: 12px;
  line-height: 18px;
}
/* The name with the hours used of its life below, small and quiet; the share
   left at the right whatever the name does. */
.part-text {
  display: flex;
  flex-direction: column;
}
.part-left {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.part-used {
  color: var(--secondary-text-color);
  font-size: 13px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
}
.part-left.unknown {
  color: var(--secondary-text-color);
}
.part-left.replace {
  color: var(--rr-warning-ink);
  font-weight: 500;
}
.part-bar {
  grid-column: 2 / -1;
  height: 4px;
  margin-top: 4px;
  border-radius: 2px;
  background:
    linear-gradient(var(--primary-color), var(--primary-color)) 0 0 / calc(var(--left) * 100%) 100%
      no-repeat,
    var(--divider-color);
}
/* A part that is due, or soon: its bar in the warning colour. */
.part:is(.due, .soon) .part-bar {
  background:
    linear-gradient(var(--warning-color), var(--warning-color)) 0 0 / calc(var(--left) * 100%) 100%
      no-repeat,
    var(--divider-color);
}
/* Beside the last clean: the cleans before it. */
.previous-cleans ul {
  display: grid;
  grid-template-columns: minmax(104px, max-content) minmax(0, 1fr) auto;
  column-gap: 8px;
  margin-top: 4px;
}
.previous-cleans li {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.previous-cleans li + li {
  border-top: 1px solid var(--divider-color);
}
.station dl {
  max-width: none;
  margin-top: 8px;
}
/* The label keeps its words on one line; a long value wraps in what is left. */
.station dl > div {
  grid-template-columns: auto minmax(0, 1fr);
}
.station dd {
  font-variant-numeric: tabular-nums;
  text-align: right;
}
/* The totals at the top of History: tiles of one width in a row (the boards
   history-*). A tile is at least as wide as its label and its value, which
   never break: a longer one takes its width and the others share the rest, and
   where they do not fit a row, a tile goes to the next and fills it. Without a clean the notice of the list stands below them, across
   the panel. */
.totals .stat-grid {
  display: flex;
  flex-wrap: wrap;
}
.totals .stat {
  flex: 1 1 0;
  padding: 8px;
}
.totals .stat-label, .totals .stat-value {
  white-space: nowrap;
}
.history-alone {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
/* A larger card may show a taller map: as high as the window leaves below the
   header of Home Assistant and what the card has above the map, at least 28rem. */
.medium, .wide {
  --map-max-height: max(28rem, 100dvh - 14rem);
}
/* The map of a past clean, in Stage. It is not a section: no frame. */
.past-map {
  /* The pins move when the map is zoomed: scroll anchoring would take that for a
     change above what is in view and scroll the page under the user's hand. */
  overflow-anchor: none;
}
/* On a phone, where the page scrolls, as high as a map may be but never more
   than half the window, so that it is in view with the facts below it. */
:is(.narrow, .split) .past-map {
  --map-max-height: min(28rem, 50dvh);
}
.past-map-note {
  margin-top: 8px;
}
.past-map > .map-legend {
  margin-top: 8px;
}
/* Where the page scrolls the map gives up the height of its legend, a line and the gap over
   it, so that nothing below moves as it comes with the drawing: a border keeps the
   proportions of the view with it, and what lies in the view leaves it free. */
.shell:not(.fixed) .past-map:has(> .map-legend) .map-view {
  box-sizing: border-box;
  border-bottom: 24px solid transparent;
}
.shell:not(.fixed) .past-map > .map-legend {
  position: relative;
  margin-top: -16px;
}
.past-map-note:first-child {
  margin-top: 0;
}
/* The button under the line without a map: as wide as its words. */
.past-map > .past-map-ask {
  align-self: flex-start;
  margin-top: 8px;
}
/* History beside its list (the side column and three columns): the list
   scrolls on its own under the totals, also in a card, as high as the map may be but never
   higher than the window; the page scrolls around it. It keeps its place by
   itself (panels/history/list.tsx). The grid of Photos does the same in three
   columns, so that the photo beside it stays in view. In a fixed view each
   fills its row. */
:is(.medium, .wide) :is(.zones-history, .zones-wet-dry-history) > .zone-list, .wide.full .zones-photos > .zone-stage {
  max-height: min(100dvh, max(28rem, 100dvh - 14rem));
}
:is(.medium, .wide) :is(.zones-history, .zones-wet-dry-history) .history-scroll, .wide.full .zones-photos > .zone-stage {
  overflow: auto;
}
:is(.medium, .wide) :is(.zones-history, .zones-wet-dry-history) .history-scroll {
  min-height: 0;
  overflow-anchor: none;
}
:is(.medium, .wide) :is(.zones-history, .zones-wet-dry-history) > .zone-list > :is(.clean-tabs, .totals) {
  flex: none;
}
/* The heading of a past clean: 24px, on a phone 16px as that of a schedule, how it ended beside it (CleanHeadline).
   It is not a section. */
:is(.medium, .wide) .clean-head h2 {
  font-size: 24px;
  line-height: 1.2;
}
/* The facts of a past clean: one section without a title, the tiles 2×2, then
   the rows, which fill their column; however wide it is, a value stays near its
   label. */
.clean-facts .stat-grid {
  grid-template-columns: repeat(auto-fit, minmax(max(120px, calc(50% - 4px)), 1fr));
}
.clean-facts dl {
  max-width: none;
  margin-top: 12px;
}
/* A patrol has rows only. */
.clean-facts dl:first-child {
  margin-top: 0;
}
:is(.medium, .wide) :is(.zones-history, .zones-wet-dry-history) dl > div {
  grid-template-columns: minmax(0, min(40%, 16rem)) minmax(0, 1fr);
}
/* History's three columns (the board history-wide): List; the map, then the
   heading and the facts under it; the timeline alone in the third column, 12px
   between the rows. Details has no box of its own there: its blocks are placed
   in the grid (and the DOM keeps their order for Tab). Where they do not fit
   under a map of its minimum in a fixed view (\`cramped\`, set by
   panels/history), Details has its box again in the third column and scrolls
   as a whole: the zones' own three columns, the map alone in the middle. In a
   card the facts' row takes what the timeline leaves, so that the map keeps
   its height. */
.wide.full .zones-history {
  row-gap: 12px;
}
.wide.full .zones-history:not(:has(> .zone-details.cramped)) {
  grid-template-areas: "list stage steps" "list head steps" "list facts steps";
  grid-template-rows: auto auto minmax(0, 1fr);
}
.wide.full .zones-history > .zone-details:not(.cramped) {
  display: contents;
}
.wide.full .zones-history > .zone-details:not(.cramped) > .clean-head {
  grid-area: head;
  align-self: start;
}
.wide.full .zones-history > .zone-details:not(.cramped) > .clean-facts {
  grid-area: facts;
  align-self: start;
}
.wide.full .zones-history > .zone-details:not(.cramped) > .past-steps {
  grid-area: steps;
}
/* In the middle column the tiles stand in one row and the rows in two columns. */
.wide.full .zones-history > .zone-details:not(.cramped) > .clean-facts .stat-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.wide.full .zones-history > .zone-details:not(.cramped) > .clean-facts dl {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 32px;
}
/* A clean without a past timeline: two columns, the clean in the right part.
   Cramped, Details has its box under the map, as in the side column. Only for
   a clean whose record is there, so that one that loads keeps three columns. */
.wide.full .zones-history:has(> .zone-details > .clean-head):not(:has(> .zone-details > .past-steps)) {
  grid-template-columns: 340px minmax(0, 1fr);
  grid-template-areas: "list stage" "list head" "list facts";
}
.wide.full .zones-history:has(> .zone-details.cramped > .clean-head):not(:has(> .zone-details > .past-steps)) {
  grid-template-areas: "list stage" "list details";
  grid-template-rows: minmax(var(--map-floor, 16rem), 55fr) minmax(0, 45fr);
}
/* Inside the row, as the list cuts off what stands out of it; so too the tiles
   of Photos' grid where it scrolls on its own in a card (three columns). */
:is(.medium, .wide) :is(.zones-history, .zones-wet-dry-history, .zones-statistics) > .zone-list button:focus-visible,
.wide.full .zones-photos > .zone-stage button:focus-visible {
  outline-offset: -2px;
}
/* "Photos" on the zones: List the section "Show" with the filters, Stage the
   photos by day in tiles, and in three columns Details the photo shown beside
   them. The filters are rows of 40px: the name (Favorites with its star) at the
   left, the count at the right, the pressed one tinted as the shown clean of
   History; on a phone they are chips that wrap, in the same section (rule 3). */
.photo-filter-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.photo-filter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  box-sizing: border-box;
  min-height: 40px;
  padding: 0 10px;
  border-radius: 8px;
  color: var(--primary-text-color);
  font-size: 14px;
  line-height: 20px;
  text-align: left;
}
.photo-filter-name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
/* The mark of the starred photos: the favorite ink, 3:1 on the section. */
.photo-filter-name > .icon {
  flex: none;
  color: var(--rr-favorite-ink);
}
.photo-filter-count {
  flex: none;
  color: var(--secondary-text-color);
  font-variant-numeric: tabular-nums;
}
.photo-filter-kinds {
  margin: 6px 0 0;
  padding: 12px 10px 4px;
  border-top: 1px solid var(--divider-color);
}
/* Why no new photos come, under the filters. */
.photo-line {
  margin: 12px 0 0;
}
:is(.narrow, .split) .photo-filter-list {
  flex-direction: row;
  flex-wrap: wrap;
  gap: 8px;
}
/* The small pill (with .pill above). In a card too narrow for a chip (160px) it
   stays inside the section: its sides narrow with the list (14px from a list of
   250px, a phone of 320px, on), the count goes under the name and a name of several
   words wraps; a word longer than the chip breaks rather than overflow. */
:is(.narrow, .split) .photo-filter {
  flex: none;
  flex-wrap: wrap;
  gap: 0 6px;
  max-width: 100%;
  min-width: 0;
  padding: 0 min(14px, 5.6%);
  font-size: 13px;
}
:is(.narrow, .split) .photo-filter-name {
  overflow-wrap: anywhere;
}
:is(.narrow, .split) .photo-filter[aria-pressed='true'] {
  border-color: transparent;
}
:is(.narrow, .split) .photo-filter-kinds {
  margin: 12px 0;
  padding: 0;
  border: 0;
}
.photo-notices .notice + .notice {
  margin-top: 8px;
}
/* The tiles of a day: 4:3, at least 9.5rem wide with 8px between them, one
   column narrower than a tile where the card is narrower than one; on a phone
   square, three in a row. */
.photo-grid ul {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 9.5rem), 1fr));
  gap: 8px;
}
:is(.narrow, .split) .photo-grid ul {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}
:is(.narrow, .split) .photo-tile .photo-frame {
  aspect-ratio: 1;
}
/* Its caption on a dark band over the picture (white on 60% black, 5.7:1 over
   a white photo); the shown one ringed inside, as what stands out of a region
   that scrolls would be cut off. */
.photo-tile {
  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  overflow: hidden;
  border-radius: 8px;
  color: #fff;
  text-align: left;
}
/* The ring is a shadow inside the layer over the picture (an inset shadow of the
   tile itself would lie under it), so that the outline stays the keyboard's
   focus; on the ringed tile that is drawn inside the ring, with 2px of the
   photo between them. */
.photo-tile[aria-current]::after {
  box-shadow: inset 0 0 0 3px var(--rr-primary-ink);
}
.photo-tile:focus-visible {
  outline-color: var(--rr-photo-focus);
}
.wide.full .zones-photos > .zone-stage .photo-tile[aria-current]:focus-visible {
  outline-offset: -7px;
}
/* The medium zones: Stage takes the whole right column, Details is empty and
   has no room (one tree: its wrapper stays). */
:is(.medium, .wide:not(.full)) .zones-photos {
  grid-template-areas: "list stage";
  grid-template-rows: auto;
}
:is(.medium, .wide:not(.full)) .zones-photos > .zone-details {
  display: none;
}
/* Keeps its room before the picture loads, and when it failed. */
.photo-frame {
  display: block;
  overflow: hidden;
  aspect-ratio: 4 / 3;
  border-radius: 8px;
  background: var(--secondary-background-color);
}
.photo-frame img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
/* Says that the picture could not be loaded, in the middle of its frame. */
.photo-missing {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 4px;
  box-sizing: border-box;
  overflow: hidden;
  color: color-mix(in srgb, var(--secondary-text-color) 60%, var(--primary-text-color));
  font-size: 12px;
  line-height: 16px;
  text-align: center;
}
/* A starred photo's mark: the favorite yellow on a dark see-through disc, which
   keeps 3:1 over a light photo and a dark one alike (the photo behind is not
   known; 3.4:1 over white). */
.photo-star {
  position: absolute;
  top: 6px;
  right: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.55);
  color: var(--rr-favorite);
}
.photo-caption {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  box-sizing: border-box;
  padding: 4px 8px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
}
.photo-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.photo-caption time {
  flex: none;
  font-variant-numeric: tabular-nums;
}
.photo-caption time::before {
  content: ', ';
  white-space: pre;
}
/* On a phone the name only; the time stays in the name of the tile. */
:is(.narrow, .split) .photo-caption time {
  display: none;
}
/* The zones of a panel (ui/panel-layout.tsx): List, Stage and Details, always
   the three wrappers in this order, placed by the form of the shell. Blocks are
   12px apart, as on the boards.
   - phone (narrow, split): the wrappers have no box (display: contents); the
     blocks are one column and the page scrolls;
   - medium, and wide below three columns: the list at the side (280 to 340px, a
     third of the width at most), the scene above the details;
   - full: List, Stage and Details side by side, the side ones 340px. */
.zones {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.zones > * {
  display: contents;
}
.medium .zones, .wide .zones {
  display: grid;
  grid-template-columns: clamp(280px, 30%, 340px) minmax(0, 1fr);
  grid-template-areas: "list stage" "list details";
  grid-template-rows: auto 1fr;
  align-items: start;
  gap: 16px;
  /* In a card the page scrolls: the map of the right column is 30rem high at most. */
  --map-max-height: 30rem;
}
.wide .zones {
  gap: 20px;
}
.wide.full .zones {
  grid-template-columns: 340px minmax(0, 1fr) 340px;
  grid-template-areas: "list stage details";
  grid-template-rows: auto;
  /* In three columns the map of a card is as high as the window leaves it, as a
     larger card's map always was; on the medium zones it is 30rem at most. */
  --map-max-height: max(28rem, 100dvh - 14rem);
}
.medium .zones > *, .wide .zones > * {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
/* The blocks of a zone keep their height; the zone scrolls, or the page. A zone
   that is \`inner\` leaves that to its own scrolling block (task: Now). */
.medium .zones > :not(.inner) > *, .wide .zones > :not(.inner) > * {
  flex: none;
}
.medium .zones > .inner > *, .wide .zones > .inner > * {
  min-height: 0;
}
/* "Settings": two columns of one width that begin at the same height; Details stays empty. */
:is(.medium, .wide) .zones.zones-settings {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-areas: "list stage";
  grid-template-rows: auto;
}
:is(.medium, .wide) .zones.zones-settings > .zone-details {
  display: none;
}
/* The statistics of History: columns of one width as in Settings, three on a wide card and
   two on a medium one. The switch above the first keeps the width and the place it has over
   the list, which is as wide as clamp(280px, 30%, 340px) of all the zones: here the same
   share of its column. */
.wide .zones.zones-statistics {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-areas: "list stage details";
  grid-template-rows: auto;
}
.medium .zones.zones-statistics {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-areas: "list stage";
  grid-template-rows: auto;
}
/* The sections of the third column stand in the first one then, to scroll with it. */
.medium .zones.zones-statistics > .zone-details {
  display: none;
}
.zones-statistics > .zone-list > .clean-tabs {
  box-sizing: border-box;
  flex: none;
  max-width: 100%;
}
.medium .zones-statistics > .zone-list > .clean-tabs {
  width: clamp(280px, 60% + 4.8px, 340px);
}
.wide .zones-statistics > .zone-list > .clean-tabs {
  width: clamp(280px, 90% + 12px, 340px);
}
.wide.full .zones-statistics > .zone-list > .clean-tabs {
  width: 340px;
}
.statistics-scroll {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.statistics-scroll > * {
  flex: none;
}
/* The cleans of the weeks or months: the choice between them, the bars, then the chosen
   one with its days, two tiles and the rows, 12px apart. */
.over-time, .statistics-part, .map-rooms {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
:is(.over-time, .statistics-part) > .section-head {
  margin-bottom: 0;
}
.over-time .stat-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.over-time .stat {
  padding: 8px;
}
:is(.over-time, .statistics-part) dl {
  max-width: none;
  margin-top: 0;
}
:is(.over-time, .statistics-part) dt {
  font-size: inherit;
}
:is(.over-time, .statistics-part) dl > div {
  grid-template-columns: minmax(0, 1fr) auto;
}
:is(.over-time, .statistics-part) dl > div:first-child {
  padding-top: 0;
}
:is(.over-time, .statistics-part) dl > div:last-child {
  padding-bottom: 0;
}
.period-title {
  font-weight: 500;
}
.period-days {
  color: var(--secondary-text-color);
  font-size: 12px;
}
/* The rows of a name with a figure at the right (ui/blocks.tsx FigureList), and their
   small lines, which have the whole width under the name. A long value wraps before it
   would leave the name no room. */
.figures > li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) fit-content(65%);
  column-gap: 12px;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px solid var(--divider-color);
}
.figures > .with-icon {
  grid-template-columns: 18px minmax(0, 1fr) fit-content(65%);
  column-gap: 8px;
}
.figures > .with-icon > .icon {
  color: var(--secondary-text-color);
}
.figures > .with-icon > .figure-note {
  grid-column: 2 / -1;
}
.figures > li:first-child {
  padding-top: 0;
}
.figures > li:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}
.figure-label {
  overflow-wrap: anywhere;
}
.figure-value {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.figure-note {
  grid-column: 1 / -1;
}
.figure-note, .figures-line {
  color: var(--secondary-text-color);
  font-size: 12px;
}
/* The rooms of each map under its name, as the days of a list. */
.map-rooms > .day-label {
  padding: 0;
}
.map-rooms + .map-rooms {
  padding-top: 10px;
  border-top: 1px solid var(--divider-color);
}
/* The bars (ui/bars.tsx): eight places, the newest at the right edge, those before the
   first bar empty. A bar is a button as high as the tallest one with the label under it. */
.bars {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  column-gap: 4px;
}
.bar {
  display: grid;
  grid-template: 88px 16px / minmax(0, 1fr);
  row-gap: 4px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--secondary-text-color);
  font: inherit;
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
}
.bar[aria-checked='true'] {
  border-radius: 4px;
  color: var(--primary-text-color);
  font-weight: 500;
}
.bar-track {
  display: flex;
  align-items: flex-end;
  border-bottom: 1px solid var(--divider-color);
}
/* A bar that is not chosen is 75% of the primary ink, at least 3:1 on the section in both
   themes, the chosen one the ink itself, on a tint; the stripes of the period that goes on
   are a fainter mix of the same. */
.bar-fill {
  --bar: color-mix(in srgb, var(--rr-primary-ink) 75%, var(--rr-section));
  --stripe: color-mix(in srgb, var(--rr-primary-ink) 50%, var(--rr-section));
  width: 100%;
  height: max(2px, var(--share) * 100%);
  border-radius: 4px 4px 0 0;
  background: var(--bar);
}
.bar[aria-checked='true'] .bar-fill {
  --bar: var(--rr-primary-ink);
  --stripe: color-mix(in srgb, var(--rr-primary-ink) 72%, var(--rr-section));
}
.bar-fill.open {
  background: repeating-linear-gradient(135deg, var(--bar) 0 4px, var(--stripe) 4px 8px);
}
.bar-fill.none {
  height: 2px;
  border-radius: 0;
  background: var(--secondary-text-color);
}
.bar-label {
  display: flex;
  justify-content: center;
  min-width: 0;
  white-space: nowrap;
}
/* The list of groups (ui/group-list.tsx), one element: pills above the sections, on a
   wide card rows of 44px in a section of 240px at their left. */
.settings-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.medium .settings-body {
  gap: 16px;
}
.wide .settings-body.grouped {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  align-items: start;
  gap: 20px;
}
/* Who may change the group, above its columns: on a wide card beside the list too. */
.settings-body > .control-note {
  flex: none;
  margin: 0;
}
.wide .settings-body.grouped.locked {
  grid-template-rows: auto minmax(0, 1fr);
  row-gap: 12px;
}
.wide .settings-body.grouped.locked > .group-list {
  grid-row: 1 / span 2;
}
.group-list {
  --rr-tint-base: var(--rr-card);
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 8px;
}
.group-button {
  gap: 6px;
  padding: 0 14px;
  color: var(--primary-text-color);
  font-size: 13px;
}
.group-button[aria-current] {
  border-color: transparent;
}
.group-button > .icon {
  flex: none;
  width: 18px;
  height: 18px;
}
.wide .group-list {
  --rr-tint-base: var(--rr-section);
  flex-flow: column nowrap;
  gap: 4px;
  padding: 8px;
}
.wide .group-button {
  gap: 10px;
  min-height: 44px;
  padding: 6px 12px;
  border: 0;
  border-radius: 8px;
  font-size: 14px;
  text-align: start;
}
.wide .group-button > .icon {
  width: 20px;
  height: 20px;
}
.tab-notices {
  margin-bottom: 12px;
}
.zone-list {
  grid-area: list;
}
.zone-stage {
  grid-area: stage;
}
.zone-details {
  grid-area: details;
}
/* "Schedule": without a clean to show the section of the list alone, across the panel, as
   History's; on the medium zones the map takes what the clean leaves below it, whose two
   sections stand side by side where each has 260px. */
:is(.medium, .wide) .zones-schedule:not(:has(> .zone-details > *)) {
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: "list";
}
:is(.medium, .wide) .zones-schedule:not(:has(> .zone-details > *)) > :not(.zone-list) {
  display: none;
}
/* Two sections beside each other where they have 260px each. Not a grid, whose rows would
   hold what stays at the bottom (.schedule-actions). */
:is(.medium, .wide:not(.full)) .zones-schedule > .zone-details {
  display: flex;
  flex-flow: row wrap;
  align-items: flex-start;
  align-content: flex-start;
}
:is(.medium, .wide:not(.full)) .zones-schedule > .zone-details > :is(.schedule-when, .schedule-what) {
  box-sizing: border-box;
  flex: 1 1 260px;
  min-width: 0;
}
:is(.narrow, .split) .zones-schedule {
  --map-max-height: min(28rem, 50dvh);
}
/* On a phone the heading of an opened clean, then when and what, then the map of its rooms. */
.schedule-head {
  font-size: 16px;
  font-weight: 500;
}
:is(.narrow, .split) .zones.zones-schedule > .zone-details > * {
  order: 0;
}
.zones :is(.schedule-list, .next-clean) > .section-head {
  margin-bottom: 8px;
}
:is(.schedule-list, .next-clean) > .control-note {
  margin-top: 8px;
}
.schedule-list .notice:not(:only-child) {
  color: var(--primary-text-color);
}
.control-note.schedule-locked {
  margin: 0 0 12px;
}
/* Delete stands under both sections; its question takes its place, on a section of its own. */
/* The form of a clean (panels/schedule/form.tsx): the time and the days, then what it does. */
.schedule-warning ul {
  margin: 0;
}
:is(.medium, .wide:not(.full)) .zone-details > :is(.schedule-head, .schedule-warning, .schedule-actions, .schedule-delete) {
  box-sizing: border-box;
  flex: 1 0 100%;
}
.schedule-time {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--secondary-text-color);
}
.time-field {
  position: relative;
  display: flex;
  align-items: center;
}
.schedule-time .time-field input {
  /* Room for a clock of twelve hours too. */
  min-width: 132px;
  padding-inline-end: 38px;
  font-size: 16px;
  font-weight: 500;
}
/* The clock is only drawn: a tap on it is one on the field. */
.time-field > .icon {
  position: absolute;
  inset-inline-end: 12px;
  color: var(--secondary-text-color);
  pointer-events: none;
}
/* The days, and in their place what a clean that runs once says there. */
.schedule-often {
  display: grid;
}
.schedule-often > * {
  grid-area: 1 / 1;
  min-width: 0;
}
.control-note.schedule-passed {
  align-self: end;
  margin: 0;
}
.schedule-days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  margin-top: 12px;
}
.schedule-days button {
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 20px;
  background: var(--rr-tile);
  color: var(--primary-text-color);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.schedule-days[aria-disabled] button, .time-field input[aria-disabled] {
  opacity: var(--rr-waiting);
  cursor: default;
}
.schedule-what .clean-tabs {
  margin-bottom: 8px;
}
.schedule-when .clean-tabs {
  margin-top: 12px;
}
.schedule-what .setting-rows {
  margin-bottom: -4px;
}
.schedule-actions {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
/* Save and Cancel beside each other (ui/save-row.tsx), alike, and in the form of a schedule
   Save the larger; the editor of the order stacks them in List, with Start over between. */
.control-row:is(.schedule-row, .suggest-row) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.control-row.schedule-row {
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
}
:is(.medium, .wide) :is(.schedule-row, .suggest-row) > .control {
  min-height: 48px;
}
/* A line that comes or goes moves nothing: its place is kept. */
.schedule-save > .control-note, .control-note.schedule-nearest {
  min-height: 1.4em;
}
.schedule-save > .control-note {
  margin-top: 8px;
}
.control-note.schedule-unsaved {
  margin: 0 0 8px;
}
/* Under the map Delete stands beside Cancel, its question under both. */
:is(.medium, .wide:not(.full)) .schedule-actions {
  flex-flow: row wrap;
  align-items: flex-start;
}
/* The form is longer than what the map leaves: these stay at the bottom of what scrolls,
   as Save does on a phone. */
:is(.medium, .wide:not(.full)) .schedule-actions:has(.schedule-save) {
  position: sticky;
  z-index: 2;
  bottom: -1px;
  padding-top: 12px;
  border-top: 1px solid var(--divider-color);
  background: var(--rr-card);
}
/* Not with the question where the window is low, as it needs the height. */
@media (max-height: 649.98px) {
  :is(.medium, .wide:not(.full)) .schedule-actions:has(.part-question) {
    position: static;
  }
}
/* In the panel view the form scrolls in what the map leaves of the window. */
@media (max-height: 779.98px) {
  .shell.fixed:is(.medium, .wide:not(.full)) .schedule-actions:has(.part-question) {
    position: static;
  }
}
/* What the keyboard reaches in the form comes into view above what stays at the bottom, also
   on a phone; the room is set by ui/panel-layout. */
.zones-schedule .zone-details > :is(.schedule-warning, .schedule-when, .schedule-what) *,
:is(.narrow, .split) .schedule-delete * {
  scroll-margin-bottom: calc(var(--foot-room, 0px) + 4px);
}
:is(.medium, .wide:not(.full)) .schedule-save {
  flex: 1 1 320px;
}
:is(.medium, .wide:not(.full)) .schedule-actions .schedule-delete > .control {
  height: 48px;
}
:is(.medium, .wide:not(.full)) .schedule-actions > div:has(.part-question) {
  flex: 1 0 100%;
}
/* On a phone the map stands in What, and Save sticks to the bottom of the window as the
   last thing of the tab, so that what is scrolled to its end is clear of it. */
:is(.narrow, .split) .schedule-what .setting-rows {
  display: flex;
}
:is(.narrow, .split) .schedule-what .map-frame {
  margin: 0 0 12px;
}
.control-note.schedule-hint {
  margin: 0 0 8px;
}
:is(.schedule-hint, .schedule-days).held {
  visibility: hidden;
}
:is(.narrow, .split) .schedule-actions {
  display: contents;
}
:is(.narrow, .split) .schedule-save {
  position: sticky;
  z-index: 2;
  /* One more, so that no line of what scrolls shows under it at a fraction of a pixel. */
  bottom: -1px;
  margin: 0 -16px -16px;
  padding: 12px 16px max(4px, env(safe-area-inset-bottom) - 12px);
  border-top: 1px solid var(--divider-color);
  background: var(--card-background-color);
}
/* With the 12px that the foot has less below it, room for a second line on a small phone. */
:is(.narrow, .split) .schedule-save > .control-note {
  min-height: calc(1.4em + 12px);
}
:is(.schedule-when, .schedule-what) dl {
  max-width: none;
}
:is(.schedule-when, .schedule-what) dd {
  text-align: end;
}
/* In the zones the gap between the blocks is the zones' own, and a section's
   content starts 12px under its head (the head's margin). */
.zones .section + .section, .zones .map-frame, .zones .section-head + * {
  margin-top: 0;
}
/* On a phone the blocks are one column in the order the boards give each state:
   cleaning, the warnings (and under them what the vacuum says of its map), the map,
   This clean, the timeline, the dock with the row Maintenance and Before that; docked, the warnings, the map, the next and the last clean, the dock
   and Before that. History: the totals above the list; the way back and the
   heading of the clean (one class stronger than Details' own order, so that it
   wins wherever it stands), the map, the facts, the timeline. Tab still follows
   the zones. */
:is(.narrow, .split) .zones :is(.part-warnings, .part-map-note) {
  order: 0;
}
:is(.narrow, .split) .zones-history .zone-details > .clean-head {
  order: 0;
}
:is(.narrow, .split) .zones .zone-stage > * {
  order: 1;
}
:is(.narrow, .split) .zones :is(.part-controls, .part-settings, .part-routines) {
  order: 2;
}
:is(.narrow, .split) .zones .part-this-clean {
  order: 2;
}
/* While it cleans, how far it is comes before the settings line. */
:is(.narrow, .split) .zones:has(.part-this-clean) .part-settings {
  order: 3;
}
:is(.narrow, .split) .zones .zone-details > * {
  order: 3;
}
:is(.narrow, .split) .zones .part-station {
  order: 4;
}
:is(.narrow, .split) .zones .previous-cleans {
  order: 5;
}
/* The Clean section: the buttons that start, pause, resume and send the vacuum
   to the dock. A button is never \`disabled\` (that would take its focus away),
   so the stylesheet draws \`aria-disabled\`, and \`aria-busy\` for the one whose call
   waits. In List the buttons are stacked, 48px and 44px high; on a phone they
   are a row of 52px under the map, with To the dock a round icon beside Clean. */
.control-row {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
/* The box of a pill (see \`.pill\`), centred, with 12px at both sides. */
.control {
  justify-content: center;
  padding: 0 12px;
  text-align: center;
}
/* The note under the buttons, or alone where there are none; on a phone 12px under them too. */
.control-note {
  margin: 12px 0 0;
  color: var(--secondary-text-color);
  font-size: 12px;
}
/* Over the buttons, of which it says something. */
.control-note.control-advice {
  margin: 0 0 12px;
}
/* In the sheet of a phone the gap between its blocks is the sheet's own. */
.sheet > .control-advice {
  margin: 0;
}
/* The line under the map of a patrol: as near as the other lines of a past map. */
.control-note.past-map-note {
  margin-top: 8px;
}
/* The photos of a patrol under that line: the button that asks for them, or the
   thumbnails of the viewer's strip, at every width as large as there, in as many
   rows as they need. */
.patrol-photos {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  margin-top: 12px;
}
.patrol-photos:focus {
  outline: none;
}
.patrol-photos-rows {
  align-self: stretch;
}
.patrol-photos-rows > .viewer-strip {
  flex-wrap: wrap;
}
.patrol-photos-rows > .viewer-strip > .viewer-strip-item {
  flex: none;
  width: min(88px, calc((100% - 24px) / 4));
}
.patrol-photos > .patrol-photos-rows + .patrol-photos-foot {
  margin-top: 8px;
}
/* Two lines in place of the button: as near as leaves them within its height. */
.patrol-photos > .past-map-note + .patrol-photos-foot:not(:has(> .patrol-photos-said:empty)) {
  margin-top: 4px;
}
/* The button, and beside it what became of the tap; under it where that has no room. */
.patrol-photos-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  align-self: stretch;
  gap: 8px 12px;
}
.patrol-photos > .info-line {
  min-height: 44px;
}
/* The second selector out-ranks the 52px of a phone's \`.control\` further down. */
.ask-pill,
:is(.narrow, .split) .control.ask-pill {
  height: auto;
  min-height: 44px;
  padding: 4px 14px;
}
.ask-pill {
  color: var(--primary-text-color);
}
.ask-pill[aria-disabled] {
  color: var(--secondary-text-color);
  cursor: default;
}
.patrol-photos-said {
  flex: 1 1 180px;
  margin: 0;
  color: var(--secondary-text-color);
}
.patrol-photos-said:empty {
  flex: none;
}
/* A block of its own in List, or under the map in Stage: the gap between the blocks is the zones' own. */
.control-note.map-note {
  margin: 0;
}
/* As high as its words need: a long name takes a second line. */
.control-main {
  min-height: 48px;
  border-color: transparent;
  background: var(--primary-color);
  color: #0b0b0b;
  font-weight: 500;
}
/* The pill's own 1px divider border. */
.control-secondary {
  min-height: 44px;
  color: var(--primary-text-color);
}
.control[aria-disabled="true"] {
  cursor: default;
}
.control-main[aria-disabled="true"] {
  background: var(--rr-tile);
  color: var(--disabled-text-color, var(--secondary-text-color));
}
.control-secondary[aria-disabled="true"] {
  color: var(--disabled-text-color, var(--secondary-text-color));
}
/* What waits keeps its look, the same ink on the same solid fill (4.5:1; it also
   carries aria-disabled, which this overrides), with a ring that turns. */
.control-main[aria-busy="true"] {
  background: var(--primary-color);
  color: #0b0b0b;
}
.control-spinner {
  animation: control-turn 1s linear infinite;
}
/* A change of a setting that waits for the one on its way. */
.control-spinner.waiting {
  opacity: var(--rr-waiting);
}
@keyframes control-turn {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .control-spinner {
    animation: none;
  }
}
/* The Dock section's buttons (empty the bin, wash the mop, dry the mop, and the
   Stop of the one that runs) and the actions of This clean are
   \`.control-secondary\` pills (\`aria-disabled\`, never \`disabled\`) of at least
   40px and 13px that wrap, as on the boards, as are the routines
   (ui/routines.tsx); a long name wraps inside its pill. The Stop takes the look
   of a pressed chip (above), its border kept so that it is as wide as the others. */
.station-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
}
/* Both selectors out-rank the 52px of a phone's \`.control\` further down. */
.station-action.control,
:is(.narrow, .split) .station-action.control,
.routine.control,
:is(.narrow, .split) .routine.control {
  min-height: 40px;
  max-width: 100%;
  min-width: 0;
  padding: 6px 12px;
  border-radius: 20px;
  gap: 6px;
  font-size: 13px;
  text-align: left;
}
.routine.control,
:is(.narrow, .split) .routine.control {
  padding: 6px 14px;
}
.station-action > .icon,
.routine > .icon {
  flex: none;
}
.station-action > .control-label,
.routine > .control-label {
  min-width: 0;
  overflow-wrap: break-word;
}
.station-action.station-stop {
  border-color: transparent;
}
/* The way to the parts, the last row of the dock: under a line, or while a part is due a
   tile in the tint of the warnings. */
.station > .setting-row.maintenance {
  grid-template-columns: 24px minmax(0, 1fr) 20px;
  min-height: 48px;
  margin-top: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--divider-color);
}
.station > .setting-row.maintenance > .setting-value {
  display: none;
}
.station > .section-head + .setting-row.maintenance {
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
}
.maintenance > .setting-label {
  color: var(--primary-text-color);
}
.station > .setting-row.maintenance.due {
  padding: 8px 10px;
  border-top: 0;
  border-radius: 8px;
  background: color-mix(in srgb, var(--warning-color) 12%, var(--rr-section));
}
.maintenance.due > .icon:first-child {
  color: var(--rr-warning-ink);
}
.maintenance.due .setting-option-note {
  color: var(--rr-warning-ink-strong);
}
/* The jobs of the dock in Maintenance: what each does, its pill under it, and a line
   for them all. The Stop there keeps the look of the other pills, as on the boards. */
.dock-jobs {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-top: 4px;
}
.dock-job {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.dock-jobs p {
  margin: 0;
}
.dock-job > .station-action {
  margin-top: 8px;
}
.dock-job > .station-stop:not([aria-busy='true']) {
  border-color: var(--divider-color);
  background: none;
}
.dock-job > .station-stop:not([aria-busy='true'], [aria-disabled='true']) {
  color: var(--primary-text-color);
}
/* A routine or a pill that is sent takes the look of a pressed chip. */
.routine.control[aria-busy='true'],
.station-action.control[aria-busy='true'] {
  border-color: transparent;
}
/* The setting rows of the Clean section (ui/settings.tsx), above the buttons as
   now-settings-wide draws them: rows of 44px, the icon, the label at the left
   in the secondary colour, the value at the right, the chevron; a thin line
   between rows; a row opens its choice under it. A row that waits is dimmed
   (\`aria-disabled\`, never \`disabled\`); the pending one keeps its look and shows
   its new value with the ring (dimmed until it is sent). Not on a phone yet. */
/* What to clean (ui/room-choice.tsx), above the setting rows as
   now-rooms-states-wide draws it: a track of two halves, the chosen one raised;
   one that cannot be chosen dimmed, with the line why under the track. On a
   phone it stands in the section of the Settings line, above it after a
   divider; the first section does not show it there. */
.clean-choice {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 4px;
}
.clean-tabs {
  display: grid;
  /* Two or three (Zones only where the map has a frame), side by side. */
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  padding: 4px;
  border-radius: 999px;
  background: var(--rr-tile);
}
.clean-tab {
  box-sizing: border-box;
  min-height: 36px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  background: none;
  color: var(--secondary-text-color);
  font: inherit;
  overflow-wrap: anywhere;
  cursor: pointer;
}
/* What takes the tap is larger than what is drawn: a tab reaches over the padding of its
   track (44px high), and the days, 4px apart, touch each other. */
.clean-tab, .schedule-days button {
  position: relative;
}
.clean-tab::after, .schedule-days button::after {
  content: '';
  position: absolute;
  inset: 0 -2px;
}
.clean-tab::after {
  inset: -4px 0;
}
/* Three long words side by side on the smallest phone. */
:is(.narrow, .split) .clean-tab {
  padding: 0 2px;
}
.clean-tab[aria-checked='true'] {
  background: color-mix(in srgb, var(--rr-tile) 85%, var(--primary-text-color));
  color: var(--primary-text-color);
}
.clean-tab[aria-disabled='true'] {
  opacity: var(--rr-waiting);
  cursor: default;
}
.clean-choice-line {
  margin: 0;
  color: var(--secondary-text-color);
  font-size: 12px;
}
.clean-choice-divider {
  margin: 12px 0 4px;
  border: 0;
  border-top: 1px solid var(--divider-color);
}
:is(.narrow, .split) .part-controls .clean-choice {
  display: none;
}
.setting-rows {
  display: flex;
  flex-direction: column;
  margin-bottom: 4px;
}
.setting-item + .setting-item {
  border-top: 1px solid var(--divider-color);
}
/* The name wraps between its words only, and the value gives way to it. */
.setting-row {
  display: grid;
  grid-template-columns: 24px minmax(min-content, 1fr) minmax(0, auto) 20px;
  gap: 10px;
  align-items: center;
  padding: 0;
}
/* The box of a row that opens something under it. */
.setting-row, button.part, button.wet-dry-set {
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  border: 0;
  background: none;
  color: var(--primary-text-color);
  font: inherit;
  text-align: start;
}
button.part {
  line-height: 21px;
}
/* The narrower List of a medium card (280px), as on the medium board. */
.medium .setting-row {
  grid-template-columns: 20px minmax(min-content, 1fr) minmax(0, auto) 20px;
  gap: 8px;
}
button.setting-row {
  cursor: pointer;
}
.setting-row > .icon, .setting-label {
  color: var(--secondary-text-color);
}
.setting-label {
  overflow-wrap: break-word;
}
.setting-value {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
  text-align: end;
  overflow-wrap: anywhere;
}
.setting-row[aria-busy='true'] .setting-value {
  color: var(--secondary-text-color);
}
.setting-row[aria-disabled='true'] {
  cursor: default;
}
.setting-row.dim,
.setting-line.dim {
  opacity: var(--rr-waiting);
}
.setting-line {
  margin: 0;
  padding: 4px 0 8px 34px;
  color: var(--secondary-text-color);
  font-size: 12px;
}
.setting-choice {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 0 12px;
}
/* The choice of one setting, shared with the phone's sheet: chips that wrap
   onto more lines instead of shrinking, on the tile's tint; the pressed one in the
   tint of every chosen thing (above). A group that waits is dimmed, the pending one is not. */
.setting-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.setting-group.off:not(.pending) > :not(.setting-group-label) {
  opacity: var(--rr-waiting);
}
.setting-group-label {
  color: var(--secondary-text-color);
  font-size: 12px;
}
.setting-options {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: var(--rr-tile);
}
.setting-option {
  display: inline-flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  gap: 6px;
  box-sizing: border-box;
  min-width: 64px;
  min-height: 40px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--secondary-text-color);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.setting-option[aria-disabled='true'] {
  cursor: default;
}
/* The slider of the water and of the volume (ui/step-slider.tsx): a native range of the robot's steps, its track 8px on the
   tile's tint, filled in the primary colour up to the thumb (24px), with its
   marks under it, placed where the thumb's centre stands. */
.setting-slider {
  position: relative;
  padding: 8px 12px 0;
}
.setting-slider input {
  display: block;
  width: 100%;
  height: 28px;
  margin: 0;
  background: transparent;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
}
.setting-slider input[aria-disabled='true'] {
  cursor: default;
}
.setting-slider input::-webkit-slider-runnable-track {
  height: 8px;
  border-radius: 4px;
  background: linear-gradient(to right, var(--primary-color) calc(12px + (100% - 24px) * var(--fill)), var(--rr-tile) 0);
}
.setting-slider input::-moz-range-track {
  height: 8px;
  border-radius: 4px;
  background: linear-gradient(to right, var(--primary-color) calc(12px + (100% - 24px) * var(--fill)), var(--rr-tile) 0);
}
.setting-slider input::-webkit-slider-thumb {
  width: 24px;
  height: 24px;
  margin-top: -8px;
  border: 0;
  border-radius: 50%;
  background: var(--primary-text-color);
  -webkit-appearance: none;
}
.setting-slider input::-moz-range-thumb {
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 50%;
  background: var(--primary-text-color);
}
/* Pressed by a pointer: the thumb has a ring of the primary colour, and a bubble
   over its centre (as the marks are placed) shows the step it stands on. It lies
   over what is above the track and takes no pointer. */
.setting-slider.held input::-webkit-slider-thumb {
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--primary-color) 30%, transparent);
}
.setting-slider.held input::-moz-range-thumb {
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--primary-color) 30%, transparent);
}
/* No step to show (no value reported, or an old level outside the steps): no
   fill and no thumb until it is moved; a press still lands where it is made. */
.setting-slider.unset input::-webkit-slider-runnable-track {
  background: var(--rr-tile);
}
.setting-slider.unset input::-moz-range-track {
  background: var(--rr-tile);
}
.setting-slider.unset input::-webkit-slider-thumb {
  opacity: 0;
}
.setting-slider.unset input::-moz-range-thumb {
  opacity: 0;
}
.setting-bubble {
  position: absolute;
  z-index: 1;
  top: 0;
  left: calc(24px + (100% - 48px) * var(--fill));
  /* Its point over the thumb slides from its left edge (step 1) to its right edge
     (the last step), so that it never passes the ends of the slider. */
  transform: translate(calc(var(--fill) * -100%), -100%);
  padding: 4px 8px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--rr-card) 85%, var(--primary-text-color));
  color: var(--primary-text-color);
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  box-shadow: 0 2px 6px rgb(0 0 0 / 50%);
  pointer-events: none;
}
.setting-marks {
  position: relative;
  height: 18px;
  margin: 4px 12px 0;
  color: var(--secondary-text-color);
  font-size: 12px;
}
.setting-marks span {
  position: absolute;
  transform: translateX(-50%);
  /* The last one begins at the edge, with no room left to take. */
  white-space: nowrap;
}
/* The rooms under Room settings (ui/room-settings.tsx): inset to the names of the rows,
   not in the sheet. Each is its name over its settings. */
.room-rows {
  margin-inline-start: 34px;
}
.room-rows .setting-row {
  display: flex;
  gap: 10px;
  min-height: 56px;
  padding: 6px 0;
}
.room-rows .setting-label {
  flex: 1;
  min-width: 0;
  color: var(--primary-text-color);
  overflow-wrap: anywhere;
}
.room-rows .setting-line {
  padding-inline-start: 0;
}
.room-rows .setting-choice {
  gap: 12px;
}
/* "Suggest settings" under the line of the mode, whose words it goes on under. */
.control-tinted {
  min-height: 44px;
  border-color: transparent;
}
.control-tinted[aria-disabled='true']:not([aria-busy='true']) {
  background: var(--rr-tile);
  color: var(--disabled-text-color, var(--secondary-text-color));
}
.suggest-start {
  width: calc(100% - 34px);
  margin: 0 0 8px 34px;
}
.setting-item + .setting-item:has(.suggest-start) {
  border-top: 0;
}
.sheet .suggest-start {
  width: 100%;
  margin-inline-start: 0;
}
/* The suggestion for the rooms (ui/room-advice.tsx): the goals, a row of every room with
   its levels in columns, why under it over the whole width, then Save and Cancel. */
.suggest .control-note {
  margin: 8px 0 0;
}
.suggest > .control-note:first-child {
  margin: 0 0 12px;
}
.clean-tabs.with-notes {
  border-radius: 14px;
}
:is(.wide, .medium, .narrow, .split) .with-notes .clean-tab {
  min-height: 48px;
  padding: 4px 0;
  border-radius: 10px;
  line-height: 18px;
}
.clean-tab-note {
  display: block;
  font-size: 12px;
}
.suggest-rooms {
  margin-top: 8px;
}
.setting-row.suggest-room {
  grid-template-columns: minmax(0, 1fr) auto 20px;
  gap: 2px 10px;
  min-height: 56px;
  padding: 8px 0;
}
/* The name and the lines under it are cells of the row itself. */
.suggest-room > .setting-label {
  display: contents;
  color: var(--primary-text-color);
}
.suggest-room > .setting-label > .suggest-name {
  grid-area: 1 / 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.suggest-room > .setting-value {
  grid-area: 1 / 2;
}
.suggest-room > .icon {
  grid-area: 1 / 3;
}
.suggest-room .setting-option-note {
  grid-area: 2 / 1 / auto / -1;
}
.suggest-room .setting-option-note > span {
  display: block;
}
.suggest-room .changed {
  color: var(--rr-primary-ink);
}
.suggest-levels {
  display: grid;
  grid-template-columns: 42px 36px 18px;
  gap: 10px;
  align-items: center;
  color: var(--secondary-text-color);
  text-align: start;
}
.suggest-passes.changed {
  font-weight: 500;
}
/* A dot before what changes, as the colour alone would not tell it. */
.suggest-levels > .changed {
  position: relative;
}
.suggest-levels > .changed::before {
  content: '';
  position: absolute;
  top: calc(50% - 2.5px);
  left: -7px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--rr-primary-ink);
}
/* The deletion of the settings of the rooms (ui/room-reset.tsx): the last row of the list,
   the warning as a tile of the warnings' tint, the switch, then the red button over Cancel. */
.room-rows .room-reset-start :is(.setting-label, .icon:first-child) {
  color: var(--rr-error-ink);
}
.room-reset-warning {
  display: flex;
  gap: 10px;
  padding: 16px;
  border-radius: 12px;
  overflow-wrap: anywhere;
}
.room-reset-warning > .icon {
  flex: none;
  color: var(--rr-warning-ink);
}
.room-reset-warning strong {
  font-size: 16px;
  font-weight: 500;
}
.room-reset-warning p {
  margin: 8px 0 0;
  line-height: 20px;
}
.room-reset .setting-row {
  display: flex;
  min-height: 56px;
  margin-top: 12px;
}
.room-reset .setting-label {
  flex: 1;
  color: var(--primary-text-color);
}
.room-reset-actions {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 12px;
}
.sheet-foot > .room-reset-actions {
  margin-top: 0;
}
.sheet-foot > .room-reset-why {
  margin: 0 0 8px;
}
.room-reset-actions > .control {
  width: 100%;
  height: 48px;
}
.control-danger, .control-danger[aria-busy='true'] {
  background: var(--rr-error-ink);
  color: var(--card-background-color);
}
/* A small indicator of how much (ui/level.tsx). */
.level {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.level-bars {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
}
.level-bars > span {
  width: 4px;
  height: 6px;
  border-radius: 1px;
  background: color-mix(in srgb, var(--rr-card) 70%, var(--primary-text-color));
}
.level-bars > span:nth-child(2) {
  height: 9px;
}
.level-bars > span:nth-child(3) {
  height: 12px;
}
.level-bars > span:nth-child(4) {
  height: 15px;
}
.level-bars > .on {
  background: currentColor;
}
.suggest-now {
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--rr-tile);
  color: var(--secondary-text-color);
  font-size: 12px;
}
.suggest-now > p {
  margin: 0;
}
.suggest-now > .section-action {
  margin: 0 0 -8px;
  padding: 0;
}
/* The way back beside the title: a plain chevron, as Close is the round one. */
.sheet-back {
  margin-inline: -10px -8px;
  background: none;
}
.suggest-rooms .setting-choice {
  padding-top: 12px;
}
.suggest-row {
  margin-top: 12px;
}
/* The columns of the sheet have a gap of their own. */
.sheet-foot > .suggest-row {
  margin-top: 0;
}
.sheet-foot > .suggest-why {
  margin: 0 0 8px;
}
:is(.narrow, .split) .setting-rows {
  display: none;
}
/* The rows of the Settings tab (ui/setting-list.tsx), on every width: no icon, as
   their section has one. A row not read says so in the ink of what can be tapped. */
.section > :is(.setting-list, .wet-dry-rows) {
  margin: -6px 0 -8px;
}
/* The name wraps between words beside its value; where its longest word leaves the
   value too little, in the narrowest cards, the value goes under it. */
.setting-list .setting-row {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 0 10px;
  padding-inline-end: 30px;
}
.setting-list .setting-label {
  flex: 1;
  min-width: min-content;
}
.setting-list .setting-value {
  margin-inline-start: auto;
}
.setting-list .setting-row > .icon {
  position: absolute;
  inset-inline-end: 0;
  top: calc(50% - 10px);
}
.setting-list.plain .setting-row {
  padding-inline-end: 0;
}
:is(.setting-list, .room-reset, .wet-dry-rows) .setting-row > span:empty {
  display: none;
}
/* Why rows of the section wait, above them. */
.setting-list > .control-note {
  margin: 6px 0 4px;
}
/* What a choice brings with it, under the rows; and why one row alone waits, right
   under it: not dimmed with it, and clear of its focus ring (4px). */
.setting-list > .setting-item ~ .control-note,
.setting-item > .control-note {
  margin: 4px 0 8px;
}
/* A switch: the whole row is the button, and its track stands in the place of the value. */
.setting-list .setting-row[role='switch'] {
  flex-wrap: nowrap;
}
/* One being read or without a choice has no icon to keep a place for: its value stands
   at the edge, as the track does. */
.setting-list .setting-row:is(.on-off, :has(.setting-option-note)):not(:has(> .icon)) {
  padding-inline-end: 0;
}
.setting-list .setting-row:is(.on-off, :has(.setting-option-note)) {
  min-height: 56px;
  padding-block: 8px;
}
.setting-switch {
  display: flex;
  flex: none;
  align-items: center;
  box-sizing: border-box;
  width: 40px;
  height: 24px;
  padding: 4px;
  /* The boards' grey in both themes, as the field of a time (FRONTEND rule 4). */
  border: 1px solid #8a8a8a;
  border-radius: 12px;
}
.setting-switch::before {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--secondary-text-color);
  content: '';
}
[aria-checked='true'] .setting-switch {
  justify-content: flex-end;
  padding: 3px;
  border: 0;
  background: var(--primary-color);
}
[aria-checked='true'] .setting-switch::before {
  width: 18px;
  height: 18px;
  background: #0b0b0b;
}
.setting-list div.setting-row:focus:not(:focus-visible) {
  outline: none;
}
.setting-row.unread :is(.setting-value, .icon) {
  color: var(--rr-primary-ink);
}
/* The rows of a list of things that open (EntryRow), each with its own switch or what
   stands in its place. The button that opens reaches over the whole row; the switch lies
   above it. The lines between them stop at the one that is shown. */
.entries {
  list-style: none;
}
.entry-row {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 20px;
  gap: 8px;
  align-items: center;
  box-sizing: border-box;
  min-height: 64px;
  margin: 0 -8px;
  padding: 8px;
  border-bottom: 1px solid var(--divider-color);
}
.entries > li:last-child > .entry-row, .entry-row.selected, .entries > li:has(+ li > .entry-row.selected) > .entry-row {
  border-bottom-color: transparent;
}
.entry-row.selected {
  border-radius: 8px;
}
/* It cannot be opened now; its switch says itself that it waits. */
.entry-row.waits > :not(.entry-switch), .back[aria-disabled] {
  opacity: var(--rr-waiting);
}
.entry-row > .setting-row {
  display: block;
  min-height: 0;
}
.entry-row > .setting-row::after {
  position: absolute;
  inset: 0;
  border-radius: 8px;
  content: '';
}
/* The ring goes round the row, inside it, as the list may cut off what stands out. */
.entry-row > .setting-row:focus-visible {
  outline: none;
}
.entry-row > .setting-row:focus-visible::after {
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
}
.entry-row > .setting-row > span:empty {
  display: none;
}
.entry-row .setting-label {
  color: var(--primary-text-color);
}
.entry-row.dim:not(.selected) .setting-label, .entry-row > .icon, .entry-aside {
  color: var(--secondary-text-color);
}
.entry-when {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 8px;
}
.entry-time {
  font-size: 16px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.entry-line {
  display: block;
}
.entry-line.warn, .control-note.warn, .entry-aside > .icon {
  color: var(--rr-warning-ink);
}
.entry-switch {
  position: relative;
  z-index: 1;
  display: grid;
  align-items: center;
  justify-content: end;
  width: 56px;
  height: 44px;
}
/* The track fades, not the button, whose focus ring stays whole. */
.entry-switch[aria-disabled] {
  cursor: default;
}
.entry-switch[aria-disabled] > .setting-switch {
  opacity: var(--rr-waiting);
}
.entry-aside {
  display: inline-flex;
}
/* The values of an open row, one under the other on the tile's tint, each with its
   note; the one that is set looks like a pressed chip and has a check. */
.setting-values {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: var(--rr-tile);
}
.setting-list-option {
  display: flex;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 6px 12px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--primary-text-color);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.setting-option-text {
  flex: 1;
  min-width: 0;
}
.setting-option-note {
  display: block;
  color: var(--secondary-text-color);
  font-size: 12px;
  line-height: 17px;
}
.setting-list-option > .icon {
  flex: none;
  color: var(--rr-primary-ink);
}
/* The time of day of a value, or both ends of its period, under it: sent with \`Set\` only. */
.setting-time {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 2px 12px 8px;
}
:is(.setting-time, .time-field) input {
  box-sizing: border-box;
  min-width: 96px;
  height: 44px;
  margin: 0;
  padding: 0 12px;
  /* The boards' grey in both themes: a named exception of FRONTEND rule 4. */
  border: 1px solid #8a8a8a;
  border-radius: 8px;
  background: var(--rr-section);
  color: var(--primary-text-color);
  font: inherit;
}
/* The ends of a period, each under its name; \`Set\` goes under them where there is no
   room beside them. */
.setting-time:has(label) {
  align-items: flex-end;
  padding-top: 6px;
}
.setting-time label {
  display: flex;
  /* 88 to 120px at its own size, and wider with a larger text. */
  flex: 1 1 7.4em;
  flex-direction: column;
  gap: 4px;
  max-width: 10em;
  color: var(--secondary-text-color);
  font-size: 12px;
}
.setting-time label input {
  min-width: 0;
  font-size: 14px;
}
.setting-time p {
  flex: 1 0 100%;
  margin: 0;
  color: var(--secondary-text-color);
  font-size: 12px;
}
.setting-time p:empty {
  margin-top: -8px;
}
/* Without the browser's own clock, which is drawn for its colour scheme and not for
   the theme: the time is typed, and a touch opens the picker anyway. */
:is(.setting-time, .time-field) input::-webkit-calendar-picker-indicator {
  display: none;
}
.setting-time .control.control-main {
  flex: none;
  white-space: nowrap;
  min-height: 44px;
  padding: 0 20px;
  border-radius: 22px;
  font-size: 13px;
}
/* The Settings line stands in the place of the rows on a phone: the icon, the
   name over the settings in one line, and the way on. It waits, dimmed, as the
   rows do; read-only it is the same without the way on. */
.settings-line, .part-settings {
  display: none;
}
/* The editor of the cleaning order (ui/order-section.tsx): its note stands over
   what follows it. On a phone Save and Cancel are the row under the map, and the
   note and Start over stand in the section below. */
.order-note {
  margin: 0 0 12px;
}
:is(.narrow, .split) .part-controls :is(.order-note, .order-restart) {
  display: none;
}
:is(.narrow, .split) .part-settings {
  display: block;
}
:is(.narrow, .split) .settings-line {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 24px;
  gap: 12px;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  min-height: 48px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
:is(.narrow, .split) .settings-line > .icon:first-child {
  color: var(--rr-primary-ink);
}
.settings-line-text > :first-child {
  font-weight: 500;
}
:is(.narrow, .split) div.settings-line {
  grid-template-columns: 24px minmax(0, 1fr);
  cursor: default;
}
:is(.narrow, .split) .settings-line.dim {
  opacity: var(--rr-waiting);
  cursor: default;
}
.settings-line-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.settings-line-summary {
  color: var(--secondary-text-color);
}
/* The settings sheet of a phone (ui/settings-sheet.tsx): the modal dialog from the
   bottom, the width of the window and at most its height; its box, scroll and
   fade are the dialog's own (.modal-dialog), and so are its head and its
   column (.sheet-head, .sheet, as the viewer's). */
dialog.settings-sheet {
  position: fixed;
  inset: auto 0 0;
  width: 100%;
  max-height: 100vh;
  max-height: 100dvh;
  margin: 0;
  border-radius: 16px 16px 0 0;
}
/* 0.6, as the board draws it (the viewer's is 0.55). */
.settings-sheet::backdrop {
  background: rgba(0, 0, 0, 0.6);
}
/* The head, with a notice, and Clean stay in view over what scrolls between them; they
   cover the outline of a focus at its sides too. In a low window only Clean does. */
.sheet-top, .sheet-foot {
  position: sticky;
  z-index: 2;
  margin-inline: -4px;
  padding-inline: 4px;
  background: var(--card-background-color);
}
.sheet-top {
  top: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 8px;
}
.sheet-foot {
  --below: max(20px, env(safe-area-inset-bottom));
  bottom: 0;
  margin-bottom: calc(-1 * var(--below));
  padding-bottom: var(--below);
}
/* A focus that is scrolled to stops clear of both, whose heights the sheet tells
   (ui/settings-sheet.tsx), and of the fade above Clean. */
dialog.settings-sheet {
  scroll-padding-top: calc(var(--sheet-top, 66px) + 6px);
}
dialog.settings-sheet:has(.sheet-foot) {
  scroll-padding-bottom: calc(var(--sheet-foot, 68px) + 32px);
}
/* More lies below: it fades above Clean, not over it. */
dialog.settings-sheet[data-more]:has(.sheet-foot) {
  -webkit-mask-image: none;
  mask-image: none;
}
.settings-sheet[data-more] .sheet-foot::before {
  position: absolute;
  inset: -24px 0 100%;
  background: linear-gradient(to bottom, transparent, var(--card-background-color));
  content: '';
  pointer-events: none;
}
@media (max-height: 500px) {
  .sheet-top {
    position: static;
  }
  dialog.settings-sheet {
    scroll-padding-top: 0;
  }
}
.sheet {
  gap: 14px;
  padding: 0 max(16px, env(safe-area-inset-right)) max(20px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
}
.sheet-grip {
  align-self: center;
  width: 36px;
  height: 4px;
  border-radius: 2px;
  background: var(--divider-color);
}
.sheet-head h2 {
  flex: 1;
}
.setting-empty {
  margin: 0;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--rr-tile);
  color: var(--secondary-text-color);
}
.sheet .setting-group, .room-rows .setting-group {
  gap: 6px;
}
/* Its choices stand in the column of the sheet, the line under Mode close to them. */
.sheet-setting {
  display: contents;
}
.sheet-setting > .setting-line {
  margin-top: -8px;
  padding: 0;
}
.sheet .room-rows {
  margin-inline-start: 0;
}
.sheet-clean {
  width: 100%;
  min-height: 52px;
}
:is(.narrow, .split) .part-controls {
  padding: 0;
  background: none;
}
/* A head it has there is for assistive technology (\`.visually-hidden\`): the row stands by itself. */
:is(.narrow, .split) .control-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
:is(.narrow, .split) .control-row:is(.order-row, .suggest-row) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
:is(.narrow, .split) .control-row.schedule-row {
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
}
:is(.narrow, .split) .control-row.has-dock {
  align-items: center;
  grid-template-columns: minmax(0, 1fr) 52px;
}
/* The main button takes what its name needs (at least 112px), the end button the rest,
   so that "End and go to the dock" stays on one line down to 360px. */
:is(.narrow, .split) .control-row.has-end {
  grid-template-columns: minmax(112px, auto) minmax(0, 1fr);
}
:is(.narrow, .split) .control {
  min-height: 52px;
}
:is(.narrow, .split) .area-foot .control-secondary {
  min-height: 44px;
}
/* To the dock beside Clean is only its icon on a phone (\`.visually-hidden\`); its name stays for assistive technology. */
/* "This clean": the room and the share, 24px, a bar of the share, the tiles. */
.this-clean-headline {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 12px;
  color: var(--primary-text-color);
  font-size: 24px;
  font-weight: 500;
  line-height: 32px;
}
/* As wide as its longest word: where the share does not fit beside that, it goes under it. */
.this-clean-room {
  flex: 1 1 0;
  max-width: 100%;
  overflow-wrap: break-word;
}
.this-clean-share {
  margin-inline-start: auto;
  font-variant-numeric: tabular-nums;
}
/* What the share is of, on a line of its own under it. */
.this-clean-of {
  flex: 0 0 100%;
  color: var(--secondary-text-color);
  font-size: 13px;
  font-weight: 400;
  line-height: 16px;
  text-align: end;
}
.progress-bar {
  height: 6px;
  margin-top: 12px;
  border-radius: 3px;
  background:
    linear-gradient(var(--primary-color), var(--primary-color)) 0 0 / calc(var(--done) * 100%) 100%
      no-repeat,
    var(--divider-color);
}
.this-clean .stat-grid,
.this-clean .station-actions,
.this-clean .control-note {
  margin-top: 12px;
}
.this-clean .control-note {
  margin-bottom: 0;
}
/* The last clean: a 16px headline with how it ended, its icon and word. The next
   clean: when it starts, and under it what it cleans. */
.last-clean-headline, .next-clean-when {
  font-size: 16px;
  font-weight: 500;
  line-height: 22px;
}
.last-clean-headline:focus:not(:focus-visible) {
  outline: none;
}
.next-clean-when, .next-clean-what {
  overflow-wrap: anywhere;
}
.next-clean-what {
  margin-top: 2px;
  color: var(--secondary-text-color);
  font-size: 12px;
}
.last-steps {
  margin-top: 12px;
}
/* While the steps of the last clean are read, what is under them is not drawn and takes no
   tap: its place is not known yet. Where the keyboard is in it, it stays drawn. Not in a fixed view, where "Before that"
   stays at the bottom. */
.steps-wait {
  position: absolute;
}
:is(.narrow, .split) .zones-now:has(.steps-wait) > .zone-list > :is(.part-station, .previous-cleans):not(:has(:focus-visible)),
.shell:not(.fixed) .zones-now > .zone-details:has(.steps-wait) > .previous-cleans:not(:has(:focus-visible)) {
  opacity: 0;
  pointer-events: none;
}
/* A plain line in the place of something: of the map in Stage, or of the buttons
   while the vacuum patrols or is driven by hand. */
.info-line {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  color: var(--secondary-text-color);
}
.info-line > .icon {
  flex: none;
}
.info-line.no-map {
  padding: 4px 0;
}
.part-controls > .info-line {
  min-height: 44px;
}
/* The panel view (card/shell.tsx sets \`fixed\`): the card is as high as the window
   below the header of Home Assistant, and what does not fit scrolls inside it,
   each column on its own. */
@media ${TALL} {
  ha-card:has(> .shell.fixed) {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    height: calc(100dvh - var(--header-height, 56px) - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px) - var(--view-container-padding-top, 0px) - var(--view-container-padding-bottom, 0px));
    overflow: hidden;
  }
  .shell.fixed {
    display: flex;
    flex: 1;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  /* Holds the columns; what has none, as a notice, scrolls in it. */
  .fixed > .panel {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    overflow: auto;
  }
  /* What scrolls cuts off what stands out of it: with the pins of obstacles on
     "Now", it reaches over the padding of the card, so that the pin of one at
     the side of a map as wide as its column has the room of half a pin of 32 px
     there. Its content stays where it was. */
  .fixed > .panel:has(.map-pin) {
    margin-inline: -16px;
    padding-inline: 16px;
  }
  /* The side column is at the right edge of the card, where the 16px of the
     padding are not all a pin needs (half its width and the edge of the picture,
     which lies beyond the whole map): its map is that much narrower. */
  .shell.fixed:is(.medium, .wide:not(.full)) .zone-stage:has(.map-pin) {
    padding-inline-end: 8px;
  }
  .fixed > .panel > * {
    flex: none;
  }
  /* The zones of a panel are as high as the panel: List scrolls on its own, Stage
     does not, and Details scrolls as a whole unless its own block does
     (\`inner\`). On the medium zones the map takes about 55% of the right column,
     at least 16rem, and gives way first. Nothing scrolls inside what scrolls. */
  .shell.fixed :is(.zones, .settings-body) {
    flex: 1;
    min-height: 0;
  }
  .shell.fixed .zones {
    grid-template-rows: minmax(0, 1fr);
    /* Each zone as high as its row, not as its content, so that it can scroll. */
    align-items: stretch;
  }
  /* Under a very long header they keep the map's 16rem and 10rem of details
     below it, and the panel scrolls. The floor is in rem, so a large text would
     raise it above what an ordinary header leaves (and the panel would scroll,
     with the zones scrolling inside it): it never exceeds the window less its
     chrome (the header of Home Assistant and the header and tabs of the card). */
  .shell.fixed > .panel > :is(.zones, .settings-body) {
    min-height: min(calc(26rem + 20px), calc(100dvh - var(--header-height, 56px) - 150px));
  }
  .shell.fixed .zones > * {
    min-height: 0;
  }
  .shell.fixed .zone-list:not(.inner), .shell.fixed .zone-details:not(.inner) {
    overflow: auto;
  }
  .shell.fixed .zone-stage {
    justify-content: center;
    overflow: visible;
  }
  /* The map fills Stage, also the map of a past clean (History), whose line
     under it keeps its height; without a map only a line stands at its top (the
     line "No map", the notice of a record that loads or failed, or a past map
     without a frame: \`no-frame\`), and the details take the rest of the column. */
  .shell.fixed .zone-stage > .past-map {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .shell.fixed .zone-stage > .past-map > * {
    flex: none;
  }
  .shell.fixed .zone-stage > .map-frame, .shell.fixed .zone-stage > .past-map > .map-frame {
    flex: 1;
  }
  /* The map gives up the height of a row of photos and the button under it, which
     waits for more of them, from the start, so that it stays where it is at the
     tap that shows them. */
  .shell.fixed .zone-stage > .past-map > .patrol-photos {
    min-height: 118px;
  }
  /* One row of them, however many there are; the others scroll in it. The room
     around the photos holds their focus ring, which the box would cut off. */
  .shell.fixed .zone-stage > .past-map > .patrol-photos > .patrol-photos-rows {
    box-sizing: border-box;
    max-height: 74px;
    margin: -4px;
    padding: 4px;
    overflow: auto;
  }
  /* With When cleaned the frame is as high as the map in it, so that the legend stands right
     under the map; both are in the middle together. */
  .shell.fixed .zone-stage:has(> .when-cleaned) > .map-frame {
    flex: 0 1 auto;
    aspect-ratio: var(--map-w, 4) / var(--map-h, 3);
  }
  .shell.fixed .zone-stage:has(> :is(.no-map, .notice, .past-map.no-frame)) {
    justify-content: flex-start;
  }
  .shell.fixed .zone-stage > .past-map.no-frame {
    flex: none;
  }
  .shell.fixed.medium .zones:has(> .zone-stage > :is(.no-map, .notice, .past-map.no-frame)),
  .shell.fixed.wide:not(.full) .zones:has(> .zone-stage > :is(.no-map, .notice, .past-map.no-frame)) {
    grid-template-rows: auto minmax(0, 1fr);
  }
  /* The block of Details that scrolls on its own (the timeline, the last
     clean) takes the room "Before that" leaves under it; its steps keep 10rem,
     which panels/now measures with its head (\`--details-floor\`), so that on the
     medium zones the map gives way to it first. The map keeps 16rem, less
     (\`--map-floor\`, from panels/now) where a large text in a low window would
     leave Details less than 10rem: then the map gives way, down to its 55%. */
  .shell.fixed.medium .zones, .shell.fixed.wide:not(.full) .zones {
    grid-template-rows: minmax(var(--map-floor, 16rem), 55fr) minmax(var(--details-floor, 0px), 45fr);
  }
  /* The same for the timeline of History alone in the third column (not
     cramped), whose Details has no box: no region there either. */
  .shell.fixed .zone-details.inner:not(.cramped) > :is(.steps, .last-clean),
  .shell.fixed.full .zones-history > .zone-details:not(.cramped) > .past-steps {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .shell.fixed .zone-details.inner > :not(:is(.steps, .last-clean)) {
    flex: none;
  }
  .shell.fixed.full .zones-history > .zone-details:not(.cramped) {
    overflow: visible;
  }
  /* The head of the block (its title and note, the last clean's headline) stays
     in place; only the list of steps below it scrolls, and keeps 10rem. */
  .shell.fixed .zone-details.inner:not(.cramped) > :is(.steps, .last-clean) > :not([data-scroll-name]),
  .shell.fixed.full .zones-history > .zone-details:not(.cramped) > .past-steps > :not([data-scroll-name]) {
    flex: none;
  }
  .shell.fixed .zone-details.inner:not(.cramped) > :is(.steps, .last-clean) > [data-scroll-name],
  .shell.fixed.full .zones-history > .zone-details:not(.cramped) > .past-steps > [data-scroll-name] {
    flex: 1 1 0;
    min-height: 10rem;
    overflow: auto;
  }
  /* In a fixed view History's map takes what the heading and the facts leave in
     the middle column; without a map frame the line stands on top, then the
     heading and the facts, whose row takes the rest (the facts not stretched
     over it). */
  .shell.fixed.wide.full .zones-history:not(:has(> .zone-details.cramped)) {
    grid-template-rows: minmax(0, 1fr) auto auto;
  }
  .shell.fixed.wide.full .zones-history:has(> .zone-stage > .past-map.no-frame):not(:has(> .zone-details.cramped)) {
    grid-template-rows: auto auto minmax(0, 1fr);
  }
  /* Where that does not fit (cramped, set by panels/now), Details scrolls as a
     whole and its block neither scrolls nor keeps a floor. */
  .shell.fixed .zone-details.cramped {
    overflow: auto;
  }
  .shell.fixed .zone-details.cramped > * {
    flex: none;
    overflow: visible;
  }
  /* The warnings stay at the top of List, opaque, while it scrolls under them,
     and what the keyboard reaches in it comes into view below them (the room is
     set by panels/now). Where they would leave it too little (crowded), they
     scroll with it. */
  .shell.fixed .zone-list:not(.crowded) > .now-warnings {
    position: sticky;
    top: 0;
    z-index: 2;
  }
  .shell.fixed .zone-list:not(.crowded) > :not(.now-warnings),
  .shell.fixed .zone-list:not(.crowded) > :not(.now-warnings) * {
    scroll-margin-top: var(--warnings-room, 0px);
  }
  /* Open, the settings of the rooms make the section Clean higher than List: its buttons
     stay at the bottom of the view, on the section, until its end is reached. */
  .shell.fixed .part-controls:has(.room-rows) > .control-row {
    position: sticky;
    z-index: 1;
    bottom: 0;
    /* At the top only the 4px that are free under the last row, whose box it would cover. */
    margin-block: -4px -12px;
    padding-block: 12px;
    background: var(--rr-section);
  }
  .shell.fixed .part-controls:has(.room-rows) > :not(.control-row) * {
    scroll-margin-bottom: calc(var(--foot-room, 0px) + 4px);
  }
  /* The view fills its column, and the map in it is as large as that holds, by
     the width or by the height. */
  .fixed .map-frame {
    container-type: size;
    min-height: 0;
  }
  .fixed .map-view {
    height: 100cqh;
    aspect-ratio: auto;
    max-height: none;
  }
  /* In a fixed view History's list and Photos' grid fill their row, as List of
     "Now" does. */
  .shell.fixed :is(.zones-history, .zones-wet-dry-history) > .zone-list, .shell.fixed .zones-photos > .zone-stage {
    max-height: none;
  }
  .shell.fixed :is(.zones-history, .zones-wet-dry-history) .history-scroll {
    flex: 1;
  }
  /* The statistics scroll under the switch, each column on its own. */
  .shell.fixed .zones-statistics .statistics-scroll {
    flex: 1;
    overflow: auto;
  }
  .shell.fixed:is(.medium, .wide:not(.full)) .zones-statistics {
    grid-template-rows: minmax(0, 1fr);
  }
  /* The grid of Photos scrolls on its own from its top: there is no map in
     Stage to keep in view. On the medium zones it has the whole column. The
     same for the columns of Settings and of the statistics. */
  .shell.fixed :is(.zones-photos > .zone-stage, :is(.zones-settings, .zones-statistics) > :is(.zone-stage, .zone-details)) {
    justify-content: flex-start;
    overflow: auto;
  }
  .shell.fixed:is(.medium, .wide:not(.full)) :is(.zones-photos, .zones-settings) {
    grid-template-rows: minmax(0, 1fr);
  }
  .shell.fixed:is(.medium, .wide:not(.full)) .zones-schedule:has(> .zone-details > *) {
    grid-template-rows: minmax(var(--map-floor, 16rem), 1fr) minmax(0, auto);
  }
  .shell.fixed:is(.medium, .wide:not(.full)) .zones-schedule:not(:has(> .zone-details > *)) {
    grid-template-rows: minmax(0, 1fr);
  }
  /* The list of groups stays beside its columns, which are as high as the view. */
  .shell.fixed.wide .settings-body.grouped:not(.locked) {
    grid-template-rows: minmax(0, 1fr);
  }
  .shell.fixed.wide .grouped > .zones {
    height: 100%;
  }
  /* A box of the zones that scrolls fades out at its bottom edge while more lies
     below it (ui/region.ts sets \`data-more\`): the last 24px go to what lies
     behind the box, so in either theme to its own surface. A mask does not take
     clicks away and is not a box of its own, so nothing scrolls in it. */
  .zones [data-scroll-name][data-more] {
    ${FADE}
  }
  /* Not where buttons stay at that edge: they would fade. */
  .shell.fixed .zone-list:has(.part-controls .room-rows)[data-more],
  .shell.fixed:is(.medium, .wide:not(.full)) .zone-details:has(.schedule-save)[data-more] {
    -webkit-mask-image: none;
    mask-image: none;
  }
  /* Inside what scrolls, which would cut off an outline that stands out. */
  .fixed [role='region']:focus-visible {
    outline: 2px solid var(--primary-color);
    outline-offset: -2px;
  }
  .fixed > .panel button:focus-visible {
    outline-offset: -2px;
  }
}
${MAP_DRAWING_STYLES}/* A browser without container units cannot size the map in a wider view: the
   view is then as large as the map, in the middle of its frame. Last, so that it
   also overrides the rules of a fixed card, which would leave the view without a
   height. The map is as wide as the view and keeps its proportions by its
   padding, which counts in the width of the view, so that it lies in the middle
   of a view that is higher only for the buttons. */
@supports not (width: 1cqw) {
  /* The handles of a zone at the edge of the map have their room. */
  .zones-cut {
    --cut-side: 24px;
  }
  .map-view {
    width: min(100%, calc(var(--map-max-height, 28rem) * var(--map-w, 4) / var(--map-h, 3)));
    margin: 0 auto;
  }
  /* The map is sized by the width alone: its legend comes under the whole of it. */
  .shell:not(.fixed) .past-map:has(> .map-legend) .map-view {
    border-bottom: 0;
  }
  .shell:not(.fixed) .past-map > .map-legend {
    margin-top: 8px;
  }
  /* In a fixed view the frame is as high as its zone: the view takes that height
     and its width follows from its proportions, so that the map stays inside the
     frame (the width of the rule above only caps it). */
  .fixed .map-view {
    aspect-ratio: var(--map-w, 4) / var(--map-h, 3);
    width: auto;
    max-width: min(100%, calc(var(--map-max-height, 28rem) * var(--map-w, 4) / var(--map-h, 3)));
    height: 100%;
  }
  .map-zoom, .map-placeholder {
    width: calc(100% * ${INSET});
    height: 0;
    padding-bottom: calc(100% * ${INSET} * var(--map-h, 3) / var(--map-w, 4));
  }
  /* The layer of the buttons fills the view, which is the box the map is drawn
     ${INSET} of. */
  .map-whole {
    width: auto;
    height: auto;
    min-width: 0;
    min-height: 0;
  }
}
`;
