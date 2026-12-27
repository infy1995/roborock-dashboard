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

/** How many records are held: the maps of one home are not small. */
const HELD = 6;

/** What is known of the map of one record. */
interface Known {
  /** The connection it was last asked over. */
  epoch: number | null;
  drawing: RecordDrawing;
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
 * The kept map of a record as the card draws it. Asked once for each record, vacuum and
 * connection (`epoch`) while `wanted`, which says that its map is kept, and never again once it
 * came: a map of the past does not change. After a new connection the picture stays until a
 * drawing comes. The last `HELD` records are kept for as long as the caller lives.
 */
export function useRecordDrawing(hass: Hass, entityId: string, recordId: number, wanted: boolean, epoch: number): RecordDrawing {
  const memory = useRef(new Map<string, Known>());
  const [, setKnown] = useState(0);
  const latest = useRef(hass);
  latest.current = hass;
  const key = `${entityId} ${recordId}`;
  const asking = wanted && canDraw();
  useEffect(() => {
    const known = memory.current.get(key) ?? { epoch: null, drawing: WAITING };
    // The one shown last stays the longest.
    memory.current.delete(key);
    memory.current.set(key, known);
    for (const old of [...memory.current.keys()].slice(0, -HELD)) {
      memory.current.delete(old);
    }
    if (!asking || known.drawing.status === 'ready' || known.epoch === epoch) {
      return;
    }
    known.epoch = epoch;
    say('asking for it');
    void latest.current
      .callWS<RecordDrawingAnswer>({ type: RECORD_DRAWING, entity_id: entityId, record_id: recordId })
      .then(modelIn, (error: unknown) => {
        // The next connection asks again.
        return failed(RECORD_DRAWING, error) === CONNECTION_LOST ? undefined : null;
      })
      .then((model) => {
        if (model) {
          known.drawing = { status: 'ready', model };
        } else if (model === null && known.drawing.status === 'waiting') {
          known.drawing = NONE;
        }
        setKnown((count) => count + 1);
      });
  }, [asking, key, epoch]);
  return asking ? (memory.current.get(key)?.drawing ?? WAITING) : NONE;
}
