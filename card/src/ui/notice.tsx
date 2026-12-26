// A message in place of content: loading, nothing to show, or a failure.
import type { ComponentChildren } from 'preact';
import { AWAY } from '../data/client';
import type { Translate } from '../i18n';

export function Notice({ alert, children }: { alert?: boolean; children: ComponentChildren }) {
  return (
    <p class="notice" role={alert ? 'alert' : 'status'}>
      {children}
    </p>
  );
}

/**
 * What a rejected websocket command means, and what to do about it. While Home
 * Assistant is away the hooks ask again when it comes back. With
 * `record` the command asked for one clean, so `not_found` means that clean.
 * `later`: nothing asks again by itself after `unavailable`, so the notice says
 * to come back.
 */
export function ErrorNotice({ code, record, later, t }: { code: string; record?: boolean; later?: boolean; t: Translate }) {
  return (
    <Notice alert>
      {code === 'not_found'
        ? t(record ? 'notice.record_not_found' : 'notice.not_found')
        : code === 'unavailable'
          ? t(later ? 'notice.unavailable_later' : 'notice.unavailable')
          : code === 'unknown_command'
            ? t('notice.no_integration')
            : t(AWAY.includes(code) ? 'notice.waiting' : 'notice.failed', { code })}
    </Notice>
  );
}
