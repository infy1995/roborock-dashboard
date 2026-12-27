import { render } from 'preact';
import { vacuumView, type Hass, type HassConnection } from '../data/hass';
import { createTranslator } from '../i18n';
import { STYLES } from '../styles/styles';
import { Notice } from '../ui/notice';
import { configForm, parseConfig, stubConfig, type CardConfig } from './config';
import { PANELS } from './panels';
import { newCardMemory, Shell, type CardMemory } from './shell';

export const CARD_TYPE = 'roborock-dashboard-card';
export const CARD_TITLE = 'Roborock Dashboard';

/**
 * Home Assistant rotates the token of a picture every 5 minutes and still
 * accepts the one before, so a `hass` this old can still be asked with. It is
 * pushed to the shown view only, and not at all while nothing changes.
 */
const TOKEN_SAFE_MS = 4 * 60_000;

/** How often a connection was lost. */
interface Losses {
  lost: number;
}

const connections = new WeakMap<HassConnection, Losses>();

/**
 * The count of one connection, with one listener for all cards: a listener of
 * each card would keep a card that is never attached again alive.
 */
function lossesOf(connection: HassConnection): Losses {
  let losses = connections.get(connection);
  if (!losses) {
    const created = { lost: 0 };
    connection.addEventListener('disconnected', () => {
      created.lost += 1;
    });
    connections.set(connection, created);
    losses = created;
  }
  return losses;
}

function Card({
  hass,
  config,
  memory,
  held,
  panel,
  preview,
}: {
  hass: Hass;
  config: CardConfig;
  memory: CardMemory;
  held: boolean;
  panel: boolean;
  preview: boolean;
}) {
  const t = createTranslator(hass.language);
  const { entity, controls } = config;
  const vacuum = entity ? vacuumView(hass, entity) : null;
  return (
    <>
      <style>{STYLES}</style>
      <ha-card>
        {!entity ? (
          <Notice>{t('notice.choose_vacuum')}</Notice>
        ) : !vacuum ? (
          <Notice alert>{t('notice.entity_missing', { entity })}</Notice>
        ) : (
          // Keyed: another vacuum starts afresh.
          <Shell
            key={entity}
            hass={hass}
            entityId={entity}
            {...vacuum}
            panels={PANELS}
            t={t}
            memory={memory}
            held={held}
            controls={controls !== false}
            panel={panel}
            preview={preview}
          />
        )}
      </ha-card>
    </>
  );
}

/** Custom element wrapper that Home Assistant's dashboard instantiates. */
export class RoborockDashboardCard extends HTMLElement {
  private config: CardConfig | null = null;
  private _hass: Hass | null = null;
  /** What Home Assistant's `hui-card` tells of where the card is. */
  private _layout: string | undefined;
  private _preview: boolean | undefined;
  /** What the card keeps of its map, also while it is detached. */
  private readonly memory = newCardMemory();
  /** The `hass` the card was detached with, since when, and the losses then. */
  private away: { hass: Hass; since: number; losses: Losses; lost: number } | null = null;
  /** A `hass` kept for so long that no picture is asked for with it. */
  private outdated: Hass | null = null;
  private readonly root = this.attachShadow({ mode: 'open' });

  static getConfigForm() {
    return configForm();
  }

  static getStubConfig(hass: Hass) {
    return stubConfig(hass);
  }

  setConfig(config: unknown): void {
    this.config = parseConfig(config);
    this.update();
  }

  set hass(hass: Hass) {
    this._hass = hass;
    this.update();
  }

  get hass(): Hass | null {
    return this._hass;
  }

  /** `panel` in a panel view. */
  set layout(value: string | undefined) {
    this._layout = value;
    this.update();
  }

  /** True while the card is shown in the card editor or picker. */
  set preview(value: boolean | undefined) {
    this._preview = value;
    this.update();
  }

  getCardSize(): number {
    return 6;
  }

  connectedCallback(): void {
    const { away } = this;
    if (away) {
      // Lost while away: the states may be those of before.
      if (away.losses.lost !== away.lost) {
        this.memory.stale = this._hass!.states;
      }
      this.outdated = Date.now() - away.since > TOKEN_SAFE_MS ? away.hass : null;
    }
    this.update();
  }

  disconnectedCallback(): void {
    const hass = this._hass;
    if (hass) {
      const losses = lossesOf(hass.connection);
      // Left twice with the same `hass`: it is as old as the first time.
      const since = this.away?.hass === hass ? this.away.since : Date.now();
      this.away = { hass, since, losses, lost: losses.lost };
    }
    // Unmounting ends the subscriptions.
    render(null, this.root);
  }

  private update(): void {
    // The stylesheet picks its colours of text and icons by this (see `STYLES`).
    this.toggleAttribute('dark', this._hass?.themes?.darkMode === true);
    // And the colours of the rooms of the drawn map by this.
    this.toggleAttribute('vivid', this.config?.room_colors === 'vivid');
    // A detached card renders nothing, so it cannot subscribe and be forgotten.
    if (this.isConnected && this.config && this._hass) {
      // From the first time on, so that no loss is missed.
      lossesOf(this._hass.connection);
      render(
        <Card
          hass={this._hass}
          config={this.config}
          memory={this.memory}
          held={this._hass === this.outdated}
          panel={this._layout === 'panel' && !this._preview}
          preview={!!this._preview}
        />,
        this.root,
      );
    }
  }
}
