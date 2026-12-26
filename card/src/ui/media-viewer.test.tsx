import { render } from 'preact';
import { useState } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { PhotoChanges } from '../data/photo-changes';
import type { Photo, PhotosPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, settle, texts } from '../testing/fake-hass';
import { finger, guardTaps } from '../testing/finger';
import { ICONS } from './icons';
import { colourOf, GLYPHS } from './kinds';
import {
  FULL_SCREEN,
  type MediaActions,
  type MediaItem,
  MediaViewer,
  Picture,
  stripWindow,
} from './media-viewer';
import { QUICK } from './press';

const t = createTranslator('en');
/** A colour as the browser gives it back. */
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
/** Local noon, so that the days are the same in every time zone. */
const NOON = new Date(2027, 0, 15, 12).getTime() / 1000;

const photoOf = (n: number, more: Partial<Photo> = {}): Photo => ({
  uid: `uid-${n}`,
  type: 'pet',
  code: 49,
  seen: NOON - 3600 * n,
  accuracy: 80,
  starred: false,
  url: `/photo/${n}?authSig=s`,
  ...more,
});

/** A saved item, its picture and thumbnail the photo's link, as Photos gives it. */
const itemOf = (n: number, more: Partial<MediaItem> = {}): MediaItem => {
  const photo = photoOf(n);
  return {
    key: photo.uid,
    kind: photo.type,
    title: `Photo ${n}`,
    accuracy: photo.accuracy,
    seen: photo.seen,
    picture: { url: photo.url },
    photo,
    thumb: photo.url,
    ...more,
  };
};

const payloadOf = (photos: Photo[], more: Partial<PhotosPayload> = {}): PhotosPayload => ({
  supported: true,
  saving: true,
  capture_off: false,
  readable: true,
  keep_days: 7,
  max_unstarred: 500,
  photos,
  ...more,
});

let debug: ReturnType<typeof vi.spyOn>;
let fullScreen: boolean;
/** Those that follow the full-screen media query. */
let followers: Set<() => void>;
/** The window crosses the edge of the full screen. */
const crossTo = (full: boolean) =>
  act(() => {
    fullScreen = full;
    followers.forEach((follow) => follow());
  });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON * 1000));
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  fullScreen = false;
  followers = new Set();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === FULL_SCREEN && fullScreen;
    },
    addEventListener: (_type: string, follow: () => void) => followers.add(follow),
    removeEventListener: (_type: string, follow: () => void) => followers.delete(follow),
  }));
});

afterEach(async () => {
  await act(() => {
    for (const child of document.body.children) {
      render(null, child as HTMLElement);
    }
  });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));
