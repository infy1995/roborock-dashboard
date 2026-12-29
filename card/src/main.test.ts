import manifest from '../../custom_components/roborock_dashboard/manifest.json' with { type: 'json' };

const OURS = ['roborock-dashboard-card', 'roborock-dashboard-wet-dry-card'];

describe('main', () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});

  // Each test starts as a fresh page: the registry of jsdom cannot be emptied.
  beforeEach(() => {
    vi.resetModules();
    info.mockClear();
    const defined = new Map<string, CustomElementConstructor>();
    vi.stubGlobal('customElements', {
      get: (name: string) => defined.get(name),
      define: (name: string, element: CustomElementConstructor) => {
        if (defined.has(name)) {
          throw new Error(`${name} is already defined`);
        }
        defined.set(name, element);
      },
    });
    window.customCards = undefined;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registers the custom element and its entry in the card picker', async () => {
    await import('./main');

    expect(customElements.get('roborock-dashboard-card')).toBeDefined();
    expect(window.customCards).toContainEqual({
      type: 'roborock-dashboard-card',
      name: 'Roborock Dashboard',
      description: expect.any(String),
    });
    expect(customElements.get('roborock-dashboard-wet-dry-card')).toBeDefined();
    expect(window.customCards).toContainEqual({
      type: 'roborock-dashboard-wet-dry-card',
      name: 'Roborock Dashboard: wet-dry vacuum',
      description: expect.any(String),
    });
    expect(info).toHaveBeenCalledWith('Roborock Dashboard card %s', manifest.version);
  });

  it('keeps the entries of other cards', async () => {
    window.customCards = [{ type: 'other', name: 'Other', description: '' }];
    await import('./main');

    expect(window.customCards.map((c) => c.type)).toEqual(['other', ...OURS]);
  });

  it('can be loaded twice', async () => {
    window.customCards = [{ type: 'other', name: 'Other', description: '' }];
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    await import('./main');
    const first = customElements.get('roborock-dashboard-card');
    vi.resetModules();
    await import('./main');

    expect(customElements.get('roborock-dashboard-card')).toBe(first);
    expect(info).toHaveBeenCalledTimes(1);
    expect(window.customCards!.map((c) => c.type)).toEqual(['other', ...OURS]);
    expect(debug.mock.calls).toEqual(OURS.map((type) => [`${type}: already in the card picker`]));
    debug.mockRestore();
  });
});
