const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const controller = require('../controllers/authController');
const deletion = require('../services/accountDeletion');
const User = require('../models/User');
const Wallet = require('../models/ConnectedWallet');

function response() {
  return { code: 200, status(code) { this.code = code; return this; }, set() {}, send(text) { this.text = text; return this; }, render(view, data) { this.view = view; this.data = data; return this; }, clearCookie() {}, redirect(url) { this.url = url; return this; } };
}

test('confirmation page is authenticated, reachable from settings, and posts to the real route', () => {
  const navFile = path.resolve('views/partials/navbar.ejs');
  const html = ejs.render(fs.readFileSync(navFile, 'utf8'), { user: { id: '1', username: 'Trader', email: 't@example.com' }, t: k => k }, { filename: navFile });
  assert.match(html, /href="\/auth\/delete-account"/);
  const filename = path.resolve('views/delete-account.ejs');
  const page = ejs.render(fs.readFileSync(filename, 'utf8'), { user: { id: '1', username: 'Trader', email: 't@example.com' }, t: k => k, lang: 'en', deleteToken: 'token', error: null }, { filename });
  assert.match(page, /action="\/auth\/delete-account" method="POST"/);
  assert.match(page, /name="deleteToken" value="token"/);
  assert.match(page, /name="confirmation"/);
  const routes = fs.readFileSync('routes/auth.js', 'utf8');
  assert.match(routes, /router\.get\('\/delete-account', protect/);
  assert.match(routes, /router\.post\('\/delete-account', protect/);
  assert.doesNotMatch(fs.readFileSync('views/reputation.ejs', 'utf8'), /window\.location='\/auth\/delete'/);
  assert.match(fs.readFileSync('public/sw.js', 'utf8'), /url\.pathname === '\/auth\/delete-account'/);
});

test('account cleanup scopes every known collection to the owner and deletes the user last', async () => {
  const calls = [];
  const old = deletion.ownedModels.map(m => m.deleteMany);
  const oldUpdate = Wallet.updateMany, oldUser = User.findByIdAndDelete;
  try {
    deletion.ownedModels.forEach(m => { m.deleteMany = async query => { calls.push([m.modelName, query]); }; });
    Wallet.updateMany = async (query, update) => calls.push(['previousOwner', query, update]);
    User.findByIdAndDelete = async id => calls.push(['User', id]);
    await deletion.deleteAccountData('owner-id');
    assert.equal(calls.length, deletion.ownedModels.length + 2);
    for (const [, query] of calls.slice(0, deletion.ownedModels.length)) assert.deepEqual(query, { userId: 'owner-id' });
    assert.deepEqual(calls.at(-2), ['previousOwner', { previousUserId: 'owner-id' }, { $set: { previousUserId: null } }]);
    assert.deepEqual(calls.at(-1), ['User', 'owner-id']);
  } finally {
    deletion.ownedModels.forEach((m, i) => { m.deleteMany = old[i]; }); Wallet.updateMany = oldUpdate; User.findByIdAndDelete = oldUser;
  }
});

test('a cleanup failure does not delete the account, and confirmation and CSRF token are mandatory', async () => {
  const model = deletion.ownedModels[1];
  const first = deletion.ownedModels[0];
  const originalFirst = first.deleteMany, originalModel = model.deleteMany, originalUser = User.findByIdAndDelete;
  let userRemoved = false;
  try {
    first.deleteMany = async () => {};
    model.deleteMany = async () => { throw new Error('database unavailable'); };
    User.findByIdAndDelete = async () => { userRemoved = true; };
    await assert.rejects(deletion.deleteAccountData('owner-id'), /database unavailable/);
    assert.equal(userRemoved, false);
  } finally { first.deleteMany = originalFirst; model.deleteMany = originalModel; User.findByIdAndDelete = originalUser; }
  const saved = 'a'.repeat(64);
  for (const body of [{ confirmation: 'DELETE', deleteToken: 'b'.repeat(64) }, { confirmation: 'delete', deleteToken: saved }, {}]) {
    const res = response();
    await controller.deleteAccount({ session: { user: { id: 'owner-id' }, deleteAccountToken: saved }, body }, res);
    assert.equal(res.code, 400);
  }
});

test('valid confirmation calls cleanup for the logged-in account and destroys the current session', async () => {
  const original = deletion.deleteAccountData;
  const token = 'a'.repeat(64);
  let deleted, destroyed = false;
  try {
    deletion.deleteAccountData = async id => { deleted = id; };
    const req = { body: { confirmation: 'DELETE', deleteToken: token }, session: { user: { id: 'owner-id' }, deleteAccountToken: token, destroy(cb) { destroyed = true; cb(); } } };
    const res = response();
    await controller.deleteAccount(req, res);
    assert.equal(deleted, 'owner-id');
    assert.equal(destroyed, true);
    assert.equal(res.url, '/?deleted=true');
    assert.equal(req.session.deleteAccountToken, undefined);
  } finally { deletion.deleteAccountData = original; }
});

test('sessions for deleted accounts are rejected and database errors fail closed', async () => {
  const activeAccount = require('../middleware/activeAccount');
  const original = User.exists;
  try {
    let nextCount = 0;
    await activeAccount({ session: {} }, response(), () => { nextCount++; });
    assert.equal(nextCount, 1);
    User.exists = async query => { assert.deepEqual(query, { _id: 'owner-id' }); return { _id: 'owner-id' }; };
    await activeAccount({ session: { user: { id: 'owner-id' } } }, response(), () => { nextCount++; });
    assert.equal(nextCount, 2);
    let destroyed = false;
    const req = { session: { user: { id: 'owner-id' }, destroy(cb) { destroyed = true; cb(); } } };
    User.exists = async () => null;
    const missing = response();
    await activeAccount(req, missing, () => { throw new Error('must not continue'); });
    assert.equal(destroyed, true);
    assert.equal(missing.url, '/auth/login');
    User.exists = async () => { throw new Error('database offline'); };
    const unavailable = response();
    await activeAccount(req, unavailable, () => { throw new Error('must not continue'); });
    assert.equal(unavailable.code, 503);
  } finally { User.exists = original; }
});

test('HTTP confirmation rejects unconfirmed posts and submits only the signed-in owner', async t => {
  const express = require('express');
  const session = require('express-session');
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.resolve('views'));
  app.use(express.urlencoded({ extended: false }));
  app.use(session({ secret: 'test-only-session-secret', resave: false, saveUninitialized: false }));
  app.use((req, res, next) => { res.locals.user = req.session.user || null; res.locals.lang = 'en'; res.locals.t = key => key; res.locals.announcement = null; next(); });
  app.get('/test-sign-in', (req, res) => { req.session.user = { id: 'owner-id', username: 'Trader', email: 't@example.com' }; res.send('signed in'); });
  app.use('/auth', require('../routes/auth'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  const original = deletion.deleteAccountData;
  let deleted;
  deletion.deleteAccountData = async id => { deleted = id; };
  t.after(() => { deletion.deleteAccountData = original; });
  const base = 'http://127.0.0.1:' + server.address().port;
  const anonymous = await fetch(base + '/auth/delete-account', { redirect: 'manual' });
  assert.equal(anonymous.status, 302);
  assert.equal(anonymous.headers.get('location'), '/auth/login');
  const login = await fetch(base + '/test-sign-in');
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const page = await fetch(base + '/auth/delete-account', { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('cache-control'), /no-store/);
  const html = await page.text();
  const token = html.match(/name="deleteToken" value="([a-f0-9]{64})"/)[1];
  const invalid = await fetch(base + '/auth/delete-account', { method: 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ deleteToken: token, confirmation: 'NO' }) });
  assert.equal(invalid.status, 400);
  assert.equal(deleted, undefined);
  const ok = await fetch(base + '/auth/delete-account', { method: 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ deleteToken: token, confirmation: 'DELETE' }) });
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('location'), '/?deleted=true');
  assert.equal(deleted, 'owner-id');
  const again = await fetch(base + '/auth/delete-account', { method: 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ deleteToken: token, confirmation: 'DELETE' }) });
  assert.equal(again.headers.get('location'), '/auth/login');
});