const named = (root: ParentNode, name: string) =>
  root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const byText = (root: ParentNode, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((one) => one.textContent === text);

interface Shown {
  root: HTMLElement;
  dialog(): HTMLDialogElement;
  onIndex: ReturnType<typeof vi.fn>;
  onFail: ReturnType<typeof vi.fn>;
  onClose: ReturnType<typeof vi.fn>;
  actions: MediaActions & {
    star: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    onDeleted: ReturnType<typeof vi.fn>;
  };
  /** Draws it again with other items or another index. */
  update(items: MediaItem[], index: number): Promise<HTMLElement>;
  /** Draws it again, covered by an overlay or not. */
  cover(covered: boolean): Promise<void>;
  /** The integration says anew whether the user may delete photos. */
  allow(canDelete: boolean): Promise<void>;
}

/** The viewer over a panel, its index moved by its own steps. */
async function show(
  items: MediaItem[],
  index = 0,
  more: {
    mode?: 'overlay' | 'inline';
    payload?: PhotosPayload | null;
    back?: 'map' | 'photos';
    openLarge?: () => void;
    covered?: boolean;
    canDelete?: boolean;
  } = {},
): Promise<Shown> {
  const onFail = vi.fn();
  const onClose = vi.fn();
  const onIndex = vi.fn();
  const actions = {
    star: vi.fn<(uid: string, starred: boolean) => Promise<string | null>>(() =>
      Promise.resolve(null),
    ),
    remove: vi.fn<(uid: string) => Promise<string | null>>(() => Promise.resolve(null)),
    onDeleted: vi.fn(),
    canDelete: true,
    changes: new PhotoChanges(),
    payload: more.payload === undefined ? payloadOf(items.flatMap((one) => one.photo ?? [])) : more.payload,
  };
  let setShown: (shown: { items: MediaItem[]; index: number }) => void = () => {};
  let setCovered: (covered: boolean | undefined) => void = () => {};
  let setAllowed: (canDelete: boolean) => void = () => {};
  function Holder({ first }: { first: { items: MediaItem[]; index: number } }) {
    const [shown, set] = useState(first);
    const [covered, cover] = useState(more.covered);
    setShown = set;
    setCovered = cover;
    const [canDelete, allow] = useState(more.canDelete ?? true);
    setAllowed = allow;
    return (
      <div class="panel">
        <MediaViewer
          items={shown.items}
          index={shown.index}
          showing={shown.index + 1}
          onIndex={(next) => {
            onIndex(next);
            set({ ...shown, index: next });
          }}
          mode={more.mode ?? 'overlay'}
          onClose={onClose}
          onFail={onFail}
          actions={{ ...actions, canDelete }}
          back={more.back ?? 'photos'}
          openLarge={more.openLarge}
          covered={covered}
          t={t}
          language="en"
        />
      </div>
    );
  }
  const root = await mount(<Holder first={{ items, index }} />);
  return {
    root,
    dialog: () => root.querySelector('dialog')!,
    onIndex,
    onFail,
    onClose,
    actions,
    update: async (next, at) => {
      await act(() => setShown({ items: next, index: at }));
      return root;
    },
    cover: async (covered) => {
      await act(() => setCovered(covered));
    },
    allow: async (canDelete) => {
      await act(() => setAllowed(canDelete));
    },
  };
}

const position = (root: ParentNode) => root.querySelector('.viewer-position')?.textContent;
const strip = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.viewer-strip-item')];

describe('the photo viewer', () => {
  it('opens as a modal dialog with the kind, the title, the line and the picture', async () => {
    const { root, dialog } = await show([itemOf(1)]);
    expect(dialog().open).toBe(true);
    expect(dialog().matches(':modal')).toBe(true);
    const title = dialog().querySelector('h2')!;
    expect(title.textContent).toBe('Photo 1');
    expect(dialog().getAttribute('aria-labelledby')).toBe(title.id);
    // The dialog is named by its title, and as the box that may scroll.
    expect(dialog().dataset.scrollName).toBe('Photo 1');
    expect(texts(root, '.viewer-line')).toEqual(['Today, 11:00, accuracy 80%']);
    const kind = root.querySelector<HTMLElement>('.viewer-head > .viewer-kind')!;
    // White on the kind's colour, as the pins draw it.
    expect(kind.style.background).toBe(rgb(colourOf('pet')));
    expect(kind.querySelector('path')!.getAttribute('d')).toBe(GLYPHS.pet);
    const img = root.querySelector<HTMLImageElement>('.viewer-picture img')!;
    expect(img.getAttribute('src')).toBe('/photo/1?authSig=s');
    expect(img.alt).toBe('Photo 1');
    // One item: no steps, no position, no strip.
    expect(root.querySelector('.viewer-step')).toBeNull();
    expect(position(root)).toBeUndefined();
    expect(root.querySelector('.viewer-strip')).toBeNull();
    expect(named(root, 'Close').className).toContain('viewer-close');
    expect(named(root, 'Back to photos').className).toContain('viewer-back');
  });

  it('names its way back by where it leads', async () => {
    const { root } = await show([itemOf(1)], 0, { back: 'map' });
    expect(named(root, 'Back to the map')).not.toBeNull();
  });

  it.each<[string, Partial<MediaItem>, string[]]>([
    ['without accuracy', { accuracy: null }, ['Today, 11:00']],
    ['without a time, the accuracy alone', { seen: null }, ['Accuracy 80%']],
    ['with neither, nothing', { seen: null, accuracy: null }, []],
    // Beyond the dates a browser can give (a store that was changed by hand).
    ['with a time out of range, the accuracy alone', { seen: 8_640_000_000_001 }, ['Accuracy 80%']],
  ])('says when it was seen %s', async (_name, more, line) => {
    const { root } = await show([itemOf(1, more)]);
    expect(texts(root, '.viewer-line')).toEqual(line);
    expect(root.querySelector('.viewer-picture img')).not.toBeNull();
  });

  it.each<[MediaItem['picture'], string]>([
    ['loading', 'Loading…'],
    ['none', 'No photo'],
    ['busy', 'The vacuum is busy. Try again in a moment.'],
    ['unavailable', 'The photo is not available now'],
  ])('says %s instead of a picture', async (picture, text) => {
    const { root } = await show([itemOf(1, { picture })]);
    const message = root.querySelector('.viewer-message')!;
    expect(message.textContent).toBe(text);
    expect(message.getAttribute('role')).toBe('status');
    expect(root.querySelector('.viewer-picture img')).toBeNull();
  });

  it('keeps an empty frame while new links are asked for, and says when they failed too', async () => {
    const { root, update } = await show([itemOf(1, { picture: 'retrying' })]);
    expect(root.querySelector('.viewer-picture .photo-frame')!.textContent).toBe('');
    expect(root.querySelector('.viewer-picture img')).toBeNull();
    await update([itemOf(1, { picture: 'failed' })], 0);
    expect(root.querySelector('.viewer-picture .photo-missing')!.textContent).toBe(
      'The picture could not be loaded',
    );
  });

  it('tells the caller of a picture that did not load', async () => {
    const item = itemOf(1);
    const { root, onFail } = await show([item]);
    await settle(() => root.querySelector('.viewer-picture img')!.dispatchEvent(new Event('error')));
    expect(onFail.mock.calls).toEqual([[item]]);
  });
});

describe('star and delete in the viewer', () => {
  it('are offered only on a saved photo, also with saving off', async () => {
    const { root } = await show([itemOf(1)], 0, { payload: payloadOf([photoOf(1)], { saving: false }) });
    expect(texts(root, '.viewer-actions button')).toEqual(['Add to favorites', 'Delete']);
    expect(root.querySelector('.viewer-not-saved')).toBeNull();
    const star = byText(root, 'Add to favorites')!;
    expect(star.className).toBe('pill');
    expect(star.querySelector('path')!.getAttribute('d')).toBe(ICONS.star);
  });

  it('says that a photo is not saved, and offers nothing', async () => {
    const { root } = await show([itemOf(1, { photo: null, thumb: null })]);
    expect(root.querySelector('.viewer-not-saved')!.textContent).toBe('This photo is not saved');
    expect(root.querySelector('.viewer-actions')).toBeNull();
  });

  it('says nothing of one that has no picture either', async () => {
    const { root } = await show([itemOf(1, { photo: null, picture: 'none' })]);
    expect(root.querySelector('.viewer-not-saved')).toBeNull();
  });

  it('says nothing and offers nothing while it is not known whether it is saved', async () => {
    const { root } = await show([itemOf(1, { photo: undefined })]);
    expect(root.querySelector('.viewer-not-saved')).toBeNull();
    expect(root.querySelector('.viewer-actions')).toBeNull();
  });

  it('stars and unstars a photo, the starred one in the favorite colour', async () => {
    const { root, actions, update } = await show([itemOf(1)]);
    await settle(() => byText(root, 'Add to favorites')!.click());
    expect(actions.star.mock.calls).toEqual([['uid-1', true]]);
    expect(lines()).toContain('roborock-dashboard-card: viewer: star %s on');
    const starred = itemOf(1, { photo: photoOf(1, { starred: true }) });
    await update([starred], 0);
    const pill = byText(root, 'Remove from favorites')!;
    expect(pill.className).toBe('pill favorite');
    expect(pill.querySelector('path')!.getAttribute('d')).toBe(ICONS.favorite);
    await settle(() => pill.click());
    expect(actions.star.mock.calls[1]).toEqual(['uid-1', false]);
    expect(lines()).toContain('roborock-dashboard-card: viewer: star %s off');
  });

  it('asks before removing the star that keeps a photo from the next cleanup', async () => {
    const old = photoOf(1, { starred: true, seen: NOON - 8 * 86_400 });
    const { root, actions } = await show([itemOf(1, { photo: old })], 0, {
      payload: payloadOf([old]),
    });
    const pill = byText(root, 'Remove from favorites')!;
    await settle(() => pill.click());
    const question = root.querySelector('.viewer-question')!;
    expect(question.querySelector('p')!.textContent).toBe(
      'Outside favorites, this photo will be deleted. Remove it from favorites?',
    );
    expect(document.activeElement).toBe(byText(question, 'Cancel'));
    await settle(() => byText(question, 'Cancel')!.click());
    expect(actions.star).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(byText(root, 'Remove from favorites'));
    await settle(() => byText(root, 'Remove from favorites')!.click());
    await settle(() => byText(root.querySelector('.viewer-question')!, 'Remove from favorites')!.click());
    expect(actions.star.mock.calls).toEqual([['uid-1', false]]);
  });

  it('takes a quick second tap on the star, which asks where only the star keeps the photo', async () => {
    const { later, leave } = await guardTaps();
    const old = photoOf(1, { seen: NOON - 8 * 86_400 });
    const { root, actions, update } = await show([itemOf(1, { photo: old })], 0, { payload: payloadOf([old]) });
    // The viewer takes no tap right after it opened.
    later(QUICK);
    await settle(() => void finger(byText(root, 'Add to favorites')!));
    const starred = { ...old, starred: true };
    await update([itemOf(1, { photo: starred })], 0);
    await finger(byText(root, 'Remove from favorites')!);
    expect(root.querySelector('.viewer-question')).not.toBeNull();
    expect(actions.star.mock.calls).toEqual([['uid-1', true]]);
    leave();
  });

  it('unstars without asking where it does not know the list', async () => {
    const old = photoOf(1, { starred: true, seen: NOON - 8 * 86_400 });
    const { root, actions } = await show([itemOf(1, { photo: old })], 0, { payload: null });
    await settle(() => byText(root, 'Remove from favorites')!.click());
    expect(actions.star.mock.calls).toEqual([['uid-1', false]]);
  });

  it('asks before it deletes, and tells the caller when it is done', async () => {
    const item = itemOf(1);
    const { root, actions } = await show([item]);
    await settle(() => byText(root, 'Delete')!.click());
    expect(root.querySelector('.viewer-question p')!.textContent).toBe('Delete this photo?');
    expect(actions.remove).not.toHaveBeenCalled();
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(actions.remove.mock.calls).toEqual([['uid-1']]);
    expect(actions.onDeleted.mock.calls).toEqual([[item.photo]]);
    expect(lines()).toContain('roborock-dashboard-card: viewer: delete');
  });

  it.each(['Delete', 'Remove from favorites'])('takes the second tap of a double tap on %s for no answer', async (name) => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const old = photoOf(1, { starred: true, seen: NOON - 8 * 86_400 });
    const { root, actions } = await show([itemOf(1, { photo: old })], 0, { payload: payloadOf([old]) });
    // A finger counts its taps, a key does not.
    const tap = (button: Element) =>
      settle(() => button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    await tap(byText(root, name)!);
    const confirm = () => root.querySelector('.viewer-question button')!;
    expect(confirm().textContent).toBe(name);
    now += 499;
    await tap(confirm());
    expect([actions.remove.mock.calls, actions.star.mock.calls]).toEqual([[], []]);
    // The question is still there, with the focus on Cancel, and Cancel gives it back.
    expect(document.activeElement).toBe(byText(root.querySelector('.viewer-question')!, 'Cancel'));
    await tap(document.activeElement!);
    expect(document.activeElement).toBe(byText(root, name));
    await tap(byText(root, name)!);
    now += 500;
    await tap(confirm());
    expect(actions.remove.mock.calls.length + actions.star.mock.calls.length).toBe(1);
  });

  it('drops an open question on a step, also when stepping back to its photo', async () => {
    const { root } = await show([itemOf(1), itemOf(2)]);
    await settle(() => byText(root, 'Delete')!.click());
    const cancel = byText(root, 'Cancel')!;
    expect(document.activeElement).toBe(cancel);
    const key = (init: KeyboardEventInit) =>
      settle(() => cancel.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })));
    await key({ key: 'ArrowRight' });
    expect(root.querySelector('h2')!.textContent).toBe('Photo 2');
    expect(root.querySelector('.viewer-question')).toBeNull();
    // The step is not an answer: the focus does not go to a pill of the next photo.
    expect(document.activeElement).toBe(named(root, 'Close'));
    await settle(() => named(root, 'Previous photo').click());
    expect(root.querySelector('h2')!.textContent).toBe('Photo 1');
    expect(root.querySelector('.viewer-question')).toBeNull();
  });

  it('drops an open question on a step of the strip', async () => {
    const { root } = await show([itemOf(1), itemOf(2)]);
    await settle(() => byText(root, 'Delete')!.click());
    await settle(() => strip(root)[1].click());
    await settle(() => strip(root)[0].click());
    expect(root.querySelector('h2')!.textContent).toBe('Photo 1');
    expect(root.querySelector('.viewer-question')).toBeNull();
  });

  it('says that a change was refused, and that a photo was already deleted', async () => {
    const { root, actions } = await show([itemOf(1)]);
    actions.star.mockResolvedValueOnce('unavailable');
    await settle(() => byText(root, 'Add to favorites')!.click());
    expect(root.querySelector('.notice')!.textContent).toBe('The change could not be saved. Try again.');
    expect(lines()).toContain('roborock-dashboard-card: viewer: refused %s unavailable');
    actions.remove.mockResolvedValueOnce('not_found');
    await settle(() => byText(root, 'Delete')!.click());
    // A new change takes the old refusal away.
    expect(root.querySelector('.notice')).toBeNull();
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(root.querySelector('.notice')!.textContent).toBe('This photo was already deleted.');
    expect(actions.onDeleted).not.toHaveBeenCalled();
    // Still usable.
    expect(texts(root, '.viewer-actions button')).toEqual(['Add to favorites', 'Delete']);
  });

  it('counts a change that failed without an answer as refused', async () => {
    const { root, actions } = await show([itemOf(1)]);
    actions.star.mockRejectedValueOnce(new Error('uid-1 failed'));
    await settle(() => byText(root, 'Add to favorites')!.click());
    expect(root.querySelector('.notice')!.textContent).toBe('The change could not be saved. Try again.');
    expect(JSON.stringify(debug.mock.calls)).not.toContain('uid-1');
  });

  it('keeps a refusal that came again after a step from its photo, which nobody saw', async () => {
    const { root, actions, dialog } = await show([itemOf(1), itemOf(2)]);
    actions.star.mockResolvedValueOnce('unavailable');
    await settle(() => byText(root, 'Add to favorites')!.click());
    expect(root.querySelector('.notice')!.textContent).toBe('The change could not be saved. Try again.');
    // Tried again, and refused the same way once another photo is shown.
    let answer: (code: string | null) => void = () => {};
    actions.star.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await settle(() => byText(root, 'Add to favorites')!.click());
    await settle(() => named(root, 'Next photo').click());
    await settle(() => answer('unavailable'));
    await settle(() => dialog().close());
    // It shows over the photos.
    expect(actions.changes.refused.get('uid-1')).toBe('unavailable');
  });

  it('drops an open question when it closes', async () => {
    const { root, dialog, update } = await show([itemOf(1)]);
    await settle(() => byText(root, 'Delete')!.click());
    expect(root.querySelector('.viewer-question')).not.toBeNull();
    await settle(() => dialog().close());
    // Opened again.
    await update([itemOf(1)], 0);
    expect(dialog().open).toBe(true);
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(texts(root, '.viewer-actions button')).toEqual(['Add to favorites', 'Delete']);
  });

  it('takes no change while one of the same photo is on its way, also from another source', async () => {
    const { root, actions } = await show([itemOf(1)]);
    await act(() => actions.changes.send('uid-1', 'star'));
    expect(byText(root, 'Add to favorites')!.getAttribute('aria-disabled')).toBe('true');
    await settle(() => byText(root, 'Add to favorites')!.click());
    await settle(() => byText(root, 'Delete')!.click());
    expect(actions.star).not.toHaveBeenCalled();
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(lines()).toContain(
      'roborock-dashboard-card: a photo change is on its way; click ignored',
    );
  });

  it('gives the focus to Close when the pill that had it goes with the photo', async () => {
    const { root, update } = await show([itemOf(1)]);
    byText(root, 'Delete')!.focus();
    await update([itemOf(1, { photo: null, picture: 'none', thumb: null })], 0);
    expect(document.activeElement).toBe(named(root, 'Close'));
  });

  it('gives the focus to Back on a full screen', async () => {
    fullScreen = true;
    const { root, update } = await show([itemOf(1)]);
    byText(root, 'Delete')!.focus();
    await update([itemOf(1, { photo: null, picture: 'none', thumb: null })], 0);
    expect(document.activeElement).toBe(named(root, 'Back to photos'));
  });

  it('moves the focus to what takes the place of the button it was on when the window crosses the full-screen edge', async () => {
    const { root } = await show([itemOf(1)]);
    named(root, 'Close').focus();
    await crossTo(true);
    expect(document.activeElement).toBe(named(root, 'Back to photos'));
    await crossTo(false);
    expect(document.activeElement).toBe(named(root, 'Close'));
    // A focus on something else stays.
    byText(root, 'Delete')!.focus();
    await crossTo(true);
    expect(document.activeElement).toBe(byText(root, 'Delete'));
    expect(lines()).toContain('roborock-dashboard-card: viewer: the window crossed the full-screen edge; focus to %s Back');
  });

  it('gives the focus to Close when the shown photo left and another is shown', async () => {
    const { root, update } = await show([itemOf(1), itemOf(2), itemOf(3)], 1);
    named(root, 'Next photo').focus();
    await update([itemOf(1), itemOf(3)], 1);
    expect(document.activeElement).toBe(named(root, 'Close'));
    expect(root.querySelector('h2')!.textContent).toBe('Photo 3');
  });
});

