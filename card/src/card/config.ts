// The configuration of the card and the form Home Assistant's editor shows.
import { findVacuum, type Hass } from '../data/hass';
import { listWetDry } from '../data/wet-dry';
import { createTranslator } from '../i18n';

export interface CardConfig {
  type: string;
  /** The vacuum entity of a robot; wins over `device`. */
  entity?: string;
  /** The id of the device in Home Assistant of any Roborock vacuum. */
  device?: string;
  /** False hides every control (a read-only dashboard); shown by default. */
  controls?: boolean;
  /** The stronger of the two sets of colours of the rooms; the calm one by default. */
  room_colors?: 'vivid';
}

/** Reads a configuration. Unknown keys are ignored, so later versions can add some. */
export function parseConfig(config: unknown): CardConfig {
  const { type, entity, device, controls, room_colors: roomColors } = (config ?? {}) as Partial<
    Record<keyof CardConfig, unknown>
  >;
  return {
    type: String(type),
    ...(typeof entity === 'string' && entity ? { entity } : {}),
    ...(typeof device === 'string' && device ? { device } : {}),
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
      // Any vacuum is chosen by its device. A card that names an entity shows it, to be kept or cleared.
      {
        name: 'device',
        selector: { device: { integration: 'roborock' } },
        visible: { field: 'entity', operator: 'not_exists' },
      },
      {
        name: 'entity',
        selector: { entity: { domain: 'vacuum', integration: 'roborock' } },
        visible: { field: 'entity', operator: 'exists' },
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
    computeHelper: (field: { name: string }) =>
      Object.hasOwn(LABELS, field.name) ? t()('editor.robots_only') : undefined,
  };
}

/** The configuration of a card added from the card picker: the first robot, else the first wet-dry vacuum. */
export async function stubConfig(hass: Hass): Promise<{ entity?: string; device?: string }> {
  const entity = findVacuum(hass);
  if (entity) {
    const device = hass.entities[entity]?.device_id;
    return device ? { device } : { entity };
  }
  const [device] = await listWetDry(hass);
  return device === undefined ? {} : { device };
}
