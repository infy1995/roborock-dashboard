// What a panel last said in the debug log, kept with what the card keeps of the
// vacuum rather than in a component, so that a line is logged when it changes,
// not each time a tab is opened again or a part of it is drawn anew.

/** The last value of each line, by what the card keeps of the vacuum. */
const said = new WeakMap<object, Map<string, string | null>>();

/**
 * Logs `line` with `value` when the value is not the one last logged for
 * `memory`; null is logged as nothing, but a value after it is logged again.
 */
export function sayOnChange(memory: object, line: string, value: string | null): void {
  let last = said.get(memory);
  if (last === undefined) {
    last = new Map();
    said.set(memory, last);
  }
  if (last.has(line) && last.get(line) === value) {
    return;
  }
  last.set(line, value);
  if (value !== null) {
    console.debug(line, value);
  }
}
