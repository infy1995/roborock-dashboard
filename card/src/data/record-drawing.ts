// The kept map of a past clean or patrol for the card to draw (`roborock_dashboard/record_drawing`):
// asked once for a record whose map is kept, out of what the integration has beside its picture.
// Without an answer to draw the picture stands, as for every record from before 0.22.0.
import { useEffect, useRef, useState } from 'preact/hooks';
import { modelOf, newModelMemory, type MapModel } from '../map/model';
import { CONNECTION_LOST, failed } from './client';
import type { Hass } from './hass';
import { canDraw, decodeDrawing } from './map-drawing';
import type { RecordDrawingAnswer } from './types';

export const RECORD_DRAWING = 'roborock_dashboard/record_drawing';

export type RecordDrawing =
  /** Asked: the frame is kept, with neither the drawing nor the picture. */
  | { status: 'waiting' }
  /** There is nothing to draw: the kept picture is shown. */
  | { status: 'none' }
  | { status: 'ready'; model: MapModel };

const WAITING: RecordDrawing = { status: 'waiting' };
const NONE: RecordDrawing = { status: 'none' };

/** The kept maps that were drawn, by vacuum and record, the one shown last at the end; in memory only (`CardMemory`). */
export type DrawnRecords = Map<string, RecordDrawing & { status: 'ready' }>;

/** How many of them are held: the maps of a home are not small. */
const HELD = 6;

/** Keeps a drawing as the one shown last. */
function keep(drawn: DrawnRecords, key: string, drawing: RecordDrawing & { status: 'ready' }): void {
  drawn.delete(key);
  drawn.set(key, drawing);
  for (const old of [...drawn.keys()].slice(0, -HELD)) {
    drawn.delete(old);
  }
}

/** What one opening of a record knows of its map. */
interface Asked {
  key: string;
  /** Its drawing, held here too: late answers of records left before may push it out of those shown last. */
  ready: (RecordDrawing & { status: 'ready' }) | null;
  /** The connection it was last asked over. */
  epoch: number | null;
  /** The picture stands. */
  none: boolean;
}

const say = (text: string, ...more: unknown[]) => console.debug(`roborock-dashboard-card: the drawing of a past map: ${text}`, ...more);

/** The model of an answer; null where there is none to draw, which is logged. */
async function modelIn(answer: RecordDrawingAnswer): Promise<MapModel | null> {
  if (answer?.code !== 'ok') {
    say('none (%s)', answer?.code === 'none' ? answer.reason : 'damaged');
    return null;
  }
  // Its rooms are there for their names: they have no version, and no command takes them.
  const drawing = await decodeDrawing({ ...answer, map: 0, map_rooms_version: answer.version });
  if (!drawing) {
    say('none (%s)', 'damaged');
    return null;
  }
  say('%s cells, %s points', drawing.kinds.length, (drawing.route?.length ?? 0) / 2);
  return modelOf(newModelMemory(), drawing);
}

/**
 * The kept map of a record as the card draws it. Asked once for each opening, record and
 * connection (`epoch`) while `wanted`, which says that its map is kept, and never again once it
 * came: a map of the past does not change. A drawing stays in `drawn` for the next opening;
 * that there is none does not, as the integration may have a map to draw by then. After a new connection
 * the picture stays until a drawing comes.
 */
export function useRecordDrawing(hass: Hass, entityId: string, recordId: number, wanted: boolean, epoch: number, drawn: DrawnRecords): RecordDrawing {
  const key = `${entityId} ${recordId}`;
  const memory = useRef<Asked>({ key, ready: null, epoch: null, none: false });
  if (memory.current.key !== key) {
    memory.current = { key, ready: null, epoch: null, none: false };
  }
  memory.current.ready ??= drawn.get(key) ?? null;
  const [, setKnown] = useState(0);
  const latest = useRef(hass);
  latest.current = hass;
  const asking = wanted && canDraw();
  useEffect(() => {
    const asked = memory.current;
    if (asked.ready) {
      keep(drawn, key, asked.ready);
    }
    if (!asking || asked.ready || asked.epoch === epoch) {
      return;
    }
    asked.epoch = epoch;
    say('asking for it');
    void latest.current
      .callWS<RecordDrawingAnswer>({ type: RECORD_DRAWING, entity_id: entityId, record_id: recordId })
      .then(modelIn, (error: unknown) => {
        // The next connection asks again.
        return failed(RECORD_DRAWING, error) === CONNECTION_LOST ? undefined : null;
      })
      .then((model) => {
        if (model) {
          asked.ready = { status: 'ready', model };
          keep(drawn, key, asked.ready);
        } else if (model === null) {
          asked.none = true;
        }
        setKnown((count) => count + 1);
      });
  }, [asking, key, epoch]);
  if (!asking) {
    return NONE;
  }
  return memory.current.ready ?? (memory.current.none ? NONE : WAITING);
}