describe('a user who may not delete photos', () => {
  const SAID = 'Only a Home Assistant administrator can delete photos.';
  const denied = (root: ParentNode) => texts(root, '.viewer-denied');
  const old = photoOf(1, { starred: true, seen: NOON - 7 * 86_400 - 60 });

  it('sees Delete dimmed, still focusable, and why; the star works', async () => {
    const { root, actions } = await show([itemOf(1)], 0, { canDelete: false });
    const remove = byText(root, 'Delete')!;
    expect(remove.ariaDisabled).toBe('true');
    expect(remove.disabled).toBe(false);
    expect(root.querySelector(`#${CSS.escape(remove.getAttribute('aria-describedby')!)}`)!.textContent).toBe(SAID);
    expect(denied(root)).toEqual([SAID]);
    await settle(() => remove.click());
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(lines()).toContain('roborock-dashboard-card: viewer: only an administrator may delete photos');
    expect(lines()).toContain('roborock-dashboard-card: viewer: %s is for administrators; click ignored delete');
    const star = byText(root, 'Add to favorites')!;
    expect(star.ariaDisabled).toBeNull();
    expect(star.getAttribute('aria-describedby')).toBeNull();
    await settle(() => star.click());
    expect(actions.star.mock.calls).toEqual([['uid-1', true]]);
    expect(actions.remove).not.toHaveBeenCalled();
  });

  it('sees no difference where they may', async () => {
    const { root } = await show([itemOf(1)]);
    expect(denied(root)).toEqual([]);
    expect(byText(root, 'Delete')!.ariaDisabled).toBeNull();
  });

  it('cannot take the star that alone keeps the photo', async () => {
    const { root, actions } = await show([itemOf(1, { photo: old })], 0, {
      payload: payloadOf([old]),
      canDelete: false,
    });
    const star = byText(root, 'Remove from favorites')!;
    expect(star.ariaDisabled).toBe('true');
    expect(star.getAttribute('aria-describedby')).toBe(byText(root, 'Delete')!.getAttribute('aria-describedby'));
    expect(denied(root)).toEqual([SAID]);
    await settle(() => star.click());
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(actions.star).not.toHaveBeenCalled();
  });

  it('can take a star while the keeping time lasts, asked on its last day as anybody is', async () => {
    const last = { ...old, seen: NOON - 7 * 86_400 + 60 };
    const { root, actions } = await show([itemOf(1, { photo: last })], 0, {
      payload: payloadOf([last]),
      canDelete: false,
    });
    await settle(() => byText(root, 'Remove from favorites')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(actions.star.mock.calls).toEqual([['uid-1', false]]);
  });

  it('is told once, above the pills, when a delete under way is refused for it', async () => {
    const { root, actions, allow } = await show([itemOf(1)]);
    let answer: (code: string) => void = () => {};
    actions.remove.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await settle(() => byText(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await allow(false);
    await settle(() => answer('admins_only'));
    expect(texts(root, '[role="alert"]')).toEqual([SAID]);
    expect(denied(root)).toEqual([]);
    expect(actions.onDeleted).not.toHaveBeenCalled();
  });

  it('loses an open question with the right, for good, and the focus goes to its pill', async () => {
    const { root, allow } = await show([itemOf(1)]);
    await settle(() => byText(root, 'Delete')!.click());
    await allow(false);
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(document.activeElement).toBe(byText(root, 'Delete'));
    await allow(true);
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(byText(root, 'Delete')!.ariaDisabled).toBeNull();
  });
});

describe('the steps of the viewer', () => {
  const items = Array.from({ length: 10 }, (_, n) => itemOf(n + 1));

  it('steps with Previous and Next, which stay focusable at the ends and do nothing there', async () => {
    const { root, onIndex } = await show(items.slice(0, 3));
    expect(position(root)).toBe('1 of 3');
    const previous = named(root, 'Previous photo');
    expect(previous.getAttribute('aria-disabled')).toBe('true');
    previous.focus();
    await settle(() => previous.click());
    expect(onIndex).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(previous);
    await settle(() => named(root, 'Next photo').click());
    expect(onIndex.mock.calls).toEqual([[1]]);
    expect(position(root)).toBe('2 of 3');
  });

  it('steps with the arrow keys only while the viewer has them', async () => {
    const { root, dialog, onIndex } = await show(items.slice(0, 3));
    const key = (target: EventTarget, init: KeyboardEventInit) =>
      settle(() => target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })));
    await key(named(root, 'Close'), { key: 'ArrowRight' });
    expect(onIndex.mock.calls).toEqual([[1]]);
    await key(dialog().querySelector('h2')!, { key: 'ArrowLeft' });
    expect(onIndex.mock.calls).toEqual([[1], [0]]);
    // With a modifier, another key, or outside it (the map's pan keys): nothing.
    await key(named(root, 'Close'), { key: 'ArrowRight', altKey: true });
    await key(named(root, 'Close'), { key: 'Enter' });
    await key(document.body, { key: 'ArrowRight' });
    expect(onIndex).toHaveBeenCalledTimes(2);
  });

  it('steps with a swipe of a finger on the picture, not with a vertical one or a mouse', async () => {
    const { root, onIndex } = await show(items.slice(0, 3), 1);
    const frame = root.querySelector('.viewer-frame')!;
    const drag = (pointerType: string, from: [number, number], to: [number, number], id = 1) =>
      settle(() => {
        frame.dispatchEvent(
          new PointerEvent('pointerdown', { bubbles: true, pointerType, pointerId: id, clientX: from[0], clientY: from[1] }),
        );
        frame.dispatchEvent(
          new PointerEvent('pointerup', { bubbles: true, pointerType, pointerId: id, clientX: to[0], clientY: to[1] }),
        );
      });
    await drag('touch', [200, 100], [100, 110]);
    expect(onIndex.mock.calls).toEqual([[2]]);
    await drag('touch', [100, 100], [200, 100]);
    expect(onIndex.mock.calls).toEqual([[2], [1]]);
    // Too short, vertical, or a mouse.
    await drag('touch', [100, 100], [130, 100]);
    await drag('touch', [100, 100], [160, 300]);
    await drag('mouse', [200, 100], [100, 100]);
    expect(onIndex).toHaveBeenCalledTimes(2);
    // A drag that was cancelled, as by the browser's own scroll.
    await settle(() => {
      frame.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 2, clientX: 200 }));
      frame.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 2 }));
      frame.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', pointerId: 2, clientX: 0 }));
    });
    expect(onIndex).toHaveBeenCalledTimes(2);
  });
});

