import { render } from 'preact';
import { vacuumView, type Hass } from '../data/hass';
import { createTranslator } from '../i18n';
import { STYLES } from '../styles/styles';
import { Notice } from '../ui/notice';
import { configForm, parseConfig, stubConfig, type CardConfig } from './config';
import { PANELS } from './panels';
import { Shell } from './shell';

export const CARD_TYPE = 'roborock-dashboard-card';
export const CARD_TITLE = 'Roborock Dashboard';

function Card({
  hass,
  config,
  stale,
}: {
  hass: Hass;
  config: CardConfig;
  stale: Hass['states'] | undefined;
}) {
  const t = createTranslator(hass.language);
  const { entity } = config;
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
            stale={stale}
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
  /**
   * The states held when the card was detached, or sent to it detached without
   * a connection; they may hold old picture tokens.
   */
  private stale: Hass['states'] | undefined;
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
    // Detached, nothing renders to keep the states of a lost connection.
    if (!this.isConnected && hass.connected === false) {
      this.stale = hass.states;
    }
    this._hass = hass;
    this.update();
  }

  get hass(): Hass | null {
    return this._hass;
  }

  getCardSize(): number {
    return 6;
  }

  connectedCallback(): void {
    this.update();
  }

  disconnectedCallback(): void {
    this.stale = this._hass?.states;
    // Unmounting ends the subscriptions.
    render(null, this.root);
  }

  private update(): void {
    // A detached card renders nothing, so it cannot subscribe and be forgotten.
    if (this.isConnected && this.config && this._hass) {
      render(<Card hass={this._hass} config={this.config} stale={this.stale} />, this.root);
    }
  }
}
