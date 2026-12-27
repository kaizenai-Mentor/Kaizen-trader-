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
  assert.equal(res.code, 410); assert.match(res.body, /unavailable/i);
});

test('PDF labels the record honestly and never calls legacy matches verified', () => {
  const { generateDossierPdfBuffer } = require('../services/pdfDossier');
  const ds = buildAutoTraderDossier({ user: { username: 'Trader', brokerConnection: { active: true } }, sessions: [{ ...session, brokerVerification: { status: 'VERIFIED', tradeHash: 'old' } }] });
  const pdf = generateDossierPdfBuffer(ds).toString('utf8');
  assert.match(pdf, /self-reported journal sessions/);
  assert.doesNotMatch(pdf, /BROKER-VERIFIED EXECUTION RECORD|VERIFIED PERFORMANCE/);
  assert.match(pdf, /Unavailable/);
});

test('sessions list hides retired import and legacy match data', () => {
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
  assert.doesNotMatch(html, /Possible report match|broker-import|import-broker|brokerFile|brokerText|Sync Broker History/);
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

test('retired import endpoint rejects all submissions without touching stored data', async () => {
  const old = { brokerTrades: [{ instrument: 'AUDJPY' }], brokerVerification: { status: 'VERIFIED' } };
  const before = JSON.stringify(old);
  for (const req of [{ body: {} }, { body: { brokerText: report } }, { body: { investorPassword: 'fictional' }, file: { buffer: Buffer.from(report) } }]) {
    const res = { status(code) { this.code = code; return this; }, send(body) { this.body = body; return this; } };
    await controller.postImportBroker(req, res);
    assert.equal(res.code, 410); assert.match(res.body, /unavailable/i);
  }
  assert.equal(JSON.stringify(old), before);
});

test('legacy broker records have no effect on dossier results', () => {
  const inputs = { user: { username: 'Trader' }, sessions: [{ ...session, brokerVerification: { status: 'REPORT_MATCHED' } }] };
  const plain = buildAutoTraderDossier(inputs);
  const legacy = buildAutoTraderDossier({ ...inputs, user: { ...inputs.user, brokerConnection: { active: true }, brokerTrades: parseBrokerStatement(report) } });
  assert.deepEqual(legacy, plain);
});

test('broker imports and matching are absent from active session paths and forms', () => {
  const fs = require('fs');
  const controllerSource = fs.readFileSync('controllers/sessionsController.js', 'utf8');
  const routes = fs.readFileSync('routes/dashboard.js', 'utf8');
  assert.doesNotMatch(controllerSource, /matchSessionWithBrokerHistory|getClaimedTradeHashes|brokerVerification\s*=/);
  assert.doesNotMatch(routes, /uploadReport/);
  for (const file of ['views/sessions.ejs', 'views/reputation.ejs']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /import-broker|brokerText|brokerFile|Possible report matches|Sync Broker History/);
  }
});