describe('the strip of the viewer', () => {
  const items = Array.from({ length: 10 }, (_, n) => itemOf(n + 1));

  it('shows seven items wider and four on a full screen, around the shown one, keyed by item', async () => {
    const { root, onIndex } = await show(items, 5);
    expect(strip(root).map((one) => one.getAttribute('aria-label'))).toEqual(
      [3, 4, 5, 6, 7, 8, 9].map((n) => `Photo ${n}, ${n} of 10`),
    );
    expect(root.querySelector('.viewer-strip')!.getAttribute('aria-label')).toBe('Photos nearby');
    const current = strip(root).find((one) => one.getAttribute('aria-current') === 'true')!;
    expect(current.getAttribute('aria-label')).toBe('Photo 6, 6 of 10');
    const first = strip(root)[0];
    await settle(() => first.click());
    expect(onIndex.mock.calls).toEqual([[2]]);
    // Moved with the shown one; the same item keeps its button.
    expect(strip(root)[0].getAttribute('aria-label')).toBe('Photo 1, 1 of 10');
    expect(strip(root)).toContain(first);
    // The shown one asks for nothing.
    await settle(() => strip(root).find((one) => one.getAttribute('aria-current'))!.click());
    expect(onIndex).toHaveBeenCalledTimes(1);
  });

  it('shows four on a full screen', async () => {
    fullScreen = true;
    const { root } = await show(items, 9);
    expect(strip(root).map((one) => one.getAttribute('aria-label'))).toEqual(
      [7, 8, 9, 10].map((n) => `Photo ${n}, ${n} of 10`),
    );
  });

  it('places its window at the ends', () => {
    expect(stripWindow(10, 0, 7)).toEqual([0, 7]);
    expect(stripWindow(10, 9, 7)).toEqual([3, 10]);
    expect(stripWindow(10, 5, 4)).toEqual([4, 8]);
    expect(stripWindow(3, 1, 7)).toEqual([0, 3]);
  });

  it('shows the saved photos and the kind of the others, and a thumbnail that fails reports where it is shared', async () => {
    const mine = itemOf(1);
    const other = itemOf(2, { photo: null, thumb: null, kind: 'pet_waste' });
    // A pin's: another link than its picture.
    const pin = itemOf(3, { picture: 'loading' });
    const { root, onFail } = await show([mine, other, pin]);
    const [first, second, third] = strip(root);
    expect(first.querySelector('img')!.getAttribute('src')).toBe(mine.thumb);
    expect(first.querySelector('img')!.getAttribute('loading')).toBe('lazy');
    expect(second.querySelector('img')).toBeNull();
    expect(second.querySelector<HTMLElement>('.viewer-kind')!.style.background).not.toBe('');
    await settle(() => first.querySelector('img')!.dispatchEvent(new Event('error')));
    expect(onFail.mock.calls).toEqual([[mine]]);
    await settle(() => third.querySelector('img')!.dispatchEvent(new Event('error')));
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(strip(root)[2].querySelector('img')).toBeNull();
    expect(strip(root)[2].querySelector('.viewer-kind')).not.toBeNull();
  });

  it('tries a new link of a thumbnail whose old one failed', async () => {
    const pin = itemOf(3, { picture: 'loading' });
    const { root, update } = await show([itemOf(1), pin]);
    await settle(() => strip(root)[1].querySelector('img')!.dispatchEvent(new Event('error')));
    expect(strip(root)[1].querySelector('img')).toBeNull();
    await update([itemOf(1), pin], 0);
    expect(strip(root)[1].querySelector('img')).toBeNull();
    await update([itemOf(1), { ...pin, thumb: '/photo/3?authSig=new' }], 0);
    expect(strip(root)[1].querySelector('img')!.getAttribute('src')).toBe('/photo/3?authSig=new');
  });

  it('shows what the picture says for a shared link that is retried or failed', async () => {
    const { root } = await show([itemOf(1, { picture: 'retrying' }), itemOf(2, { picture: 'failed' })]);
    const [first, second] = strip(root);
    expect(first.querySelector('img')).toBeNull();
    expect(first.querySelector('.viewer-kind')).toBeNull();
    expect(second.querySelector('.viewer-kind')).not.toBeNull();
  });
});

