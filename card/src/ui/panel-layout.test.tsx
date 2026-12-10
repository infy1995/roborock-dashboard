import { render } from 'preact';
import { mount } from '../testing/fake-hass';
import type { Form } from './form';
import { PanelLayout } from './panel-layout';

/** What the card keeps of the vacuum, with which what was logged is kept. */
let memory: object;
beforeEach(() => {
  // The log line of each mount is the subject of a test of its own.
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  memory = {};
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

type Props = Parameters<typeof PanelLayout>[0];

function layout(props: Partial<Props> = {}) {
  return (
    <PanelLayout
      name="now"
      form="wide"
      full
      lista={<p class="in-lista">list</p>}
      scena={<p class="in-scena">scene</p>}
      szczegoly={<p class="in-szczegoly">details</p>}
      scroll={{ lista: 'List', szczegoly: 'Details' }}
      memory={memory}
      {...props}
    />
  );
}

describe('PanelLayout', () => {
  it('the zones are always the three wrappers in this order', async () => {
    const root = await mount(layout());
    const zones = root.querySelector('.zones')!;
    expect([...zones.children].map((zone) => zone.className.split(' ')[0])).toEqual([
      'zone-lista',
      'zone-scena',
      'zone-szczegoly',
    ]);
    expect(zones.querySelector('.zone-lista .in-lista')).not.toBeNull();
    expect(zones.querySelector('.zone-scena .in-scena')).not.toBeNull();
    expect(zones.querySelector('.zone-szczegoly .in-szczegoly')).not.toBeNull();
    // Without blocks too: the wrappers are what the stylesheet places.
    await mount(layout({ scena: undefined, szczegoly: undefined }), root);
    expect(root.querySelectorAll('.zones > div')).toHaveLength(3);
  });

  it('a zone that scrolls is named, an inner one leaves the name to its block and takes its own when cramped', async () => {
    const root = await mount(layout({ scroll: { lista: 'List', szczegoly: { inner: true, name: 'Details' } } }));
    const [lista, scena, szczegoly] = [...root.querySelector('.zones')!.children];
    expect(lista.getAttribute('data-scroll-name')).toBe('List');
    expect(lista.classList.contains('inner')).toBe(false);
    // Scena holds a map: no name.
    expect(scena.hasAttribute('data-scroll-name')).toBe(false);
    expect(szczegoly.getAttribute('data-scroll-name')).toBe('Details');
    expect(szczegoly.classList.contains('inner')).toBe(true);
    await mount(layout({ scroll: { lista: 'List', scena: 'Photos', szczegoly: 'Details' } }), root);
    expect([...root.querySelector('.zones')!.children].map((zone) => zone.getAttribute('data-scroll-name'))).toEqual([
      'List',
      'Photos',
      'Details',
    ]);
    expect(root.querySelector('.zone-szczegoly')!.classList.contains('inner')).toBe(false);
  });

  it('a zone without a name in scroll has none', async () => {
    const root = await mount(layout({ scroll: { lista: 'List' } }));
    expect(root.querySelector('.zone-szczegoly')!.hasAttribute('data-scroll-name')).toBe(false);
  });

  it("the panel's arrange runs on the zones after each render and resize", async () => {
    const observed = new Set<Element>();
    let report: (entries: { target: Element }[]) => void = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe(element: Element) {
          observed.add(element);
        }
        disconnect() {}
      },
    );
    let frame: (() => void) | null = null;
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
      frame = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const arrange = vi.fn();
    const root = await mount(layout({ arrange }));
    const zones = root.querySelector('.zones')!;
    expect(arrange).toHaveBeenLastCalledWith(zones);
    arrange.mockClear();
    await mount(layout({ arrange, lista: <p class="in-lista">longer</p> }), root);
    expect(arrange).toHaveBeenCalledWith(zones);
    // The zones and the blocks are watched, which the phone needs, where the
    // wrappers have no box; the stylesheet's `display: contents` is not there
    // in jsdom, so the wrappers stand for boxes too.
    expect(observed.has(zones)).toBe(true);
    expect(observed.has(root.querySelector('.in-lista')!)).toBe(true);
    expect(observed.has(root.querySelector('.in-szczegoly')!)).toBe(true);
    arrange.mockClear();
    report([{ target: root.querySelector('.in-scena')! }]);
    frame!();
    expect(arrange).toHaveBeenCalledWith(zones);
  });

  it('the zones a panel got are logged once per change', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const line = (zones: string) => ['roborock-dashboard-card: now zones: %s', zones];
    const root = await mount(layout());
    expect(debug.mock.calls).toEqual([line('three columns')]);
    await mount(layout(), root);
    expect(debug.mock.calls).toHaveLength(1);
    await mount(layout({ full: false }), root);
    await mount(layout({ full: false, form: 'medium' }), root);
    await mount(layout({ full: false, form: 'split' }), root);
    await mount(layout({ full: undefined, form: 'narrow' }), root);
    expect(debug.mock.calls).toEqual([
      line('three columns'),
      line('side column'),
      line('one column'),
    ]);
    // Not again when the tab is opened anew; another vacuum says it for itself.
    render(null, root);
    await mount(layout({ full: undefined, form: 'narrow' }), root);
    expect(debug.mock.calls).toHaveLength(3);
    memory = {};
    await mount(layout({ full: undefined, form: 'narrow' }), root);
    expect(debug.mock.calls).toHaveLength(4);
  });

  it('hands Szczegoly to the panel', async () => {
    const ref = { current: null as HTMLDivElement | null };
    const root = await mount(layout({ szczegolyRef: ref }));
    expect(ref.current).toBe(root.querySelector('.zone-szczegoly'));
  });

  it.each<[Form, boolean | undefined, string]>([
    ['narrow', false, 'one column'],
    ['split', false, 'one column'],
    ['medium', false, 'side column'],
    ['wide', false, 'side column'],
    ['wide', true, 'three columns'],
  ])('a %s card, full %s, is %s', async (form, full, zones) => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    await mount(layout({ form, full }));
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: now zones: %s', zones);
  });

  it('leaves nothing behind when it ends', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const root = await mount(layout());
    render(null, root);
    expect(root.querySelector('.zones')).toBeNull();
  });
});
