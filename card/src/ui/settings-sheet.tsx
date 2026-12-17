// The settings sheet of a phone ("How to clean", the boards'
// now-settings-sheet-phone): the choice of every setting in one modal sheet from
// the bottom, opened by the Settings line. It is the choice of the rows
// (`SettingChoice`) in a `ModalDialog`: a choice sends and keeps the sheet open,
// a notice of a setting stands at its top while it is open (it covers the
// card's warnings), and Clean at its bottom closes it. The focus starts on
// Close, Esc and a click beside it close it, and the browser gives the focus
// back to the Settings line.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import type { Controls, PendingSetting } from '../data/controls';
import { settingRows, type SettingGroup, type SettingRow } from '../data/settings';
import type { CleaningPayload } from '../data/types';
import type { Translate } from '../i18n';
import { IconButton } from './blocks';
import { ActionButton } from './controls';
import { ModalDialog } from './dialog';
import { focusIfLost, holdsFocus } from './focus';
import { Section } from './section';
import { rowValue, SettingChoice } from './settings';
import { WarningList } from './warnings';

/** The Clean button of the sheet: the section's own button, as the section shows it. */
export interface SheetClean {
  label: string;
  disabled: boolean;
  pending: boolean;
  /** The tap; the sheet closes after it where it was taken. */
  press(): void;
}

/**
 * The label above a group, as the board writes it: the setting, and for
 * Suction and Water its value too (what the chip pressed says for the rest).
 */
function labelOf(row: SettingRow, group: SettingGroup, pending: PendingSetting | null, draft: string | null): string {
  if (row.groups.length > 1) {
    return group.label ?? row.label;
  }
  if (row.id === 'fan' || row.id === 'water') {
    const value = row.id === 'water' && draft ? draft : rowValue(row, pending);
    return `${row.label}: ${value}`;
  }
  return row.label;
}

export function SettingsSheet({
  dialogRef,
  wanted,
  showing,
  onClose,
  cleaning,
  controls,
  clean,
  onAskMode,
  t,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  wanted: boolean;
  showing: number;
  /** The sheet closed, however that came. */
  onClose(): void;
  cleaning: CleaningPayload;
  controls: Controls;
  /** Clean, where the vacuum can be started (docked or idle); null shows none. */
  clean: SheetClean | null;
  /** A tap on the mode not read yet, which asks the vacuum once more. */
  onAskMode?: () => void;
  t: Translate;
}) {
  const view = settingRows(cleaning, t);
  const pending = controls.pendingSetting;
  // What the water slider was moved to: its label shows it until the robot's value comes.
  const [draft, setDraft] = useState<string | null>(null);
  // A focused control that a push took away (a group, an option) leaves the focus on the
  // page: it goes to Close, which stays, as SettingRows gives it to what took the place.
  const body = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const focusWasIn = holdsFocus(body.current);
  useLayoutEffect(() => {
    if (focusWasIn && closeButton.current && focusIfLost(closeButton.current)) {
      console.debug('roborock-dashboard-card: settings sheet: the focused option went; focus to Close');
    }
  });
  // As the rows do: a tap on the mode not read yet, or its line, asks once more.
  const askMode = () => {
    if (view.mode === 'unknown' && view.editable && !controls.settingsDisabled) {
      onAskMode?.();
    }
  };
  return (
    <ModalDialog
      dialogRef={dialogRef}
      name="settings sheet"
      wanted={wanted}
      showing={showing}
      onClose={onClose}
      class="settings-sheet"
      labelledBy="settings-sheet-title"
      scrollName={t('settings.sheet_title')}
    >
      {wanted && (
        <div class="sheet" ref={body}>
          <span class="sheet-grip" aria-hidden="true" />
          <div class="sheet-head">
            <h2 id="settings-sheet-title">{t('settings.sheet_title')}</h2>
            <IconButton
              icon="close"
              label={t('settings.sheet_close')}
              onClick={() => dialogRef.current?.close()}
              buttonRef={closeButton}
              autofocus
            />
          </div>
          {controls.notice !== null && (
            <Section class="sheet-notice" warning role="group" aria-label={t('tiles.warnings')}>
              <WarningList warnings={[]} notices={[controls.notice]} t={t} />
            </Section>
          )}
          {view.rows.map((row) =>
            row.groups.map((group) => {
              const own = pending !== null && pending.key === group.key;
              return (
                <div key={group.key} class="sheet-setting" onClick={row.id === 'mode' ? askMode : undefined}>
                  <SettingChoice
                    group={group}
                    heading={labelOf(row, group, own ? pending : null, draft)}
                    name={row.label}
                    disabled={controls.settingsDisabled}
                    pending={own ? pending.option : null}
                    onDraft={group.slider ? setDraft : undefined}
                    onChoose={(value) => controls.choose(group.key, value)}
                  />
                  {row.id === 'mode' && view.line !== null && <p class={`setting-line${controls.settingsDisabled ? ' dim' : ''}`}>{view.line}</p>}
                </div>
              );
            }),
          )}
          {clean && (
            <ActionButton
              class="control control-main control-clean sheet-clean"
              icon="start"
              label={clean.label}
              disabled={clean.disabled}
              pending={clean.pending}
              onPress={() => {
                clean.press();
                if (!clean.disabled) {
                  dialogRef.current?.close();
                }
              }}
            />
          )}
        </div>
      )}
    </ModalDialog>
  );
}
