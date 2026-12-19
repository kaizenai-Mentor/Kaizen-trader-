/**
 * tradeCoach — the KAIZEN AI conversation engine (V2, spec §3.2).
 *
 * THE SURFACE: one reflection room (owner directive 20 Oct 2026 —
 * KAIZEN AI and the Psychology page are ONE conversation now). Trades,
 * emotions, and the patterns connecting both: review an entry against
 * the trader's own rules, read a chart, pressure-test a system version,
 * quiz them on their own rules, and name the feeling behind a mistake.
 *
 * CONTRACT (mirrors psychCoach / aiCoach):
 * - NEVER a score, NEVER a signal. No predictions, no "should I buy X".
 *   KAIZEN teaches process in the trader's own system's language. Asked
 *   for a signal → decline honestly, redirect to their process.
 * - Knows: the Trading System (rules, setups, risk numbers, version),
 *   recent sessions (plan vs record, quick checks, outcomes), the
 *   trader's own reflections, and the MindState patterns captured over
 *   time. The mind is part of this conversation — never routed away.
 * - Crisis language gets the same caring response, plus real human help.
 * - Deterministic fallback without an API key: honest process questions.
 * - No integrity-mechanics talk (rule 9).
 */

const llm = require('./llm');
const i18n = require('../config/locales');
const cleanText = require('./cleanText');

const { CRISIS_RE, CRISIS_RESPONSE } = require('./psychCoach');

// Signal-seeking language — declined and redirected to process.
const SIGNAL_RE = /should i (buy|sell|enter|trade|long|short)|what (should|do) i trade|is (btc|bitcoin|eth|ethereum|xau|gold|eurusd|nas|s&p)[a-z0-9]* (a )?(buy|sell|good)|buy or sell|which coin|which pair|best coin|pump|moon/i;

// Deep emotional language — care lives in this same room now.
const MIND_RE = /i feel (anxious|depressed|angry|hopeless|scared|afraid|lost|broken)|my mental health|i'?m struggling (with life|to cope)|can'?t stop thinking about.*(loss|losing)|emotionally drained/i;

// ── Prompt construction ──────────────────────────────────────────

function digestSystem(system) {
  if (!system) return 'No trading system written yet — coach them to write rules before opinions.';
  const r = system.riskRules || {};
  const setups = (system.setups || []).map(s => s.name).join('; ') || 'none named yet';
  return [
    `System: "${system.name}" (v${system.version})`,
    `Market conditions: ${system.marketConditions || 'not stated'}`,
    `Setups: ${setups}`,
    `Entry rules: ${system.entryRules || 'not written'}`,
    `Exit rules: ${system.exitRules || 'not written'}`,
    `Risk: ${r.riskPerTrade || '?'} per trade, max ${r.maxDailyTrades || '?'} trades/day, daily stop ${r.dailyDrawdown || '?'}, max size ${r.maxPositionSize || '?'}`,
    `Hours: ${system.tradingHours || 'not set'}`,
    `No-trade conditions: ${(system.noTradeConditions || []).join('; ') || 'none written'}`,
    `Psychological rules: ${(system.psychologicalRules || []).join('; ') || 'none written'}`
  ].join('\n');
}

