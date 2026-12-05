// A message in place of content: loading, nothing to show, or a failure.
import type { ComponentChildren } from 'preact';
import { CONNECTION_LOST } from '../data/client';
import type { Translate } from '../i18n';

export function Notice({ alert, children }: { alert?: boolean; children: ComponentChildren }) {
  return (
    <p class="notice" role={alert ? 'alert' : 'status'}>
      {children}
    </p>
  );
}

/**
 * Codes that say Home Assistant is not there to answer: the integration is not
 * loaded, or the connection was lost. The hooks ask again when it comes back.
 */
const AWAY = ['unknown_command', CONNECTION_LOST];

/**
 * What a rejected websocket command means, and what to do about it. With
 * `record` the command asked for one clean, so `not_found` means that clean.
 */
export function ErrorNotice({ code, record, t }: { code: string; record?: boolean; t: Translate }) {
  return (
    <Notice alert>
      {code === 'not_found'
        ? t(record ? 'notice.record_not_found' : 'notice.not_found')
        : code === 'unavailable'
          ? t('notice.unavailable')
          : t(AWAY.includes(code) ? 'notice.waiting' : 'notice.failed', { code })}
    </Notice>
  );
}
