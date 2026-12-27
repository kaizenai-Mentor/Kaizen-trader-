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
  const window = { TradingView };
  vm.runInNewContext(script, { document, window, TradingView });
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
