// The width each view layout of Home Assistant gives the card in a 1440 x 900
// window with the side menu open, measured in the development Home Assistant
// (masonry with four cards), and the form the card takes there. The form goes by
// the content, 34 px less than the card (its padding and border); see
// `card/src/ui/form.ts`.
import type { Form } from '../src/ui/form';

export const WIDTHS: readonly {
  layout: string;
  width: number;
  form: Form;
}[] = [
  { layout: 'sections', width: 500, form: 'narrow' },
  { layout: 'masonry', width: 492, form: 'narrow' },
  { layout: 'sidebar', width: 372, form: 'narrow' },
  { layout: 'panel', width: 1184, form: 'wide' },
];
