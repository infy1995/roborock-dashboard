// A box that scrolls on its own: the keyboard reaches it and it has a name.

/** The attributes of such a box; none while the page scrolls instead. */
export function scrollRegion(scrolls: boolean | undefined, name: string) {
  return scrolls ? ({ tabIndex: 0, role: 'region', 'aria-label': name } as const) : {};
}
