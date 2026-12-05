const test = require('node:test');
const assert = require('node:assert/strict');
const { matchSessionWithBrokerHistory, buildAutoTraderDossier, parseBrokerStatement } = require('../services/brokerVerify');
const controller = require('../controllers/sessionsController');

const session = { _id: 'session1', sessionType: 'LIVE', asset: 'AUDJPY', notes: 'Sell AUDJPY', createdAt: new Date('2026-10-31T18:00:00Z') };
const report = "2026.10.30 09:15:22 Trades '12345678': instant sell 0.20 AUDJPY at 101.420";

test('a historical active connection never establishes broker verification', () => {
  const result = matchSessionWithBrokerHistory(session, [], { active: true });
  assert.equal(result.verified, false);
  assert.equal(result.status, 'UNVERIFIED');
});

test('report matching remains provisional and does not reuse a claimed row', () => {
  const trades = parseBrokerStatement(report);
  assert.equal(trades.length, 1);
  const claimed = new Set();
  const first = matchSessionWithBrokerHistory(session, trades, null, claimed);
  const second = matchSessionWithBrokerHistory({ ...session, _id: 'session2' }, trades, null, claimed);
  assert.equal(first.matched, true); assert.equal(first.verified, false);
  assert.match(first.verificationNote, /not independent broker verification/);
  assert.notEqual(second.matched, true);
  assert.equal(parseBrokerStatement("Trades '12345678': instant sell 0.20 AUDJPY at 101.420").length, 0);
});

test('old fabricated verification markers are not counted on the dossier', () => {
  const old = { ...session, brokerVerification: { status: 'VERIFIED', tradeHash: 'old-fake' } };
  const ds = buildAutoTraderDossier({ user: { username: 'Trader', brokerConnection: { active: true } }, sessions: [old] });
  assert.equal(ds.brokerVerifiedCount, 0); assert.equal(ds.reportMatchedCount, 0);
  assert.equal(ds.brokerConnection, null);
  assert.notEqual(ds.memorableDecisions[0].mode, 'BROKER-VERIFIED LIVE');
  assert.equal(ds.pnlSummary.netReturnPctLabel, 'Unavailable');
  assert.match(ds.pnlSummary.narrative, /not broker verified/);
});

test('credential submission is rejected before broker data is touched', async () => {
  const req = { body: { investorPassword: 'fictional' } };
  const res = { status(code) { this.code = code; return this; }, send(body) { this.body = body; return this; } };
  await controller.postImportBroker(req, res);
  assert.equal(res.code, 400); assert.match(res.body, /not available/i);
});

test('PDF labels the record honestly and never calls legacy matches verified', () => {
  const { generateDossierPdfBuffer } = require('../services/pdfDossier');
  const ds = buildAutoTraderDossier({ user: { username: 'Trader', brokerConnection: { active: true } }, sessions: [{ ...session, brokerVerification: { status: 'VERIFIED', tradeHash: 'old' } }] });
  const pdf = generateDossierPdfBuffer(ds).toString('utf8');
  assert.match(pdf, /not independently broker verified/);
  assert.doesNotMatch(pdf, /BROKER-VERIFIED EXECUTION RECORD|VERIFIED PERFORMANCE/);
  assert.match(pdf, /Unavailable/);
});

test('sessions list shows possible report data but not a legacy verification badge', () => {
  const ejs = require('ejs'); const fs = require('fs'); const path = require('path');
  const filename = path.resolve('views/sessions.ejs');
  const html = ejs.render(fs.readFileSync(filename, 'utf8'), {
    user: {}, lang: 'en', t: k => k,
    labels: { state: x => x, type: x => x, outcome: x => x },
    openPlan: null, system: {}, importedCount: null, brokerTradesCount: 1,
    sessions: [
      { ...session, state: 'ANALYZED', brokerVerification: { status: 'REPORT_MATCHED', matchedInstrument: 'AUDJPY', matchedDirection: 'Sell', entryPrice: '101.420', openTime: new Date('2026-10-30T09:15:22Z') } },
      { ...session, _id: 'session2', state: 'ANALYZED', brokerVerification: { status: 'VERIFIED', matchedInstrument: 'GBPUSD' } }
    ]
  }, { filename, includer: () => ({ template: '<!-- omitted -->' }) });
  assert.match(html, /Possible report match: AUDJPY Sell/);
  assert.match(html, /This is not broker verification/);
  assert.doesNotMatch(html, /Possible report match: GBPUSD/);
});

test('mobile and desktop text exports decode UTF-8 and UTF-16 without exposing binary data', () => {
  const { decodeBrokerReport } = require('../services/brokerReportText');
  const utf16 = Buffer.from(report, 'utf16le');
  const be = Buffer.from(utf16);
  be.swap16();
  for (const buf of [Buffer.from(report), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(report)]),
    Buffer.concat([Buffer.from([0xff, 0xfe]), utf16]), utf16,
    Buffer.concat([Buffer.from([0xfe, 0xff]), be]), be]) {
    assert.equal(decodeBrokerReport(buf), report);
    assert.equal(parseBrokerStatement(decodeBrokerReport(buf)).length, 1);
  }
  assert.throws(() => decodeBrokerReport(Buffer.alloc(0)), /empty/);
  assert.throws(() => decodeBrokerReport(Buffer.from([0, 1, 2, 3, 0, 4])), /invalid|unsupported/);
});

test('empty report receives a clear error before accessing a database', async () => {
  const req = { body: {}, file: { buffer: Buffer.alloc(0) } };
  const res = { status(code) { this.code = code; return this; }, send(body) { this.body = body; return this; } };
  await controller.postImportBroker(req, res);
  assert.equal(res.code, 400); assert.match(res.body, /empty/);
});

test('multipart report upload works with Android and desktop style UTF-16 text', async t => {
  const express = require('express'); const multer = require('multer');
  const User = require('../models/User'); const Journal = require('../models/Journal');
  const oldUser = User.findById, oldFind = Journal.find;
  const user = { _id: 'fictional', brokerTrades: [], async save() {} };
  User.findById = async () => user;
  Journal.find = () => ({ sort: async () => [] });
  const app = express();
  app.post('/import', multer({ storage: multer.memoryStorage() }).single('brokerFile'), (req, res) => {
    req.session = { user: { id: 'fictional' } };
    return controller.postImportBroker(req, res).catch(err => { res.status(500).send(err.message); });
  });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => { server.close(); User.findById = oldUser; Journal.find = oldFind; });
  const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(report, 'utf16le')]);
  const body = new FormData(); body.append('brokerFile', new Blob([bytes], { type: 'text/html' }), 'Report.html');
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/import', { method: 'POST', body, redirect: 'manual' });
  assert.equal(res.status, 302); assert.match(res.headers.get('location'), /imported=1/);
  assert.equal(user.brokerTrades.length, 1); assert.equal(user.brokerTrades[0].instrument, 'AUDJPY');
});
