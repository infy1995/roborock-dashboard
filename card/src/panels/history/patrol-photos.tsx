// The photos of a patrol, under its map: the button that asks the vacuum for them,
// the only thing here that does, then a row of thumbnails, which open the viewer of
// the card. The integration asks for one place where the vacuum took photos at a
// time, so a tap asks for one place after another and shows what came. A place the
// vacuum has no photos of any more is left out, one whose photos did not come is kept
// for another tap. Nothing is asked again without a tap, and nothing is saved.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { DashboardData, PanelProps } from '../../card/panels';
import type { RecordPayload } from '../../data/types';
import { typeName } from '../../format/labels';
import { ActionButton } from '../../ui/controls';
import { focusFirstIfLost, held, holdsFocus, useFocusFallback } from '../../ui/focus';
import { type MediaItem, MediaViewer, Picture } from '../../ui/media-viewer';
import { InfoLine } from '../../ui/no-map-line';

/** What became of the last tap: why it stopped, photos that did not come, or one that did not load since. */
type Trouble = 'busy' | 'unavailable' | 'not_sent' | 'not_loaded';

/** What ends a tap at once. No record or map in Home Assistant (`not_found`) does not say that the vacuum has no photos. */
const refusalOf = (code: string): Trouble => (code === 'busy' ? 'busy' : 'unavailable');

/**
 * So many places in a row without photos end a tap: a vacuum that does not know the
 * request answers so to each, and must not get one for every place.
 */
const MISSES = 2;

/** The button, which gives the focus to the first photo that took its place, else to the block. */
function ShowPhotos({ label, waiting, onPress }: { label: string; waiting: boolean; onPress(): void }) {
  const button = useRef<HTMLButtonElement>(null);
  useFocusFallback(
    button,
    (root) => [root.querySelector<HTMLElement>('.patrol-photos .viewer-strip-item'), held(root, '.patrol-photos')],
    (next) => ['roborock-dashboard-card: patrol photos: the focused button went; the focus goes to %s', next ? 'the photos' : 'nothing'],
  );
  return (
    <ActionButton
      class="control patrol-photos-ask"
      icon="photos"
      label={label}
      disabled={waiting}
      pending={waiting}
      buttonRef={button}
      onPress={onPress}
    />
  );
}

