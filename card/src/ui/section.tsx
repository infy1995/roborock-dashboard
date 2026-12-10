// The one section of the card: every group of content of every panel is one, in
// the same frame with the same spacing and, where it has one, the same title.
import type { ComponentChildren, Ref } from 'preact';
import { Icon } from './icon';
import type { IconName } from './icons';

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
  /** The icon of what the section is, before its title. */
  icon?: IconName;
  /** A link-like button at the right of the title, such as the way to a tab. */
  action?: {
    label: string;
    onClick: () => void;
    /** Its name for assistive technology where `label` alone would be ambiguous; it contains `label`, so that the visible text is in the name. */
    name?: string;
  };
  /** The warnings: the one variant, in the warning colour. */
  warning?: boolean;
  sectionRef?: Ref<HTMLElement>;
  children?: ComponentChildren;
};

export function Section({
  class: name,
  title,
  icon,
  action,
  warning,
  sectionRef,
  children,
  ...rest
}: SectionProps) {
  const classes = ['section', warning && 'section-warning', name].filter(Boolean).join(' ');
  const heading = title !== undefined && <h3 class="section-title">{title}</h3>;
  return (
    <section ref={sectionRef} class={classes} {...rest}>
      {icon !== undefined || action !== undefined ? (
        <div class="section-head">
          {icon !== undefined && <Icon name={icon} />}
          {heading}
          {action !== undefined && (
            <button type="button" class="section-action" aria-label={action.name} onClick={action.onClick}>
              {action.label}
            </button>
          )}
        </div>
      ) : (
        heading
      )}
      {children}
    </section>
  );
}
