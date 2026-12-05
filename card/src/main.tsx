import { CARD_TITLE, CARD_TYPE, RoborockDashboardCard } from './card/element';

// Home Assistant may load the resource twice (for example after a resource edit).
if (!customElements.get(CARD_TYPE)) {
  customElements.define(CARD_TYPE, RoborockDashboardCard);
  // Says in the browser console which build is running.
  console.info('Roborock Dashboard card %s', __CARD_VERSION__);
}

window.customCards = window.customCards ?? [];
if (window.customCards.some((card) => card.type === CARD_TYPE)) {
  console.debug('roborock-dashboard-card: already in the card picker');
} else {
  window.customCards.push({
    type: CARD_TYPE,
    name: CARD_TITLE,
    description: 'Dashboard for Roborock vacuums.',
  });
}
