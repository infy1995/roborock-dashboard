// The box of a card, whose classes tell the stylesheet the layout: the form
// (ui/form.ts), three columns (`full`) and columns that scroll on their own
// (`fixed`, ui/fixed.ts).
import type { ComponentChildren, Ref } from 'preact';
import type { Form } from './form';

export function ShellFrame({
  form,
  full,
  fixed,
  frameRef,
  children,
}: {
  form: Form;
  full: boolean;
  fixed: boolean;
  /** What `useForm` measures. */
  frameRef: Ref<HTMLDivElement>;
  children: ComponentChildren;
}) {
  return (
    <div class={`shell ${form}${full ? ' full' : ''}${fixed ? ' fixed' : ''}`} ref={frameRef}>
      {children}
    </div>
  );
}
