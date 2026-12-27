const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ejs = require('ejs');
const path = require('node:path');

test('chart uses the shared navbar and a responsive full-height chart', () => {
  const filename = path.resolve('views/chart.ejs');
  const html = ejs.render(fs.readFileSync(filename, 'utf8'), {
    user: { id: 'user1', username: 'Trader', email: 'test@example.com' },
    lang: 'en', t: key => key
  }, { filename });
  assert.match(html, /id="kMobileTabbar"/);
  assert.match(html, /href="\/dashboard\/sessions"/);
  assert.match(html, /href="\/kaizen-ai"/);
  assert.match(html, /id="tv-chart-container"/);
  assert.equal((html.match(/id="navPopup"/g) || []).length, 1);
  assert.doesNotMatch(html, /chart-topbar|chartThemeIcon/);
  assert.match(html, /window\.__onThemeChange = initChart/);
});

test('new and existing chat use streaming and new-thread metadata', () => {
  const src = fs.readFileSync('views/kaizen-ai.ejs', 'utf8');
  ejs.compile(src, { filename: 'views/kaizen-ai.ejs' });
  assert.equal((src.match(/id="chatlog"/g) || []).length, 2);
  assert.match(src, /if \(window\.kaizenStream\)/);
  assert.doesNotMatch(src, /if \(threadId && window\.kaizenStream\)/);
  assert.match(src, /onMeta: function \(ev\)/);
  assert.match(src, /history\.replaceState/);
});

test('chat saves a user message before context loading can fail', async () => {
  const PsychThread = require('../models/PsychThread');
  const User = require('../models/User');
  const controller = require('../controllers/kaizenAiController');
  const oldFindThread = PsychThread.findOne, oldFindUser = User.findById;
  const snapshots = [];
  const thread = { messages: [], async save() { snapshots.push(this.messages.map(m => m.text)); } };
  PsychThread.findOne = async () => thread;
  User.findById = async () => { throw new Error('context unavailable'); };
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.data = data; return this; } };
  try {
    await controller.postAsk({ session: { user: { id: 'u' } }, body: { threadId: 't', message: 'I closed my trade early' } }, response);
    assert.deepEqual(snapshots, [['I closed my trade early']]);
    assert.equal(thread.messageCount, 1);
    assert.equal(response.statusCode, 500);
  } finally {
    PsychThread.findOne = oldFindThread; User.findById = oldFindUser;
  }
});
