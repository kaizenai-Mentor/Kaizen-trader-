const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const filename = path.resolve('views/session-detail.ejs');
const template = fs.readFileSync(filename, 'utf8');
function render(brokerCheck, aiAnalysis) {
  return ejs.render(template, {
    lang: 'en', t: key => key, user: {},
    session: { _id: '123', state: 'ANALYZED', sessionType: 'LIVE', asset: 'XAUUSD', createdAt: new Date(), notes: 'Journal', aiAnalysis },
    labels: { state: value => value, type: value => value, outcome: value => value },
    review: { summary: 'Summary', noticed: [], concerns: 'Concerns', didWell: 'Well', nextImprovement: 'Next' },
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


test('session detail labels stored limited automated feedback without labeling ordinary reviews', () => {
  const warning = 'AI review is temporarily unavailable. This is a limited automated response.\n\nSESSION SUMMARY\nExample.';
  assert.match(render(null, warning), /feedback below is a limited automated response, not a provider-generated review/);
  assert.doesNotMatch(render(null, 'SESSION SUMMARY\nA provider response.'), /feedback below is a limited automated response/);
  assert.doesNotMatch(render(null, undefined), /feedback below is a limited automated response/);
});
