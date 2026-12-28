/**
 * Registers a card once: its custom element, and its entry in the card picker of
 * Home Assistant, which may load the resource twice (for example after a resource edit).
 */
export function registerCard(type: string, element: CustomElementConstructor, name: string, description: string): void {
  if (!customElements.get(type)) {
    customElements.define(type, element);
  }
  window.customCards = window.customCards ?? [];
  if (window.customCards.some((card) => card.type === type)) {
    console.debug(`${type}: already in the card picker`);
  } else {
    window.customCards.push({ type, name, description });
  }
}
