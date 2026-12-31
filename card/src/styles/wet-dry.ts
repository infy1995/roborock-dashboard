// What the card of a wet-dry vacuum has besides the shared styles (styles.ts): its
// drawing, a setting that is only shown, the buttons of its dock, and the columns of its zones.

export const WET_DRY_STYLES = `
/* Without a state there is no pill: the line of when it was seen has its row on a phone,
   as high as its lines. */
:is(.narrow, .split) header:not(:has(> .state-pill)) {
  grid-template-rows: minmax(32px, auto) minmax(26px, auto);
}
:is(.narrow, .split) header:not(:has(> .state-pill)) > .header-below {
  grid-row: 2;
  margin-top: 0;
}
/* The vacuum: 120px wide in a box of 128px, lines of 3 units of its own. */
.wet-dry-drawing {
  display: grid;
  place-items: center;
  height: 128px;
}
.wet-dry-drawing svg {
  display: block;
  fill: none;
  stroke: var(--secondary-text-color);
  stroke-width: 3;
  stroke-linejoin: round;
  stroke-linecap: round;
}
/* Its state is not that of now: half as strong. */
.wet-dry-drawing.away svg {
  stroke: color-mix(in srgb, var(--secondary-text-color) 50%, var(--rr-card));
}
.wet-dry-brush.works {
  fill: color-mix(in srgb, var(--primary-color) 16%, var(--rr-card));
  stroke: var(--primary-color);
}
.wet-dry-air {
  stroke: var(--primary-color);
}
.wet-dry-floor {
  stroke: var(--divider-color);
}
/* A setting: its icon, its name and its value under it; one that opens has a chevron and its
   icon in the primary colour. */
.wet-dry-set {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  gap: 12px;
  align-items: center;
  min-height: 48px;
}
button.wet-dry-set {
  grid-template-columns: 24px minmax(0, 1fr) 20px;
  min-height: 48px;
  padding: 0;
}
.wet-dry-set > .icon {
  color: var(--secondary-text-color);
}
button.wet-dry-set > .icon:first-child {
  color: var(--rr-primary-ink);
}
.wet-dry-set-name, .wet-dry-set-value {
  display: block;
}
.wet-dry-set-name {
  font-weight: 500;
}
.wet-dry-set-value {
  color: var(--secondary-text-color);
}
/* The dock: its row, the bar of a drying, a notice and the buttons 12px under each other, and
   the schedule of the app and the program each under a line. */
.wet-dry-station > dl {
  margin-top: 0;
}
/* The value goes under its label where the two have no room side by side. */
.wet-dry-station > dl > div {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  padding: 4px 0;
  border-bottom: 0;
}
.wet-dry-station dd {
  margin-left: auto;
}
.wet-dry-station dt {
  font-size: inherit;
}
.wet-dry-station > .progress-bar {
  height: 4px;
  border-radius: 2px;
}
.wet-dry-station > :is(dl, .wet-dry-notice, .station-actions) ~ :is(.wet-dry-schedule, .wet-dry-program-box),
.wet-dry-schedule + .wet-dry-program-box {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--divider-color);
}
.wet-dry-station > :is(.wet-dry-notice, .station-actions) {
  margin-top: 12px;
}
.wet-dry-station > .section-head + :is(.wet-dry-notice, .station-actions) {
  margin-top: 0;
}
/* The open program: 12px between its row, a notice, the settings and the lines under them. */
.wet-dry-program-box, .wet-dry-choices {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.wet-dry-choices > .control-note {
  margin: 0;
}
/* What the last press left to say, in the ink of a warning without its tint, as on the boards. */
.wet-dry-notice li {
  color: var(--rr-warning-ink);
  font-size: 13px;
}
/* The rows of the suction and the water, on every width. */
.wet-dry-rows + .control-note {
  margin-top: 12px;
}
.this-clean-headline + .wet-dry-rows {
  margin-top: 6px;
}
/* One that does not open has its value at the edge, as no chevron stands there. */
.wet-dry-rows div.setting-row > .setting-value {
  grid-column: 3 / -1;
}
/* A note starts under the name, also with the smaller icon and gap of a medium card. */
.medium .wet-dry-rows .setting-line {
  padding-inline-start: 28px;
}
.wet-dry-rows .wet-dry-notice {
  padding: 4px 0 12px;
}
/* Why a button waits: a line for each. */
.wet-dry-station > .control-note + .control-note {
  margin-top: 4px;
}
/* A line of the last clean: that it had no self-clean, or that there is none yet. */
.wet-dry-line {
  color: var(--secondary-text-color);
}
.wet-dry-steps + .wet-dry-line {
  margin-top: 12px;
}
/* The steps in the look of the robot's timeline, their time and what they were set to 12px. */
.wet-dry-steps {
  margin-top: 8px;
}
.wet-dry-steps .step {
  grid-template-columns: 40px 28px minmax(0, 1fr);
  column-gap: 10px;
}
.wet-dry-steps .step time, .wet-dry-steps .step-detail {
  font-size: 12px;
}
.wet-dry-steps > li:last-child .text {
  padding-bottom: 0;
}
/* The cleans before: when, then how long and the mode under it. */
.wet-dry-earlier > .section-head {
  margin-bottom: 4px;
}
.wet-dry-earlier li {
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  padding: 6px 0;
}
.wet-dry-earlier li + li {
  margin-top: 4px;
  border-top: 1px solid var(--divider-color);
}
.wet-dry-earlier time, .wet-dry-earlier-mode {
  color: var(--secondary-text-color);
  font-size: 12px;
}
.wet-dry-parts li + li {
  margin-top: 12px;
}
.wet-dry-parts .part {
  padding: 0;
}
/* A row of History: under the mode what the dock did after the clean, each by its icon and a word; a
   step that did not run stands out. One of what ran without a clean is quiet as a whole. */
.entry-steps {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 14px;
  margin-top: 4px;
}
.entry-step {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.entry-step > .icon {
  flex: none;
}
/* A long mode in large text breaks rather than runs out of a narrow row. */
/* Also a step alone in its line. */
.record:has(.entry-step) .record-text {
  overflow-wrap: anywhere;
}
/* The time stands beside the first of the lines. */
.record:has(.entry-steps) > time {
  align-self: start;
}
.entry-step.none {
  color: var(--primary-text-color);
}
.record.runs-alone .record-line {
  color: var(--secondary-text-color);
  font-size: 12px;
  font-weight: 400;
}
/* Since when cleans are recorded, under the list. */
.recorded-since {
  color: var(--secondary-text-color);
  font-size: 12px;
}
.history > .recorded-since {
  margin-top: 12px;
  padding-inline: 8px;
}
/* Nothing recorded yet: the icon beside the two sentences. */
.wet-dry-unrecorded {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  gap: 6px 12px;
}
.wet-dry-unrecorded > .icon {
  color: var(--secondary-text-color);
}
.wet-dry-unrecorded > .recorded-since {
  grid-column: 2;
}
/* The switch of History is as wide as its column in both views, so that it stays where it is. */
.shell:is(.medium, .wide) .zones.zones-statistics > .zone-list > .clean-tabs {
  width: auto;
}
/* No map stands over it, so the heading is as small on every width. */
.zones .wet-dry-opened > .clean-head h2 {
  font-size: 16px;
}
/* What an opened entry has in a column. */
.wet-dry-opened {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
/* Columns of one width that begin at the same height: three on a wide card, two on a medium one. */
.wide .zones:is(.zones-wet-dry, .zones-wet-dry-history) {
  grid-template: auto / repeat(3, minmax(0, 1fr));
  grid-template-areas: "list stage details";
}
.medium .zones:is(.zones-wet-dry, .zones-wet-dry-history) {
  grid-template: auto / repeat(2, minmax(0, 1fr));
  grid-template-areas: "list details";
}
.medium :is(.zones-wet-dry, .zones-wet-dry-history) > .zone-stage {
  display: none;
}
/* In a panel view each column scrolls on its own, as those of the statistics. */
.shell.fixed:is(.medium, .wide) .zones:is(.zones-wet-dry, .zones-wet-dry-history) {
  grid-template-rows: minmax(0, 1fr);
}
.shell.fixed :is(.zones-wet-dry, .zones-wet-dry-history) > .zone-stage {
  justify-content: flex-start;
  overflow: auto;
}
`;
