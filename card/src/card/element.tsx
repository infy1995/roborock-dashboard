import { useMemo, useRef } from 'preact/hooks';
import { vacuumOfDevice, vacuumView, type Hass, type HassConnection } from '../data/hass';
import { createTranslator } from '../i18n';
import { STYLES } from '../styles/styles';
import { WET_DRY_STYLES } from '../styles/wet-dry';
import { Notice } from '../ui/notice';
import { sayOnChange } from '../ui/said';
import { WetDryShell } from '../wet-dry/panel';
import { configForm, parseConfig, stubConfig, type CardConfig } from './config';
import { CardElement, type Where } from './frame';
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
  const { device, controls } = config;
  // The entity of the configuration wins over its device.
  const chosen = config.entity ? undefined : device;
  const found = useMemo(
    () => (chosen ? vacuumOfDevice(hass.entities, chosen) : undefined),
    [hass.entities, chosen],
  );
  const entity = config.entity ?? found;
  // A device without a vacuum entity of core is taken for a wet-dry vacuum: nothing is asked to decide it.
  const wetDry = entity ? undefined : device;
  const said = useRef({}).current;
  sayOnChange(
    said,
    'roborock-dashboard-card: the chosen device is shown as: %s',
    chosen ? (found ? 'a robot' : 'a wet-dry vacuum') : null,
  );
  const vacuum = entity ? vacuumView(hass, entity) : null;
  return (
    <>
      <style>{wetDry ? STYLES + WET_DRY_STYLES : STYLES}</style>
      <ha-card>
        {wetDry ? (
          <WetDryShell key={wetDry} hass={hass} device={wetDry} panel={panel} controls={controls !== false} t={t} />
        ) : !entity ? (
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

/** The card of a vacuum: of a robot, or of a wet-dry vacuum. */
export class RoborockDashboardCard extends CardElement<CardConfig> {
  /** What the card keeps of its map, also while it is detached. */
  private readonly memory = newCardMemory();
  /** The `hass` the card was detached with, since when, and the losses then. */
  private away: { hass: Hass; since: number; losses: Losses; lost: number } | null = null;
  /** A `hass` kept for so long that no picture is asked for with it. */
  private outdated: Hass | null = null;

  static getConfigForm() {
    return configForm();
  }

  static getStubConfig(hass: Hass) {
    return stubConfig(hass);
  }

  getCardSize(): number {
    return 6;
  }

  protected parse(config: unknown): CardConfig {
    return parseConfig(config);
  }

  protected override attached(): void {
    const { away } = this;
    if (away) {
      // Lost while away: the states may be those of before.
      if (away.losses.lost !== away.lost) {
        this.memory.stale = this.hass!.states;
      }
      this.outdated = Date.now() - away.since > TOKEN_SAFE_MS ? away.hass : null;
    }
  }

  protected override detached(): void {
    const { hass } = this;
    if (hass) {
      const losses = lossesOf(hass.connection);
      // Left twice with the same `hass`: it is as old as the first time.
      const since = this.away?.hass === hass ? this.away.since : Date.now();
      this.away = { hass, since, losses, lost: losses.lost };
    }
  }

  protected draw(hass: Hass, config: CardConfig, { panel, preview }: Where) {
    // The stylesheet picks the colours of the rooms of the drawn map by this.
    this.toggleAttribute('vivid', config.room_colors === 'vivid');
    // From the first time on, so that no loss is missed.
    lossesOf(hass.connection);
    return (
      <Card
        hass={hass}
        config={config}
        memory={this.memory}
        held={hass === this.outdated}
        panel={panel}
        preview={preview}
      />
    );
  }
}
