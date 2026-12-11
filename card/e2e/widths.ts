// The width each view layout of Home Assistant gives the card in a 1440 x 900
// window with the side menu open, measured in the development Home Assistant
// (masonry with four cards), and the form the card takes there. The form goes by
// the content, 34 px less than the card (its padding and border); see
// `card/src/ui/form.ts`. `full` is whether a wide card has the three columns of
// "Now" (from 1300 px of content).
import type { Form } from '../src/ui/form';

export const WIDTHS: readonly {
  layout: string;
  width: number;
  form: Form;
  full: boolean;
}[] = [
  { layout: 'sections', width: 500, form: 'narrow', full: false },
  { layout: 'masonry', width: 492, form: 'narrow', full: false },
  { layout: 'sidebar', width: 372, form: 'narrow', full: false },
  { layout: 'panel', width: 1184, form: 'wide', full: false },
];
