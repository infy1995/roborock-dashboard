// The styles of the shadow root. Colours and fonts come from the theme of Home
// Assistant only. Three text sizes: 22, 15 and 13 px. Nothing moves.
import { TALL } from '../ui/form';

export const STYLES = `
:host {
  display: block;
}
ha-card {
  display: block;
  padding: 16px;
  color: var(--primary-text-color);
  font-size: 15px;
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
header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0 12px;
}
.name {
  font-weight: 500;
}
.battery, .secondary {
  color: var(--secondary-text-color);
  font-size: 13px;
}
nav {
  display: flex;
  flex-wrap: wrap;
  gap: 0 20px;
  margin-top: 4px;
  border-bottom: 1px solid var(--divider-color);
}
nav button {
  border-bottom: 2px solid transparent;
  color: var(--secondary-text-color);
}
nav button[aria-current] {
  border-bottom-color: var(--primary-color);
  color: var(--primary-text-color);
}
.panel {
  padding-top: 16px;
}
.summary, .panel > .secondary, .clean-facts > .secondary {
  margin-top: 4px;
}
.notice {
  color: var(--secondary-text-color);
}
section {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--divider-color);
}
section p {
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
  grid-template-columns: 3em 12px minmax(0, 1fr);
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
/* The line through the markers, from the first one to the last. */
.marker {
  position: relative;
}
.marker::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  border-left: 1px solid var(--divider-color);
}
.timeline > li:first-child > .step:first-child .marker::before,
.timeline > li:first-child > ol:first-child > li:first-child .marker::before {
  top: 18px;
}
.timeline > li:last-child > .step:last-child .marker::before,
.timeline > li:last-child > ol:last-child > li:last-child .marker::before {
  bottom: calc(100% - 18px);
}
.marker::after {
  content: '';
  position: absolute;
  top: 18px;
  left: 50%;
  box-sizing: border-box;
  width: 7px;
  height: 7px;
  border: 1px solid var(--secondary-text-color);
  border-radius: 50%;
  background: var(--card-background-color);
  transform: translate(-50%, -50%);
}
.big .marker::after {
  width: 10px;
  height: 10px;
  background: var(--secondary-text-color);
}
/* A problem: a diamond in the warning colour; the text says what it is. */
.warning .marker::after {
  width: 9px;
  height: 9px;
  border: 0;
  border-radius: 0;
  background: var(--warning-color);
  transform: translate(-50%, -50%) rotate(45deg);
}
.warning .step-label {
  text-decoration: underline 2px var(--warning-color);
  text-underline-offset: 4px;
}
/* The room being cleaned, the one thing that stands out. */
.current .step-label {
  color: var(--primary-color);
  font-weight: 700;
}
.current .marker::after {
  width: 12px;
  height: 12px;
  border: 0;
  background: var(--primary-color);
  box-shadow: 0 0 0 3px var(--card-background-color), 0 0 0 4px var(--primary-color);
}
/* The history: days as headings, a clean per row. */
.day + .day {
  margin-top: 16px;
}
.day h3, .photo-day h3 {
  padding-bottom: 4px;
  border-bottom: 1px solid var(--divider-color);
}
.day li {
  border-bottom: 1px solid var(--divider-color);
}
.record {
  display: grid;
  grid-template-columns: 3em minmax(0, 1fr);
  column-gap: 8px;
  align-items: baseline;
  width: 100%;
  padding: 8px 0;
  color: var(--primary-text-color);
  line-height: 21px;
  text-align: left;
}
.record time {
  color: var(--secondary-text-color);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.record-line {
  display: block;
}
/* An interrupted clean: the diamond of a problem, and the word. */
.interrupted {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--primary-text-color);
  font-size: 13px;
}
.interrupted::before {
  content: '';
  flex: none;
  width: 7px;
  height: 7px;
  margin-left: 1px;
  background: var(--warning-color);
  transform: rotate(45deg);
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
   --map-max-height. In it the whole map (.map-zoom) keeps those proportions and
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
  /* High enough for the buttons in its corner, also with a very low map, which
     then lies in its middle. */
  min-height: calc(32px + 2 * 8px);
  /* A drag and a double click are for the map, not for selecting. */
  -webkit-user-select: none;
  user-select: none;
  /* One finger scrolls the page; a pinch is for the map, not to zoom the page. */
  touch-action: pan-x pan-y;
}
/* Zoomed, the map can be dragged, also by one finger (ui/zoom-gestures.ts), and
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
/* The whole map, as large as the view holds it, in its middle. Not centred by a
   transform, which a zoom sets. */
.map-zoom, .map-placeholder {
  position: absolute;
  inset: 0;
  width: min(100cqw, 100cqh * var(--map-w, 4) / var(--map-h, 3));
  height: min(100cqh, 100cqw * var(--map-h, 3) / var(--map-w, 4));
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
.map-controls {
  position: absolute;
  /* Over the pins, also one with the focus. */
  z-index: 2;
  right: 8px;
  bottom: 8px;
  display: flex;
  /* In a view narrower than the three side by side. */
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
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
  font-size: 22px;
  line-height: 1;
}
.map-controls button[aria-disabled] {
  color: var(--disabled-text-color, var(--secondary-text-color));
  opacity: 0.6;
  cursor: default;
}
.map-controls svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
}
/* An obstacle on the map (panels/now/obstacles.tsx): a teardrop whose tip is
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
/* The view of an obstacle (panels/now/obstacles.tsx), a modal dialog with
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
  color: var(--secondary-text-color);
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
/* "Now": the map, then the steps or the last clean. Stacked in a narrow card,
   beside each other otherwise; in a wide one the second column has a fixed width
   and the map gets the rest. Without a map (none, or a picture that failed) the
   other one is not left in half the width. The form is a class of the shell,
   which measures the card (ui/form.ts). */
.split .now-columns:has(> .map-frame:not(:empty)),
.medium .now-columns:has(> .map-frame:not(:empty)),
.wide .now-columns:has(> .map-frame:not(:empty)) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.wide .now-columns:has(> .map-frame:not(:empty)) {
  grid-template-columns: minmax(0, 1fr) 22rem;
}
/* A notice starts level with the map beside it. */
.split .map-frame:not(:empty) + .beside > .notice,
.medium .map-frame:not(:empty) + .beside > .notice,
.wide .map-frame:not(:empty) + .beside > .notice {
  margin-top: 16px;
}
/* A larger card may show a taller map: as high as the window leaves below the
   header of Home Assistant and what the card has above the map, at least 28rem. */
.medium, .wide {
  --map-max-height: max(28rem, 100dvh - 14rem);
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
.columns .day h3, .columns .record, .columns > .history > .notice, .columns > .history > .action {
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
  border-color: var(--primary-color);
  background: var(--primary-color);
  color: var(--text-primary-color, #fff);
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
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 9.5rem), 1fr));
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
  color: var(--secondary-text-color);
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
  .shell.fixed .now-columns:has(> .map-frame:not(:empty)) {
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
  }
  .fixed .now-columns > .steps, .fixed .now-columns > .beside {
    flex: 1;
    min-height: 0;
    overflow: auto;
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
    width: 100%;
    height: 0;
    padding-bottom: calc(100% * var(--map-h, 3) / var(--map-w, 4));
  }
}
`;
