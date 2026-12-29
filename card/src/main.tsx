import { CARD_TITLE, CARD_TYPE, RoborockDashboardCard } from './card/element';
import { registerCard } from './card/register';
import { RoborockWetDryCard, WET_DRY_CARD_TITLE, WET_DRY_CARD_TYPE } from './wet-dry/element';

const first = !customElements.get(CARD_TYPE);
registerCard(CARD_TYPE, RoborockDashboardCard, CARD_TITLE, 'Dashboard for Roborock vacuums.');
registerCard(WET_DRY_CARD_TYPE, RoborockWetDryCard, WET_DRY_CARD_TITLE, 'What a Roborock wet-dry vacuum does, its last cleans and its parts.');
if (first) {
  // Says in the browser console which build is running.
  console.info('Roborock Dashboard card %s', __CARD_VERSION__);
}
