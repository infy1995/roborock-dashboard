// The colours of the card's styles for the tests of their contrast.
import { STYLES } from '../styles/styles';

/** The colours `--rr-map-*` of a block of the styles, which begins with `from`. */
export function tokensOf(from: string): Map<string, string> {
  const block = STYLES.slice(STYLES.indexOf(from), STYLES.indexOf('\n}', STYLES.indexOf(from)));
  return new Map([...block.matchAll(/--rr-map-([\w-]+): (#[0-9a-f]{6}|\d+%);/g)].map(([, name, colour]) => [name, colour]));
}

/** A colour by its parts, as `#rrggbb`. */
export const hexOf = (parts: readonly number[]): string => `#${parts.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;

const partsOf = (colour: string) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));

const lightOf = (colour: string) =>
  partsOf(colour)
    .map((part) => part / 255)
    .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
    .reduce((sum, part, at) => sum + part * [0.2126, 0.7152, 0.0722][at], 0);

/** The contrast of two colours, as WCAG has it. */
export function contrast(one: string, other: string): number {
  const [dark, bright] = [lightOf(one), lightOf(other)].sort((a, b) => a - b);
  return (bright + 0.05) / (dark + 0.05);
}

/** A colour laid over another one, as strong as `share`. */
export function mixed(over: string, under: string, share: number): string {
  const below = partsOf(under);
  return hexOf(partsOf(over).map((part, at) => part * share + below[at] * (1 - share)));
}

/** The looks of the drawn map, each with the blocks of the styles that make its tokens. */
export const LOOKS = [
  ['calm light', [':host {']],
  ['calm dark', [':host {', ':host([dark]) {']],
  ['vivid light', [':host {', ':host([vivid]) {']],
  ['vivid dark', [':host {', ':host([dark]) {', ':host([vivid][dark]) {']],
] as const;

/** The tokens of a look: those of each block, a later one over an earlier one. */
export const paletteOf = (blocks: readonly string[]): Map<string, string> => new Map(blocks.flatMap((from) => [...tokensOf(from)]));
