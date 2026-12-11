// Obstacle photos for the demo: drawings, never real photos. Each is an inline
// SVG picture of 4:3 but one, a floor seen from the robot with one thing on it.
import type { Photo } from '../src/data/types';

/** What each photo shows, in turn, with its code as the robot would send it. */
const KINDS: { type: string; code: number | null }[] = [
  { type: 'pet', code: 49 },
  { type: 'cords', code: 48 },
  { type: 'shoe', code: 2 },
  { type: 'plastic_bag', code: 69 },
  { type: 'power_strip', code: 5 },
  { type: 'pet', code: 50 },
  { type: 'fabric', code: 10 },
  { type: 'wire', code: 0 },
  { type: 'scale', code: 9 },
  { type: 'shoe', code: 2 },
  { type: 'unknown', code: 99 },
  { type: 'obstacle', code: null },
];

const FLOORS = [
  // Wooden planks.
  '<rect width="640" height="480" fill="#b48a60"/>' +
    '<path d="M0 96H640M0 192H640M0 288H640M0 384H640M140 0V96M420 96V192M260 192V288M520 288V384M90 384V480" stroke="#94704b" stroke-width="3"/>',
  // Tiles.
  '<rect width="640" height="480" fill="#d8d3ca"/>' +
    '<path d="M0 120H640M0 240H640M0 360H640M160 0V480M320 0V480M480 0V480" stroke="#bdb6aa" stroke-width="4"/>',
  // A carpet.
  '<rect width="640" height="480" fill="#7d8494"/>' +
    '<path d="M0 40H640M0 80H640M0 120H640M0 160H640M0 200H640M0 240H640M0 280H640M0 320H640M0 360H640M0 400H640M0 440H640" stroke="#737a89" stroke-width="2"/>',
];

const COATS = ['#e3a35f', '#55595f', '#efe9df', '#3d332d'];

/** The thing on the floor; `n` varies its colour. */
function thing(type: string, n: number): string {
  const coat = COATS[n % COATS.length];
  switch (type) {
    case 'pet':
      return (
        `<g fill="${coat}"><ellipse cx="340" cy="300" rx="150" ry="72"/>` +
        '<circle cx="205" cy="262" r="56"/>' +
        '<path d="M165 225l8-52 38 34zM225 210l30-44 12 50z"/>' +
        '<path d="M480 310c60 10 70 60 20 80" fill="none" stroke="' +
        coat +
        '" stroke-width="22" stroke-linecap="round"/></g>' +
        '<circle cx="188" cy="255" r="6" fill="#222"/><circle cx="222" cy="255" r="6" fill="#222"/>'
      );
    case 'shoe':
      return (
        '<path d="M150 330q12-80 95-90l70-12q40-4 70 30l100 22q46 10 46 50v18H150z" fill="' +
        ['#c0392b', '#2c3e50', '#f5f5f5', '#16a085'][n % 4] +
        '"/><rect x="150" y="348" width="381" height="22" rx="8" fill="#fafafa"/>' +
        '<path d="M270 262l20 34M300 256l20 34M330 254l20 34" stroke="#ddd" stroke-width="6"/>'
      );
    case 'cords':
    case 'wire':
      return (
        '<path d="M-10 330C120 250 200 420 330 330S520 230 650 300" fill="none" stroke="#1f1f1f" stroke-width="16" stroke-linecap="round"/>' +
        (type === 'cords'
          ? '<path d="M-10 380C150 330 230 450 380 370S560 330 650 380" fill="none" stroke="#f0f0f0" stroke-width="12" stroke-linecap="round"/>'
          : '')
      );
    case 'power_strip':
      return (
        '<g transform="rotate(-8 320 300)"><rect x="150" y="260" width="340" height="86" rx="14" fill="#f4f4f4"/>' +
        '<circle cx="215" cy="303" r="18" fill="#bbb"/><circle cx="290" cy="303" r="18" fill="#bbb"/>' +
        '<circle cx="365" cy="303" r="18" fill="#bbb"/><rect x="430" y="290" width="34" height="26" rx="6" fill="#e74c3c"/></g>' +
        '<path d="M150 330C80 360 60 420 -10 430" fill="none" stroke="#f4f4f4" stroke-width="12"/>'
      );
    case 'plastic_bag':
      return (
        '<path d="M190 380l30-150 60-30 20 40 40-6 30-36 70 40 20 150-120 20z" fill="#e8f1f5" fill-opacity="0.85"/>' +
        '<path d="M260 240l20 120M360 230l-10 140M230 320l190-10" stroke="#c5d4dc" stroke-width="5"/>'
      );
    case 'fabric':
      return (
        '<path d="M170 360c-20-80 60-130 140-120s110-60 170 0 20 140-40 160-250 40-270-40z" fill="' +
        ['#8e44ad', '#2980b9', '#d35400'][n % 3] +
        '"/><path d="M230 300c60-20 120 10 190-20M240 350c80 0 120-30 200-10" fill="none" stroke="#00000033" stroke-width="8"/>'
      );
    case 'scale':
      return (
        '<rect x="200" y="210" width="240" height="200" rx="28" fill="#ecf0f1"/>' +
        '<rect x="270" y="240" width="100" height="40" rx="8" fill="#34495e"/>'
      );
    default:
      return (
        '<path d="M210 240l110-40 120 40v130l-120 40-110-40z" fill="#c9a26b"/>' +
        '<path d="M210 240l110 40 120-40M320 280v130" fill="none" stroke="#a5814f" stroke-width="5"/>'
      );
  }
}

