const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const filename = path.resolve('views/session-detail.ejs');
const template = fs.readFileSync(filename, 'utf8');
function render(brokerCheck, aiAnalysis, review = { summary: 'Summary', noticed: [], concerns: 'Concerns', didWell: 'Well', nextImprovement: 'Next' }) {
  return ejs.render(template, {
    lang: 'en', t: key => key, user: {},
    session: { _id: '123', state: 'ANALYZED', sessionType: 'LIVE', asset: 'XAUUSD', createdAt: new Date(), notes: 'Journal', aiAnalysis },
    labels: { state: value => value, type: value => value, outcome: value => value },
    review,
    score: null, brokerCheck
  }, { filename, includer: () => ({ template: '<!-- partial omitted -->' }) });
}

test('session review does not display account history or misleading verification labels', () => {
  for (const check of [
    { verified: false, status: 'UNVERIFIED', verificationNote: 'Unmatched account history note' },
    { verified: true, status: 'VERIFIED', verificationNote: 'Legacy broker confirmation' },
    { matched: true, status: 'REPORT_MATCHED', verificationNote: 'Possible report match' },
    { verified: false, status: 'STUDY_EXEMPT', verificationNote: 'Study' }
  ]) {
    assert.doesNotMatch(render(check), /ACCOUNT HISTORY VERIFICATION|BROKER-VERIFIED EXECUTION|Unmatched account history note|Legacy broker confirmation|Possible report match/);
  }
});


test('no review card is rendered without provider feedback', () => {
  const html = render(null, '', null);
  assert.doesNotMatch(html, /k-ai-cardhead|limited automated response|feedback below/);
  assert.match(render(null, 'Provider response'), /k-ai-cardhead/);
});
