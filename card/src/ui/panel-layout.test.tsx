import { render } from 'preact';
import { mount } from '../testing/fake-hass';
import type { Form } from './form';
import { fitMap, PanelLayout, tellFoot, Zone, type ZoneScroll } from './panel-layout';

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
  // Either the blocks of Stage and Details or a pair: the type holds one of them.
  const all = {
    name: 'now',
    form: 'wide',
    full: true,
    list: <p class="in-list">list</p>,
    stage: <p class="in-stage">scene</p>,
    details: <p class="in-details">details</p>,
    scroll: { list: 'List', details: 'Details' },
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
      'zone-list',
      'zone-stage',
      'zone-details',
    ]);
    expect(zones.querySelector('.zone-list .in-list')).not.toBeNull();
    expect(zones.querySelector('.zone-stage .in-stage')).not.toBeNull();
    expect(zones.querySelector('.zone-details .in-details')).not.toBeNull();
    // Without blocks too: the wrappers are what the stylesheet places.
    await mount(layout({ stage: undefined, details: undefined }), root);
    expect(root.querySelectorAll('.zones > div')).toHaveLength(3);
  });

  it('a zone that scrolls is named, an inner one leaves the name to its block and takes its own when cramped', async () => {
    const root = await mount(layout({ scroll: { list: 'List', details: { inner: true, name: 'Details' } } }));
    const [list, stage, details] = [...root.querySelector('.zones')!.children];
    expect(list.getAttribute('data-scroll-name')).toBe('List');
    expect(list.classList.contains('inner')).toBe(false);
    // Stage holds a map: no name.
    expect(stage.hasAttribute('data-scroll-name')).toBe(false);
    expect(details.getAttribute('data-scroll-name')).toBe('Details');
    expect(details.classList.contains('inner')).toBe(true);
    await mount(layout({ scroll: { list: 'List', stage: 'Photos', details: 'Details' } }), root);
    expect([...root.querySelector('.zones')!.children].map((zone) => zone.getAttribute('data-scroll-name'))).toEqual([
      'List',
      'Photos',
      'Details',
    ]);
    expect(root.querySelector('.zone-details')!.classList.contains('inner')).toBe(false);
  });

  it('a zone without a name in scroll has none', async () => {
    const root = await mount(layout({ scroll: { list: 'List' } }));
    expect(root.querySelector('.zone-details')!.hasAttribute('data-scroll-name')).toBe(false);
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
    await mount(layout({ arrange, list: <p class="in-list">longer</p> }), root);
    expect(arrange).toHaveBeenCalledWith(zones);
    // The zones and the blocks are watched, which the phone needs, where the
    // wrappers have no box; the stylesheet's `display: contents` is not there
    // in jsdom, so the wrappers stand for boxes too.
    expect(observed.has(zones)).toBe(true);
    expect(observed.has(root.querySelector('.in-list')!)).toBe(true);
    expect(observed.has(root.querySelector('.in-details')!)).toBe(true);
    arrange.mockClear();
    report([{ target: root.querySelector('.in-stage')! }]);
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

  it('hands Details to the panel', async () => {
    const ref = { current: null as HTMLDivElement | null };
    const root = await mount(layout({ detailsRef: ref }));
    expect(ref.current).toBe(root.querySelector('.zone-details'));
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

  it.each<[Form, boolean, string]>([
    ['narrow', false, 'one column'],
    ['medium', false, 'two columns'],
    ['wide', false, 'two columns'],
    ['wide', true, 'three columns'],
  ])('a %s card with equal columns, full %s, is %s', async (form, full, zones) => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    await mount(layout({ form, full, equal: true }));
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: now zones: %s', zones);
  });

  it('a pair renders Stage and Details in their place with the names of the scroll', async () => {
    const pair = vi.fn((scroll: ZoneScroll) => (
      <>
        <Zone which="stage" scroll={scroll.stage}>
          <p class="in-stage">map</p>
        </Zone>
        <Zone which="details" scroll={scroll.details}>
          <p class="in-details">clean</p>
        </Zone>
      </>
    ));
    const scroll = { list: 'List', details: 'Clean' };
    const root = await mount(layout({ stage: undefined, details: undefined, pair, scroll }));
    expect(pair).toHaveBeenCalledWith(scroll);
    const zones = [...root.querySelector('.zones')!.children];
    expect(zones.map((zone) => [zone.className, zone.getAttribute('data-scroll-name'), zone.textContent])).toEqual([
      ['zone-list', 'List', 'list'],
      ['zone-stage', null, 'map'],
      ['zone-details', 'Clean', 'clean'],
    ]);
    // List stays the same element when the panel draws Stage and Details itself, or not.
    const list = zones[0];
    await mount(layout({ scroll }), root);
    expect(root.querySelector('.zone-list')).toBe(list);
    await mount(layout({ stage: undefined, details: undefined, pair, scroll }), root);
    expect(root.querySelector('.zone-list')).toBe(list);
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
  /** History's zones in a medium shell, `height` px high, with what Stage holds. */
  function zones(stage: string, height = 420, fixed = true) {
    const shell = document.createElement('div');
    shell.className = fixed ? 'shell medium fixed' : 'shell medium';
    shell.innerHTML = `<div class="zones zones-history" style="row-gap: 16px">
      <div class="zone-list"></div><div class="zone-stage">${stage}</div><div class="zone-details"></div>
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
  ])('gives no floor with %s, only a line in Stage', (_name, stage) => {
    const element = zones(stage);
    expect(fitMap(element)).toBeNull();
    expect(element.style.getPropertyValue('--map-floor')).toBe('');
  });

  it('gives no floor where the page scrolls', () => {
    const element = zones(framed, 420, false);
    expect(fitMap(element)).toBeNull();
    expect(element.style.getPropertyValue('--map-floor')).toBe('');
  });

  describe('in three columns', () => {
    /** Zones of a fixed full shell; Details as given, `cramped` or not, with or without a timeline. */
    function wide(details: string) {
      const element = zones(framed, 420);
      element.closest('.shell')!.className = 'shell wide full fixed';
      element.querySelector('.zone-details')!.outerHTML = details;
      return element;
    }
    const head = '<div class="clean-head"></div>';

    it('lets the map give way when a clean without a timeline is cramped', () => {
      const element = wide(`<div class="zone-details cramped">${head}</div>`);
      expect(fitMap(element)).toBe(244);
      expect(element.style.getPropertyValue('--map-floor')).toBe('244px');
    });

    it.each([
      ['not cramped', `<div class="zone-details">${head}</div>`],
      ['with a timeline', `<div class="zone-details cramped">${head}<div class="past-steps"></div></div>`],
    ])('gives no floor %s', (_name, details) => {
      const element = wide(details);
      expect(fitMap(element)).toBeNull();
      expect(element.style.getPropertyValue('--map-floor')).toBe('');
    });
  });
});

describe('the buttons that stay at the bottom of the view', () => {
  const zones = (position: string) => {
    const element = document.createElement('div');
    element.innerHTML = `<div class="schedule-actions"><div class="schedule-save" style="position: ${position}"></div></div>`;
    Object.defineProperty(element.querySelector('.schedule-save'), 'offsetHeight', { value: 85 });
    document.body.append(element);
    return element;
  };

  it('tell their height, and nothing once they stay there no longer', () => {
    const element = zones('sticky');
    tellFoot(element);
    expect(element.style.getPropertyValue('--foot-room')).toBe('85px');
    element.querySelector<HTMLElement>('.schedule-save')!.style.position = 'static';
    tellFoot(element);
    expect(element.style.getPropertyValue('--foot-room')).toBe('');
  });
});
