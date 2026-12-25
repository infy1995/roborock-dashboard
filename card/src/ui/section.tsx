// The one section of the card: every group of content of every panel is one, in
// the same frame with the same spacing and, where it has one, the same title.
import type { ComponentChildren, Ref } from 'preact';
import { Icon, Spinner } from './icon';
import type { IconName } from './icons';

type SectionProps = {
  /** Where it scrolls on its own: a region the keyboard reaches (ui/region.ts). */
  tabIndex?: number;
  role?: 'region' | 'group';
  'aria-label'?: string;
  /** Its name where the stylesheet may let it scroll (ui/region.ts). */
  'data-scroll-name'?: string;
  /** The clean it is of, where it is one clean (the last clean of "Now"). */
  'data-record'?: number;
  /** What the section is, for the stylesheet: its place and the layout inside. */
  class?: string;
  /** Its small title, if it has one. */
  title?: ComponentChildren;
  /** The icon of what the section is, before its title. */
  icon?: IconName;
  /** A short plain text at the right of the title, such as since when. Not interactive. */
  note?: string;
  /** A link-like button at the right of the title, such as the way to a tab. */
  action?: {
    label: string;
    /** Before the label, where it has one. */
    icon?: IconName;
    onClick: () => void;
    /** Its name for assistive technology where `label` alone would be ambiguous; it contains `label`, so that the visible text is in the name. */
    name?: string;
    /** Dimmed, and a tap does nothing; never `disabled`, so that a focus on it stays. */
    disabled?: boolean;
    /** Waits for an answer: a ring before the label, and a tap does nothing. */
    pending?: boolean;
    /** To give the focus back to it, where what it opened goes. */
    ref?: Ref<HTMLButtonElement>;
  };
  /**
   * The warnings: the one variant, a tinted block without a head, named by its
   * `aria-label`; what it holds is a list of the warnings.
   */
  warning?: boolean;
  sectionRef?: Ref<HTMLElement>;
  children?: ComponentChildren;
};

export function Section({
  class: name,
  title,
  icon,
  note,
  action,
  warning,
  sectionRef,
  children,
  ...rest
}: SectionProps) {
  const classes = ['section', warning && 'section-warning', name].filter(Boolean).join(' ');
  const heading = title !== undefined && <h3 class="section-title">{title}</h3>;
  const head = !warning && (icon !== undefined || action !== undefined || note !== undefined);
  return (
    <section ref={sectionRef} class={classes} {...rest}>
      {head ? (
        <div class="section-head">
          {icon !== undefined && <Icon name={icon} />}
          {heading}
          {note !== undefined && <span class="section-note">{note}</span>}
          {action !== undefined && (
            <button
              ref={action.ref}
              type="button"
              class="section-action"
              aria-label={action.name}
              aria-disabled={action.disabled || action.pending || undefined}
              aria-busy={action.pending || undefined}
              onClick={() => {
                if (!action.disabled && !action.pending) {
                  action.onClick();
                }
              }}
            >
              {action.pending ? <Spinner size={16} /> : action.icon && <Icon name={action.icon} size={18} />}
              {action.label}
            </button>
          )}
        </div>
      ) : (
        !warning && heading
      )}
      {children}
    </section>
  );
}