/**
 * The one photo that is not 4:3 but 8:3, the 21st, so that the browser tests see
 * that the viewer shows a picture whole.
 */
const WIDE_PHOTO = 21;

/** The drawing of a photo, as an inline picture. */
function drawing(type: string, n: number): string {
  const frame =
    n === WIDE_PHOTO
      ? 'width="960" height="360" viewBox="0 180 640 240"'
      : 'width="640" height="480" viewBox="0 0 640 480"';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" ${frame}>` +
    '<defs><radialGradient id="v" r="0.75"><stop offset="0.55" stop-opacity="0"/>' +
    '<stop offset="1" stop-opacity="0.5"/></radialGradient></defs>' +
    FLOORS[n % FLOORS.length] +
    '<ellipse cx="330" cy="395" rx="200" ry="26" fill="#000" fill-opacity="0.18"/>' +
    thing(type, n) +
    '<rect width="640" height="480" fill="url(#v)"/></svg>';
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The uid of the nth demo photo (from 1), twenty hex digits like ours. */
export const demoUid = (n: number): string => n.toString(16).padStart(20, '0');

/**
 * The saved photos, newest first: forty over the last six days, and two older
 * ones with a star, which the next cleanup would delete without it.
 */
export function demoPhotos(now: number): Photo[] {
  const recent = Array.from({ length: 40 }, (_, index): Photo => {
    const kind = KINDS[index % KINDS.length];
    return {
      uid: demoUid(index + 1),
      ...kind,
      seen: now - 3600 * (1 + index * 3.5),
      accuracy: index % 7 === 3 ? null : 62 + ((index * 13) % 37),
      starred: index === 1 || index === 9 || index === 22,
      url: '',
    };
  });
  const old = [9, 12].map(
    (days, index): Photo => ({
      uid: (0x100 + index).toString(16).padStart(20, '0'),
      ...KINDS[index * 5],
      seen: now - days * 86_400 - 5400,
      accuracy: 91,
      starred: true,
      url: '',
    }),
  );
  return [...recent, ...old];
}

/** A drawn photo of an obstacle of this type, `n` varying the floor and colour. */
export const drawnPhoto = (type: string, n: number): string => drawing(type, n);

/** The link of a photo as one subscription signs it; another one signs it anew. */
export function photoLink(photo: Photo, round: number): string {
  const n = parseInt(photo.uid, 16);
  return `${drawing(photo.type, n)}#${round}`;
}

/** The uids of the saved photos of the obstacles on the demo's map ("Now"). */
export const PIN_UIDS = { pet: demoUid(501), fabric: demoUid(502), hanger: demoUid(503) } as const;

/**
 * The saved photos of the demo's map: those of the pet, the fabric and the
 * hanger, whose pins carry their uids; the pet waste of the shared pin is not
 * saved.
 */
export function pinPhotos(now: number): Photo[] {
  const kinds: [keyof typeof PIN_UIDS, number, number][] = [
    ['pet', 49, 86],
    ['fabric', 10, 69],
    ['hanger', 67, 61],
  ];
  return kinds.map(([type, code, accuracy], index) => ({
    uid: PIN_UIDS[type],
    type,
    code,
    seen: now - 600 * (index + 1),
    accuracy,
    starred: false,
    url: '',
  }));
}
