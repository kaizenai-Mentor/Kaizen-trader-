/**
 * The 20 Oct 2026 page merges (owner directive) — pinned so the navbar
 * and destinations can never drift back:
 *   1. Psychology is NOT a destination — it lives inside KAIZEN AI
 *      (one conversation, five layers, patterns visible on the page).
 *   2. Improve is NOT a destination — its proposals live inside the
 *      Weekly Review.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('navbar has no psychology or improve destinations', () => {
  const nav = read('views/partials/navbar.ejs');
  assert.ok(!/href="\/psychology"/.test(nav), 'navbar must not link /psychology');
  assert.ok(!/href="\/improve"/.test(nav), 'navbar must not link /improve');
  assert.ok(/\/kaizen-ai/.test(nav), 'navbar still links KAIZEN AI');
  assert.ok(/\/weekly-summary/.test(nav), 'navbar still links the Weekly Review');
});

test('the chart sidebar lost the improve link too', () => {
  const chart = read('views/chart.ejs');
  assert.ok(!/href="\/improve"/.test(chart), 'chart sidebar must not link /improve');
});

test('the separate pages and controllers are gone', () => {
  for (const gone of [
    'views/psychology.ejs',
    'views/improve.ejs',
    'controllers/psychController.js',
    'controllers/improveController.js'
  ]) {
    assert.ok(!fs.existsSync(path.join(ROOT, gone)), gone + ' should be removed');
  }
});

test('no page still routes users to the old destinations', () => {
  const views = fs.readdirSync(path.join(ROOT, 'views'));
  for (const file of views) {
    if (!file.endsWith('.ejs')) continue;
    const body = read(path.join('views', file));
    assert.ok(!/href="\/psychology"/.test(body), file + ' links /psychology');
    assert.ok(!/href="\/improve"/.test(body), file + ' links /improve');
  }
});

test('dictionary keys follow the merge', () => {
  const { t, dictionaries } = require('../config/locales');
  assert.strictEqual(dictionaries.en['nav.psychology'], undefined, 'nav.psychology removed');
  assert.strictEqual(t('en', 'nav.weekly'), 'Weekly Review');
  assert.strictEqual(t('en', 'weekly.title'), 'Weekly Review');
});

test('KAIZEN AI carries the merged identity line', () => {
  const sub = require('../config/locales').dictionaries.en['ai.sub'];
  assert.match(sub, /your trades, your emotions, and the patterns connecting both/i);
});

test('trade coach integrates trade and emotional context without routing away', () => {
  const tradeCoach = require('../services/tradeCoach');
  const prompt = tradeCoach.buildSystemPrompt({
    user: {}, system: null, sessions: [],
    mindState: { themes: [{ name: 'Greed after wins', status: 'active', note: '' }] }
  });
  assert.doesNotMatch(prompt, /Psychology room/);
  assert.match(prompt, /UNDERSTAND THE PERSON, THEN THE PROCESS/);
  assert.match(prompt, /EMOTIONAL INTELLIGENCE/);
  assert.match(tradeCoach.buildTraderContext({ mindState: { themes: [{ name: 'Greed after wins', status: 'active' }] } }), /Greed after wins/);
  assert.match(prompt, /Never predict price/);
});

test('weekly view does not show legacy recommendations built on inferred compliance', () => {
  const view = read('views/weekly-summary.ejs');
  assert.doesNotMatch(view, /rec\.items/);
  assert.doesNotMatch(read('controllers/weeklyController.js'), /improveCoach\.recommend/);
});

// ── Second pass (owner directive, 20 Oct 2026 PM): the weekly review
//    carries KAIZEN-named actions and visible dates on every card. ──
test('weekly review naming is KAIZEN\'s, not generic recommendations', () => {
  const en = require('../config/locales').dictionaries.en;
  assert.strictEqual(en['improve.h1'], 'ACTIONS TO TAKE NEXT WEEK');
  assert.strictEqual(en['improve.proposal'], "KAIZEN's proposal");
});

test('every weekly card and the header carry the week dates', () => {
  const view = read('views/weekly-summary.ejs');
  assert.match(view, /t\('wk\.weekOf'\)\s*%>\s*<%= dateRange %>/, 'header week-of line');
  const chips = (view.match(/<%= dateRange %>/g) || []).length;
  assert.ok(chips >= 5, 'expected date chips for weekly-window cards, found ' + chips);
  assert.match(view, /move\.comparedAt/, 'historical score comparisons get their actual date');
});

test('proposals no longer greet with a doubled "My proposal:"', () => {
  const improveCoach = require('../services/improveCoach');
  const fb = improveCoach.buildFallback({
    user: { username: 'Kai' }, system: null, sessions: [], movement: null, mindState: null
  });
  for (const it of fb.items) {
    assert.ok(!/^my proposal/i.test(it.proposal), 'stale prefix: ' + it.proposal.slice(0, 40));
    assert.ok(it.proposal.length > 10, 'proposal lost its text');
  }
  const parsed = improveCoach.parseRecommendations(
    '1. Title\nWHY: rules.\nPROPOSAL: My proposal: one honest week. One rule at a time.\nEXTRACTED-REC: top=risk theme=none'
  );
  assert.strictEqual(parsed.items[0].proposal, 'one honest week. One rule at a time.');
});

// ── Third pass (owner list, 20 Oct 2026 evening): spacing, asterisks,
//    My Goals, Sun–Sat weeks, minimal reflect, no community block,
//    reputation counts the right field. ──
test('templates never glue labels to their numbers', () => {
  const glueSites = [
    ['views/weekly-summary.ejs', /<%= stats\.loopCompleted %> <%= t\('wk\.throughLoop'\)/],
    ['views/dashboard.ejs', /<%= totalSessions %> <%= t\('word\.session'\)/],
    ['views/dashboard.ejs', /<%= badgeCount %> <%= t\('word\.milestone'\)/],
    ['views/reputation.ejs', /<%= t\('rep\.basedOn'\) %> <%= totalSessions \|\| 0 %>/],
    ['views/leaderboard.ejs', /<%= move\.overall\.delta %> since <%= move\.comparedAt/],
    ['views/journal.ejs', /journals\.length : 0 %> <%= t\('journal\.entries'\)/],
    ['views/kaizen-ai.ejs', /<%= thr\.messageCount %> <%= t\('ai\.messageWord'\)/],
    ['views/session-detail.ejs', /<%= session\.asset %> <%= t\('detail\.closed'\)/],
    ['views/session-record.ejs', /<%= t\('record\.titlePre'\) %> <%= session\.sessionType %>/]
  ];
  for (const [file, re] of glueSites) {
    assert.match(read(file), re, file + ' glued echo pair: ' + re);
  }
});

test('reputation counts sessions with the real Journal field', () => {
  const src = read('controllers/reputationController.js');
  assert.strictEqual((src.match(/countDocuments\(\{ userId: user\._id \}\)/g) || []).length, 1);
  assert.ok(!/countDocuments\(\{ user: user\._id \}\)/.test(src), 'stale field still present');
});

test('a week runs Sunday to Saturday', () => {
  const src = read('controllers/weeklyController.js');
  assert.match(src, /now\.getDate\(\) - now\.getDay\(\)/, 'backs up to Sunday');
  assert.match(src, /\$gte: weekStart, \$lt: new Date\(Math\.min\(weekEnd\.getTime\(\), now\.getTime\(\) \+ 1\)\)/, 'bounded Sun–Sat window without future records');
  assert.match(src, /weekStart\.getDate\(\) \+ 6/, 'Saturday endpoint for display');
});

test('reflect is minimal — the what-happened card is gone', () => {
  const view = read('views/session-reflect.ejs');
  assert.ok(!/name="whatHappened"/.test(view), 'what-happened input still on the page');
  const en = require('../config/locales').dictionaries.en;
  assert.match(en['reflect.four'], /^Three short answers/);
});

test('My Progress has no leaderboard block', () => {
  const view = read('views/leaderboard.ejs');
  assert.ok(!/prog\.community/.test(view), 'community ranks still rendered');
  assert.ok(!/REGION B/.test(view), 'region B block still present');
  const en = require('../config/locales').dictionaries.en;
  assert.strictEqual(en['goals.h1'], 'My Goals');
  assert.strictEqual(en['nav.goals'], 'My Goals');
  assert.strictEqual(en['title.goals'], 'KAIZEN — My Goals');
  assert.strictEqual(en['goals.suggested'], undefined, 'stale suggestion key');
  assert.ok(!/adopt a suggestion/.test(en['goals.empty']), 'stale adopt copy');
});

test('KAIZEN replies never ship asterisks', () => {
  const cleanText = require('../services/cleanText');
  assert.strictEqual(cleanText('**Two sessions** broke ✳ a rule'), 'Two sessions broke a rule');
  const coach = read('services/tradeCoach.js');
  assert.match(coach, /reply: cleanText\(raw\)/, 'LLM reply cleaned at the source');
  const ctrl = read('controllers/kaizenAiController.js');
  assert.match(ctrl, /const visible = cleanText\(split\.reply\)/, 'stream proposal is stripped and reply cleaned');
  assert.match(ctrl, /final: visible/, 'clean final sent to the browser');
  assert.match(ctrl, /m\.role === 'kaizen' \? Object\.assign\(\{\}, m, \{ text: cleanText\(m\.text\) \}\)/,
    'stored threads cleaned on render');
  const view = read('views/kaizen-ai.ejs');
  assert.match(view, /ev\.final != null\) showLive\(ev\.final\)/, 'live bubble swaps to the clean final');
});

// Goal feedback was retired; historical notes remain visible.
test('goal detail uses journal guidance without a daily feedback form', () => {
  const view = read('views/goal-detail.ejs');
  assert.doesNotMatch(view, /\/goals\/<%= goal\._id %>\/feedback/);
  assert.match(view, /Earlier goal notes/);
  assert.match(view, /Your guidance/);
  assert.match(view, /Goal status/);
  assert.match(read('controllers/goalsController.js'), /status\(410\)/);
});

test('dashboard and goal list do not show daily feedback reminders', () => {
  assert.doesNotMatch(read('views/dashboard.ejs'), /goalsDue|dash\.feedbackDue/);
  assert.doesNotMatch(read('views/goals.ejs'), /g\.dueToday|goals\.feedbackDue/);
  assert.doesNotMatch(read('controllers/dashboardController.js'), /goalCoach\.feedbackDueToday/);
});

// ── Fifth pass (owner product philosophy, 21 Oct 2026):
//    1. Conversational Session Review (Session Summary, What I noticed,
//       What concerns me, What you did well, Your next improvement).
//    2. Pre-session Coach Meeting on My Goals (Your Goal, What you're
//       doing well, Your biggest obstacle, Today's focus).
//    3. Weekly Review includes Emotional Themes & Discipline Trends. ──
test('session detail renders the 5-part conversational coaching review', () => {
  const view = read('views/session-detail.ejs');
  for (const key of [
    'detail.sessionSummary',
    'detail.whatINoticed',
    'detail.whatConcernsMe',
    'detail.whatYouDidWell',
    'detail.yourNextImprovement'
  ]) {
    assert.ok(view.includes(key), 'session-detail missing ' + key);
  }
  const en = require('../config/locales').dictionaries.en;
  assert.strictEqual(en['detail.sessionSummary'], 'Session Summary');
  assert.strictEqual(en['detail.whatINoticed'], 'What I noticed');
  assert.strictEqual(en['detail.whatConcernsMe'], 'What concerns me');
  assert.strictEqual(en['detail.whatYouDidWell'], 'What you did well');
  assert.strictEqual(en['detail.yourNextImprovement'], 'Your next improvement');
});

test('My Goals presents guidance without daily feedback', () => {
  const detail = read('views/goal-detail.ejs');
  const list = read('views/goals.ejs');
  assert.match(detail, /Your guidance/);
  assert.match(detail, /WHAT KAIZEN NOTICED/);
  assert.match(detail, /YOUR NEXT STEP/);
  assert.match(list, /Set a goal/);
  assert.doesNotMatch(detail, /name="note"/);
});

test('Weekly Review surfaces emotional themes & discipline trends alongside compliance and progress', () => {
  const wk = read('views/weekly-summary.ejs');
  assert.ok(wk.includes("t('wk.emotionalThemes')"), 'weekly view missing emotional themes card');
  const ctrl = read('controllers/weeklyController.js');
  assert.match(ctrl, /themes:\s*\(mindState && mindState\.themes\)/, 'weekly controller passes themes');
});


test('trader-facing settings and navigation call it Trading System without version numbering', () => {
  const en = require('../config/locales').dictionaries.en;
  assert.strictEqual(en['nav.system'], 'Trading System');
  assert.strictEqual(en['ts.h1'], 'Trading System');
  assert.strictEqual(en['dash.systemV'], 'Trading System');
  for (const name of ['views/trading-system.ejs', 'views/dashboard.ejs', 'views/kaizen-ai.ejs', 'views/help.ejs']) {
    assert.doesNotMatch(read(name), /Trading System version|Trading System Version|system\.version|systemVersion/);
  }
});
