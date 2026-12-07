// Fails the build when the bundle comes without the licence notice of a
// dependency. Runs after `vite build`.
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const notices = read(
  '../custom_components/roborock_dashboard/frontend/roborock-dashboard-card.licenses.md',
);

for (const name of Object.keys(JSON.parse(read('package.json')).dependencies)) {
  const licence = read(`node_modules/${name}/LICENSE`).trim();
  if (!notices.includes(licence)) {
    throw new Error(`The licence notice of ${name} is missing beside the card bundle`);
  }
}