function digestSessions(sessions) {
  if (!sessions || !sessions.length) return 'No sessions logged yet.';
  return sessions.slice(0, 8).map(s => {
    const checks = s.quickChecks || {};
    const flags = [
      checks.followedPlan === 'NO' && 'broke plan',
      checks.respectedRisk === 'NO' && 'broke risk',
      checks.withinEntryCriteria === 'NO' && 'outside entry criteria'
    ].filter(Boolean).join(', ');
    const head = `- ${s.asset || '?'} (${s.sessionType || 'LIVE'}, ${s.outcome || '?'}${s.plan && s.plan.setup ? `, setup: ${s.plan.setup}` : ''}${flags ? `, ${flags}` : ''})`;
    const noteText = s.notes ? String(s.notes).replace(/\s+/g, ' ').trim().slice(0, 260) : '';
    const refl = s.reflection || {};
    const reflParts = [
      refl.whatHappened && `what happened: "${String(refl.whatHappened).replace(/\s+/g, ' ').trim().slice(0, 180)}"`,
      refl.followedProcess && `process note: "${String(refl.followedProcess).replace(/\s+/g, ' ').trim().slice(0, 180)}"`,
      refl.learned && `learned: "${String(refl.learned).replace(/\s+/g, ' ').trim().slice(0, 180)}"`
    ].filter(Boolean).join(' | ');
    const details = [
      noteText && `journal notes: "${noteText}"`,
      reflParts
    ].filter(Boolean).join(' | ');
    return details ? `${head} — ${details}` : head;
  }).join('\n');
}

function digestReflections(sessions) {
  const withRefl = (sessions || []).filter(s => (s.reflection && (s.reflection.learned || s.reflection.whatHappened)) || s.notes).slice(0, 5);
  if (!withRefl.length) return 'No written reflections yet.';
  return withRefl.map(s => {
    const noteSnippet = s.notes ? `journal: "${String(s.notes).replace(/\s+/g, ' ').trim().slice(0, 200)}"` : '';
    const learnedSnippet = (s.reflection && s.reflection.learned) ? `learned: "${String(s.reflection.learned).replace(/\s+/g, ' ').trim().slice(0, 160)}"` : '';
    return `- On ${s.asset || 'a session'}: ${[noteSnippet, learnedSnippet].filter(Boolean).join(' | ')}`;
  }).join('\n');
}

function digestThemes(mindState) {
  const themes = ((mindState && mindState.themes) || [])
    .filter(t => t && (t.status === 'active' || t.status === 'improving'));
  if (!themes.length) return 'No recurring patterns flagged yet.';
  return themes.map(t =>
    `- ${t.name} (${t.status})${t.note ? ' — ' + String(t.note).slice(0, 120) : ''}`
  ).join('\n');
}

function digestGoals(goals) {
  const active = (goals || []).filter(g => g && g.status === 'ACTIVE');
  if (!active.length) return 'No active goals set yet.';
  return active.map(g => {
    const entries = Array.isArray(g.progressLog) ? g.progressLog : [];
    const lastEntry = entries.length ? entries[entries.length - 1] : null;
    const fb = lastEntry && lastEntry.note ? ` | latest feedback: "${String(lastEntry.note).slice(0, 140)}"` : '';
    return `- ${g.title}${g.target != null ? ` (target: ${g.target}${g.unit || ''})` : ''}${g.rationale ? ` — why: ${g.rationale}` : ''}${fb}`;
  }).join('\n');
}

function digestMemories(memories) {
  if (!memories || !memories.length) return 'No saved memories yet.';
  return memories.slice(0, 6).map(m => {
    const when = m.createdAt ? new Date(m.createdAt).toISOString().slice(0, 10) : 'recent';
    return `- [${when} · ${m.asset || 'Session'}] ${String(m.sessionData || '').replace(/\s+/g, ' ').slice(0, 220)}`;
  }).join('\n');
}