describe('the viewer in its place on the page', () => {
  it('is the same viewer without a dialog, a way out, steps or a strip: the picture, then the title', async () => {
    const openLarge = vi.fn();
    const { root, onIndex } = await show([itemOf(1), itemOf(2)], 0, { mode: 'inline', openLarge });
    const inline = root.querySelector<HTMLElement>('.media-viewer.inline')!;
    expect(root.querySelector('dialog')).toBeNull();
    expect(inline.getAttribute('aria-labelledby')).toBe(inline.querySelector('h2')!.id);
    expect(root.querySelector('.viewer-close')).toBeNull();
    expect(root.querySelector('.viewer-back')).toBeNull();
    // Beside the grid, as the board photos-wide draws it: no glyph of the kind,
    // no Previous, Next, position or strip.
    expect(root.querySelector('.viewer-kind')).toBeNull();
    expect(root.querySelector('.viewer-step')).toBeNull();
    expect(position(root)).toBeUndefined();
    expect(strip(root)).toEqual([]);
    expect([...inline.querySelector('.viewer')!.children].map((child) => child.className)).toEqual([
      'viewer-frame',
      'viewer-title',
      'viewer-row',
    ]);
    // "Open full view", in the corner of the picture.
    const large = named(root, 'Open full view');
    expect(large.closest('.viewer-frame')).not.toBeNull();
    expect(large.querySelector('path')!.getAttribute('d')).toBe(ICONS.openLarge);
    await settle(() => large.click());
    expect(openLarge).toHaveBeenCalledTimes(1);
    // The arrow keys still step, from inside it.
    await settle(() =>
      byText(root, 'Delete')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })),
    );
    expect(onIndex).toHaveBeenCalledWith(1);
  });

  it('has no Open full view where the caller gives none', async () => {
    const { root } = await show([itemOf(1)], 0, { mode: 'inline' });
    expect(named(root, 'Open full view')).toBeNull();
  });

  it('takes the refusal it showed away when it shows another photo or goes', async () => {
    const { root, actions, update } = await show([itemOf(1), itemOf(2)], 0, { mode: 'inline' });
    actions.star.mockResolvedValueOnce('unavailable');
    await settle(() => byText(root, 'Add to favorites')!.click());
    expect(root.querySelector('.notice')!.textContent).toBe('The change could not be saved. Try again.');
    // One for the other photo, which it did not show, stays.
    actions.changes.refuse('uid-2', 'unknown');
    await update([itemOf(1), itemOf(2)], 1);
    expect(actions.changes.refused.has('uid-1')).toBe(false);
    expect(lines()).toContain(
      'roborock-dashboard-card: %s; %s refusals it showed cleared viewer: another photo shown inline 1',
    );
    // Shown now: it goes with the viewer.
    expect(root.querySelector('.notice')!.textContent).toBe('The change could not be saved. Try again.');
    await act(() => render(null, root));
    expect(actions.changes.refused.has('uid-2')).toBe(false);
    expect(lines()).toContain(
      'roborock-dashboard-card: %s; %s refusals it showed cleared viewer: the inline photo went 1',
    );
  });

  it('neither counts nor clears a refusal while an overlay covers it', async () => {
    const { root, actions, update } = await show([itemOf(1), itemOf(2)], 0, { mode: 'inline', covered: true });
    actions.changes.refuse('uid-1', 'unavailable');
    await settle();
    expect(root.querySelector('.notice')!.textContent).toBe('The change could not be saved. Try again.');
    await update([itemOf(1), itemOf(2)], 1);
    await act(() => render(null, root));
    expect(actions.changes.refused.get('uid-1')).toBe('unavailable');
  });

  it('leaves a refusal it showed to the overlay that covered it since, when it goes', async () => {
    const { root, actions, cover } = await show([itemOf(1), itemOf(2)], 0, { mode: 'inline' });
    actions.star.mockResolvedValueOnce('unavailable');
    await settle(() => byText(root, 'Add to favorites')!.click());
    expect(root.querySelector('.notice')!.textContent).toBe('The change could not be saved. Try again.');
    // "Open full view" covers it, then the card narrows and the inline viewer
    // goes: the overlay still shows the refusal and takes it with it.
    await cover(true);
    await act(() => render(null, root));
    expect(actions.changes.refused.get('uid-1')).toBe('unavailable');
    expect(lines()).not.toContain(
      'roborock-dashboard-card: %s; %s refusals it showed cleared viewer: the inline photo went 1',
    );
  });

  it('is empty without an item', async () => {
    const { root } = await show([], 0, { mode: 'inline' });
    expect(root.querySelector('.media-viewer.inline')!.textContent).toBe('');
    expect(root.querySelector('.media-viewer')!.hasAttribute('aria-labelledby')).toBe(false);
  });
});

