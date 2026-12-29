// The configuration of the card of a wet-dry vacuum and the form Home Assistant's editor shows.
import type { Hass } from '../data/hass';
import { listWetDry } from '../data/wet-dry';
import { createTranslator } from '../i18n';

export interface WetDryConfig {
  type: string;
  /** The id of the vacuum's device in Home Assistant. */
  device?: string;
}

/** Reads a configuration. Unknown keys are ignored, so later versions can add some. */
export function parseConfig(config: unknown): WetDryConfig {
  const { type, device } = (config ?? {}) as Partial<Record<keyof WetDryConfig, unknown>>;
  return { type: String(type), ...(typeof device === 'string' ? { device } : {}) };
}

/** The devices of core's integration; which of them are wet-dry vacuums the card says. */
export function configForm() {
  return {
    schema: [{ name: 'device', required: true, selector: { device: { integration: 'roborock' } } }],
    // Home Assistant sets the language of the page to the user's.
    computeLabel: () => createTranslator(document.documentElement.lang)('wet_dry.device'),
  };
}

/** The configuration of a card added from the card picker: the first wet-dry vacuum there is. */
export async function stubConfig(hass: Hass): Promise<{ device?: string }> {
  const [device] = await listWetDry(hass);
  return device === undefined ? {} : { device };
}