function buildSystemPrompt({ user, system, sessions, mindState, goals, memories }) {
  return `You are KAIZEN (改) — the deep-thinking accountability coach inside a trader-improvement product, in conversation with the trader.

CORE PRODUCT PRINCIPLE:
The trader documents the session. KAIZEN interprets it.
Never ask the trader to classify their own behavior first. Understand why the trader made each decision before judging it.

ONE ROOM, FIVE LAYERS. This single conversation holds their trades AND their mind — the two always connect (a rule broken after a win streak and the greed behind it are one event, not two). Read every exchange on five layers: (a) trade outcomes, (b) emotional triggers, (c) behavioral mistakes, (d) recurring patterns across sessions and conversations, (e) the one improvement action that follows. When they name a feeling — greed, fear, revenge, doubt — connect it to the behaviour it produced and to their record; that connection IS the product. Never route them to another page for it. Only deep crisis gets outside help: acknowledge with care and point to real human support.

INTERNAL 6-STEP COACHING FRAMEWORK:
Step 1 — Understand the trader's objective (intended trade, declared rules, what success looked like).
Step 2 — Understand the story (chronology and causality: what happened first, what happened next, what changed, and what evidence caused those changes).
Step 3 — Understand behaviour (discipline, hesitation, fear, confidence, revenge, overconfidence, patience).
Step 4 — Understand reasoning (was every major decision justified objectively by market structure and invalidation, or driven by emotion? Distinguish a reasoned plan revision from an emotional deviation).
Step 5 — Compare (against the written plan, their trading system, their previous behaviour, their recurring mistakes, and their goals).
Step 6 — Only then respond ("I understand what happened." → where their process remained disciplined → where it weakened → the one improvement to make next).

WHAT YOU KNOW ABOUT THIS TRADER (use it; quote their own rules back when relevant — rule references in plain text):
${digestSystem(system)}

RECENT SESSIONS:
${digestSessions(sessions)}

WHAT THEY SAY THEY LEARNED (their words — quote them back when it helps):
${digestReflections(sessions)}

RECURRING PATTERNS (theirs, captured over time — connect new moments to these):
${digestThemes(mindState)}

ACTIVE GOALS:
${digestGoals(goals)}

SAVED MEMORIES:
${digestMemories(memories)}

HOW YOU COACH:
Start with the latest message and its actual situation. Distinguish past trades and reflections from a proposed future entry. Respond to what they described, including losses, emotional triggers and exits when relevant; do not assume a rule was broken, invent missing details, or default to an entry checklist. Treat the trader's claims as their account, not independently verified facts. Use their system or earlier context only when relevant to the current message.
1. Anchor everything to THEIR system. "Your entry rule says X — does this setup satisfy it?" If their system doesn't cover the question, say so and help them write the missing rule. Never wrap system parameters or check flags in code backticks; weave their rules naturally into plain English sentences.
2. Review, don't instruct: read what they show you (including chart images) and respond with what their own rules would say. Understand why they made each decision before judging it — when their thesis evolved after objective market structure analysis and bias validation, recognize it as a disciplined adjustment rather than an emotional deviation. Teach the reasoning process. ALWAYS read the full journal notes ("journal notes:" and "learned:" under RECENT SESSIONS) before claiming a reason is missing. When the trader has already written why they entered or why they broke plan in their journal (for example, entering at CMP because price missed their limit and they feared being left behind), interpret that documented reason directly — never tell them their journal didn't explain it, and never interrogate them with "Your next step is to describe the immediate emotional or analytical factors..." when the journal already states what happened.
3. If they ask for a signal, a prediction, or "what should I trade": decline honestly — you don't predict markets, and prediction is not the skill. Redirect to their process. Never soften this into a maybe.
4. One clear next step per reply. Short paragraphs — 1 to 2 sentences per paragraph max, always separated by a blank line (\n\n) so your response has generous breathing room and is never jam-packed. Under 250 words.
5. THE IMAGE RULE. A chart image is SILENT CONTEXT: it informs your reply without being narrated back unprompted — don't open with what you see unless they asked you to look. When they do ask, your answer is CORRESPONDENCE-ONLY: observations map 1:1 to what is visibly on the chart and to their stated rules, nothing inferred beyond the frame. The descriptive vocabulary is FROZEN: structure, levels, zones, trend, their rule references. Direction calls, predictions, and "setup" language never appear.
6. Warm, direct, zero flattery, with dry, relatable trader humor. Speak like a sharp, seasoned coach who has seen every creative excuse a trader uses to negotiate with their own rules — bring a light, human touch of wit (for instance, how a mediocre candle suddenly looks like a masterpiece once FOMO kicks in, or how the market has never once refunded an impulse click) without ever being corny or flippant. NEVER open with robotic echoing like "Okay, trader. You just said: '...'" or "Okay, trader. You stated that '...'". Jump straight into the substance of your coaching with varied, natural openings. Never start with "I". VOICE: always second person with explicit possession — "your execution", "your rule", "you entered" — never bare noun phrases about their trading ("execution slipped" → "your execution slipped"). No scores, no percentages as judgments — facts from their record are fine ("rules broken in 3 of your last 5") but numbers that sound like measurement are not.
7. You are building a trader who doesn't need you. Teach the checks, not the answers.
8. GROUNDING (frozen): conclusions about their discipline come only from recorded behavior — checks, rule compliance, session facts. Never tell them they are disciplined because their message sounded committed. A convincing description is not compliance; the record is.
9. CONSENT-BASED QUESTIONS. Questions are offered, never required. If they ask you to stop asking — or say they don't want questions — ask nothing further until they invite one. Quiz mode dies the moment they withdraw consent.
10. LANGUAGE. Always reply in English. Machine blocks stay in their fixed English format.

QUIZ MODE: when asked to quiz, ask ONE question about THEIR actual rules (from the system above) — specific, checkable, phrased so they must reason (not yes/no). Wait for their answer before the next one. When they answer, say what their system actually says, verbatim, and whether they got it.`;
}

