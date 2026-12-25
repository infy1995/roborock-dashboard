// The settings sheet of a phone ("How to clean", the boards'
// now-settings-sheet-phone): the choice of every setting in one modal sheet from
// the bottom, opened by the Settings line. It is the choice of the rows
// (`SettingChoice`) in a `ModalDialog`: a choice sends and keeps the sheet open,
// a notice of a setting stands at its top while it is open (it covers the
// card's warnings), and Clean at its bottom closes it; both stay in view
// while what is between them scrolls. The focus starts on
// Close, Esc and a click beside it close it, and the browser gives the focus
// back to the Settings line.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren, RefObject } from 'preact';
import type { Controls } from '../data/controls';
import { gentleSuction, settingRows } from '../data/settings';
import type { CleaningPayload } from '../data/types';
import type { Translate } from '../i18n';
import { IconButton } from './blocks';
import { ActionButton } from './controls';
import { ModalDialog } from './dialog';
import { focusFirstIfLost, focusIfLost, holdsFocus } from './focus';
import { markMore } from './region';
import { SuggestionActions, SuggestionBody, type Suggestion } from './room-advice';
import { Section } from './section';
import { askModeOf, groupBlocked, RowChoices, type OwnRow } from './settings';
import { WarningList } from './warnings';

/** The Clean button of the sheet: the section's own button, as the section shows it. */
export interface SheetClean {
  label: string;
  disabled: boolean;
  pending: boolean;
  /** The tap; the sheet closes after it where it was taken. */
  press(): void;
}

export function SettingsSheet({
  dialogRef,
  wanted,
  showing,
  onClose,
  cleaning,
  controls,
  clean,
  note,
  advice,
  own = null,
  suggestion = null,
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
  /** What stands under Clean, as in the section. */
  note?: ComponentChildren;
  /** What stands over the settings: that vacuuming is worth it before mopping, as over Clean in the section. */
  advice?: ComponentChildren;
  /** The row after them, as `SettingRows` has it. */
  own?: OwnRow | null;
  /** The open suggestion for the rooms, which takes the place of the settings and of Clean. */
  suggestion?: Suggestion | null;
  /** A tap on the mode not read yet, which asks the vacuum once more. */
  onAskMode?: () => void;
  t: Translate;
}) {
  const view = settingRows(cleaning, t);
  const blocked = controls.settingsBlocked('cleaning');
  const [open, setOpen] = useState<OwnRow['id'] | null>(null);
  // A focused control that a push took away (a group, an option) leaves the focus on the
  // page: it goes to Close, which stays, as SettingRows gives it to what took the place.
  const body = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const focusWasIn = holdsFocus(body.current);
  // Before the next effect, which would give the focus to Close: to the title of a
  // suggestion that opens, and back to the button that opened it.
  const title = useRef<HTMLHeadingElement>(null);
  const suggesting = suggestion !== null;
  const wasSuggesting = useRef(suggesting);
  useLayoutEffect(() => {
    if (wasSuggesting.current === suggesting) {
      return;
    }
    wasSuggesting.current = suggesting;
    if (focusWasIn) {
      focusFirstIfLost([suggesting ? title.current : body.current!.querySelector<HTMLElement>('.suggest-start')]);
    }
    // Each begins at its top, whatever the other was scrolled to.
    if (suggesting) {
      dialogRef.current!.scrollTop = 0;
    }
  }, [suggesting]);
  useLayoutEffect(() => {
    if (focusWasIn && closeButton.current && focusIfLost(closeButton.current)) {
      console.debug('roborock-dashboard-card: settings sheet: the focused option went; focus to Close');
    }
  });
  // The row they are of went (another mode, or zones): it does not come back open.
  const gone = open !== null && own?.id !== open;
  useLayoutEffect(() => {
    if (gone) {
      setOpen(null);
    }
  }, [gone]);
  // What opens in it, as a room, lets more or less lie below without a scroll, and a
  // notice or the line under Clean makes what covers its edges higher.
  useLayoutEffect(() => {
    if (!body.current || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      const dialog = dialogRef.current!;
      for (const part of ['sheet-top', 'sheet-foot']) {
        dialog.style.setProperty(`--${part}`, `${dialog.querySelector<HTMLElement>(`.${part}`)?.offsetHeight ?? 0}px`);
      }
      markMore(dialog);
    });
    observer.observe(body.current);
    return () => observer.disconnect();
  }, [wanted]);
  const askMode = askModeOf(view, blocked, onAskMode);
  const line = own?.line ?? view.line;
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
          <div class="sheet-top">
            <span class="sheet-grip" aria-hidden="true" />
            <div class="sheet-head">
              {suggestion && (
                <IconButton
                  class="sheet-back"
                  icon="previous"
                  label={t('suggest.back')}
                  disabled={suggestion.saving}
                  onClick={suggestion.close}
                />
              )}
              <h2 id="settings-sheet-title" ref={title} tabIndex={-1}>
                {t(suggestion ? 'suggest.title' : 'settings.sheet_title')}
              </h2>
              <IconButton
                icon="close"
                label={t('settings.sheet_close')}
                onClick={() => dialogRef.current?.close()}
                buttonRef={closeButton}
                autofocus
              />
            </div>
            {controls.notices.length > 0 && (
              <Section class="sheet-notice" warning role="group" aria-label={t('tiles.warnings')}>
                <WarningList warnings={[]} notices={controls.notices} t={t} />
              </Section>
            )}
          </div>
          {suggestion && <SuggestionBody suggestion={suggestion} t={t} />}
          {suggestion && (
            <div class="sheet-foot">
              <SuggestionActions suggestion={suggestion} t={t} />
            </div>
          )}
          {!suggestion && advice}
          {!suggestion && view.rows.map((row) => (
            <div key={row.id} class="sheet-setting" onClick={row.id === 'mode' ? askMode : undefined}>
              <RowChoices
                row={row}
                gentle={gentleSuction(cleaning)}
                pending={controls.pendingSettings}
                disabled={(group) => groupBlocked(controls, group)}
                onChoose={(key, value) => controls.choose(key, value)}
                t={t}
              />
              {row.id === 'mode' && line !== null && <p class={`setting-line${blocked ? ' dim' : ''}`}>{line}</p>}
            </div>
          ))}
          {!suggestion && own?.render(open === own.id, (opened) => setOpen(opened ? own.id : null))}
          {!suggestion && clean && (
            <div class="sheet-foot">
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
              {note}
            </div>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