export function PatrolPhotos({
  record,
  counts,
  data,
  t,
  language,
}: Pick<PanelProps, 't' | 'language'> & {
  record: RecordPayload;
  /** How many photos each place has; a place is asked for by its position here. */
  counts: readonly number[];
  data: Pick<DashboardData, 'patrolPhotos'>;
}) {
  // The links that came, by place, and the places whose photos the vacuum has no more.
  const [came, setCame] = useState<ReadonlyMap<number, readonly string[]>>(new Map());
  const [missing, setMissing] = useState<ReadonlySet<number>>(new Set());
  // Asked last where photos did not come, so that they do not hold back the others.
  const [unsent, setUnsent] = useState<ReadonlySet<number>>(new Set());
  const [waiting, setWaiting] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [opened, setOpened] = useState<{ key: string; showing: number } | null>(null);
  const showings = useRef(0);
  // The patrol was closed, or another one opened: what comes is dropped, and no place follows.
  const ended = useRef(false);
  useEffect(() => () => void (ended.current = true), []);

  const places = [...counts.keys()];
  const left = places.filter((place) => !came.has(place) && !missing.has(place));
  const count = left.reduce((sum, place) => sum + counts[place], 0);

  // The thumbnails of a place, or the view of one of them, go with a picture that did
  // not load: a focus that is lost with them goes to the button that came back. (The
  // browser gives that of the view to the photo it was opened from, while that is there.)
  const block = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  useLayoutEffect(() => {
    if (!hadFocus.current) {
      return;
    }
    hadFocus.current = false;
    const root = block.current!.getRootNode() as Document | ShadowRoot;
    const next = focusFirstIfLost([root.querySelector<HTMLElement>('.patrol-photos-ask'), held(root, '.patrol-photos')]);
    if (next) {
      console.debug('roborock-dashboard-card: patrol photos: the focused photo went; the focus goes to %s', next === block.current ? 'the block' : 'the button');
    }
  });

  const ask = async () => {
    if (waiting) {
      return;
    }
    setWaiting(true);
    setTrouble(null);
    let misses = 0;
    const order = [...left.filter((place) => !unsent.has(place)), ...left.filter((place) => unsent.has(place))];
    for (const [index, place] of order.entries()) {
      console.debug('roborock-dashboard-card: patrol photos: asking for place %s of %s', index + 1, left.length);
      const answer = await data.patrolPhotos(record.record_id, place);
      if (ended.current) {
        console.debug('roborock-dashboard-card: patrol photos: the patrol was closed; answer dropped');
        return;
      }
      if ('code' in answer) {
        if (answer.code === 'not_sent') {
          console.debug('roborock-dashboard-card: patrol photos: those of place %s of %s did not come', index + 1, left.length);
          setUnsent((old) => new Set(old).add(place));
          setTrouble('not_sent');
        } else if (answer.code === 'no_photo') {
          console.debug('roborock-dashboard-card: patrol photos: none of place %s of %s any more', index + 1, left.length);
          setMissing((old) => new Set(old).add(place));
        } else {
          const why = refusalOf(answer.code);
          console.debug('roborock-dashboard-card: patrol photos: stopped, %s (%s)', why, answer.code);
          setTrouble(why);
          break;
        }
        misses += 1;
        if (misses === MISSES) {
          console.debug('roborock-dashboard-card: patrol photos: stopped, %s places in a row had none', MISSES);
          break;
        }
        continue;
      }
      misses = 0;
      setCame((old) => new Map(old).set(place, answer.urls));
    }
    setWaiting(false);
  };

  const kind = typeName('clean_type', record.clean_type, t, record.raw_clean_type);
  const items = places.flatMap((place) =>
    (came.get(place) ?? []).map((url, number): MediaItem & { place: number; url: string } => ({
      key: `${place} ${number}`,
      place,
      url,
      kind: null,
      title: kind,
      accuracy: null,
      // When the patrol began: the vacuum tells no time of a photo.
      seen: record.begin === null ? null : Date.parse(record.begin) / 1000,
      picture: { url },
      photo: undefined,
      thumb: url,
    })),
  );
  /** A picture that did not load, as its link is no longer good: its place may be asked for again. */
  const failed = (place: number) => {
    hadFocus.current = holdsFocus(block.current);
    console.debug('roborock-dashboard-card: patrol photos: a picture did not load; its place may be asked for again');
    setCame((old) => {
      const next = new Map(old);
      next.delete(place);
      return next;
    });
    setTrouble('not_loaded');
  };
  const show = (key: string) => setOpened({ key, showing: (showings.current += 1) });

  const gone = left.length === 0 && items.length === 0;
  // A place may also have fewer than the map counted.
  const fewer = missing.size > 0 || [...came].some(([place, urls]) => urls.length < counts[place]);
  const someGone = fewer && !gone && !waiting;
  const said = (): string => {
    switch (trouble) {
      case 'busy':
      case 'unavailable':
        return t(`viewer.${trouble}`);
      // While a tap goes on only the button speaks: it is not known yet what comes.
      case 'not_loaded':
        return waiting ? '' : t('details.photos_not_loaded');
      case 'not_sent':
        return waiting ? '' : t(items.length > 0 ? 'details.photos_some_not_sent' : 'details.photos_not_sent');
      case null:
        return someGone ? t('details.photos_some_gone') : '';
    }
  };
  return (
    <div class="patrol-photos" ref={block}>
      {items.length > 0 && (
        // The line gives its place to the button while there is one, so that the block keeps its height.
        <>
          <div class="patrol-photos-rows" data-scroll-name={t('region.photos')}>
            <div class="viewer-strip" role="group" aria-label={t('region.photos')}>
              {items.map((item, index) => (
                <button
                  key={item.key}
                  type="button"
                  class="viewer-strip-item"
                  aria-label={t('details.photo_of', { index: index + 1, count: items.length })}
                  onClick={() => show(item.key)}
                >
                  <Picture url={item.url} alt="" state="shown" onFail={() => failed(item.place)} />
                </button>
              ))}
            </div>
          </div>
          {count === 0 && <p class="past-map-note control-note">{t('details.photos_not_saved')}</p>}
        </>
      )}
      {gone && <InfoLine>{t('details.photos_gone')}</InfoLine>}
      <div class="patrol-photos-foot">
        {count > 0 && (
          <ShowPhotos
            label={waiting ? t('details.photos_loading') : t('details.show_photos', { n: count })}
            waiting={waiting}
            onPress={() => void ask()}
          />
        )}
        <p class="patrol-photos-said" role="status">
          {said()}
        </p>
      </div>
      <MediaViewer
        items={items}
        index={opened ? items.findIndex((item) => item.key === opened.key) : -1}
        showing={opened?.showing ?? 0}
        onIndex={(next) => show(items[next].key)}
        mode="overlay"
        // A view opened since then stays.
        onClose={(closed) => setOpened((now) => (now && now.showing !== closed ? now : null))}
        onFail={(item) => failed(items.find((one) => one.key === item.key)!.place)}
        back="map"
        t={t}
        language={language}
      />
    </div>
  );
}
