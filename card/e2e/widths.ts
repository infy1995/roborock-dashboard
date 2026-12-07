// The width each view layout of Home Assistant gives the card in a 1440 x 900
// window with the side menu open, measured in the development Home Assistant
// (masonry with four cards). From 594 px on (the 560 px of the container query
// plus the padding and border of the card) the map is beside the steps.

export const WIDTHS: readonly {
  layout: string;
  width: number;
  form: 'stacked' | 'beside';
}[] = [
  { layout: 'sections', width: 500, form: 'stacked' },
  { layout: 'masonry', width: 492, form: 'stacked' },
  { layout: 'sidebar', width: 372, form: 'stacked' },
  { layout: 'panel', width: 1184, form: 'beside' },
];
