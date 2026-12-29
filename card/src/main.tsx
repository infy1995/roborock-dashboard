import { CARD_TITLE, CARD_TYPE, RoborockDashboardCard } from './card/element';
import { registerCard } from './card/register';

const first = !customElements.get(CARD_TYPE);
registerCard(CARD_TYPE, RoborockDashboardCard, CARD_TITLE, 'Dashboard for Roborock robot vacuums and wet-dry vacuums.');
if (first) {
  // Says in the browser console which build is running.
  console.info('Roborock Dashboard card %s', __CARD_VERSION__);
}
