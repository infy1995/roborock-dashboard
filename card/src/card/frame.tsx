// The custom element around the card: what Home Assistant tells it (the
// configuration, `hass`, where the card is), the attribute of the dark theme, and
// drawing into its shadow root only while it is on the page. What it draws, and
// what a card does besides as it comes and goes, is its own.
import { render, type VNode } from 'preact';
import type { Hass } from '../data/hass';

/** Where a card is drawn. */
export interface Where {
  /** The card is the whole of a panel view, and not a preview of it. */
  panel: boolean;
  /** The card is shown in the card editor or picker. */
  preview: boolean;
}

export abstract class CardElement<C> extends HTMLElement {
  private config: C | null = null;
  private _hass: Hass | null = null;
  /** What Home Assistant's `hui-card` tells of where the card is. */
  private _layout: string | undefined;
  private _preview: boolean | undefined;
  private readonly root = this.attachShadow({ mode: 'open' });

  /** The configuration of the card; throws where it is not one. */
  protected abstract parse(config: unknown): C;

  /** What the card shows. Asked for only while it is on the page and has both. */
  protected abstract draw(hass: Hass, config: C, where: Where): VNode;

  /** Called as the card comes on the page, before it is drawn. */
  protected attached?(): void;

  /** Called as the card leaves the page, before what it drew is unmounted. */
  protected detached?(): void;

  setConfig(config: unknown): void {
    this.config = this.parse(config);
    this.update();
  }

  set hass(hass: Hass) {
    this._hass = hass;
    this.update();
  }

  get hass(): Hass | null {
    return this._hass;
  }

  /** `panel` in a panel view. */
  set layout(value: string | undefined) {
    this._layout = value;
    this.update();
  }

  /** True while the card is shown in the card editor or picker. */
  set preview(value: boolean | undefined) {
    this._preview = value;
    this.update();
  }

  connectedCallback(): void {
    this.attached?.();
    this.update();
  }

  disconnectedCallback(): void {
    this.detached?.();
    // Unmounting ends the subscriptions.
    render(null, this.root);
  }

  private update(): void {
    // The stylesheet picks its colours of text and icons by this (see `STYLES`).
    this.toggleAttribute('dark', this._hass?.themes?.darkMode === true);
    // A detached card renders nothing, so it cannot subscribe and be forgotten.
    if (this.isConnected && this.config && this._hass) {
      const preview = !!this._preview;
      render(this.draw(this._hass, this.config, { panel: this._layout === 'panel' && !preview, preview }), this.root);
    }
  }
}
