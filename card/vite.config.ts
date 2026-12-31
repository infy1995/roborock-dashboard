import { defineConfig } from 'vitest/config';
// The manifest is the single source of truth for the version.
import manifest from '../custom_components/roborock_dashboard/manifest.json' with { type: 'json' };

/** The coverage minimums of a critical file of the card. */
const CRITICAL = { lines: 95, branches: 95, functions: 95, statements: 95, perFile: true };

export default defineConfig(({ command }) => ({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  define: {
    __CARD_VERSION__: JSON.stringify(manifest.version),
    ...(command === 'build' ? { 'process.env.NODE_ENV': JSON.stringify('production') } : {}),
  },
  build: {
    // The integration serves the bundle built into this folder (git-ignored;
    // CI and the release workflow build it).
    outDir: '../custom_components/roborock_dashboard/frontend',
    emptyOutDir: false,
    // The licences of the bundled packages ask for their notices in every copy;
    // this file ships with the bundle (checked by check-licenses.mjs).
    license: { fileName: 'roborock-dashboard-card.licenses.md' },
    lib: {
      entry: 'src/main.tsx',
      name: 'RoborockDashboardCard',
      fileName: () => 'roborock-dashboard-card.js',
      formats: ['es'],
    },
    rolldownOptions: {
      // Library mode keeps whitespace in ES output; Home Assistant loads this file
      // directly, so minify it fully.
      output: { codeSplitting: false, minify: true },
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'demo/**/*.test.ts'],
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/testing/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/globals.d.ts'],
      reporter: ['text'],
      // Floors, not targets (see "Coverage" in CONTRIBUTING.md). The globs are the
      // critical parts; each of their files reaches the minimums on its own.
      thresholds: {
        lines: 85,
        branches: 80,
        functions: 80,
        statements: 85,
        // The websocket commands, the hooks that hold the card's state, and what
        // is checked and derived from the payloads.
        'src/data/**': CRITICAL,
        // The shapes, colours and places of the drawn map: gaps, a room of another's colour, a wrong room.
        'src/map/**': CRITICAL,
        // The drawn map, and what moves on it: a robot at a wrong place, or a map drawn at every step.
        'src/ui/map-drawing.tsx': CRITICAL,
        'src/ui/map-moving.tsx': CRITICAL,
        'src/ui/furniture.tsx': CRITICAL,
        'src/ui/dirty-places.tsx': CRITICAL,
        'src/ui/map-legend.tsx': CRITICAL,
        // What turns the payloads into what the card shows.
        'src/format/**': CRITICAL,
        'src/card/config.ts': CRITICAL,
        // The element every card is, its entry in the card picker, and the head and the height they share.
        'src/card/frame.tsx': CRITICAL,
        'src/card/register.ts': CRITICAL,
        // The card of a wet-dry vacuum: what is not known, or not of now, is never told as so.
        'src/wet-dry/**': CRITICAL,
        'src/ui/header.tsx': CRITICAL,
        'src/ui/shell-frame.tsx': CRITICAL,
        'src/ui/battery.tsx': CRITICAL,
        // The tabs of a card.
        'src/ui/tab-bar.tsx': CRITICAL,
        'src/ui/fixed.ts': CRITICAL,
        // The pins of a map and the focus that stays with them.
        'src/ui/obstacles.tsx': CRITICAL,
        // The rooms Clean sends to the robot, and what clears them.
        'src/ui/room-choice.tsx': CRITICAL,
        // The menu of the map's layers: a tap that closes it chooses nothing.
        'src/ui/map-layers.tsx': CRITICAL,
        // The no-go zones and the walls: not known is never none, and a tap goes to the room.
        'src/ui/map-limits.tsx': CRITICAL,
        // Which map stands in the frame, the drawing or core's picture, and what the names keep clear of.
        'src/ui/drawn-map.tsx': CRITICAL,
        // When each room was cleaned, and the button that chooses rooms by it.
        'src/panels/now/when-cleaned.tsx': CRITICAL,
        // The zones Clean sends to the robot: drawn, resized, removed, checked as the integration does.
        'src/ui/zone-editor.tsx': CRITICAL,
        // The area added to a clean: when it is drawn, and when Clean this area may send it.
        'src/ui/added-area.tsx': CRITICAL,
        // A tap on an obstacle asks the robot for its photo; star and delete from a pin.
        'src/ui/pin-viewer.tsx': CRITICAL,
        // The one modal of the card: opening, closing, the clicks it ignores.
        'src/ui/dialog.tsx': CRITICAL,
        // The warnings and the notices of the controls, shown by Now and by the settings sheet.
        'src/ui/warnings.tsx': CRITICAL,
        // The one photo viewer: its guards, its focus, star and delete.
        'src/ui/media-viewer.tsx': CRITICAL,
        // The state around the pins and their view, shared by Now and History.
        'src/ui/use-obstacle-view.tsx': CRITICAL,
        // The figures of the cleans: what is a number, a minimum, or not known.
        'src/panels/history/statistics.tsx': CRITICAL,
        // The rooms: what is not known is never a room that was not cleaned.
        'src/panels/history/room-stats.tsx': CRITICAL,
        // An error or an obstacle that has no name is not none, and a date is never exact.
        'src/panels/history/recent-stats.tsx': CRITICAL,
        'src/panels/history/part-dates.tsx': CRITICAL,
        // The bars of one figure over time, a choice by tap and by key, and the weeks and months they show.
        'src/ui/bars.tsx': CRITICAL,
        'src/ui/period-chart.tsx': CRITICAL,
        // The rows of a list of History, its place, and the focus that returns to it.
        'src/ui/entry-row.tsx': CRITICAL,
        'src/ui/list-place.ts': CRITICAL,
        // The map of a past clean in History, and the ways it can be missing.
        'src/panels/history/past-map.tsx': CRITICAL,
        // Starring and deleting saved photos.
        'src/panels/photos/**': CRITICAL,
        // Zoom and pan of the map by pointer, wheel and touch.
        'src/ui/zoom*.ts': CRITICAL,
        // One glyph for each meaning, none of them an obstacle's.
        'src/ui/icons.ts': CRITICAL,
        // The blocks of sections, tiles, parts and cleans, shared by Now and History,
        // and the days of a list (DayGroups), shared by History and Photos.
        'src/ui/blocks.tsx': CRITICAL,
        // The three zones of every panel and what scrolls in them.
        'src/ui/panel-layout.tsx': CRITICAL,
        // The Clean section: the buttons that start, pause, resume and send the vacuum to the dock.
        'src/ui/controls.tsx': CRITICAL,
        // The settings of each room: what is shown as set, and when a tap may change it.
        'src/ui/room-settings.tsx': CRITICAL,
        // The suggestion for the rooms: its Save writes them, and nothing else of it does.
        'src/ui/room-advice.tsx': CRITICAL,
        // The deletion of the settings of all rooms, which cannot be undone: what wakes its button.
        'src/ui/room-reset.tsx': CRITICAL,
        // Where those two stand, and the way back from them.
        'src/ui/room-page.tsx': CRITICAL,
        // The indicator of a level, whose value only its name tells to assistive technology.
        'src/ui/level.tsx': CRITICAL,
        // The editor of the cleaning order, the one place that saves it.
        'src/ui/order-section.tsx': CRITICAL,
        // The one Save and Cancel of that editor and of the suggestion.
        'src/ui/save-row.tsx': CRITICAL,
        // The routines under Clean: each button starts a clean.
        'src/ui/routines.tsx': CRITICAL,
        // The line that stands in Stage where there is no map, shared by Now and History.
        'src/ui/no-map-line.tsx': CRITICAL,
        // The setting rows and the one choice of a setting, shared by the rows and the sheet.
        'src/ui/settings.tsx': CRITICAL,
        // The slider of a setting: what it sends, and when.
        'src/ui/step-slider.tsx': CRITICAL,
        // What a button was as it was pressed: a switch sends by it, a Stop is told from a start.
        'src/ui/press.ts': CRITICAL,
        // The groups of Settings: a tap has another one read.
        'src/ui/group-list.tsx': CRITICAL,
        // The rows of the Settings tab that send a setting, and the tab.
        'src/ui/setting-list.tsx': CRITICAL,
        'src/panels/settings/**': CRITICAL,
        // The way back of an opened clean on a phone, shared by History and Schedule, and what
        // the tab Schedule says of the cleans that start by themselves.
        'src/ui/back.tsx': CRITICAL,
        'src/panels/schedule/**': CRITICAL,
        // The question before what cannot be undone.
        'src/ui/question.tsx': CRITICAL,
        // The open row of the parts, shared with the card of a wet-dry vacuum.
        'src/ui/part-list.tsx': CRITICAL,
        // The chips of a setting, which send a change.
        'src/ui/choice.tsx': CRITICAL,
        // The settings sheet of a phone: its focus, its notices.
        'src/ui/settings-sheet.tsx': CRITICAL,
      },
    },
  },
}));
