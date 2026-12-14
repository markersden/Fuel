// Copies the app (../www) and its icon into this folder before running or packaging.
const fs = require('fs');
const path = require('path');

const here = __dirname;
const src = path.join(here, '..', 'www');
const dest = path.join(here, 'www');

fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true });

fs.mkdirSync(path.join(here, 'build'), { recursive: true });
fs.copyFileSync(
  path.join(here, '..', 'ios', 'App', 'App', 'Assets.xcassets', 'AppIcon.appiconset', 'AppIcon-512@2x.png'),
  path.join(here, 'build', 'icon.png')
);
console.log('Copied www and icon');
