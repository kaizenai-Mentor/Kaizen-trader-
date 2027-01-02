const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const user = { id: 'user1', _id: 'user1', username: 'Trader', email: 'trader@example.com' };
const locals = { user, lang: 'en', t: key => key };
function render(file, values = {}) {
  const filename = path.resolve(file);
  return ejs.render(fs.readFileSync(filename, 'utf8'), { ...locals, ...values }, { filename });
}

test('skip plan remains available without the explanatory skip note', () => {
  const source = fs.readFileSync('views/session-plan.ejs', 'utf8');
  assert.match(source, /name="skip" value="1"/);
  assert.doesNotMatch(source, /plan\.skipNote/);
});

test('shared navigation replaces dossier with Chart in the mobile tab bar', () => {
  const html = render('views/partials/navbar.ejs');
  const mobile = html.match(/<nav class="k-mobile-tabbar"[\s\S]*?<\/nav>/)[0];
  assert.match(mobile, /href="\/chart"[^>]*data-tab-match="\^\/chart/);
  assert.match(mobile, /nav\.chart/);
  assert.deepEqual([...mobile.matchAll(/<a href="([^"]+)"/g)].map(m => m[1]), ['/dashboard', '/dashboard/sessions', '/chart', '/dashboard/sessions/new', '/kaizen-ai', '/leaderboard']);
  assert.doesNotMatch(html, /\/za\/reputation|>Dossier</i);
  assert.match(html, /class="popup-item"[^>]*>[\s\S]*?nav\.chart/);
});

test('reputation page does not render the dossier even for an unlocked record', () => {
  const html = render('views/reputation.ejs', {
    profileUser: user, disciplineScore: 85, totalSessions: 20, streak: 3,
    mantleUserStats: { currentScore: 0 }, mantleEvents: 0, mantleRecent: [], mantleNetwork: 'test', mantleNote: null, mantleExplorer: 'https://example.com',
    dossier: { totalSessions: 20, dossierUnlocked: true, verificationId: 'private-record' }
  });
  assert.doesNotMatch(html, /traders-card|dossier-pdf-link|TRADER CERTIFICATE|private-record|dossier\.pdf/i);
  assert.match(html, /rep\.discScore/);
  assert.match(fs.readFileSync('services/pdfDossier.js', 'utf8'), /generateDossierPdfBuffer/);
});

test('theme changes replace the old TradingView host immediately, even without a remove method', () => {
  const html = render('views/chart.ejs');
  const script = html.match(/<script>\s*\(function \(\) \{\s*var widget = null;([\s\S]*?)<\/script>/)[0]
    .replace(/^<script>/, '').replace(/<\/script>$/, '');
  let theme = 'dark';
  const instances = [];
  const container = {
    children: [], textContent: '',
    replaceChildren() { this.children = []; this.textContent = ''; },
    appendChild(child) { this.children.push(child); }
  };
  const document = {
    documentElement: { getAttribute: () => theme },
    getElementById: id => id === 'tv-chart-container' ? container : null,
    createElement: () => ({ id: '', style: {} })
  };
  const TradingView = { widget: function (opts) { instances.push(opts); } };
  let iconRenders = 0;
  const window = { TradingView, feather: { replace() { iconRenders++; } } };
  vm.runInNewContext(script, { document, window, TradingView });
  assert.equal(iconRenders, 1);
  assert.equal(instances.length, 0);
  window.kaizenChartReady();
  assert.equal(instances[0].theme, 'dark');
  const originalHost = container.children[0];
  theme = 'light';
  window.__onThemeChange('light');
  assert.equal(instances[1].theme, 'light');
  assert.equal(container.children.length, 1);
  assert.notEqual(container.children[0], originalHost);
  assert.notEqual(instances[0].container_id, instances[1].container_id);
  theme = 'dark';
  window.__onThemeChange('dark');
  assert.equal(instances[2].theme, 'dark');
  assert.equal(container.children.length, 1);
  assert.equal(container.children[0].id, instances[2].container_id);
});

test('shared theme toggle initializes and switches without a missing icon helper', () => {
  const source = fs.readFileSync('public/js/app.js', 'utf8').split('// POPUP MENU')[0];
  const attrs = {}; const icon = { textContent: '' }; const storage = {};
  const document = { documentElement: { setAttribute(k, v) { attrs[k] = v; }, getAttribute(k) { return attrs[k]; } }, getElementById(id) { return id === 'themeIcon' ? icon : null; } };
  const localStorage = { getItem(k) { return storage[k]; }, setItem(k, v) { storage[k] = v; } };
  const window = { matchMedia() { return { matches: false }; }, __onThemeChange(v) { this.last = v; } };
  const sandbox = { document, localStorage, window };
  vm.runInNewContext(source, sandbox);
  assert.equal(attrs['data-theme'], 'dark');
  sandbox.toggleTheme();
  assert.equal(attrs['data-theme'], 'light'); assert.equal(storage['kaizen-theme'], 'light');
  assert.equal(window.last, 'light'); assert.equal(icon.textContent, '☀');
});

test('chart icons render and an error is visible if TradingView fails', () => {
  const html = render('views/chart.ejs');
  const script = html.match(/<script>\s*\(function \(\) \{\s*var widget = null;([\s\S]*?)<\/script>/)[0].replace(/^<script>/, '').replace(/<\/script>$/, '');
  let icons = 0; const container = { textContent: '' };
  const document = { getElementById() { return container; } };
  const window = { feather: { replace() { icons++; } } };
  vm.runInNewContext(script, { document, window });
  assert.equal(icons, 1);
  window.kaizenChartFailed();
  assert.match(container.textContent, /could not load/);
});
