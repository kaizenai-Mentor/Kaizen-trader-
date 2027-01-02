'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const fs = require('fs');
const path = require('path');
const progress = require('../services/progress');
const file = path.resolve('views/leaderboard.ejs');
function render(points) {
  return ejs.render(fs.readFileSync(file, 'utf8'), {
    user: { id: 'u', username: 'Trader' }, lang: 'en', t: k => k, streak: 0,
    points, chartPoints: points, timeframeSeries: progress.snapshotTimeframes(points),
    move: null, calculatedKaizenScore: null, typePerf: { types: {} },
    totalSessions: 0, nextMilestone: { label: '', progress: 0, remaining: 1 }, badges: [],
    dimensionLabels: { process:'Process', risk:'Risk', execution:'Execution', behavior:'Behavior', learning:'Learning' },
    labels: { badge: v => v }
  }, { filename: file });
}
test('progress renders an honest empty state and does not draw invented scores', () => {
  const html = render([]);
  assert.match(html, /No recorded score snapshots are available yet/);
  assert.doesNotMatch(html, /id="kaizenMainSvgChart"/);
});
test('progress renders one real zero snapshot without fabricated points', () => {
  const html = render([{ t: '2026-01-01T00:00:00Z', v: 0 }]);
  const data = JSON.parse(html.match(/<script id="kaizenTimeframeData" type="application\/json">(.*?)<\/script>/)[1]);
  assert.equal(data.daily.length, 1); assert.equal(data.daily[0].v, 0);
  assert.equal(data.yearly.length, 1); assert.equal(data.yearly[0].v, 0);
  assert.match(html, /id="kaizenMainSvgChart"/);
  assert.match(html, /id="kOhlcClose"[^>]*>0%/);
});
