import commands from '../../../tests/fixtures/websocket/commands.json';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import { RECORD_DRAWING, useRecordDrawing, type DrawnRecords, type RecordDrawing } from './record-drawing';

const { examples, reasons } = commands.answers.record_drawing;
const ID = commands.requests.record_drawing.record_id;

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));

/** The hook in a page, with the answers to give by hand. */
function hook() {
  const { calls, callWS } = pendingWS();
  const seen: RecordDrawing[] = [];
  const drawn: DrawnRecords = new Map();
  let root: HTMLElement | undefined;
  function Probe({ record, wanted, epoch, entity }: { record: number; wanted: boolean; epoch: number; entity: string }) {
    seen.push(useRecordDrawing(fakeHass({ callWS }), entity, record, wanted, epoch, drawn));
    return null;
  }
  return {
    calls,
    show: async (record = ID, wanted = true, epoch = 1, entity = VACUUM) => {
      root = await mount(<Probe record={record} wanted={wanted} epoch={epoch} entity={entity} />, root);
    },
    now: () => seen.at(-1)!,
    /** Gives an answer and waits until it is unpacked and drawn, or refused. */
    answer: async (index: number, data: unknown) => {
      const before = seen.length;
      await settle(() => calls[index].resolve(data));
      await vi.waitFor(async () => {
        await settle();
        expect(seen.length).toBeGreaterThan(before);
      });
    },
  };
}


describe('the drawing of a past map', () => {
  it('is asked once, only for a map that is kept, and drawn with the names of its rooms', async () => {
    const { calls, show, now, answer } = hook();
    await show(ID, false);
    expect(now()).toEqual({ status: 'none' });
    expect(calls).toEqual([]);
    await show();
    expect(now()).toEqual({ status: 'waiting' });
    expect(calls.map(({ message }) => message)).toEqual([commands.requests.record_drawing]);
    expect(RECORD_DRAWING).toBe(commands.requests.record_drawing.type);
    await answer(0, examples.zones);
    const drawing = now();
    expect(drawing.status).toBe('ready');
    const { model } = drawing as Extract<RecordDrawing, { status: 'ready' }>;
    expect(model.drawing.grid!.payload.labels).toEqual(examples.zones.labels);
    expect(model.drawing.payload.task_zones).toHaveLength(3);
    expect(lines()).toContain('roborock-dashboard-card: the drawing of a past map: %s cells, %s points 60 8');
    expect(lines().join('\n')).not.toContain(String(ID));
  });

  it('is kept by record: one shown again, or on a new connection, is not asked again', async () => {
    const { calls, show, now, answer } = hook();
    await show();
    await answer(0, examples.patrol);
    const first = now();
    await show(ID + 1);
    expect(now()).toEqual({ status: 'waiting' });
    await show();
    await show(ID, true, 2);
    expect(now()).toBe(first);
    expect(calls).toHaveLength(2);
  });

  it('holds the last six records, by when they were last shown', async () => {
    const { calls, show, now, answer } = hook();
    for (let record = 0; record < 7; record += 1) {
      if (record === 6) {
        await show(ID);
      }
      await show(ID + record);
      await answer(record, examples.patrol);
    }
    await show(ID);
    expect(now().status).toBe('ready');
    expect(calls).toHaveLength(7);
    await show(ID + 1);
    expect(now().status).toBe('waiting');
    expect(calls).toHaveLength(8);
  });

  it('is of its own vacuum, also where another one has a record of the same id', async () => {
    const { calls, show, now, answer } = hook();
    await show();
    await answer(0, examples.patrol);
    await show(ID, true, 1, 'vacuum.other');
    expect(now().status).toBe('waiting');
    expect(calls[1].message).toMatchObject({ entity_id: 'vacuum.other', record_id: ID });
  });

  it('stays while its record is shown, however many late answers of others come', async () => {
    const { calls, show, now, answer } = hook();
    await show();
    await answer(0, examples.patrol);
    const first = now();
    for (let record = 1; record <= 6; record += 1) {
      await show(ID + record);
    }
    await show();
    for (let record = 1; record <= 6; record += 1) {
      await answer(record, examples.zones);
    }
    expect(now()).toBe(first);
    expect(calls).toHaveLength(7);
  });

  it('stays also when its own answer came before the late ones', async () => {
    const { show, now, answer } = hook();
    for (let record = 1; record <= 6; record += 1) {
      await show(ID + record);
    }
    await show();
    await answer(6, examples.patrol);
    const own = now();
    expect(own.status).toBe('ready');
    for (let record = 0; record < 6; record += 1) {
      await answer(record, examples.zones);
    }
    expect(now()).toBe(own);
  });

  it.each<[string, unknown]>([
    ...reasons.map((reason) => [reason, examples[reason as 'no_data']] as [string, unknown]),
    ['damaged', { ...examples.patrol, cells: 'eA==' }],
    ['damaged', null],
  ])('is none where there is nothing to draw (%s): the picture stands', async (reason, told) => {
    const { calls, show, now, answer } = hook();
    await show();
    await answer(0, told);
    expect(now()).toEqual({ status: 'none' });
    expect(lines()).toContain(`roborock-dashboard-card: the drawing of a past map: none (%s) ${reason}`);
    await show(ID, false);
    await show();
    expect(calls).toHaveLength(1);
  });

  it.each(['unknown_command', ...commands.errors.record_drawing])('is none after a refusal (%s), until a new connection', async (code) => {
    const { calls, show, now, answer } = hook();
    await show();
    await settle(() => calls[0].reject({ code }));
    expect(now()).toEqual({ status: 'none' });
    await show(ID, true, 2);
    // The picture stays until a drawing comes.
    expect(now()).toEqual({ status: 'none' });
    await answer(1, examples.patrol);
    expect(now().status).toBe('ready');
  });

  it('keeps the frame when the connection is lost, and asks over the next one', async () => {
    const { calls, show, now } = hook();
    await show();
    await settle(() => calls[0].reject({ code: 'connection_lost' }));
    expect(now()).toEqual({ status: 'waiting' });
    await show(ID, true, 2);
    expect(calls).toHaveLength(2);
  });

  it('asks for nothing in a browser that cannot unpack it', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    const { calls, show, now } = hook();
    await show();
    expect(now()).toEqual({ status: 'none' });
    expect(calls).toEqual([]);
  });
});
