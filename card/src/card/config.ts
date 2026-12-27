// The configuration of the card and the form Home Assistant's editor shows.
import { findVacuum, type Hass } from '../data/hass';
import { createTranslator } from '../i18n';

export interface CardConfig {
  type: string;
  entity?: string;
  /** False hides every control (a read-only dashboard); shown by default. */
  controls?: boolean;
  /** The stronger of the two sets of colours of the rooms; the calm one by default. */
  room_colors?: 'vivid';
}

/** Reads a configuration. Unknown keys are ignored, so later versions can add some. */
export function parseConfig(config: unknown): CardConfig {
  const { type, entity, controls, room_colors: roomColors } = (config ?? {}) as Partial<Record<keyof CardConfig, unknown>>;
  return {
    type: String(type),
    ...(typeof entity === 'string' && entity ? { entity } : {}),
    ...(controls === false ? { controls } : {}),
    ...(roomColors === 'vivid' ? { room_colors: roomColors } : {}),
  };
}

/** The labels of the form, by the name of their field; that of the vacuum for all others. */
const LABELS = { controls: 'editor.controls', room_colors: 'editor.room_colors' } as const;

export function configForm() {
  // Home Assistant sets the language of the page to the user's.
  const t = () => createTranslator(document.documentElement.lang);
  return {
    schema: [
      {
        name: 'entity',
        required: true,
        selector: { entity: { domain: 'vacuum', integration: 'roborock' } },
      },
      { name: 'controls', selector: { boolean: {} } },
      {
        name: 'room_colors',
        selector: {
          select: {
            mode: 'dropdown',
            options: [
              { value: 'calm', label: t()('editor.room_colors.calm') },
              { value: 'vivid', label: t()('editor.room_colors.vivid') },
            ],
          },
        },
      },
    ],
    computeLabel: (field?: { name: string }) => t()(LABELS[field?.name as keyof typeof LABELS] ?? 'editor.vacuum'),
  };
}

/** The configuration of a card added from the card picker. */
export function stubConfig(hass: Hass): { entity?: string } {
  const entity = findVacuum(hass);
  return entity ? { entity } : {};
}
