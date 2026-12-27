const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = file => fs.readFileSync(file, 'utf8');

test('visitors can discover real free signup without a misleading demo account', () => {
  assert.match(read('views/welcome.ejs'), /Try KAIZEN free: create an account/);
  assert.match(read('views/welcome.ejs'), /href="\/auth\/register"/);
  assert.match(read('views/landing.ejs'), /href="\/auth\/register">Create a free account/);
});

test('weekly review and both AI views opt into a desktop-wide mobile-safe workspace', () => {
  assert.match(read('views/weekly-summary.ejs'), /<main class="k-flow k-flow--wide k-workspace-wide"/);
  assert.match(read('views/kaizen-ai.ejs'), /<main class="k-flow k-flow--wide k-workspace-wide k-ai-stack"/);
  assert.match(read('views/kaizen-ai.ejs'), /<main class="k-flow k-flow--wide k-workspace-wide k-chatmain"/);
  assert.match(read('public/css/style.css'), /\.k-workspace-wide\s*\{\s*width:\s*100%;\s*max-width:\s*1200px;\s*box-sizing:\s*border-box;/);
  assert.match(read('views/partials/head.ejs'), /style\.css\?v=10/);
  assert.match(read('public/sw.js'), /style\.css\?v=10/);
});

test('2FA is not advertised while it is unavailable', () => {
  const pattern = /2fa|two[ -]?factor|multi[ -]?factor/i;
  assert.doesNotMatch(read('views/partials/navbar.ejs'), pattern);
  assert.doesNotMatch(read('config/locales/en.js'), pattern);
  for (const file of fs.readdirSync('docs').filter(name => name.endsWith('.html'))) {
    assert.doesNotMatch(read('docs/' + file), pattern, file);
  }
});
