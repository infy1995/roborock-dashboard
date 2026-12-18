// The configuration of the card and the form Home Assistant's editor shows.
import { findVacuum, type Hass } from '../data/hass';
import { createTranslator } from '../i18n';

export interface CardConfig {
  type: string;
  entity?: string;
  /** False hides every control (a read-only dashboard); shown by default. */
  controls?: boolean;
}

/** Reads a configuration. Unknown keys are ignored, so later versions can add some. */
export function parseConfig(config: unknown): CardConfig {
  const { type, entity, controls } = (config ?? {}) as Partial<Record<keyof CardConfig, unknown>>;
  return {
    type: String(type),
    ...(typeof entity === 'string' && entity ? { entity } : {}),
    ...(controls === false ? { controls } : {}),
  };
}

export function configForm() {
  return {
    schema: [
      {
        name: 'entity',
        required: true,
        selector: { entity: { domain: 'vacuum', integration: 'roborock' } },
      },
      { name: 'controls', selector: { boolean: {} } },
    ],
    // Home Assistant sets the language of the page to the user's.
    computeLabel: (field?: { name: string }) =>
      createTranslator(document.documentElement.lang)(field?.name === 'controls' ? 'editor.controls' : 'editor.vacuum'),
  };
}

/** The configuration of a card added from the card picker. */
export function stubConfig(hass: Hass): { entity?: string } {
  const entity = findVacuum(hass);
  return entity ? { entity } : {};
}