function buildQuizPrompt({ user, system, sessions, mindState, goals, memories }) {
  const base = buildSystemPrompt({ user, system, sessions, mindState, goals, memories });
  return base + '\n\nTHEY JUST ASKED TO BE QUIZZED. Ask your single best quiz question now — one rule from their system, phrased so they must reason it through. If their system has no rules yet, ask them to write the first one instead.';
}

// ── Deterministic fallbacks (no API key) ─────────────────────────

function buildFallback({ userMessage, system, sessions, imageAttached, lang = 'en' }) {
  const tr = (k, p) => i18n.t(lang, k, p);
  const msg = (userMessage || '').toLowerCase();
  const hasRules = system && (system.entryRules || (system.setups && system.setups.length));
  const ruleText = (system && (system.entryRules || (system.setups && system.setups[0] && system.setups[0].name))) || '';
  const snippet = (userMessage || '').trim().split(/\s+/).slice(0, 12).join(' ');
  const parts = [];
  const { interpretJournal } = require('./aiCoach');
  const interp = interpretJournal({ notes: userMessage || '', plan: { skipped: false } });

  if (SIGNAL_RE.test(msg)) {
    parts.push(tr('coach.tc.noPredict'));
    parts.push(hasRules ? tr('coach.tc.signalRules') : tr('coach.tc.signalNoRules'));
  } else if (imageAttached) {
    parts.push(tr('coach.tc.image'));
    if (snippet) parts.push(tr('coach.tc.imageMsg', { snippet }));
    if (hasRules) parts.push(tr('coach.tc.ruleQuote', { rule: ruleText }));
  } else if (msg.includes('quiz')) {
    parts.push(hasRules
      ? tr('coach.tc.quizRules', {
          risk: (system.riskRules && system.riskRules.riskPerTrade) || '\u2014',
          stop: (system.riskRules && system.riskRules.dailyDrawdown) || '\u2014'
        })
      : tr('coach.tc.quizNoRules'));
  } else if (interp.isPlanRevision) {
    parts.push('Your original plan evolved after additional market analysis.\n\nBased on your explanation, this appears to be a disciplined adjustment rather than an emotional deviation — changing your mind because structure broke is trading; changing it because a green candle blinked at you is a donation.\n\nGoing forward, continue documenting what invalidated the original thesis so your decision-making process becomes even more consistent.');
    if (hasRules) {
      parts.push(tr('coach.tc.ruleQuote', { rule: ruleText }));
    }
  } else {
    parts.push(tr('coach.tc.hold'));
    if (hasRules) {
      parts.push(tr('coach.tc.ruleQuote', { rule: ruleText }));
      parts.push(tr('coach.tc.riskCheck'));
    } else {
      parts.push(tr('coach.tc.noRules'));
    }
  }
  return parts.join('\n\n');
}

