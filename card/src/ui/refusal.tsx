// A request for what a list or a figure is made of that Home Assistant refused, with the way
// to ask for it again: of the History of a robot and of that of a wet-dry vacuum.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { AWAY } from '../data/client';
import type { Loadable } from '../data/hooks';
import type { Translate } from '../i18n';

export interface Refusal {
  code: string;
  /** Asked again, and not answered yet. */
  waits: boolean;
  retry(): void;
}

/**
 * The refusal of `value`; null without one. The one that the user asked again after stays with
 * its button, and so the focus, until the answer (`focusList` or `usePeriodFocus` then has it).
 */
export function useRefusal(value: Loadable<unknown>, ask: () => void): Refusal | null {
  const [retried, setRetried] = useState<string | null>(null);
  useEffect(() => {
    if (value.status !== 'loading') {
      setRetried(null);
    }
  }, [value.status]);
  const code = value.status === 'error' ? value.code : value.status === 'loading' ? retried : null;
  if (code === null) {
    return null;
  }
  const waits = value.status === 'loading';
  return {
    code,
    waits,
    retry: () => {
      if (!waits) {
        setRetried(code);
        ask();
      }
    },
  };
}

/** What a refusal means (`children`) and, but while Home Assistant is away, as the card then asks by itself, "Try again". */
export function RefusalNotice({ refusal: { code, waits, retry }, t, children }: { refusal: Refusal; t: Translate; children: ComponentChildren }) {
  return (
    <div class="history">
      {children}
      {!AWAY.includes(code) && (
        <button type="button" class="action" aria-disabled={waits || undefined} onClick={retry}>
          {t('history.try_again')}
        </button>
      )}
    </div>
  );
}
