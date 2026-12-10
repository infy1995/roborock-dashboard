import { render } from 'preact';
import { mount } from '../testing/fake-hass';
import type { Form } from './form';
import { fitMap, PanelLayout, Zone, type ZoneScroll } from './panel-layout';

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
  // Either the blocks of Scena and Szczegoly or a pair: the type holds one of them.
  const all = {
    name: 'now',
    form: 'wide',
    full: true,
    lista: <p class="in-lista">list</p>,
    scena: <p class="in-scena">scene</p>,
    szczegoly: <p class="in-szczegoly">details</p>,
    scroll: { lista: 'List', szczegoly: 'Details' },
    memory,
    ...props,
  } as Props;
  return <PanelLayout {...all} />;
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

  it('a pair renders Scena and Szczegoly in their place with the names of the scroll', async () => {
    const pair = vi.fn((scroll: ZoneScroll) => (
      <>
        <Zone which="scena" scroll={scroll.scena}>
          <p class="in-scena">map</p>
        </Zone>
        <Zone which="szczegoly" scroll={scroll.szczegoly}>
          <p class="in-szczegoly">clean</p>
        </Zone>
      </>
    ));
    const scroll = { lista: 'List', szczegoly: 'Clean' };
    const root = await mount(layout({ scena: undefined, szczegoly: undefined, pair, scroll }));
    expect(pair).toHaveBeenCalledWith(scroll);
    const zones = [...root.querySelector('.zones')!.children];
    expect(zones.map((zone) => [zone.className, zone.getAttribute('data-scroll-name'), zone.textContent])).toEqual([
      ['zone-lista', 'List', 'list'],
      ['zone-scena', null, 'map'],
      ['zone-szczegoly', 'Clean', 'clean'],
    ]);
    // Lista stays the same element when the panel draws Scena and Szczegoly itself, or not.
    const lista = zones[0];
    await mount(layout({ scroll }), root);
    expect(root.querySelector('.zone-lista')).toBe(lista);
    await mount(layout({ scena: undefined, szczegoly: undefined, pair, scroll }), root);
    expect(root.querySelector('.zone-lista')).toBe(lista);
  });

  it('the zones carry the name of the panel', async () => {
    const root = await mount(layout({ name: 'history' }));
    expect(root.querySelector('.zones')!.className).toBe('zones zones-history');
  });

  it('zonesRef is the zones', async () => {
    const ref = { current: null as HTMLDivElement | null };
    const root = await mount(layout({ zonesRef: ref }));
    expect(ref.current).toBe(root.querySelector('.zones'));
    render(null, root);
    expect(ref.current).toBeNull();
  });

  it('what arrange returns is logged once per change, and an empty word keeps the last one', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const details = () => debug.mock.calls.filter(([line]) => String(line).includes(' details: '));
    let word: string | undefined = 'not cramped';
    const arrange = () => word;
    const root = await mount(layout({ arrange }));
    await mount(layout({ arrange }), root);
    expect(details()).toEqual([['roborock-dashboard-card: now details: %s', 'not cramped']]);
    word = 'cramped';
    await mount(layout({ arrange }), root);
    word = undefined;
    await mount(layout({ arrange }), root);
    word = '';
    await mount(layout({ arrange }), root);
    word = 'cramped';
    await mount(layout({ arrange }), root);
    expect(details()).toEqual([
      ['roborock-dashboard-card: now details: %s', 'not cramped'],
      ['roborock-dashboard-card: now details: %s', 'cramped'],
    ]);
    // The arrange and the name of the latest render, also for what the observers see.
    await mount(layout({ name: 'history', arrange: () => 'cramped' }), root);
    expect(details().at(-1)).toEqual(['roborock-dashboard-card: history details: %s', 'cramped']);
  });

  it('leaves nothing behind when it ends', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const root = await mount(layout());
    render(null, root);
    expect(root.querySelector('.zones')).toBeNull();
  });
});

describe('fitMap', () => {
  /** History's zones in a medium shell, `height` px high, with what Scena holds. */
  function zones(scena: string, height = 420, fixed = true) {
    const shell = document.createElement('div');
    shell.className = fixed ? 'shell medium fixed' : 'shell medium';
    shell.innerHTML = `<div class="zones zones-history" style="row-gap: 16px">
      <div class="zone-lista"></div><div class="zone-scena">${scena}</div><div class="zone-szczegoly"></div>
    </div>`;
    document.body.append(shell);
    const element = shell.querySelector<HTMLElement>('.zones')!;
    Object.defineProperty(element, 'clientHeight', { value: height, configurable: true });
    element.style.setProperty('--map-floor', '1px');
    return element;
  }
  const framed = '<div class="past-map"><div class="map-frame"></div></div>';

  it('lets the map of a past clean give way as the map of Now does', () => {
    // 420 - 16 - 10rem = 244, less than 16rem.
    const element = zones(framed);
    expect(fitMap(element)).toBe(244);
    expect(element.style.getPropertyValue('--map-floor')).toBe('244px');
    // 16rem and 10rem below it fit: the map keeps its floor.
    const tall = zones(framed, 600);
    expect(fitMap(tall)).toBe(256);
    expect(tall.style.getPropertyValue('--map-floor')).toBe('');
  });

  it.each([
    ['a past map without a frame', '<div class="past-map no-frame"><p class="past-map-note"></p></div>'],
    ["the record's notice", '<p class="notice" role="status">Loading…</p>'],
    ['Now without a map', '<p class="no-map"></p>'],
  ])('gives no floor with %s, only a line in Scena', (_name, scena) => {
    const element = zones(scena);
    expect(fitMap(element)).toBeNull();
    expect(element.style.getPropertyValue('--map-floor')).toBe('');
  });

  it('gives no floor where the page scrolls', () => {
    const element = zones(framed, 420, false);
    expect(fitMap(element)).toBeNull();
    expect(element.style.getPropertyValue('--map-floor')).toBe('');
  });
});
