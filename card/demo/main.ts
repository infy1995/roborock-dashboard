// The demo page: the real card elements with a fake `hass`, and a few switches. The state
// chooses the card: that of the robot or that of a wet-dry vacuum.
// Not part of the card bundle; see CONTRIBUTING.md.
import '../src/main';
import { CARD_TYPE, type RoborockDashboardCard } from '../src/card/element';
import { WET_DRY_CARD_TYPE, type RoborockWetDryCard } from '../src/wet-dry/element';
import { createFakeHass, SCENARIOS, type Scenario } from './fake-hass';
import { createFakeWetDry, isWetDry, WET_DRY_DEVICE, WET_DRY_SCENARIOS } from './wet-dry';

// The theme variables the card and the stand-in below use, with the values of
// Home Assistant's default theme.
const THEMES: Record<string, Record<string, string>> = {
  light: {
    '--primary-color': '#009ac7',
    '--primary-text-color': '#141414',
    '--secondary-text-color': '#5e5e5e',
    '--divider-color': '#0000001f',
    '--card-background-color': '#ffffff',
    '--primary-background-color': '#fafafa',
    '--secondary-background-color': '#e5e5e5',
    '--text-primary-color': '#ffffff',
    '--warning-color': '#ffa600',
    '--error-color': '#db4437',
  },
  dark: {
    '--primary-color': '#009ac7',
    '--primary-text-color': '#e1e1e1',
    '--secondary-text-color': '#9b9b9b',
    '--divider-color': '#e1e1e11f',
    '--card-background-color': '#1c1c1c',
    '--primary-background-color': '#111111',
    '--secondary-background-color': '#282828',
    '--text-primary-color': '#ffffff',
    '--warning-color': '#ffa600',
    '--error-color': '#db4437',
  },
};

/** `ha-card` exists only in Home Assistant: its box, roughly. */
class HaCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML = `<style>
      :host {
        display: block;
        background: var(--card-background-color);
        border: var(--ha-card-border-width, 1px) solid var(--divider-color);
        border-radius: 12px;
      }
    </style><slot></slot>`;
  }
}
customElements.define('ha-card', HaCard);

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = element('stage');
const log = element('log');
const lose = element<HTMLButtonElement>('lose');
const next = element<HTMLButtonElement>('next');
const switches = {
  state: element<HTMLSelectElement>('state'),
  lang: element<HTMLSelectElement>('lang'),
  theme: element<HTMLSelectElement>('theme'),
  width: element<HTMLSelectElement>('width'),
  view: element<HTMLSelectElement>('view'),
  colors: element<HTMLSelectElement>('colors'),
};

for (const [value, label] of Object.entries({ ...SCENARIOS, ...WET_DRY_SCENARIOS })) {
  switches.state.add(new Option(label, value));
}
// The address holds the switches, so that a view can be linked and reloaded.
const params = new URLSearchParams(location.search);
for (const [name, select] of Object.entries(switches)) {
  const value = params.get(name);
  if ([...select.options].some((option) => option.value === value)) {
    select.value = value!;
  }
}

type Fake = ReturnType<typeof createFakeHass> | ReturnType<typeof createFakeWetDry>;
let fake: Fake;
let card: RoborockDashboardCard | RoborockWetDryCard;

function applyLook(): void {
  for (const [name, value] of Object.entries(THEMES[switches.theme.value])) {
    document.documentElement.style.setProperty(name, value);
  }
  document.documentElement.style.colorScheme = switches.theme.value;
  document.documentElement.lang = switches.lang.value;
  stage.style.width = switches.width.value;
  document.body.classList.toggle('panel', switches.view.value === 'panel');
  const query = Object.entries(switches).map(([name, select]) => [name, select.value]);
  history.replaceState(null, '', `?${new URLSearchParams(query)}`);
}

/** Whether the fake connection is lost, until its recovery: kept through a refresh. */
let lost = false;

/** What Home Assistant tells a card of the view it is in. */
const layout = () => (switches.view.value === 'panel' ? 'panel' : undefined);

/** The `hass` of a connection, with the theme as Home Assistant tells it. */
const hassOf = (connection: Fake) => ({
  ...connection.hass(switches.lang.value),
  themes: { darkMode: switches.theme.value === 'dark' },
  ...(lost ? { connected: false } : {}),
});

/** The card's configuration, by the switches. */
const configOf = () =>
  'entityId' in fake
    ? { type: `custom:${CARD_TYPE}`, entity: fake.entityId, room_colors: switches.colors.value }
    : { type: `custom:${WET_DRY_CARD_TYPE}`, device: WET_DRY_DEVICE };

/** A new card and a new connection: each state starts afresh. */
function start(): void {
  const state = switches.state.value;
  const report = (text: string) => {
    // A card that was replaced has nothing more to say.
    if (created === fake) {
      log.textContent = text;
    }
  };
  const created: Fake = isWetDry(state) ? createFakeWetDry(state, report) : createFakeHass(
    state as Scenario,
    report,
    () => {
      if (created === fake) {
        card.hass = hassOf(created);
      }
    },
  );
  fake = created;
  lost = false;
  log.textContent = '';
  lose.disabled = false;
  next.disabled = false;
  card = document.createElement('entityId' in fake ? CARD_TYPE : WET_DRY_CARD_TYPE) as typeof card;
  card.setConfig(configOf());
  card.layout = layout();
  card.hass = hassOf(fake);
  stage.replaceChildren(card);
}

switches.state.addEventListener('change', () => {
  applyLook();
  start();
});
switches.lang.addEventListener('change', () => {
  applyLook();
  card.hass = hassOf(fake);
});
switches.theme.addEventListener('change', () => {
  applyLook();
  card.hass = hassOf(fake);
});
switches.width.addEventListener('change', applyLook);
switches.view.addEventListener('change', () => {
  applyLook();
  card.layout = layout();
});
switches.colors.addEventListener('change', () => {
  applyLook();
  card.setConfig(configOf());
});
next.addEventListener('click', () => {
  fake.next();
  card.hass = hassOf(fake);
});
lose.addEventListener('click', () => {
  const current = fake;
  lose.disabled = true;
  next.disabled = true;
  lost = true;
  current.loseConnection(() => {
    if (current === fake) {
      lost = false;
      lose.disabled = false;
      next.disabled = false;
      // As Home Assistant does after `ready`: new states, which the map waits for.
      card.hass = hassOf(current);
    }
  });
  // As Home Assistant does while it has no connection.
  card.hass = hassOf(current);
});

applyLook();
start();

// For the browser tests, which wait until all answers came (`ready` of e2e/card.ts).
Object.assign(window, { answersComing: () => fake.coming() });
