// The deletion of the settings of all rooms (the boards' now-room-reset-*): the page that
// the last row of Room settings opens, with a warning that names the rooms, a switch that
// wakes the red button, and Cancel, which has the focus. What is sent, and what is said of
// it, is `resetRooms` of data/controls.ts; here nothing goes to the vacuum but by that button.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Controls } from '../data/controls';
import type { RoomSettingsView } from '../data/room-settings';
import type { RoomRow } from '../data/types';
import type { Translate } from '../i18n';
import { ActionButton } from './controls';
import { Icon } from './icon';
import type { RoomPage } from './room-page';
import { byName, type RoomsShown } from './room-settings';
import { SettingRow } from './setting-list';

/** The open page. */
export interface RoomReset extends Pick<RoomsShown, 'rooms' | 'names' | 'language'> {
  /** The user turned the switch on, for the settings that are shown. */
  agreed: boolean;
  agree(on: boolean): void;
  /** The deletion is on its way. */
  sending: boolean;
  /** The vacuum takes no change of its rooms now. */
  blocked: boolean;
  /** Another control is on its way. */
  busy: boolean;
  confirm(): void;
  close(): void;
  /** What shows the page went (the sheet, the tab, another layout, the page of the browser): it closes, unless the deletion is on its way. */
  left(): void;
}

type ResetControls = Pick<
  Controls,
  'resetRooms' | 'resettingRooms' | 'settingsBlocked' | 'choiceDisabled' | 'pendingSettings' | 'roomValues'
>;

/**
 * The page (null while it is closed), and what opens it: only where Room settings are
 * (`allowed`) and a room has settings of its own, and only for a user who may (`may`); while the deletion is on its way it
 * stays, as its first step takes Room settings away. It closes as that is over, however
 * it ended. The switch is on only for the settings it was turned on for: others, and
 * another opening, find it off. While the deletion is on its way the page shows what it
 * was confirmed for: the card forgets the settings before the page is over. It also closes as what shows it goes (`left`).
 */
export function useRoomReset(
  table: Pick<RoomSettingsView, 'version' | 'rooms'>,
  allowed: boolean,
  controls: ResetControls,
  names: Pick<RoomsShown, 'names' | 'language'>,
  may: boolean,
): { page: RoomReset | null; offered: boolean; open(): void } {
  const [state, setState] = useState<{ agreed: string | null; confirmed?: readonly RoomRow[] } | null>(null);
  const { version, rooms } = table;
  const sending = controls.resettingRooms;
  const offered = allowed && version !== null && rooms.some(({ own }) => own);
  const shown = (offered && may) || sending ? state : null;
  const wasSending = useRef(sending);
  const confirmed = sending ? shown?.confirmed : undefined;
  // For `left`, which the page of an earlier render calls.
  const leaves = useRef(false);
  leaves.current = shown !== null && !sending;
  useLayoutEffect(() => {
    const over = wasSending.current && !sending;
    wasSending.current = sending;
    // It does not come back by itself either.
    if (state && (over || !shown)) {
      console.debug('roborock-dashboard-card: room reset: closed; %s', over ? 'it is over' : may ? 'no settings of the rooms here' : 'the user may not delete them');
      setState(null);
    }
  });
  return {
    offered,
    open: () => setState({ agreed: null }),
    page: shown && {
      ...names,
      rooms: confirmed ?? rooms,
      agreed: confirmed !== undefined || (shown.agreed !== null && shown.agreed === version),
      agree: (on) => setState({ agreed: on ? version : null }),
      sending,
      blocked: controls.settingsBlocked('rooms') || controls.settingsBlocked('cleaning'),
      busy: controls.choiceDisabled || controls.pendingSettings.size > 0 || controls.roomValues.size > 0,
      confirm: () => {
        setState({ agreed: version, confirmed: rooms });
        controls.resetRooms(version!);
      },
      close: () => setState(null),
      left: () => {
        if (leaves.current) {
          console.debug('roborock-dashboard-card: room reset: closed; %s', 'it was left');
          setState(null);
        }
      },
    },
  };
}

function ResetBody({ reset, t }: { reset: RoomReset; t: Translate }) {
  const own = byName(reset.rooms.filter((room) => room.own), reset, t).map(({ name }) => name);
  return (
    <div class="room-reset">
      <div class="room-reset-warning">
        <Icon name="warning" size={20} />
        <div>
          <strong id="room-reset-question">{t('reset.question')}</strong>
          <p id="room-reset-warning">
            {t(own.length === 1 ? 'reset.warning_one' : 'reset.warning', { n: own.length, names: own.join(', ') })}
          </p>
        </div>
      </div>
      <SettingRow
        label={t('reset.agree')}
        checked={reset.agreed}
        off={reset.sending}
        describedBy="room-reset-warning"
        onTap={() => !reset.sending && reset.agree(!reset.agreed)}
      />
    </div>
  );
}

function ResetActions({ reset, t }: { reset: RoomReset; t: Translate }) {
  const { agreed, sending, blocked, busy } = reset;
  const waits = !agreed || sending || blocked || busy;
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    cancel.current!.focus();
    // Nor does it wait, switched on, behind another tab of the browser or a locked screen.
    const hidden = () => document.visibilityState === 'hidden' && reset.left();
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      reset.left();
    };
  }, []);
  return (
    <>
      {blocked && !sending && <p class="control-note room-reset-why">{t('settings.rooms_wait')}</p>}
      <div class="room-reset-actions" role="group" aria-labelledby="room-reset-question" aria-describedby="room-reset-warning">
        <ActionButton
          class="control control-main control-danger"
          icon="delete"
          label={t('reset.confirm')}
          disabled={waits}
          pending={sending}
          onPress={() => {
            if (!waits) {
              reset.confirm();
            }
          }}
        />
        <ActionButton
          class="control control-secondary"
          label={t('order.cancel')}
          disabled={sending}
          pending={false}
          buttonRef={cancel}
          onPress={() => {
            if (!sending) {
              reset.close();
            }
          }}
        />
      </div>
    </>
  );
}

export const resetPage = (reset: RoomReset, t: Translate): RoomPage => ({
  id: 'reset',
  icon: 'rooms',
  title: t('settings.rooms'),
  waits: reset.sending,
  close: reset.close,
  from: '.room-reset-start',
  body: <ResetBody reset={reset} t={t} />,
  actions: <ResetActions reset={reset} t={t} />,
});
