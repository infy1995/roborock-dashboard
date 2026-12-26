import { render } from 'preact';
import { act } from 'preact/test-utils';
import record from '../../../../tests/fixtures/websocket/record.json';
import type { DashboardData } from '../../card/panels';
import type { RecordPayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { createTranslator } from '../../i18n';
import { mount, settle } from '../../testing/fake-hass';
import { PatrolPhotos } from './patrol-photos';

type Answer = Awaited<ReturnType<DashboardData['patrolPhotos']>>;

const patrol = {
  ...(record as unknown as RecordPayload),
  record_id: 1700090000,
  clean_type: 'video_patrol',
  patrol: true,
} as RecordPayload;

let debug: ReturnType<typeof vi.spyOn>;
/** The places asked for, with what answers each. */
let asked: { recordId: number; place: number; answer(answer: Answer): Promise<void> }[];

beforeEach(() => {
  asked = [];
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});

afterEach(async () => {
  await act(() => {
    for (const child of document.body.children) {
      render(null, child as HTMLElement);
    }
  });
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const patrolPhotos: DashboardData['patrolPhotos'] = (recordId, place) =>
  new Promise((resolve) => {
    asked.push({
      recordId,
      place,
      answer: (answer) =>
        act(async () => {
          resolve(answer);
          await settle();
        }),
    });
  });

const element = (counts: number[], language = 'en') => (
  <PatrolPhotos record={patrol} counts={counts} data={{ patrolPhotos }} t={createTranslator(language)} language={language} />
);
const show = (counts: number[], language?: string) => mount(element(counts, language));

const link = (place: number, number = 0) => `/photo/${place}-${number}?authSig=s`;
const button = (root: ParentNode) => root.querySelector<HTMLButtonElement>('.patrol-photos-ask');
const label = (root: ParentNode) => button(root)?.textContent;
const thumbs = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.patrol-photos-rows > .viewer-strip > button')];
const links = (root: ParentNode) => thumbs(root).map((one) => one.querySelector('img')!.getAttribute('src'));
const said = (root: ParentNode) => root.querySelector('.patrol-photos-said')!.textContent;
const info = (root: ParentNode) => root.querySelector('.info-line')?.textContent;
const dialog = (root: ParentNode) => root.querySelector<HTMLDialogElement>('dialog')!;
const tap = (target: HTMLElement) => act(() => target.click());
const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));
const noLoad = (image: Element) => act(() => void image.dispatchEvent(new Event('error')));

it('asks for nothing until a tap, then for one place after another, and shows what came', async () => {
  const root = await show([1, 2]);
  expect(label(root)).toBe('Show photos (3)');
  expect(asked).toEqual([]);

  await tap(button(root)!);
  expect(asked.map(({ recordId, place }) => [recordId, place])).toEqual([[patrol.record_id, 0]]);
  expect(label(root)).toBe('Getting the photos from the vacuum…');
  expect(button(root)!.getAttribute('aria-disabled')).toBe('true');
  // A second tap asks for nothing more.
  await tap(button(root)!);
  expect(asked).toHaveLength(1);

  await asked[0].answer({ urls: [link(0)] });
  expect(links(root)).toEqual([link(0)]);
  expect(asked.map(({ place }) => place)).toEqual([0, 1]);
  expect(label(root)).toBe('Getting the photos from the vacuum…');
  // The button has the place of that line meanwhile.
  expect(root.querySelector('.control-note')).toBeNull();

  await asked[1].answer({ urls: [link(1), link(1, 1)] });
  expect(links(root)).toEqual([link(0), link(1), link(1, 1)]);
  expect(thumbs(root).map((one) => one.getAttribute('aria-label'))).toEqual(['Photo 1 of 3', 'Photo 2 of 3', 'Photo 3 of 3']);
  expect(root.querySelector('.control-note')!.textContent).toBe('The photos are not saved in Home Assistant.');
  expect(button(root)).toBeNull();
  expect(said(root)).toBe('');
  expect(asked).toHaveLength(2);
});

it.each([
  ['busy', 'The vacuum is busy. Try again in a moment.'],
  ['unavailable', 'The photo is not available now'],
  ['connection_lost', 'The photo is not available now'],
  // Gone from Home Assistant, which says nothing of the vacuum.
  ['not_found', 'The photo is not available now'],
])('stops at the refusal %s, says it, and leaves the button for the rest', async (code, text) => {
  const root = await show([1, 2, 4]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  await asked[1].answer({ code });
  expect(asked).toHaveLength(2);
  expect(said(root)).toBe(text);
  expect(links(root)).toEqual([link(0)]);
  expect(label(root)).toBe('Show photos (6)');
  // The button is there still, so the line that has its place is not.
  expect(root.querySelector('.control-note')).toBeNull();

  // The next tap goes on with the rest, and the words of the refusal go.
  await tap(button(root)!);
  expect(said(root)).toBe('');
  expect(asked.map(({ place }) => place)).toEqual([0, 1, 1]);
});

const NOT_LOADED = 'A photo could not be loaded, try again';
const SOME_GONE = 'The vacuum no longer has some of the photos of this patrol.';

it.each([1, 2])('says that the vacuum has the photos no more, of %s places, without the button', async (places) => {
  const root = await show(Array<number>(places).fill(1));
  await tap(button(root)!);
  for (let place = 0; place < places; place += 1) {
    expect(info(root)).toBeUndefined();
    await asked[place].answer({ code: 'no_photo' });
  }
  expect(info(root)).toBe('The vacuum no longer has the photos of this patrol.');
  expect(said(root)).toBe('');
  expect(button(root)).toBeNull();
});

it('goes on past a place without photos, in the same tap, and says that some are gone', async () => {
  const root = await show([1, 2, 4, 1, 1]);
  await tap(button(root)!);
  await asked[0].answer({ code: 'no_photo' });
  expect(said(root)).toBe('');
  await asked[1].answer({ urls: [link(1), link(1, 1)] });
  // Not two in a row: the photos between them count.
  await asked[2].answer({ code: 'no_photo' });
  await asked[3].answer({ urls: [link(3)] });
  await asked[4].answer({ code: 'no_photo' });
  expect(asked.map(({ place }) => place)).toEqual([0, 1, 2, 3, 4]);
  expect(links(root)).toEqual([link(1), link(1, 1), link(3)]);
  expect(info(root)).toBeUndefined();
  expect(said(root)).toBe(SOME_GONE);
  expect(button(root)).toBeNull();
});

it('stops after two places in a row without photos, and keeps the button for the rest', async () => {
  const root = await show([1, 2, 4, 5]);
  await tap(button(root)!);
  await asked[0].answer({ code: 'no_photo' });
  await asked[1].answer({ code: 'no_photo' });
  expect(asked).toHaveLength(2);
  expect(info(root)).toBeUndefined();
  expect(said(root)).toBe(SOME_GONE);
  expect(label(root)).toBe('Show photos (9)');
  // Another tap has two of its own, and never the ones that are gone.
  await tap(button(root)!);
  await asked[2].answer({ code: 'no_photo' });
  expect(asked.map(({ place }) => place)).toEqual([0, 1, 2, 3]);
});

it('keeps a place whose photos did not come, and asks for it after the others', async () => {
  const root = await show([1, 1, 1, 1]);
  await tap(button(root)!);
  await asked[0].answer({ code: 'not_sent' });
  expect(said(root)).toBe('');
  // Two in a row of either kind end the tap.
  await asked[1].answer({ code: 'no_photo' });
  expect(asked).toHaveLength(2);
  expect(info(root)).toBeUndefined();
  expect(said(root)).toBe('The vacuum did not send the photos, try again');
  expect(label(root)).toBe('Show photos (3)');

  await tap(button(root)!);
  expect(said(root)).toBe('');
  await asked[2].answer({ urls: [link(2)] });
  await asked[3].answer({ urls: [link(3)] });
  await asked[4].answer({ code: 'not_sent' });
  expect(asked.map(({ place }) => place)).toEqual([0, 1, 2, 3, 0]);
  expect(said(root)).toBe('The vacuum did not send all the photos, try again');
  expect(label(root)).toBe('Show photos (1)');

  await tap(button(root)!);
  await asked[5].answer({ urls: [link(0)] });
  expect(button(root)).toBeNull();
  expect(said(root)).toBe(SOME_GONE);
});

it('says that some are gone when a place has fewer than were counted', async () => {
  const root = await show([3]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  expect(said(root)).toBe(SOME_GONE);
  expect(button(root)).toBeNull();
});

it('says a refusal in place of that some are gone', async () => {
  const root = await show([1, 1]);
  await tap(button(root)!);
  await asked[0].answer({ code: 'no_photo' });
  await asked[1].answer({ code: 'busy' });
  expect(said(root)).toBe('The vacuum is busy. Try again in a moment.');
  expect(label(root)).toBe('Show photos (1)');
});

it('goes on asking when a photo that came does not load meanwhile', async () => {
  const root = await show([1, 1]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  await noLoad(thumbs(root)[0].querySelector('img')!);
  expect(label(root)).toBe('Getting the photos from the vacuum…');
  await tap(button(root)!);
  expect(asked).toHaveLength(2);
  await asked[1].answer({ urls: [link(1)] });
  expect(label(root)).toBe('Show photos (1)');
});

it('says of a photo that did not load, in place of a refusal, until the next tap', async () => {
  const root = await show([1, 1]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  await asked[1].answer({ code: 'busy' });
  expect(said(root)).toBe('The vacuum is busy. Try again in a moment.');
  await noLoad(thumbs(root)[0].querySelector('img')!);
  expect(said(root)).toBe(NOT_LOADED);
  expect(label(root)).toBe('Show photos (2)');
  await tap(button(root)!);
  expect(said(root)).toBe('');
});

it('keeps a photo that was opened as the one before it closed', async () => {
  const root = await show([2]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0), link(0, 1)] });
  await tap(thumbs(root)[0]);
  const view = dialog(root);
  await act(async () => {
    thumbs(root)[1].click();
    view.close();
    await settle();
  });
  expect(view.open).toBe(true);
  expect(view.querySelector('.viewer-picture img')!.getAttribute('src')).toBe(link(0, 1));
});

it('asks for no further place once the patrol is closed', async () => {
  const root = await show([1, 1]);
  await tap(button(root)!);
  await act(() => render(null, root));
  await asked[0].answer({ urls: [link(0)] });
  expect(asked).toHaveLength(1);
  expect(lines()).toContain('roborock-dashboard-card: patrol photos: the patrol was closed; answer dropped');
});

it('offers the place of a picture that did not load again', async () => {
  const root = await show([1, 2]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  await asked[1].answer({ urls: [link(1), link(1, 1)] });
  await noLoad(thumbs(root)[1].querySelector('img')!);
  expect(links(root)).toEqual([link(0)]);
  expect(label(root)).toBe('Show photos (2)');
  // Nothing is asked by itself.
  expect(asked).toHaveLength(2);
  await tap(button(root)!);
  expect(asked.at(-1)!.place).toBe(1);
});

it('does not say that all are gone when a photo that came does not load', async () => {
  const root = await show([1, 1]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  await asked[1].answer({ code: 'no_photo' });
  await noLoad(thumbs(root)[0].querySelector('img')!);
  expect(info(root)).toBeUndefined();
  expect(label(root)).toBe('Show photos (1)');
});

it('opens the viewer, without a star, a delete or a word on saving, and steps in it', async () => {
  const root = await show([2]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0), link(0, 1)] });
  await tap(thumbs(root)[0]);
  const view = dialog(root);
  expect(view.open).toBe(true);
  expect(view.querySelector('h2')!.textContent).toBe('Video patrol');
  // When the patrol began, as its headline says it.
  expect(view.querySelector('.viewer-line')!.textContent).toContain(formatTime(patrol.begin));
  const large = () => view.querySelector('.viewer-picture img')!.getAttribute('src');
  expect(large()).toBe(link(0));
  expect(view.querySelector('.viewer-row, .pill, .viewer-kind')).toBeNull();
  expect(view.textContent).not.toContain('not saved');
  await tap(view.querySelector<HTMLButtonElement>('[aria-label="Next photo"]')!);
  expect(large()).toBe(link(0, 1));
  expect(asked).toHaveLength(1);

  await act(() => view.close());
  expect(view.open).toBe(false);
  // One that no longer loads closes the view, and the button is there again.
  await tap(thumbs(root)[1]);
  await noLoad(view.querySelector('.viewer-picture img')!);
  expect(view.open).toBe(false);
  expect(label(root)).toBe('Show photos (2)');
  expect(said(root)).toBe(NOT_LOADED);
});

it.each(['opened', 'a thumbnail'])('gives the focus to the button when the photo does not load (%s)', async (which) => {
  const root = await show([1, 1]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  await asked[1].answer({ urls: [link(1)] });
  thumbs(root)[0].focus();
  const view = dialog(root);
  if (which !== 'a thumbnail') {
    await tap(thumbs(root)[0]);
    view.querySelector<HTMLElement>('button')!.focus();
  }
  await noLoad((which === 'a thumbnail' ? thumbs(root)[0] : view.querySelector('.viewer-picture')!).querySelector('img')!);
  expect(view.open).toBe(false);
  expect(document.activeElement).toBe(button(root));
  expect(said(root)).toBe(NOT_LOADED);
});

it('says nothing of a photo that does not load before the tap ends, and pulls the focus only once', async () => {
  const root = await show([1, 1, 1]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  thumbs(root)[0].focus();
  await noLoad(thumbs(root)[0].querySelector('img')!);
  expect(document.activeElement).toBe(button(root));
  expect(said(root)).toBe('');
  (document.activeElement as HTMLElement).blur();
  await asked[1].answer({ urls: [link(1)] });
  expect(thumbs(root)).toHaveLength(1);
  expect(document.activeElement).toBe(document.body);
  await asked[2].answer({ urls: [link(2)] });
  expect(said(root)).toBe(NOT_LOADED);
  expect(document.activeElement).toBe(document.body);
});

it('takes no focus from elsewhere when a photo does not load', async () => {
  const root = await show([1]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  (document.activeElement as HTMLElement).blur();
  await noLoad(thumbs(root)[0].querySelector('img')!);
  expect(document.activeElement).toBe(document.body);
});

it('gives the focus of the button to the first photo that came', async () => {
  const root = await show([1]);
  button(root)!.focus();
  await tap(button(root)!);
  expect(document.activeElement).toBe(button(root));
  await asked[0].answer({ urls: [link(0)] });
  expect(document.activeElement).toBe(thumbs(root)[0]);
});

it('gives the focus of the button to the block where no photo came', async () => {
  const root = await show([1]);
  button(root)!.focus();
  await tap(button(root)!);
  await asked[0].answer({ code: 'no_photo' });
  expect(document.activeElement!.className).toBe('patrol-photos');
});

it('logs neither a link nor the patrol', async () => {
  const root = await show([1, 1]);
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  await asked[1].answer({ code: 'busy' });
  await noLoad(thumbs(root)[0].querySelector('img')!);
  const log = lines().join('\n');
  expect(log).toContain('patrol photos: stopped, %s (%s) busy busy');
  expect(log).not.toContain('authSig');
  expect(log).not.toContain(String(patrol.record_id));
});

it('says it in Polish', async () => {
  const root = await show([1, 1], 'pl');
  expect(label(root)).toBe('Pokaż zdjęcia (2)');
  await tap(button(root)!);
  expect(label(root)).toBe('Pobieram zdjęcia z robota…');
  await asked[0].answer({ urls: [link(0)] });
  await asked[1].answer({ urls: [link(1)] });
  expect(said(root)).toBe('');
  expect(root.querySelector('.control-note')!.textContent).toBe('Zdjęcia nie są zapisywane w Home Assistancie.');
  expect(thumbs(root)[0].getAttribute('aria-label')).toBe('Zdjęcie 1 z 2');
});

it('says in Polish that photos did not come or load', async () => {
  const root = await show([1, 1], 'pl');
  await tap(button(root)!);
  await asked[0].answer({ code: 'not_sent' });
  await asked[1].answer({ code: 'not_sent' });
  expect(said(root)).toBe('Robot nie przysłał zdjęć, spróbuj ponownie');
  await tap(button(root)!);
  await asked[2].answer({ urls: [link(0)] });
  await asked[3].answer({ code: 'not_sent' });
  expect(said(root)).toBe('Robot nie przysłał wszystkich zdjęć, spróbuj ponownie');
  await noLoad(thumbs(root)[0].querySelector('img')!);
  expect(said(root)).toBe('Nie udało się wczytać zdjęcia, spróbuj ponownie');
});

it('says in Polish that some are gone', async () => {
  const root = await show([1, 1], 'pl');
  await tap(button(root)!);
  await asked[0].answer({ urls: [link(0)] });
  await asked[1].answer({ code: 'no_photo' });
  expect(said(root)).toBe('Robot nie ma już części zdjęć z tego patrolu.');
});