describe('the overlay of the viewer', () => {
  it('fades its bottom edge while more lies below, as it scrolls and as the window changes', async () => {
    const { dialog } = await show([itemOf(1)]);
    const box = dialog();
    const sizes = { top: 0, client: 300, scroll: 600 };
    Object.defineProperty(box, 'scrollTop', { get: () => sizes.top, configurable: true });
    Object.defineProperty(box, 'clientHeight', { get: () => sizes.client, configurable: true });
    Object.defineProperty(box, 'scrollHeight', { get: () => sizes.scroll, configurable: true });
    await settle(() => box.dispatchEvent(new Event('scroll')));
    expect(box.hasAttribute('data-more')).toBe(true);
    sizes.top = 300;
    await settle(() => box.dispatchEvent(new Event('scroll')));
    expect(box.hasAttribute('data-more')).toBe(false);
    sizes.top = 0;
    await settle(() => window.dispatchEvent(new Event('resize')));
    expect(box.hasAttribute('data-more')).toBe(true);
  });

  it('tells the caller when it closed, with its dialog', async () => {
    const { dialog, onClose } = await show([itemOf(1)]);
    await settle(() => dialog().close());
    expect(onClose.mock.calls).toEqual([[1, dialog()]]);
  });
});

describe('the picture of the card', () => {
  it('shows its link, or an empty frame, or what the caller gives once it failed', async () => {
    const onFail = vi.fn();
    const root = await mount(
      <>
        <Picture url="/a" alt="A" lazy state="shown" onFail={onFail} />
        <Picture url="/b" alt="B" state="retrying" onFail={onFail} fallback="gone" />
        <Picture url="/c" alt="C" state="failed" onFail={onFail} fallback="gone" />
        <Picture url="/d" alt="D" state="failed" onFail={onFail} />
      </>,
    );
    expect(texts(root, '.photo-frame')).toEqual(['', '', 'gone', '']);
    const img = root.querySelector('img')!;
    expect(img.getAttribute('loading')).toBe('lazy');
    await settle(() => img.dispatchEvent(new Event('error')));
    expect(onFail).toHaveBeenCalledTimes(1);
  });
});
