// Puts the Fuel AI server address (GitHub secret FUEL_AI_URL) into www/app.js at build time,
// so the address never appears in the public code. Without the secret the app simply has Fuel AI off.
const fs = require('fs');
const path = require('path');

const url = (process.env.FUEL_AI_URL || '').trim().replace(/\/+$/, '');
const file = path.join(__dirname, '..', 'www', 'app.js');
const PLACEHOLDER = 'https://fuel-ai.REPLACE.workers.dev';

if (!/^https:\/\/[a-z0-9.-]+$/i.test(url)) {
  console.log('FUEL_AI_URL not set: Fuel AI stays off in this build');
  process.exit(0);
}
const src = fs.readFileSync(file, 'utf8');
if (!src.includes(PLACEHOLDER)) { console.error('placeholder not found in app.js'); process.exit(1); }
fs.writeFileSync(file, src.split(PLACEHOLDER).join(url));
console.log('Fuel AI address added');
