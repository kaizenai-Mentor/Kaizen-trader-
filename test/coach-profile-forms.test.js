'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const User = require('../models/User');
const TradingSystem = require('../models/TradingSystem');
const { postOnboardingRules } = require('../controllers/authController');
const { postSystem } = require('../controllers/systemController');

const form = { coachProfileForm: '1', traderStage: 'learning', method: 'Asian Map', methodTimeZone: 'UTC', methodStopRule: 'outside my level', maxTradesPerSession: '2', maxLossesPerDay: '2', maxDrawdown: '10', riskPerTrade: '1%', maxDailyTrades: '3', dailyDrawdown: '3%', markets: 'Forex', tradingHours: 'Asian session', entryRules: 'Wait for my condition', exitRules: 'My target rule', noTradeConditions: 'News\nOutside my session' };

test('profile partial renders optional data escaped', async () => {
  const html = await ejs.renderFile('views/partials/coach-profile-fields.ejs', { coachProfile: { method: '<script>x</script>', limits: { maxDrawdown: 10 } } });
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>x<\/script>/);
  assert.match(html, /name="maxLossesPerDay"/);
  assert.match(html, /name="coachProfileForm"/);
});

test('onboarding persists optional profile alongside existing method rules', async t => {
  const oldFind = User.findById, oldEnsure = TradingSystem.ensureForUser;
  t.after(() => { User.findById = oldFind; TradingSystem.ensureForUser = oldEnsure; });
  const user = { _id: 'u', async save() { this.saved = true; } };
  const system = { riskRules: {}, async saveAsNewVersion() { this.saved = true; } };
  User.findById = async () => user;
  TradingSystem.ensureForUser = async () => system;
  const res = { redirect(url) { this.location = url; }, status(n) { this.code = n; return this; }, render(view, data) { this.view = view; this.data = data; } };
  await postOnboardingRules({ session: { user: { id: 'u' } }, body: form }, res);
  assert.equal(res.location, '/dashboard/sessions/new'); assert.equal(user.method, 'Asian Map'); assert.equal(user.traderStage, 'learning');
  assert.equal(user.methodDetails.maxTradesPerSession, 2); assert.equal(user.limits.maxDrawdown, 10);
  assert.equal(system.exitRules, 'My target rule'); assert.deepEqual(system.noTradeConditions, ['News', 'Outside my session']);
  assert.ok(user.saved && system.saved);
});

test('invalid limits do not overwrite user or system; old settings posts do not erase profile', async t => {
  const oldFind = User.findById, oldEnsure = TradingSystem.ensureForUser;
  t.after(() => { User.findById = oldFind; TradingSystem.ensureForUser = oldEnsure; });
  const user = { _id: 'u', method: 'preserve me', traderStage: 'developed', async save() { this.saved = true; } };
  const system = { riskRules: {}, async saveAsNewVersion() { this.saved = true; } };
  User.findById = async () => user; TradingSystem.ensureForUser = async () => system;
  const response = () => ({ redirect(url) { this.location = url; }, status(n) { this.code = n; return this; }, render(view, data) { this.view = view; this.data = data; } });
  const bad = response();
  await postSystem({ session: { user: { id: 'u' } }, body: { ...form, maxDrawdown: '-10' } }, bad);
  assert.equal(bad.code, 400); assert.equal(user.method, 'preserve me'); assert.equal(user.saved, undefined); assert.equal(system.saved, undefined);
  const old = response();
  await postSystem({ session: { user: { id: 'u' } }, body: {} }, old);
  assert.equal(old.location, '/settings/trading-system?saved=1'); assert.equal(user.method, 'preserve me'); assert.equal(user.traderStage, 'developed');
});


test('stage is shown in onboarding and editable in Trading System settings', async () => {
  const fs = require('fs');
  assert.match(fs.readFileSync('views/register.ejs', 'utf8'), /include\('partials\/trader-stage-field'/);
  assert.match(fs.readFileSync('views/trading-system.ejs', 'utf8'), /include\('partials\/trader-stage-field'/);
  for (const stage of ['starting', 'learning', 'disciplined', 'consistent', 'developed']) {
    const html = await ejs.renderFile('views/partials/trader-stage-field.ejs', { traderStage: stage });
    assert.match(html, new RegExp('value="' + stage + '" selected'));
  }
  assert.match(await ejs.renderFile('views/partials/trader-stage-field.ejs', { traderStage: '' }), /Not sure yet/);
});

test('stage may be changed or cleared, but invalid or absent input does not invent one', async t => {
  const oldFind = User.findById, oldEnsure = TradingSystem.ensureForUser;
  t.after(() => { User.findById = oldFind; TradingSystem.ensureForUser = oldEnsure; });
  const user = { _id: 'u', traderStage: 'learning', async save() {} };
  const system = { riskRules: {}, async saveAsNewVersion() {} };
  User.findById = async () => user; TradingSystem.ensureForUser = async () => system;
  const response = () => ({ redirect(url) { this.location = url; }, status(code) { this.code = code; return this; }, render(view, data) { this.data = data; } });
  await postSystem({ session: { user: { id: 'u' } }, body: { ...form, traderStage: 'consistent' } }, response());
  assert.equal(user.traderStage, 'consistent');
  const invalid = response();
  await postSystem({ session: { user: { id: 'u' } }, body: { ...form, traderStage: 'guru' } }, invalid);
  assert.equal(invalid.code, 400); assert.equal(user.traderStage, 'consistent');
  const oldForm = { ...form }; delete oldForm.traderStage;
  await postSystem({ session: { user: { id: 'u' } }, body: oldForm }, response());
  assert.equal(user.traderStage, 'consistent');
  await postSystem({ session: { user: { id: 'u' } }, body: { ...form, traderStage: '' } }, response());
  assert.equal(user.traderStage, '');
});
