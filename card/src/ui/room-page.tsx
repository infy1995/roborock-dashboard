// What a button of Room settings opens over them, as the suggestion for the rooms
// (ui/room-advice.tsx) or the deletion of their settings (ui/room-reset.tsx): in the
// place of the Clean section on wide and medium cards (`RoomPageSection`), and of what
// the sheet of a phone holds (ui/settings-sheet.tsx). It says what stands there; the two
// places give it its head and take care of the focus and of the way back.
import type { ComponentChildren, Ref } from 'preact';
import type { IconName } from './icons';
import { Section } from './section';

export interface RoomPage {
  id: 'suggestion' | 'reset';
  icon: IconName;
  title: string;
  /** What it does is on its way: it cannot be left. */
  waits: boolean;
  close(): void;
  /** The button it was opened with, which has the focus again as it closes. */
  from: string;
  body: ComponentChildren;
  /** Its buttons, which stay in view in the sheet. */
  actions: ComponentChildren;
}

/** The page in the place of the Clean section, on wide and medium cards. */
export function RoomPageSection({ page, sectionRef }: { page: RoomPage; sectionRef: Ref<HTMLElement> }) {
  return (
    <Section class="controls part-controls" icon={page.icon} title={page.title} sectionRef={sectionRef}>
      {page.body}
      {page.actions}
    </Section>
  );
}
