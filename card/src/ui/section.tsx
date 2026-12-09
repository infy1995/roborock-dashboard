// The one section of the card: every group of content of every panel is one, in
// the same frame with the same spacing and, where it has one, the same title.
import type { ComponentChildren, Ref } from 'preact';

type SectionProps = {
  /** Where it scrolls on its own: a region the keyboard reaches (ui/region.ts). */
  tabIndex?: number;
  role?: 'region';
  'aria-label'?: string;
  /** Its name where the stylesheet may let it scroll (ui/region.ts). */
  'data-scroll-name'?: string;
  /** What the section is, for the stylesheet: its place and the layout inside. */
  class?: string;
  /** Its small title, if it has one. */
  title?: ComponentChildren;
  /** The warnings: the one variant, in the warning colour. */
  warning?: boolean;
  sectionRef?: Ref<HTMLElement>;
  children?: ComponentChildren;
};

export function Section({ class: name, title, warning, sectionRef, children, ...rest }: SectionProps) {
  const classes = ['section', warning && 'section-warning', name].filter(Boolean).join(' ');
  return (
    <section ref={sectionRef} class={classes} {...rest}>
      {title !== undefined && <h3 class="section-title">{title}</h3>}
      {children}
    </section>
  );
}
