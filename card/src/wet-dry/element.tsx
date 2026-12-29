// The custom element of the card of a wet-dry vacuum.
import { CardElement, type Where } from '../card/frame';
import type { Hass } from '../data/hass';
import { noticeText } from '../format/wet-dry';
import { createTranslator } from '../i18n';
import { STYLES } from '../styles/styles';
import { WET_DRY_STYLES } from '../styles/wet-dry';
import { Notice } from '../ui/notice';
import { configForm, parseConfig, stubConfig, type WetDryConfig } from './config';
import { WetDryShell } from './panel';

export const WET_DRY_CARD_TYPE = 'roborock-dashboard-wet-dry-card';
export const WET_DRY_CARD_TITLE = 'Roborock Dashboard: wet-dry vacuum';

/** The card of a wet-dry vacuum, which only shows. */
export class RoborockWetDryCard extends CardElement<WetDryConfig> {
  static getConfigForm() {
    return configForm();
  }

  static getStubConfig(hass: Hass) {
    return stubConfig(hass);
  }

  getCardSize(): number {
    return 6;
  }

  protected parse(config: unknown): WetDryConfig {
    return parseConfig(config);
  }

  protected draw(hass: Hass, { device }: WetDryConfig, { panel }: Where) {
    const t = createTranslator(hass.language);
    return (
      <>
        <style>{STYLES + WET_DRY_STYLES}</style>
        <ha-card>
          {device ? (
            <WetDryShell hass={hass} device={device} panel={panel} t={t} />
          ) : (
            <Notice>{noticeText('no_device', t)}</Notice>
          )}
        </ha-card>
      </>
    );
  }
}
