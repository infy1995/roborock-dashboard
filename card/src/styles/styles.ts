// The styles of the shadow root. Colours and fonts come from the theme of Home
// Assistant only. Five text sizes: 24 planned for the running room (its
// heading is 22 now), 16 (the name, a headline), 14 (the body, a section's title),
// 13 (the small chrome) and 12 px (labels). Nothing moves.
import { TALL } from '../ui/form';
import { INSET } from '../ui/zoom';

/**
 * The largest box with the proportions of the map that the view holds, in
 * container units: what the layer of the buttons fills, and what the whole map is
 * drawn `INSET` of.
 */
const FIT_WIDTH = 'min(100cqw, 100cqh * var(--map-w, 4) / var(--map-h, 3))';
const FIT_HEIGHT = 'min(100cqh, 100cqw * var(--map-h, 3) / var(--map-w, 4))';

/** "Now" with a map, and without one (none, or a picture that failed). */
const MAP = ':has(> .map-frame:not(:empty))';
const NO_MAP = ':not(:has(> .map-frame:not(:empty)))';
/** "Now" with warnings. */
const WARNED = ':has(> .now-warnings)';
/**
 * "Now" with something for the column left of the map: tiles, warnings, or a
 * clean that runs, whose tiles may come at any time.
 */
const SIDE = ':is(:has(> .tiles), :has(> .now-warnings), .cleaning)';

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
}
:host([dark]) {
  --rr-warning-ink: var(--warning-color);
  --rr-warning-ink-strong: var(--warning-color);
  --rr-primary-ink: var(--primary-color);
  --rr-primary-ink-strong: color-mix(in srgb, var(--primary-color) 70%, var(--primary-text-color));
  --rr-success-ink: var(--success-color, #43a047);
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
  font-size: 22px;
  font-weight: 500;
  line-height: 1.25;
}
h3 {
  font-size: 15px;
  font-weight: 500;
}
button {
  margin: 0;
  padding: 8px 0;
  min-height: 40px;
  border: 0;
  background: none;
  color: var(--primary-color);
  font: inherit;
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}
/* The name, the state in a pill, and the battery at the right edge. The row wraps,
   so a long state takes a line of its own and is not cut. */
header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
:is(.narrow, .split) header {
  column-gap: 10px;
}
.name {
  font-size: 16px;
  font-weight: 500;
}
/* The word that only assistive technology reads. */
.visually-hidden {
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
/* In the header the pill is 26px high, or higher where its text wraps. */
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
.battery-cap, .battery-level {
  fill: currentColor;
}
.battery-shell {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
}
.battery-bolt {
  fill: var(--card-background-color, #fff);
  stroke: currentColor;
  stroke-width: 0.75;
  stroke-linejoin: round;
}
.battery, .secondary {
  color: var(--secondary-text-color);
  font-size: 13px;
}
/* The tabs: 44px high, 4px apart and 14px of padding each; on a phone each takes an
   equal share of the row. The icon of a tab before its label, both in the
   colour of the tab; the current one in the primary ink with a 2px line (the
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
:is(.narrow, .split) nav {
  gap: 0;
}
:is(.narrow, .split) nav button {
  flex: 1;
  min-width: 0;
  justify-content: center;
  padding: 0;
}
/* 12px between the tabs and the first block of every tab. A docked "Now" starts
   with its columns, whose first block has no margin of its own, so that the gap
   is the same whatever that block is (the warnings, the map, the clean or the
   tiles). */
.panel {
  padding-top: 12px;
}
.panel > .now-columns:first-child > :first-child {
  margin-top: 0;
}
.summary, .panel > .secondary, .clean-facts > .secondary {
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
.section {
  --secondary-text-color: var(--rr-muted-on-tint);
  box-sizing: border-box;
  padding: 16px;
  border: 0;
  background: var(--rr-section);
  /* The radius of the theme's cards, at most 12px. A panel view makes its card
     square and keeps the theme's radius aside. */
  border-radius: min(var(--restore-card-border-radius, var(--ha-card-border-radius, 12px)), 12px);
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
.section-warning {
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
.section-head > .section-title {
  flex: 1;
  min-width: 0;
}
.section-note {
  color: var(--secondary-text-color);
  font-size: 12px;
}
.section-action {
  min-height: 40px;
  margin-block: -10px;
  padding: 0 4px;
  color: var(--rr-primary-ink);
  font-size: 13px;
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
.last-clean > p {
  margin-top: 4px;
}
h2 + .notice, h2 + .now-columns > .beside:first-child > .notice {
  margin-top: 8px;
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
/* The history: days as headings, a clean per row. */
.day li + li {
  border-top: 1px solid var(--divider-color);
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
/* Beside the last clean the time comes with its day, in a track as wide for every
   row so that the areas line up; the board's 92px plus 8px, as a short date with
   a weekday (Wed 10.06, 10:00) is wider than the board's text, on one line as on
   the board. */
.previous-clean {
  grid-template-columns: 100px minmax(0, 1fr) auto;
}
.record.previous-clean time {
  /* The boards' 12px: at 13px the widest day (Mon 15.06, 08:45) is 101px. */
  font-size: 12px;
  white-space: nowrap;
}
.record time {
  color: var(--secondary-text-color);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.record-line {
  display: block;
}
/* The result of a clean beside its facts: its icon and the word. */
.result-mark {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--primary-text-color);
  font-size: 13px;
}
.result-mark > .icon {
  color: var(--rr-success-ink);
}
.result-mark.interrupted > .icon {
  color: var(--rr-warning-ink);
}
.history > .notice:first-child:not(:last-child) {
  margin-bottom: 12px;
}
.history > .notice:not(:first-child), .back + .notice {
  margin-top: 12px;
}
.back {
  margin-top: -8px;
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
/* The map of the vacuum. The view, which a zoomed map fills, is as wide as the
   frame and has the proportions of the area of the picture that holds the map
   (set from the picture once it loaded, 4:3 before), but is no higher than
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
  min-height: calc(32px + 2 * 8px);
  /* A drag and a double click are for the map, not for selecting. */
  -webkit-user-select: none;
  user-select: none;
  /* One finger scrolls the page; a pinch is for the map, not to zoom the page. */
  touch-action: pan-x pan-y;
}
/* Zoomed so far that it can move (ui/zoom.ts: movable), the map can be dragged,
   also by one finger (ui/zoom-gestures.ts), and
   the view cuts it off: \`clip\`, as the browser may still scroll \`hidden\`, past
   where a zoom ends; a browser too old for it keeps the map inside with
   \`hidden\`. Whole, nothing of the picture lies outside the view, and the pins of
   the obstacles at its edges stand out of it. */
.map-view.zoomed {
  overflow: hidden;
  overflow: clip;
  cursor: grab;
  touch-action: none;
}
.map-view.zoomed:active {
  cursor: grabbing;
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
   are. No \`will-change\`, which would draw the enlarged picture blurred. */
.map-zoom {
  transform-origin: 0 0;
}
/* The picture of the whole map keeps the round corners; zoomed, it fills the
   view, which clips it with its own. */
.map-clip {
  position: absolute;
  inset: 0;
}
.map-view:not(.zoomed) :is(.map-zoom, .map-clip) {
  border-radius: inherit;
}
.map-view:not(.zoomed) .map-clip {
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
  /* The ranks of its pins count only among them, under the buttons of the map. */
  isolation: isolate;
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
  min-width: calc(32px + 2 * 8px);
  min-height: calc(32px + 2 * 8px);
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
  width: 32px;
  height: 32px;
  min-height: 0;
  padding: 0;
  border: 1px solid var(--divider-color);
  border-radius: 8px;
  background: var(--card-background-color);
  color: var(--primary-text-color);
}
.map-controls button[aria-disabled] {
  color: var(--disabled-text-color, var(--secondary-text-color));
  opacity: 0.6;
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
   a white outline and glyph; several in one are in the primary colour and
   counted. */
.map-pin {
  position: absolute;
  /* --x and --y are fractions of the picture, placed in its box as the picture is. */
  left: calc(var(--img-left, 0%) + var(--img-width, 100%) * var(--x));
  top: calc(var(--img-top, 0%) + var(--img-height, 100%) * var(--y));
  box-sizing: border-box;
  width: var(--pin, 32px);
  height: calc(var(--pin, 32px) * 42 / 32);
  min-height: 0;
  padding: 0;
  transform: translate(-50%, -100%) scale(var(--unzoom, 1));
  transform-origin: 50% 100%;
  /* The lower ones over those above them (obstacles.tsx counts it). */
  z-index: var(--rank, 0);
  pointer-events: auto;
  -webkit-tap-highlight-color: transparent;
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
  color: var(--primary-color);
}
.pin-count {
  fill: #fff;
  font-size: 15px;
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
/* The view of an obstacle (ui/obstacles.tsx), a modal dialog with
   styles of its own: the forms of the card do not reach it. On a small screen it
   fills it, as an opened photo fills the card, with "Back" on top; otherwise it
   is a box in the middle over the dimmed page, closed with its X. Its content
   fills it, so that a click beside it is one on the dialog itself. */
.obstacle-dialog {
  box-sizing: border-box;
  width: min(56rem, calc(100vw - 48px));
  max-width: none;
  max-height: calc(100dvh - 48px);
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: var(--card-background-color);
  color: var(--primary-text-color);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
  overflow: auto;
  overscroll-behavior: contain;
}
.obstacle-dialog::backdrop {
  background: rgba(0, 0, 0, 0.55);
}
.obstacle-view {
  box-sizing: border-box;
  min-height: 100%;
  padding: 8px 16px 20px;
  container-type: inline-size;
}
.obstacle-bar {
  display: flex;
  justify-content: flex-end;
}
.obstacle-back {
  display: none;
}
.obstacle-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  margin-right: -8px;
  border-radius: 50%;
  color: var(--primary-text-color);
}
.obstacle-close svg {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
}
/* The picture whole in a frame of 4:3, as an opened photo is shown. */
.obstacle-frame {
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  aspect-ratio: 4 / 3;
  border-radius: 8px;
  background: var(--secondary-background-color);
}
.obstacle-frame img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.obstacle-message {
  padding: 16px;
  /* On the tint of the frame: the theme's grey mixed towards the text colour,
     as Home Assistant's own #727272 is 3.8:1 on #e5e5e5. */
  color: color-mix(in srgb, var(--secondary-text-color) 60%, var(--primary-text-color));
  text-align: center;
}
.obstacle-facts {
  margin-top: 16px;
}
.obstacle-facts > .secondary {
  margin-top: 4px;
}
.obstacle-steps {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 16px;
  margin-top: 8px;
}
.obstacle-steps span {
  color: var(--secondary-text-color);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.obstacle-steps button[aria-disabled] {
  opacity: 0.6;
  cursor: default;
}
/* The picture as wide as the box leaves it beside the facts. */
@container (min-width: 36rem) {
  .obstacle-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(12rem, 16rem);
    gap: 20px;
    align-items: start;
  }
  .obstacle-facts {
    margin-top: 0;
  }
}
@media (max-width: 600px), (max-height: 500px) {
  .obstacle-dialog {
    width: 100%;
    height: 100%;
    height: 100dvh;
    max-height: none;
    margin: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .obstacle-view {
    padding: max(8px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
      max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  }
  .obstacle-bar {
    justify-content: flex-start;
  }
  .obstacle-back {
    display: block;
  }
  .obstacle-close {
    display: none;
  }
  /* A low screen: the picture no higher than the screen leaves it. */
  .obstacle-frame {
    max-height: calc(100dvh - 72px);
  }
}
/* Drawn over the picture, which would cover an outline inside the view; one
   outside it could be cut off by a column that scrolls. */
.map-view:focus-visible {
  outline: none;
}
.map-view:focus-visible::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 2px solid var(--primary-color);
  border-radius: inherit;
  pointer-events: none;
}
/* A picture that failed to load leaves the frame empty: it takes no room. */
.map-frame:empty {
  display: none;
}
.map-placeholder {
  border-radius: inherit;
  background: var(--secondary-background-color);
}
.steps > .secondary {
  margin-top: 4px;
}
/* The panel is the container whose width decides the columns of "Now". */
.panel {
  container: panel / inline-size;
}
/* The card has one content width: its header, its tabs and what every panel
   shows are at most 100rem wide, in the middle of a wider card, so that their
   edges line up. A panel lays itself out in the width it gets. */
.shell > :is(header, nav), .panel > :not(dialog) {
  box-sizing: border-box;
  width: 100%;
  max-width: 100rem;
  margin-inline: auto;
}
/* "Now": the map, the clean (its steps, or the last clean) and the tiles, in
   this order in the page. Stacked in a narrow card. Otherwise the map has the
   first column and spans both rows, and the clean and the tiles below it share
   the second; in a wide card that one has a fixed width and the map gets the
   rest. Without a map (none, or a picture that failed) the clean and the tiles
   share the width, and one alone is not left in half of it. The form is a class
   of the shell, which measures the card (ui/form.ts). From 1300 px of content (the
   class "full") the tiles stand left of the map (below). */
.split .now-columns:has(> .map-frame:not(:empty)),
.medium .now-columns:has(> .map-frame:not(:empty)),
.wide .now-columns:has(> .map-frame:not(:empty)),
.split .now-columns:has(> .tiles),
.medium .now-columns:has(> .tiles),
.wide .now-columns:has(> .tiles) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.wide .now-columns:has(> .map-frame:not(:empty)) {
  grid-template-columns: minmax(0, 1fr) 22rem;
}
/* In columns all start at the same top, 16 px below the heading of a clean that
   runs (and its summary, if it has one); a docked "Now" has none, and its
   columns start under the tabs. */
:is(.split, .medium, .wide) :is(h2, .summary) + .now-columns:is(${MAP}, :has(> .tiles)) {
  margin-top: 16px;
}
:is(.split, .medium, .wide) .now-columns:is(${MAP}, :has(> .tiles)) > * {
  margin-top: 0;
}
/* The second row takes what the map is higher than the clean. */
.now-columns:has(> .map-frame:not(:empty)):has(> .tiles) {
  grid-template-rows: auto 1fr;
}
.now-columns:has(> .map-frame:not(:empty)):has(> .tiles) > .map-frame {
  grid-column: 1;
  grid-row: 1 / span 2;
}
.now-columns:has(> .map-frame:not(:empty)):has(> .tiles) > :is(.steps, .beside) {
  grid-column: 2;
  grid-row: 1;
}
.now-columns:has(> .map-frame:not(:empty)):has(> .tiles) > .tiles {
  grid-column: 2;
  grid-row: 2;
}
/* Below the clean the gap of the grid is enough; stacked they keep their margin. */
:is(.split, .medium, .wide) .now-columns:has(> .map-frame:not(:empty)):has(> .tiles) > .tiles {
  margin-top: 0;
}
/* The warnings come first: under the heading of a clean that runs (docked, under
   the tabs), above the map. Beside a map at the
   top of the column of the clean, so that the map keeps its size; without a map
   above the rest, as wide as it. */
.now-warnings {
  margin-top: 16px;
}
.now-columns${NO_MAP} > .now-warnings ~ :is(.steps, .beside) {
  margin-top: 16px;
}
.now-columns${MAP}${WARNED} {
  grid-template-rows: auto 1fr;
}
.now-columns${MAP}${WARNED}:has(> .tiles) {
  grid-template-rows: auto auto 1fr;
}
:is(.split, .medium, .wide) .now-columns${MAP}${WARNED} > .map-frame {
  grid-column: 1;
  grid-row: 1 / -1;
}
:is(.split, .medium, .wide) .now-columns${MAP}${WARNED} > .now-warnings {
  grid-column: 2;
  grid-row: 1;
  margin-top: 0;
}
:is(.split, .medium, .wide) .now-columns${MAP}${WARNED} > :is(.steps, .beside) {
  grid-column: 2;
  grid-row: 2;
}
:is(.split, .medium, .wide) .now-columns${MAP}${WARNED} > .tiles {
  grid-column: 2;
  grid-row: 3;
}
.now-columns${NO_MAP} > .now-warnings {
  grid-column: 1 / -1;
}
/* There the gap of the grid is enough. */
:is(.split, .medium, .wide) .now-columns${NO_MAP}:has(> .tiles) > .now-warnings ~ :is(.steps, .beside) {
  margin-top: 0;
}
/* Three columns: the warnings and the tiles, the map and the clean. Also while a
   clean runs without anything for the left column yet, so that the columns do
   not change when something comes. Without a map the tiles are left of the
   clean, which share the width. */
.wide.full .now-columns${MAP}${SIDE} {
  grid-template-columns: 18rem minmax(0, 1fr) 22rem;
  grid-template-rows: auto;
}
.wide.full .now-columns${MAP}${SIDE} > .tiles {
  grid-column: 1;
  grid-row: 1;
  margin-top: 0;
}
.wide.full .now-columns${MAP}${SIDE} > .map-frame {
  grid-column: 2;
  grid-row: 1;
}
.wide.full .now-columns${MAP}${SIDE} > :is(.steps, .beside) {
  grid-column: 3;
}
.wide.full .now-columns${MAP}${SIDE}${WARNED} {
  grid-template-rows: auto 1fr;
}
.wide.full .now-columns${MAP}${SIDE}${WARNED} > .now-warnings {
  grid-column: 1;
  grid-row: 1;
  margin-top: 0;
}
.wide.full .now-columns${MAP}${SIDE}${WARNED} > .tiles {
  grid-row: 2;
  margin-top: 0;
}
.wide.full .now-columns${MAP}${SIDE}${WARNED} > :is(.map-frame, .steps, .beside) {
  grid-row: 1 / -1;
}
.wide.full .now-columns${NO_MAP}${WARNED}:has(> .tiles) > :is(.tiles, .steps, .beside) {
  grid-row: 2;
}
.wide.full .now-columns:not(:has(> .map-frame:not(:empty))):has(> .tiles) > .tiles {
  grid-column: 1;
  grid-row: 1;
}
.wide.full .now-columns:not(:has(> .map-frame:not(:empty))):has(> .tiles) > :is(.steps, .beside) {
  grid-column: 2;
  grid-row: 1;
}
/* The tiles: each with a short title, its rows quiet and aligned. */
.tiles {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 16px;
}
.tiles > .section + .section {
  margin-top: 0;
}
.tile dl {
  max-width: none;
  margin-top: 0;
}
.tile dl > div {
  grid-template-columns: minmax(0, 1fr) auto;
  padding: 4px 0;
  border-bottom: 0;
}
.tile dd {
  font-variant-numeric: tabular-nums;
  text-align: right;
}
/* A warning: its icon (the ink of the warning) and its text, in the strong ink. */
.now-warnings li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  line-height: 20px;
}
.now-warnings li + li {
  margin-top: 4px;
}
.now-warnings li > .icon {
  flex: none;
  color: var(--rr-warning-ink);
}
/* A part: its name and what is left, with a thin bar of its life below. */
.part {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto;
  column-gap: 10px;
  row-gap: 6px;
  align-items: center;
  padding: 6px 0;
  line-height: 21px;
}
.part > .icon {
  color: var(--secondary-text-color);
}
/* A part that is due: its icon and the word in the warning colour. */
.part.due > .icon {
  color: var(--rr-warning-ink);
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
/* A part that is due: its bar in the warning colour. */
.part.due .part-bar {
  background:
    linear-gradient(var(--warning-color), var(--warning-color)) 0 0 / calc(var(--left) * 100%) 100%
      no-repeat,
    var(--divider-color);
}
/* Beside the last clean: the cleans before it, then the totals. */
.previous-cleans ul {
  margin-top: 4px;
}
.previous-cleans li + li {
  border-top: 1px solid var(--divider-color);
}
.totals dl {
  max-width: none;
  margin-top: 8px;
}
.totals dl > div {
  grid-template-columns: minmax(0, 1fr) auto;
}
.totals dd {
  font-variant-numeric: tabular-nums;
  text-align: right;
}
/* A larger card may show a taller map: as high as the window leaves below the
   header of Home Assistant and what the card has above the map, at least 28rem. */
.medium, .wide {
  --map-max-height: max(28rem, 100dvh - 14rem);
}
/* The map of a past clean, above its facts. It is not a section: no frame. As high
   as a map may be but never more than half the window, so that it is in view with
   the facts below it. The wheel over it scrolls the clean (it is not told it is in
   a panel view), and Ctrl with the wheel zooms. */
.past-map {
  --map-max-height: min(28rem, 50dvh);
  margin-bottom: 16px;
  /* The pins move when the map is zoomed: scroll anchoring would take that for a
     change above what is in view and scroll the clean under the user's hand. */
  overflow-anchor: none;
}
.past-map .map-frame {
  margin-top: 0;
}
.past-map-note {
  margin-top: 8px;
}
.past-map-note:first-child {
  margin-top: 0;
}
/* The steps of a past clean, below its facts. */
.past-steps {
  margin-top: 16px;
}
.past-steps .timeline {
  margin-top: 4px;
}
.past-steps p {
  margin-top: 4px;
}
/* The history in columns, in a medium or wide card: the list, which scrolls by
   itself, beside the shown clean, whose row is marked. */
.history-panel.columns {
  display: grid;
  grid-template-columns: 18rem minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
/* The facts fill their column; however wide it is, a value stays near its
   label. */
.columns dl {
  max-width: none;
}
.columns dl > div {
  grid-template-columns: minmax(0, min(40%, 16rem)) minmax(0, 1fr);
}
.columns > .history {
  /* As high as the map may be, but never higher than the window. */
  max-height: min(100dvh, max(28rem, 100dvh - 14rem));
  overflow: auto;
  /* The list keeps its place by itself (panels/history/list.tsx). */
  overflow-anchor: none;
}
/* The mark of the shown clean in the padding of its day, its text in line. */
.columns .record {
  box-sizing: content-box;
  width: calc(100% - 8px);
  margin-left: -8px;
  padding-left: 8px;
}
.columns > .history > .notice, .columns > .history > .action {
  padding-left: 8px;
}
.columns .record[aria-current] {
  box-shadow: inset 3px 0 0 var(--primary-color);
}
/* Inside the row, as the list cuts off what stands out of it. */
.columns > .history button:focus-visible {
  outline-offset: -2px;
}
/* A wide card: the facts of the clean and its steps in two columns of equal
   width, which the facts keep also without steps. */
.wide .clean {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.wide .clean > .past-steps {
  margin-top: 0;
}
/* The map, or what is said of it, above both columns. */
.wide .clean > .past-map {
  grid-column: 1 / -1;
  margin-bottom: 0;
}
/* Whatever a rule below sets as its display: the grid of photos under an
   opened one stays in the page, hidden. */
[hidden] {
  display: none !important;
}
/* "Photos": the filters, then the photos of each day in tiles of 4:3, as many
   side by side as the card has room for. */
.photo-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.photo-filters button {
  min-height: 32px;
  padding: 4px 12px;
  border: 1px solid var(--divider-color);
  border-radius: 16px;
  color: var(--primary-text-color);
  font-size: 13px;
  line-height: 22px;
}
.photo-filters button[aria-pressed='true'] {
  /* A tint of the theme's blue with its border, as the boards: white on the blue is 3.3:1. */
  border-color: var(--primary-color);
  background: color-mix(in srgb, var(--primary-color) 18%, var(--card-background-color));
  color: var(--primary-text-color);
}
.photo-filters + .notice, .photo-filters + .photo-day, .photo-day + .photo-day,
.photo-notices + .notice, .photo-notices + .photo-day {
  margin-top: 16px;
}
/* The notices over the list hold their gap above, so that their height is all
   that they move the tiles by. */
.photo-notices {
  padding-top: 16px;
}
.photo-notices .notice + .notice {
  margin-top: 8px;
}
.photo-day ul {
  display: grid;
  /* One column narrower than a tile where the card is narrower than one. */
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 8.5rem), 1fr));
  gap: 12px 8px;
  margin-top: 8px;
}
.photo-tile {
  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  color: var(--primary-text-color);
  text-align: left;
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
.photo-view .photo-missing {
  font-size: 14px;
  line-height: 20px;
}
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
  background: var(--card-background-color);
  color: var(--primary-color);
}
.photo-star svg, .photo-actions svg {
  width: 16px;
  height: 16px;
  fill: currentColor;
}
.photo-caption {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
  font-size: 13px;
  line-height: 18px;
}
.photo-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.photo-caption time {
  flex: none;
  color: var(--secondary-text-color);
  font-variant-numeric: tabular-nums;
}
/* One photo, whole, as large as a map may be; its facts below it, or beside it
   where the card has room. */
.photo-view > .photo-frame {
  width: min(100%, calc(var(--map-max-height, 28rem) * 4 / 3));
}
.photo-view > .photo-frame img {
  object-fit: contain;
}
.photo-facts {
  margin-top: 16px;
}
.photo-facts > .secondary {
  margin-top: 4px;
}
.photo-facts > .notice {
  margin-top: 12px;
}
.photo-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0 20px;
  margin-top: 8px;
}
.photo-actions button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.photo-actions svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linejoin: round;
}
.photo-actions .starred svg {
  fill: currentColor;
}
/* While a change is on its way. */
.photo-actions button[aria-disabled] {
  opacity: 0.6;
  cursor: default;
}
.photo-question {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--divider-color);
}
.photo-question .danger {
  color: var(--error-color, #db4437);
  font-weight: 500;
}
/* The picture as wide as its cap allows, the facts right beside it in the rest. */
.split .photo-view, .medium .photo-view, .wide .photo-view {
  display: grid;
  grid-template-columns: minmax(0, calc(var(--map-max-height, 28rem) * 4 / 3)) minmax(14rem, 1fr);
  gap: 16px;
  align-items: start;
}
.split .photo-facts, .medium .photo-facts, .wide .photo-facts {
  margin-top: 0;
}
/* The zones of a panel (ui/panel-layout.tsx): Lista, Scena and Szczegoly, always
   the three wrappers in this order, placed by the form of the shell. Blocks are
   12px apart, as on the boards.
   - phone (narrow, split): the wrappers have no box (display: contents); the
     blocks are one column and the page scrolls;
   - medium, and wide below three columns: the list at the side (280 to 340px, a
     third of the width at most), the scene above the details;
   - full: Lista, Scena and Szczegoly side by side, the side ones 340px. */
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
  grid-template-areas: "lista scena" "lista szczegoly";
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
  grid-template-areas: "lista scena szczegoly";
  grid-template-rows: auto;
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
.zone-lista {
  grid-area: lista;
}
.zone-scena {
  grid-area: scena;
}
.zone-szczegoly {
  grid-area: szczegoly;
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
  .fixed > .panel > * {
    flex: none;
  }
  /* "Photos" scrolls in its own box, named as a region (ui/region.ts). */
  .fixed > .panel > .photos-panel {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  /* The zones of a panel are as high as the panel: Lista scrolls on its own, Scena
     does not, and Szczegoly scrolls as a whole unless its own block does
     (\`inner\`). On the medium zones the map takes about 55% of the right column,
     at least 16rem, and gives way first. Nothing scrolls inside what scrolls. */
  .shell.fixed .zones {
    flex: 1;
    min-height: 0;
    grid-template-rows: minmax(0, 1fr);
  }
  .shell.fixed.medium .zones, .shell.fixed.wide:not(.full) .zones {
    grid-template-rows: minmax(16rem, 55fr) minmax(0, 45fr);
  }
  .shell.fixed .zones > * {
    min-height: 0;
  }
  .shell.fixed .zone-lista, .shell.fixed .zone-szczegoly:not(.inner) {
    overflow: auto;
  }
  .shell.fixed .zone-scena {
    justify-content: center;
    overflow: visible;
  }
  /* Under a very long headline they keep a usable height and the panel scrolls. */
  .fixed > .panel > .now-columns, .fixed > .panel > .history-panel.columns {
    flex: 1;
    min-height: 12rem;
  }
  /* "Now": without a map the steps or the last clean fill the height alone. */
  .fixed .now-columns {
    display: flex;
    flex-direction: column;
  }
  .fixed .now-columns > .steps, .fixed .now-columns > .beside {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  /* Without a map the clean and the tiles each as high as the columns. */
  .shell.fixed .now-columns:has(> .tiles) {
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
  }
  .fixed .now-columns > .tiles {
    min-height: 0;
    overflow: auto;
  }
  /* The warnings in view: above the rest, whole, never scrolling on their own,
     so that a column has one scrolling area. What scrolls below keeps 10rem;
     where that does not fit (crowded, set by panels/now from the sizes), all
     of the columns scroll as one instead. */
  .fixed .now-columns > .now-warnings {
    flex: none;
  }
  .fixed .now-columns${WARNED} > :is(.steps, .beside) {
    min-height: 10rem;
  }
  .shell.fixed .now-columns${NO_MAP}${WARNED}:has(> .tiles) {
    grid-template-rows: max-content minmax(10rem, 1fr);
  }
  .shell.fixed .now-columns${NO_MAP}${WARNED}.crowded {
    overflow: auto;
    grid-template-rows: max-content max-content;
    align-items: start;
  }
  .shell.fixed .now-columns${NO_MAP}${WARNED}.crowded > * {
    flex: none;
    min-height: auto;
    overflow: visible;
  }
  /* With a map in two columns, and in a low window with warnings: one list beside
     the map, which stays where it is. The warnings stay at its top; while a clean
     runs the tiles come before the steps, so that the list ends at the newest
     step and can follow it. "Show earlier" only makes the list longer. */
  .shell.fixed .now-columns${MAP} {
    container-type: size;
    display: flex;
    flex-direction: column;
    gap: 16px;
    overflow: auto;
  }
  .shell.fixed .now-columns${MAP} > * {
    flex: none;
    box-sizing: border-box;
    min-height: auto;
    max-height: none;
    margin-left: calc(50% + 8px);
    overflow: visible;
  }
  .wide.fixed .now-columns${MAP} > * {
    margin-left: calc(100% - 22rem);
  }
  .shell.fixed .now-columns${MAP} > .map-frame {
    order: -1;
    position: sticky;
    top: 0;
    width: calc(50% - 8px);
    margin-left: 0;
    /* As high as the columns, and overlapping what follows, which starts at the
       top beside it; by the window where there are no container units. */
    height: calc(100dvh - 14rem);
    height: 100cqh;
    margin-bottom: calc(14rem - 100dvh - 16px);
    margin-bottom: calc(-100cqh - 16px);
  }
  .wide.fixed .now-columns${MAP} > .map-frame {
    width: calc(100% - 22rem - 16px);
  }
  /* What the keyboard reaches in the list scrolls into view below them (the room
     is set by panels/now from their height); not the map, which stays, so that
     its pins do not move the list. Where they would leave the list too little
     room (crowded), they scroll with it. */
  .shell.fixed .now-columns${MAP}:not(.crowded) > .now-warnings {
    position: sticky;
    top: 0;
    z-index: 2;
  }
  .shell.fixed .now-columns${MAP}:not(.crowded) > :not(.map-frame, .now-warnings),
  .shell.fixed .now-columns${MAP}:not(.crowded) > :not(.map-frame, .now-warnings) * {
    scroll-margin-top: var(--warnings-room, 0px);
  }
  .shell.fixed .now-columns${MAP}.cleaning > .steps {
    order: 1;
  }
  /* As the panel, it reaches over the padding for the pins at the side of the
     map, its content where it was. */
  .shell.fixed .now-columns${MAP}:has(.map-pin) {
    width: calc(min(100%, 100rem) + 32px);
    max-width: none;
    margin-inline: calc((100% - min(100%, 100rem)) / 2 - 16px);
    padding-inline: 16px;
  }
  /* Three columns: each scrolls on its own, as high as the columns. */
  .shell.full.fixed .now-columns${MAP}${SIDE} {
    display: grid;
    overflow: visible;
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
    gap: 16px;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE}:has(.map-pin) {
    width: 100%;
    max-width: 100rem;
    margin-inline: auto;
    padding-inline: 0;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE}${WARNED} {
    grid-template-rows: max-content minmax(10rem, 1fr);
  }
  .shell.full.fixed .now-columns${MAP}${SIDE} > * {
    margin: 0;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE} > .map-frame {
    position: static;
    width: auto;
    height: auto;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE}:not(.crowded) > .now-warnings {
    position: static;
  }
  /* Nothing scrolls under them: each column scrolls on its own. */
  .shell.full.fixed .now-columns${MAP}${SIDE}:not(.crowded) > :not(.map-frame, .now-warnings),
  .shell.full.fixed .now-columns${MAP}${SIDE}:not(.crowded) > :not(.map-frame, .now-warnings) * {
    scroll-margin-top: 0;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE} > :is(.steps, .beside, .tiles) {
    min-height: 0;
    overflow: auto;
  }
  /* Beside the last clean the cleans before it and the totals at the bottom. */
  .shell.full.fixed .now-columns${MAP}${SIDE} > .beside {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE} > .beside > * {
    flex: none;
    margin-top: 0;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE} > .beside > .last-clean + * {
    margin-top: auto;
  }
  /* The last clean with steps is a flex column in either case, so that what
     is measured of it (arrange in panels/now) is the same in both. */
  .shell.full.fixed .now-columns${MAP}${SIDE} > .beside > .last-clean:has(> .last-steps) {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE} > .beside > .last-clean > .last-steps {
    align-self: stretch;
  }
  /* Where the column leaves its steps at least 10rem (roomy, measured), the
     last clean takes the room of the column, its steps scrolling in it, so
     that the cleans before it and the totals stay where they are when the
     steps open. Otherwise the column scrolls as a whole. */
  .shell.full.fixed .now-columns${MAP}${SIDE}.roomy:not(.crowded) > .beside:has(> .last-clean > .last-steps) {
    overflow: visible;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE}.roomy:not(.crowded) > .beside > .last-clean:has(> .last-steps) {
    flex: 1 0 auto;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE}.roomy:not(.crowded) > .beside > .last-clean > .last-steps {
    flex: 1 1 0;
    min-height: 10rem;
    overflow: auto;
  }
  /* Crowded by the warnings, the columns scroll as one, the map with them in
     view. */
  .shell.full.fixed .now-columns${MAP}${SIDE}${WARNED}.crowded {
    overflow: auto;
    grid-template-rows: max-content 1fr;
    align-items: start;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE}${WARNED}.crowded > :is(.steps, .beside, .tiles) {
    overflow: visible;
  }
  .shell.full.fixed .now-columns${MAP}${SIDE}${WARNED}.crowded > .map-frame {
    position: sticky;
    top: 0;
    height: calc(100dvh - 14rem);
    height: 100cqh;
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
  /* The map of a past clean is not a column: it keeps its proportions and its cap,
     and the clean scrolls under it. */
  .fixed .past-map .map-frame {
    container-type: normal;
  }
  .fixed .past-map .map-view {
    height: auto;
    aspect-ratio: var(--map-w, 4) / var(--map-h, 3);
    max-height: var(--map-max-height, 28rem);
  }
  .fixed .history-panel.columns {
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
  }
  .fixed .columns > .history {
    max-height: none;
    min-height: 0;
  }
  .medium.fixed .clean {
    min-height: 0;
    overflow: auto;
  }
  .wide.fixed .clean {
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
    min-height: 0;
  }
  .wide.fixed .clean:has(> .past-map) {
    grid-template-rows: auto minmax(0, 1fr);
  }
  /* With a map in the page the whole clean scrolls under it, as one box (the clean is
     the region then, details.tsx): the map stays in view at the top, and the wheel
     over it scrolls the facts and the steps. */
  .wide.fixed .clean:has(> .past-map > .map-frame) {
    grid-template-rows: none;
    align-items: start;
    overflow: auto;
  }
  .wide.fixed .clean:has(> .past-map > .map-frame) > :is(.clean-facts, .past-steps) {
    min-height: auto;
    overflow: visible;
  }
  .wide.fixed .clean-facts, .wide.fixed .past-steps {
    min-height: 0;
    overflow: auto;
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
/* A browser without container units cannot size the map in a wider view: the
   view is then as large as the map, in the middle of its frame. Last, so that it
   also overrides the rules of a fixed card, which would leave the view without a
   height. The map is as wide as the view and keeps its proportions by its
   padding, which counts in the width of the view, so that it lies in the middle
   of a view that is higher only for the buttons. */
@supports not (width: 1cqw) {
  .map-view {
    width: min(100%, calc(var(--map-max-height, 28rem) * var(--map-w, 4) / var(--map-h, 3)));
    margin: 0 auto;
  }
  .fixed .map-view {
    aspect-ratio: var(--map-w, 4) / var(--map-h, 3);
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