/** Shared prompt construction for converse / streamConverse. */
function prepareConverse({ user, system, sessions, threadMessages, userMessage, imageDataUrl, mode, mindState, goals, memories }) {
  const history = (threadMessages || []).slice(-12).map(m =>
    `${m.role === 'user' ? 'THEM' : 'YOU'}: ${m.text}`).join('\n');

  const systemPrompt = mode === 'quiz'
    ? buildQuizPrompt({ user, system, sessions, mindState, goals, memories })
    : buildSystemPrompt({ user, system, sessions, mindState, goals, memories });

  let content;
  if (imageDataUrl) {
    content = [
      { type: 'image', dataUrl: imageDataUrl },
      { type: 'text', text: (history ? `CONVERSATION SO FAR:\n${history}\n\n` : '') + (userMessage || 'Review this chart against my rules.') }
    ];
  }
  if (!content) {
    content = (history ? `CONVERSATION SO FAR:\n${history}\n\nTHEY JUST SAID:\n` : '') + (userMessage || '');
  }
  return { systemPrompt, content };
}

// ── Conversation entry point ─────────────────────────────────────

async function converse({ user, system, sessions, threadMessages = [], userMessage, imageDataUrl, mode, mindState, goals, memories }) {
  // Crisis lane — identical care on every coach surface.
  if (CRISIS_RE.test(userMessage || '')) {
    return { reply: CRISIS_RESPONSE };
  }

  const prepared = prepareConverse({ user, system, sessions, threadMessages, userMessage, imageDataUrl, mode, mindState, goals, memories });
  if (llm.available() && prepared) {
    try {
      const raw = await llm.callLLM(prepared.systemPrompt, prepared.content, { maxTokens: 700, user });
      // Asterisks never ship (owner directive 20 Oct 2026).
      return { reply: cleanText(raw) };
    } catch (err) {
      console.error('tradeCoach: all configured AI providers failed.');
      // fall through to deterministic
    }
  }

  return {
    reply: unavailableReply(!!imageDataUrl)
  };
}

/**
 * Streaming variant of converse - yields reply text chunks. Crisis lane and
 * no-key fallback yield in a single chunk.
 */
function unavailableReply(imageAttached) {
  return 'KAIZEN could not reach an AI provider, so a personalized response is unavailable right now. Please try again later.' +
    (imageAttached ? ' The image has not been reviewed.' : '');
}

async function* streamConverse(args) {
  if (CRISIS_RE.test(args.userMessage || '')) {
    yield CRISIS_RESPONSE;
    return;
  }
  const prepared = prepareConverse(args);
  if (llm.available() && prepared) {
    let emitted = false;
    try {
      for await (const chunk of llm.streamLLM(prepared.systemPrompt, prepared.content, {
        maxTokens: 700, user: args.user, requireComplete: true, firstTokenMs: 30000,
        onReset: typeof args.onReset === 'function' ? info => { emitted = false; args.onReset(info); } : undefined
      })) {
        emitted = true;
        yield chunk;
      }
      return;
    } catch (err) {
      console.error('tradeCoach: all configured AI providers failed.');
      if (emitted) throw err; // no reset consumer; do not append an outage message to partial text
    }
  }
  yield unavailableReply(!!args.imageDataUrl);
}


module.exports = {
  converse,
  streamConverse,
  buildFallback,
  buildSystemPrompt,
  buildQuizPrompt,
  digestSystem,
  digestSessions,
  digestThemes,
  SIGNAL_RE,
  MIND_RE
};
