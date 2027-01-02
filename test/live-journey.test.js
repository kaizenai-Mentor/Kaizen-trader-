/**
 * Live-journey test — the WHOLE loop against a real database, plus
 * whole-site language assertions under auth (owner directive).
 *
 * Gated on TEST_MONGODB_URI (a throwaway database — the journey creates
 * real users and sessions). The suite self-skips without it: the merge
 * gate is `npm test` = 128 pass + 1 skip. Render deploys need nothing.
 *
 * Safety (enforced below): the test REFUSES to run against a URI equal
 * to the production MONGODB_URI.
 */
const test = require('node:test');
const assert = require('node:assert');

const TEST_URI = process.env.TEST_MONGODB_URI || '';
const PROD_URI = process.env.MONGODB_URI || '';
const { validate } = require('./helpers/throwawayMongo');

test('journey validates destructive test target before connecting', () => {
  if (TEST_URI) validate(TEST_URI, PROD_URI, process.env.TEST_MONGODB_DESTRUCTIVE_ACK);
});

test('whole-site journey: register → plan(custom risk) → record(screenshot) → detail → English-only', {
  skip: TEST_URI ? false : 'TEST_MONGODB_URI not set (throwaway DB required)'
}, async (t) => {
  validate(TEST_URI, PROD_URI, process.env.TEST_MONGODB_DESTRUCTIVE_ACK);

  process.env.MONGODB_URI = TEST_URI;
  process.env.PORT = '0';
  const mongoose = require('mongoose');
  const { prepareLiveJourney } = require('./helpers/prepareLiveJourney');
  // The server starts its own connection on import. Connect first: a second
  // mongoose.connect() while the first is pending does not wait for it.
  const app = await prepareLiveJourney(mongoose, TEST_URI, () => require('../server'));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const jar = new Map();
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
  const absorb = (res) => {
    const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of raw) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  };

  try {
    // REGISTER (with the French picker active at signup)
    let res = await fetch(base + '/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'kaizen_lang=fr' },
      body: new URLSearchParams({
        username: 'journey_trader', email: 'journey@example.com',
        password: 'secret123', confirmPassword: 'secret123', terms: '1'
      }),
      redirect: 'manual'
    });
    absorb(res);
    assert.ok([302, 301].includes(res.status), 'register failed: ' + res.status);

    // PLAN with the custom-risk reveal box
    res = await fetch(base + '/dashboard/sessions/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader() },
      body: new URLSearchParams({
        sessionType: 'LIVE', setup: 'Sweep + MSS',
        entryCondition: '4H sweep then 15m MSS', invalidation: 'Below sweep low',
        predefinedRisk: 'CUSTOM', customRisk: '0.5%',
        emotionalState: 'Calm', confidence: '8'
      }),
      redirect: 'manual'
    });
    absorb(res);
    const recordUrl = res.headers.get('location') || '';
    assert.match(recordUrl, /\/record$/, 'plan did not route to record stage');
    const sessionId = recordUrl.split('/').filter(Boolean).slice(-2)[0];

    // RECORD with a screenshot (1x1 PNG)
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const form = new FormData();
    form.set('notes', 'Waited for the sweep. Entered on MSS. Held the plan.');
    form.set('outcome', 'Win');
    form.set('chartImage', new Blob([png], { type: 'image/png' }), 'chart.png');
    res = await fetch(base + '/dashboard/sessions/' + sessionId + '/record', {
      method: 'POST', headers: { cookie: cookieHeader() }, body: form, redirect: 'manual'
    });
    absorb(res);

    // REFLECT
    res = await fetch(base + '/dashboard/sessions/' + sessionId + '/reflect', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader() },
      body: new URLSearchParams({
        whatHappened: 'Followed the plan.', followedProcess: 'Yes.',
        learned: 'Patience pays.', wouldChange: 'Nothing.'
      }),
      redirect: 'manual'
    });
    absorb(res);

    // DETAIL: the chart is visible as THE CHART — AS RECORDED (stale
    // language cookies are ignored — this journey registers with one)
    res = await fetch(base + '/dashboard/sessions/' + sessionId, {
      headers: { cookie: cookieHeader() }
    });
    let body = await res.text();
    assert.ok(body.includes('THE CHART — AS RECORDED'), 'chart block missing');
    assert.ok(body.includes('/chart-image'), 'chart image not wired');

    // The screenshot is served owner-only
    res = await fetch(base + '/dashboard/sessions/' + sessionId + '/chart-image', {
      headers: { cookie: cookieHeader() }
    });
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /image\/png/);

    // ENGLISH-ONLY under auth (owner directive 19 Oct 2026): stale
    // language cookies and ?lang= queries do nothing; the switcher is gone.
    for (const tail of ['', '; kaizen_lang=fr', '; kaizen_lang=zh']) {
      res = await fetch(base + '/dashboard', {
        headers: { cookie: cookieHeader() + tail }
      });
      body = await res.text();
      assert.ok(body.includes('Cockpit'), 'dashboard chrome not English (cookie: ' + (tail || 'none') + ')');
      assert.ok(!body.includes('lang-switch'), 'language switcher must be removed');
    }
    res = await fetch(base + '/dashboard?lang=zh', {
      headers: { cookie: cookieHeader() }
    });
    body = await res.text();
    assert.ok(body.includes('Cockpit'), 'dashboard chrome not English (?lang=zh)');
    assert.ok(!body.includes('驾驶舱'), 'Chinese chrome leaked through ?lang=');
  } finally {
    server.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
