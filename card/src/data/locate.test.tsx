import { render } from 'preact';
import { act } from 'preact/test-utils';
import { fakeHass, mount, settle, VACUUM } from '../testing/fake-hass';
import type { Hass } from './hass';
import { useLocate, type Locate } from './locate';

let latest: Locate;

function Probe({ hass, entityId = VACUUM }: { hass: Hass; entityId?: string }) {
  latest = useLocate(hass, entityId);
  return null;
}

describe('useLocate', () => {
  let calls: { resolve(): void; reject(): void }[];
  let callService: ReturnType<typeof vi.fn>;
  let hass: Hass;
  let debug: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    calls = [];
    callService = vi.fn(
      () => new Promise<void>((resolve, reject) => calls.push({ resolve, reject: () => reject(new Error('no')) })),
    );
    hass = fakeHass({ callService: callService as unknown as Hass['callService'] });
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const press = () => act(() => latest.press());
  const answer = (index = 0) => settle(() => calls[index].resolve());
  const fail = (index = 0) => settle(() => calls[index].reject());

  it('sends nothing on mount, then core’s locate once, also for two taps before and after a render', async () => {
    await mount(<Probe hass={hass} />);
    expect(callService).not.toHaveBeenCalled();
    await act(() => {
      latest.press();
      latest.press();
    });
    await press();
    expect(callService.mock.calls).toEqual([['vacuum', 'locate', {}, { entity_id: VACUUM }, false]]);
    expect(latest.pending).toBe(true);
    await answer();
    expect([latest.pending, latest.failed]).toEqual([false, false]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: find: calling vacuum.locate');
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: find: answered');
    await press();
    expect(calls).toHaveLength(2);
  });

  it('says a rejection until the next tap, and logs no id', async () => {
    await mount(<Probe hass={hass} />);
    await press();
    await fail();
    expect([latest.pending, latest.failed]).toEqual([false, true]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: find: not confirmed');
    expect(JSON.stringify(debug.mock.calls)).not.toContain(VACUUM);
    await press();
    expect([latest.pending, latest.failed]).toEqual([true, false]);
  });

  it('says a rejection until it is cleared, and a clear does not end the wait', async () => {
    await mount(<Probe hass={hass} />);
    await press();
    await act(() => latest.clear());
    expect(latest.pending).toBe(true);
    await fail();
    expect(latest.failed).toBe(true);
    await act(() => latest.clear());
    expect(latest.failed).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('starts anew for another vacuum, which the answer for the first does not touch', async () => {
    const target = await mount(<Probe hass={hass} />);
    await press();
    await act(() => render(<Probe hass={hass} entityId="vacuum.other" />, target));
    expect([latest.pending, latest.failed]).toEqual([false, false]);
    await press();
    expect(calls).toHaveLength(2);
    await fail(0);
    expect([latest.pending, latest.failed]).toEqual([true, false]);
  });

  it('is not left waiting by a call that settled while another vacuum was shown', async () => {
    const target = await mount(<Probe hass={hass} />);
    await press();
    await act(() => render(<Probe hass={hass} entityId="vacuum.other" />, target));
    await answer();
    await act(() => render(<Probe hass={hass} />, target));
    expect([latest.pending, latest.failed]).toEqual([false, false]);
    await press();
    expect(calls).toHaveLength(2);
  });

  it('does not show the notice of one vacuum on another', async () => {
    const target = await mount(<Probe hass={hass} />);
    await press();
    await fail();
    await act(() => render(<Probe hass={hass} entityId="vacuum.other" />, target));
    expect(latest.failed).toBe(false);
  });
});
