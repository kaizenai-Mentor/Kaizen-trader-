# KAIZEN — explainer-video agent brief

**Purpose:** Give a video creator or AI video agent an accurate understanding of KAIZEN, including the product direction, proposed updates and important limitations. This is a product brief, not a claim that every described improvement is already live.

**Prepared:** 16 October 2026, using the repository and product decisions in this conversation.

---

## 1. Read this before making the video

KAIZEN is a **Trader Development Platform**. Its purpose is to help a trader narrow the **Execution Gap**: the gap between knowing what their trading plan says and consistently carrying it out.

KAIZEN brings a trader’s own system, planning, journal, reflection, score, coaching and progress review into a continuous improvement process. The focus is on understanding decisions, behaviour and risk—not replacing the trader’s judgment with a buy or sell signal.

The belief is **“Fix the Process. The Outcome Will Follow.”** Present this as a belief and a direction, not a guarantee. Profit matters; better behaviour is intended to support sustainable results, but good discipline does not guarantee profit and a weak trading plan can still lose money.

### Product status matters

This brief describes the product version proposed in [PR #22](https://github.com/kaizenai-Mentor/Kaizen-trader-/pull/22), including the latest coaching, journal and broker-safety changes. The core app already exists in the merged foundation; check the PR's current status and the actual deployment before representing any proposed updates as live. A Git merge alone does not prove that a live environment has been updated.

The separate AI-provider diagnostic is deferred and is not part of this proposed release. Provider availability and the production database have not been independently validated for this release.

---

## 2. The audience and problem

### Who it is for

Traders who want to improve their process, particularly people who already have or are developing a method but struggle to execute it consistently. The experience also supports study and backtesting sessions. A person’s level and strategy can vary; KAIZEN should not assume that a new KAIZEN user is new to trading.

### The problem in plain language

A trader may understand a setup and know their own rules, yet hesitate, chase a move, overtrade, increase risk after a loss, abandon a plan, or fail to reflect on what happened. A sequence of trades can become hard to learn from if the plan, actions and reflection remain disconnected.

KAIZEN’s role is to give the trader a place to bring those pieces together. It is not designed to promise that every mistake can be detected or that every strategy is profitable.

### Positioning and tone

- **Product name:** KAIZEN; the coach is **KAIZEN AI**.
- **Category:** Trader Development Platform.
- **Core concept:** close the Execution Gap.
- **Tone:** calm, honest, encouraging, specific, human-centred and non-shaming.
- **Coaching approach:** understand the person and their situation first; then help them understand the process and take an appropriate next step.
- **Brand idea:** continuous improvement; the app uses the 改 mark alongside the KAIZEN name.
- **Not the message:** “trade more,” “follow every rule perfectly and you will be profitable,” or “our AI knows what the market will do.”

---

## 3. The development loop

The product’s conceptual loop is:

**Commit → trade → reflect → understand → improve → repeat.**

The in-app session experience expresses this through **Plan → Record → Reflect → AI analysis**:

1. **Plan:** The trader chooses a live or study/backtest session and can describe their setup, instrument, entry condition, invalidation, intended risk and emotional state. The Trading System can provide context. A trader can skip the plan.
2. **Trade or study:** The activity happens outside KAIZEN. KAIZEN is not the broker and is not executing the order.
3. **Record:** The trader writes what happened, can answer session-level checks such as whether they followed the plan or respected risk, and can attach chart screenshots to the journal session.
4. **Reflect:** The trader can describe what happened, whether they followed their process, what they learned and what they would change.
5. **Understand:** When an AI provider succeeds, KAIZEN can produce a session review and the trader can open that recorded session to read the analysis. The trader can also have a separate open-ended conversation with KAIZEN AI.
6. **Improve and repeat:** The trader can review their score, goal guidance, Trading System and Weekly Review, then use the next session to continue learning.

These steps are an improvement framework, not a requirement that every trader takes a trade. A session may involve study, backtesting, no trade, one trade or multiple trades.

---

## 4. What the product contains

### A. Onboarding and trader profile

**Merged foundation:** Account creation and a guided first Trading System flow exist in the app. A user can move on and refine the system later.

**Proposed addition:** The onboarding experience asks for an optional, trader-selected stage; it can later be changed or cleared in Trading System settings. The available self-assessments are starting, learning, disciplined, consistent and developed. They are **the trader’s own selection**, not an automatically verified level, funding grade or claim of performance.

The trader can optionally describe their method, markets, hours, entry/checklist details, stop rules and limits. These are their own rules, not KAIZEN-imposed trade recommendations.

### B. My Trading System

The trader can put their own approach in one place: setups, entry and exit rules, position and risk rules, market conditions, trading hours, no-trade conditions and psychological rules. They can return and refine the system as they learn.

The version described here supports additional optional structured limits, including risk per trade, daily trade/loss limits and drawdown-related limits. These do **not** connect to a broker or monitor an account. The AI can discuss a limit using what the trader has actually recorded or said, but it must not invent missing totals or claim independent verification.

The code retains system history. Do not make internal version numbers a visible selling point in the video.

### C. Sessions: plan, journal and reflection

A session is the unit of the journaling workflow—not automatically one trade. A trader can write a plan, record what happened, respond to quick checks, attach screenshots and reflect. Recorded sessions can be reopened to read their saved analysis when one exists.

**Multiple-trade limitation:** The session record currently has one structured outcome and one set of session-level checks. A trader can describe multiple trades in the notes, but the app cannot reliably turn those notes into a separate verified ledger or accurately calculate per-trade statistics from them. An outcome may be inferred from notes if one is not supplied; this can be ambiguous when a session contains mixed results.

**Important removal:** The separate **Add trade** form and create route were removed in the version described here. Do not show or advertise an Add trade button. The former form was a separate way to enter an individual trade’s result, risk and plan-following answer; it was not simply the existing journal and did not provide dedicated entry-price, target-price and stop-price fields.

If a previously saved individual trade entry happens to exist, the version described here preserves a separate view for that entry. It is **not** the session analysis and it is not shown for sessions without such entries. Removal of an existing entry is still possible; it is not a tamper-proof record or an audited correction system. This exception is not a main explainer-video feature.

### D. Session analysis

KAIZEN AI is intended to review the trader’s journal and reflection in the context of their plan. The session detail can show the analysis alongside the trader’s own record and score context. The AI response is generated content and can make mistakes; it is not proof that an event occurred.

The proposed change keeps the trader’s reflection if all AI providers fail, discards an incomplete failed response and does not insert a substitute session-review explanation. An analysis is therefore dependent on an available provider. Previously stored journal history is not deleted.

A journal session can store chart screenshots. Do **not** say those stored session screenshots are automatically sent to the session-review AI: in the current implementation they are not. A separately attached image in KAIZEN AI chat is a different feature and can be sent to an AI provider.

### E. KAIZEN AI: conversation and coaching

KAIZEN AI is an open-ended conversation space for trading decisions, the trader’s own rules, psychology, emotions and development. A trader does not need to have traded that day to start a conversation. The experience can use available account context, such as the Trading System and bounded recent journal summaries, to make the conversation more relevant.

In the design described here, the coach should:

- Acknowledge feelings and circumstances without shaming or pretending to be a therapist.
- Help the trader review their decisions against their own stated plan.
- Discuss profit, losses, risk and realistic money goals honestly, when appropriate, without guaranteeing results.
- Distinguish a well-executed losing trade from a rule break, and a profitable rule break from good risk discipline.
- Be open to learning from the trader’s research and strategy, rather than assuming it knows their method better.
- Respond carefully to distress; it is not an emergency, medical or therapy service, and detection is incomplete.
- Avoid buy/sell signals, price predictions and promises of funding or income.

A trader can attach a chart image in chat and ask about it in relation to their own rules. The AI may misunderstand a chart; it should not be presented as a verified signal or guaranteed image interpretation. Images attached to chat can be sent to configured AI providers.

When available, the trader can ask KAIZEN to quiz them on their own rules. The proposed work also supports an AI suggestion for certain Trading System text changes, but **the trader must explicitly confirm** an offered change before it is saved. Do not show KAIZEN silently changing a user’s system.

### F. KAIZEN Score and progress

The **KAIZEN Score** is an app-calculated development estimate based on journal-session evidence. The AI can help explain it; the model does not invent the score. The five dimensions are:

1. **Process** — planning and working with a routine.
2. **Risk** — reported risk-related behaviour.
3. **Execution** — how recorded actions relate to the trader’s plan.
4. **Behaviour** — relevant decision and emotional patterns, as represented in the available evidence.
5. **Learning & Consistency** — reflection and evidence of learning over time.

The dashboard and My Progress provide a view of the score and its dimensions over time when sufficient data exists. The score is **not a verified trading record, a profitability measure, a guarantee, or proof of discipline**. Some underlying checks may be self-reported, inferred or defaulted; a single session is not the same as a trade. The current formula can use a previous loss as context for subsequent behaviour, even though monetary P&L amounts are not a direct input. Do not claim that outcomes have absolutely no influence on the formula.

The separate individual-trade results from the removed form do not directly change the current score formula. No changes in this brief turn the score into a funding eligibility decision.

### G. Goals

Traders can create goals in their own words and say why those goals matter. In the version described here, the goal detail experience seeks to offer practical guidance connected to the trader’s context and a next step, without guessing that a goal has been achieved. A goal can relate to process, confidence or an outcome the trader cares about, but KAIZEN cannot guarantee that outcome.

The latest goal work removes daily goal-feedback forms and reminders. Previously stored manual notes are preserved. Do not show a required daily goal check-in or claim that KAIZEN has independently verified achievement.

### H. Weekly Review

The Weekly Review is a place to reflect on available journal activity, progress and a next focus. The proposed work builds an on-demand AI review using bounded structured information and, when available, a previous safe focus/note for continuity. It is not a promise of a scheduled weekly email.

It should be honest when there is little or no data; journal session counts are not verified counts of all trades. Do not show internal review-tier names or a reflection-streak count. The proposed prompt asks for a money/results discussion when appropriate data exists and the trader’s situation permits, but it must not invent a money picture.

For privacy, the weekly request is designed not to send raw journal notes, reflection text or session images; it may include structured summaries, goal titles/statuses and prior AI-generated focus/note. Other KAIZEN AI features have different data flows. Do not promise perfect privacy or that nothing is shared with providers.

### I. Money and performance

The product recognises that traders care about money as well as behaviour. KAIZEN can discuss concepts such as R, expectancy, risk-to-reward, drawdown, trading costs and realistic goals as education, and can use figures supplied by the app when available. Hypothetical maths must be labelled and should not be presented as personalised trade advice or a signal.

**Current limitation:** Ordinary journal sessions do not provide a complete, confirmed individual-trade ledger. The separate Add trade flow has been removed. Consequently, the app cannot reliably provide account-wide P&L, per-trade win rate, rule-break cost or drawdown for a trader from those sessions alone. A calculation foundation exists, and it can use eligible, previously saved individual trade records if any exist, but such a sample remains self-reported and incomplete. Where inputs are missing, figures are unavailable—not zero.

Do not create a video scene implying a live, complete or broker-verified performance dashboard already exists.

### J. Supporting tools

- **Chart:** A chart page embeds a third-party TradingView widget. Availability depends on the external service and network; it is not an in-app broker order execution screen.
- **Memories and conversations:** Saved AI responses/conversations provide a way to revisit earlier coaching context. They are not independently verified facts.
- **Market news:** A news page exists as a supporting tool. Do not present it as a guarantee of comprehensive, real-time coverage.
- **Identity and reputation:** The code includes identity/reputation tools and a dossier/certificate experience, with optional wallet/ZA-related and Mantle testnet elements depending on configuration. The dossier is hidden from the interface in the proposed update and should not be shown as an available feature. Any score or record shown still has the limitations of its underlying evidence. Do not claim that an on-chain event independently verifies a trader’s journal, broker results or funding eligibility. Availability and live configuration have not been verified here.
- **Mobile and accessibility:** The app has mobile-oriented responsive navigation and a browser voice-input control where supported. Browser speech services may receive audio; availability depends on the browser. Do not claim a particular app-store release or offline capability without separate confirmation.

---

## 5. Features being retired or not to show

The following reflect the **proposed product direction**, not necessarily the current live deployment:

- No separate **Add trade** form or button for new individual trade results.
- No claim that the existing journal automatically separates or verifies multiple trades in a session.
- No active broker report-upload, paste/import or broker matching workflow in the revised session/dossier path. Previously stored records are retained.
- No claim that a connected broker or a “verified” badge exists. Old stored broker markers are not proof of a real connection.
- No replacement fallback sentence for a failed session AI review; the reflection is preserved without a substitute review.
- No daily goal-feedback form or daily feedback reminder in the revised goal experience.
- No internal tier labels or reflection-streak count in the Weekly Review.
- No user-visible Trading System version labels in the reviewed experience.

Verify that these changes are deployed before recording footage or presenting them as live.

---

## 6. Future direction, not current claims

KAIZEN’s long-term vision includes more credible evidence, verification, portable reputation and possible pathways to opportunities or capital. That is a **future direction**.

A genuine broker connection and trade verification would require a real provider integration, permissions, privacy and security design, account matching and testing. It does not exist as an active verified broker service today. A broker could provide financial execution data, but would not automatically know the trader’s intentions, emotions or whether their personal plan was followed.

**Do not say:** KAIZEN currently funds traders; a high score unlocks a funded account; a prop firm is partnered with KAIZEN; broker verification is available; or funding, returns or profitability are guaranteed. No timeframe or partnership should be invented.

---

## 7. Suggested story for an explainer

Adapt length and format to the owner’s needs. Use fictional examples, not fabricated product results or real user data.

1. **The problem:** A trader has a plan but finds it difficult to act consistently when pressure arrives.
2. **The idea:** Introduce KAIZEN as a Trader Development Platform built around closing the Execution Gap.
3. **The workflow:** Show the trader’s own Trading System, a session plan, a journal record and a reflection. Make clear that trading happens with their broker, outside KAIZEN.
4. **Understanding:** Show KAIZEN AI helping the trader reflect on their decisions and emotions; no buy/sell call or predicted price.
5. **Learning:** Illustrate the five score dimensions and a Weekly Review as tools for reflection, not as certified proof or promised profitability.
6. **Money matters:** Acknowledge that results matter too, but do not display invented real-user performance data.
7. **The bigger direction:** End with continuous improvement and, if the owner wants it, a clearly labelled aspiration toward credible evidence and future opportunity—not an offer of funding.

### Example fictional narration direction

> “You can know your trading plan and still find it hard to follow when the market moves. KAIZEN is a Trader Development Platform designed to help you close that gap. Put your own system into words, plan a session, record what happened and reflect. KAIZEN AI helps you think through the decisions and emotions behind your trading, while your score and reviews give you another way to look at your development. Profit matters—but no tool can promise it. KAIZEN is about learning from your process, one session at a time.”

This is a draft narrative, not a claim that the AI will always respond correctly or that every future feature is live.

---

## 8. Creative and production guardrails

- Use an experienced, thoughtful trader and ordinary trading scenarios; avoid depicting every trader as a beginner.
- Show calm decision-making and reflection, not gambling excitement, wealth imagery, luxury promises or a winning-trade montage.
- Use the user’s own strategy and language; do not present KAIZEN as selling a method or telling the market’s future.
- If you create illustrative interfaces, clearly treat them as conceptual and have the owner approve them. Do not invent current controls, broker badges, P&L, score values, real testimonials or funding partners.
- Do not show a separate Add trade button, broker-import flow, daily goal-feedback form, weekly reflection-streak count or visible internal weekly tiers.
- Never use real journal text, account data, screenshots or personal identities without permission. Illustrative numbers should be clearly fictional and not represented as app-calculated results.
- The existing interface uses the KAIZEN name and 改 mark, dark/light themes and gold accents. Match the actual approved branding and footage rather than assuming a concept image is final design approval.
- Avoid unsupported superlatives such as “guaranteed,” “always,” “perfectly detects,” “fully private,” “broker verified,” or “funded by KAIZEN.”
- Exact video duration, voice, music, aspect ratio, release channel, visual style and call to action still need the owner’s direction.

---

## 9. Internal accuracy and testing notes

- The proposed PR and the deployed site may differ; confirm the actual deployment before publishing.
- Local tests exercise prompt wiring, calculations and application behaviour with fictional data and mocks. The most recent full suite after the Add trade removal passed 356 tests, with one skipped.
- Tests are not proof of live provider quality, chart understanding, a successful production deployment, broker connectivity, browser compatibility or funding readiness.
- A prior local HTTP smoke test used a throwaway embedded MongoDB-compatible server; no production database was tested.
- AI provider availability, privacy settings and terms must be checked for the actual deployment. The product can send relevant text and chat attachments to configured providers; image bytes are not automatically redacted.
- This brief is a handoff for explanation and creative development, not legal, investment or production-readiness approval.
