import { render } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { MapLayers, type MapLayer } from './map-layers';

const t = createTranslator('en');
const layer = (more: Partial<MapLayer> = {}): MapLayer => ({ key: 'names', label: 'Room names', on: true, set: vi.fn(), ...more });
const onMap = vi.fn();

const element = (items: readonly MapLayer[] = [layer()], hidden: readonly string[] = [], there = true) => (
  <section class="part-controls">
    <button class="elsewhere" type="button" />
    <dialog />
    <div class="map-view" tabIndex={-1} onClick={onMap}>
      <button class="pin" type="button" />
      <div class="map-controls">
        <button type="button" />
      </div>
      {there && <MapLayers items={items} hidden={hidden} t={t} />}
    </div>
  </section>
);
const button = (root: ParentNode) => root.querySelector<HTMLButtonElement>('.map-layers-button')!;
const menu = (root: ParentNode) => root.querySelector('[role="group"]');
const key = (target: HTMLElement, name: string) =>
  act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));
const press = (target: Element | null) => act(() => (target as HTMLElement).click());

beforeEach(() => {
  onMap.mockClear();
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('the menu of the map layers', () => {
  it('opens a switch for each layer, and a tap on one turns it', async () => {
    const items = [layer(), layer({ key: 'cleaned', label: 'When cleaned', on: false, extra: true })];
    const root = await mount(element(items));
    expect([button(root).getAttribute('aria-label'), button(root).getAttribute('aria-expanded')]).toEqual(['Map layers', 'false']);
    expect(menu(root)).toBeNull();
    await press(button(root));
    expect(button(root).getAttribute('aria-expanded')).toBe('true');
    expect(menu(root)!.getAttribute('aria-label')).toBe('Map layers');
    expect(texts(root, '[role="switch"]')).toEqual(['Room names', 'When cleaned']);
    expect([...root.querySelectorAll('[role="switch"]')].map((one) => one.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    await press(root.querySelectorAll('[role="switch"]')[1]);
    expect(items[1].set).toHaveBeenCalledWith(true);
    await press(root.querySelector('[role="switch"]'));
    expect(items[0].set).toHaveBeenCalledWith(false);
    expect(menu(root)).not.toBeNull();
  });

  it('says what is hidden, and is tinted by that or by a layer of its own', async () => {
    const hidden = await mount(element([layer({ on: false })], ['Room names', 'Obstacles']));
    expect(button(hidden).getAttribute('aria-label')).toBe('Map layers. Hidden: room names, obstacles');
    expect(button(hidden).textContent).toBe('Hidden: room names, obstacles');
    expect(button(hidden).matches('.changed')).toBe(true);
    const extra = await mount(element([layer({ extra: true })]));
    expect(button(extra).matches('.changed')).toBe(true);
    expect(button(extra).textContent).toBe('');
    expect(button(await mount(element())).matches('.changed')).toBe(false);
  });

  it('closes by its button and by Escape, which goes no further, with the focus on the button', async () => {
    const root = await mount(element());
    await press(button(root));
    await press(button(root));
    expect(menu(root)).toBeNull();
    const onKey = vi.fn();
    // Out of the card, whose root is the document here.
    window.addEventListener('keydown', onKey);
    await press(button(root));
    const row = root.querySelector<HTMLElement>('[role="switch"]')!;
    row.focus();
    await key(row, 'Tab');
    expect(menu(root)).not.toBeNull();
    onKey.mockClear();
    await key(row, 'Escape');
    expect(menu(root)).toBeNull();
    expect(onKey).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button(root));
    await key(button(root), 'Escape');
    expect(onKey).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', onKey);
  });

  it('gives the focus to its button when the row with it goes, whichever it is, and leaves it on one that stays', async () => {
    const items = ['names', 'obstacles', 'dirty'].map((key) => layer({ key, label: key }));
    const root = await mount(element(items));
    const rowsNow = () => [...root.querySelectorAll<HTMLElement>('[role="switch"]')];
    await press(button(root));
    for (const gone of items) {
      const at = items.indexOf(gone);
      rowsNow()[at].focus();
      const stays = items.find((one) => one !== gone)!;
      await act(() => render(element(items.filter((one) => one !== gone)), root));
      expect(document.activeElement, gone.key).toBe(button(root));
      expect(menu(root)).not.toBeNull();
      const other = rowsNow()[0];
      other.focus();
      await act(() => render(element(items), root));
      await act(() => render(element([stays]), root));
      expect(document.activeElement, gone.key).toBe(other);
      await act(() => render(element(items), root));
    }
    // Nor does it take a focus that is elsewhere.
    const elsewhere = root.querySelector<HTMLElement>('.elsewhere')!;
    elsewhere.focus();
    await act(() => render(element([items[0]]), root));
    expect(document.activeElement).toBe(elsewhere);
  });

  it('closes by Escape elsewhere in the card, where the focus stays', async () => {
    const root = await mount(element());
    await press(button(root));
    const elsewhere = root.querySelector<HTMLElement>('.elsewhere')!;
    elsewhere.focus();
    await key(elsewhere, 'Escape');
    expect(menu(root)).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('leaves an Escape to what keeps it for itself, and to an open dialog', async () => {
    const root = await mount(element());
    await press(button(root));
    const elsewhere = root.querySelector<HTMLElement>('.elsewhere')!;
    const keep = (event: Event) => event.stopPropagation();
    elsewhere.addEventListener('keydown', keep);
    await key(elsewhere, 'Escape');
    expect(menu(root)).not.toBeNull();
    elsewhere.removeEventListener('keydown', keep);
    const onKey = vi.fn();
    window.addEventListener('keydown', onKey);
    const dialog = root.querySelector('dialog')!;
    dialog.setAttribute('open', '');
    await key(dialog, 'Escape');
    expect(menu(root)).not.toBeNull();
    expect(onKey).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', onKey);
    dialog.removeAttribute('open');
    await key(elsewhere, 'Escape');
    expect(menu(root)).toBeNull();
  });

  it('closes by a tap on the map, which does nothing else; the buttons of the map work and leave it open', async () => {
    const root = await mount(element());
    const onPin = vi.fn();
    root.querySelector('.pin')!.addEventListener('click', onPin);
    await press(button(root));
    onMap.mockClear();
    await press(root.querySelector('.map-controls button'));
    expect(menu(root)).not.toBeNull();
    expect(onMap).toHaveBeenCalledTimes(1);
    await press(root.querySelector('.pin'));
    expect(menu(root)).toBeNull();
    expect(onPin).not.toHaveBeenCalled();
    expect(onMap).toHaveBeenCalledTimes(1);
    await press(root.querySelector('.pin'));
    expect(onPin).toHaveBeenCalledTimes(1);
  });

  describe('the press that closes it', () => {
    const heard: string[] = [];
    const TYPES = ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'click', 'dblclick'];
    const send = (target: Element, type: string, detail = 0, isPrimary = true) =>
      act(() => {
        const event = new MouseEvent(type, { bubbles: true, detail });
        Object.defineProperty(event, 'isPrimary', { value: isPrimary });
        target.dispatchEvent(event);
      });
    /** The menu open on a map that tells what it hears. */
    const opened = async () => {
      const root = await mount(element());
      await press(button(root));
      heard.length = 0;
      for (const type of TYPES) {
        root.querySelector('.map-view')!.addEventListener(type, () => void heard.push(type));
      }
      return { root, pin: root.querySelector('.pin')! };
    };

    it('does nothing else as a drag, with one finger or two; the next one does', async () => {
      const { root, pin } = await opened();
      await send(pin, 'pointerdown');
      expect(menu(root)).toBeNull();
      await send(pin, 'touchstart');
      await send(pin, 'pointermove');
      await send(pin, 'pointerdown', 0, false);
      for (const type of ['touchstart', 'touchmove', 'pointerup', 'touchend']) {
        await send(pin, type);
      }
      expect(heard).toEqual([]);
      for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
        await send(pin, type);
      }
      expect(heard).toEqual(['pointerdown', 'pointermove', 'pointerup']);
    });

    it('does nothing else as a double click; the next click does', async () => {
      const { root, pin } = await opened();
      await send(pin, 'pointerdown');
      await send(pin, 'click', 1);
      await send(pin, 'pointerdown');
      await send(pin, 'click', 2);
      await send(pin, 'dblclick', 2);
      expect(menu(root)).toBeNull();
      expect(heard.filter((type) => type.includes('cl'))).toEqual([]);
      await send(pin, 'pointerdown');
      await send(pin, 'click', 1);
      await send(pin, 'click', 2);
      await send(pin, 'dblclick', 2);
      expect(heard.filter((type) => type.includes('cl'))).toEqual(['click', 'click', 'dblclick']);
    });

    it('leaves a key on something of the map after a drag closed it', async () => {
      const { pin } = await opened();
      await send(pin, 'pointerdown');
      await send(pin, 'pointerup');
      await send(pin, 'click', 0);
      expect(heard).toEqual(['click']);
    });

    it('is not one on the buttons of the map, which work as ever', async () => {
      const { root } = await opened();
      const zoom = root.querySelector('.map-controls button')!;
      await send(zoom, 'pointerdown');
      await send(zoom, 'click', 1);
      expect(menu(root)).not.toBeNull();
      expect(heard).toEqual(['pointerdown', 'click']);
    });
  });

  it('gives its focus on when it goes with the map', async () => {
    const root = await mount(element());
    button(root).focus();
    await mount(element(undefined, undefined, false), root);
    expect(document.activeElement).toBe(root.querySelector('.part-controls'));
  });
});
