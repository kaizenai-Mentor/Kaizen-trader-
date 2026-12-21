/**
 * services/llm.js — one door for every AI provider (owner directive
 * 18 Sep 2026: Gemini + OpenRouter keys for response generation and
 * streaming, alongside Anthropic).
 *
 * PRIORITY: ANTHROPIC_API_KEY → GEMINI_API_KEY → OPENROUTER_API_KEY.
 * The first key found wins; if a call fails, the next configured provider
 * takes over (and for streams: only if nothing was emitted yet).
 *
 * EVERY SURFACE GOES THROUGH HERE: aiCoach (session analysis, weekly
 * letter), tradeCoach (KAIZEN AI chat), psychCoach (Psychology chat).
 * The coaching contracts (never a score, never a signal, deterministic
 * fallback without any key) live in those services — this file only
 * transports prompts and text.
 *
 * API:
 *   available()                  → any provider key configured?
 *   activeProvider()             → 'anthropic' | 'gemini' | 'openrouter' | null
 *   callLLM(system, content, o)  → full text (tries each provider in order)
 *   streamLLM(system, content, o)→ async generator of text chunks
 *   createTailHoldback(marker)   → hides a trailing marker block (EXTRACTED:,
 *                                  PSYCH-STATE:) while streaming to the user
 *
 * Content: a plain string, or an array of parts:
 *   [{ type: 'text', text }, { type: 'image', dataUrl: 'data:image/png;base64,…' }]
 *
 * Base-URL overrides (testing, proxies, restricted networks):
 *   ANTHROPIC_BASE_URL / GEMINI_BASE_URL / OPENROUTER_BASE_URL
 */

const https = require('https');
const providerAlerts = require('./providerAlerts');
const aiPrivacy = require('./aiPrivacy');

// ── Provider configuration ─────────────────────────────────────────

const PROVIDERS = [
  {
    name: 'anthropic',
    keyEnv: 'ANTHROPIC_API_KEY',
    baseUrlEnv: 'ANTHROPIC_BASE_URL',
    defaultBase: 'https://api.anthropic.com',
    modelEnv: 'ANTHROPIC_MODEL',
    defaultModel: 'claude-haiku-4-5'
  },
  {
    name: 'gemini',
    keyEnv: 'GEMINI_API_KEY',
    baseUrlEnv: 'GEMINI_BASE_URL',
    defaultBase: 'https://generativelanguage.googleapis.com',
    modelEnv: 'GEMINI_MODEL',
    defaultModel: 'gemini-3.1-flash-lite'
  },
  {
    name: 'openrouter',
    keyEnv: 'OPENROUTER_API_KEY',
    baseUrlEnv: 'OPENROUTER_BASE_URL',
    defaultBase: 'https://openrouter.ai',
    modelEnv: 'OPENROUTER_MODEL',
    defaultModel: 'google/gemini-3.1-flash-lite'
  }
];

function configured() {
  return PROVIDERS.filter(p => process.env[p.keyEnv]);
}

function available() {
  return configured().length > 0;
}

function activeProvider() {
  const list = configured();
  return list.length ? list[0].name : null;
}

function modelFor(p, opts = {}) {
  if (opts.tier === 'weekly') {
    const weeklyEnv = p.name.toUpperCase() + '_WEEKLY_MODEL';
    if (process.env[weeklyEnv]) return process.env[weeklyEnv];
    if (p.name === 'anthropic') return 'claude-sonnet-4-6';
  }
  return process.env[p.modelEnv] || p.defaultModel;
}

function baseUrlFor(p) {
  return (process.env[p.baseUrlEnv] || p.defaultBase).replace(/\/+$/, '');
}

// ── Content normalization ──────────────────────────────────────────
// Accepts a string, or parts in either shape:
//   { type:'text', text }  and  { type:'image', dataUrl } (KAIZEN shape)
//   { type:'image', source:{ type:'base64', media_type, data } } (Anthropic shape)

function normalizeContent(content) {
  if (typeof content === 'string') return { text: content, images: [] };
  const text = [];
  const images = [];
  for (const part of Array.isArray(content) ? content : []) {
    if (!part) continue;
    if (part.type === 'text' && part.text) text.push(String(part.text));
    else if (part.type === 'image') {
      if (part.dataUrl) {
        const m = String(part.dataUrl).match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
        if (m) images.push({ mimeType: m[1], base64: m[2], dataUrl: part.dataUrl });
      } else if (part.source && part.source.type === 'base64') {
        images.push({
          mimeType: part.source.media_type,
          base64: part.source.data,
          dataUrl: 'data:' + part.source.media_type + ';base64,' + part.source.data
        });
      }
    }
  }
  return { text: text.join('\n\n'), images };
}

// Clean the complete combined text before any provider, including retries.
// Image bytes are not inspected or redacted.
function sanitizeRequest(system, content, user, options = {}) {
  const privacy = aiPrivacy.createContext(user);
  const norm = normalizeContent(content);
  // Only use trustedSystem for static app-authored policies that contain no
  // trader data. Dynamic system prompts must still pass through the filter.
  const cleanSystem = options.trustedSystem === true ? String(system) : privacy.text(system);
  const clean = privacy.text(norm.text);
  const safeContent = typeof content === 'string' ? clean : [
    ...norm.images.map(image => ({ type: 'image', dataUrl: image.dataUrl })),
    { type: 'text', text: clean }
  ];
  return { system: cleanSystem + privacy.instruction(), content: safeContent, privacy };
}

// ── Payload builders (one per provider) ────────────────────────────

function anthropicPayload(system, norm, maxTokens, stream, opts = {}) {
  const content = [];
  for (const img of norm.images) {
    content.push({ type: 'image', source: { type: 'base64', media_type: img.mimeType, data: img.base64 } });
  }
  content.push({ type: 'text', text: norm.text || ' ' });
  let systemBlocks = system;
  const prefix = opts.cachePrefix;
  // Cache only the static, app-authored prefix. Never include user-specific
  // privacy markers, profile data, chat messages or images in the breakpoint.
  if (process.env.ANTHROPIC_PROMPT_CACHE !== '0' && opts.trustedSystem && typeof prefix === 'string' && prefix.length && system.startsWith(prefix)) {
    systemBlocks = [{ type: 'text', text: prefix, cache_control: { type: 'ephemeral' } }];
    const tail = system.slice(prefix.length);
    if (tail) systemBlocks.push({ type: 'text', text: tail });
  }
  return JSON.stringify({
    model: null, // filled by caller
    max_tokens: maxTokens || 900,
    stream: !!stream,
    system: systemBlocks,
    messages: [{ role: 'user', content }]
  });
}

function geminiPayload(system, norm, maxTokens) {
  const parts = [];
  for (const img of norm.images) parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } });
  parts.push({ text: norm.text || ' ' });
  return JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { maxOutputTokens: maxTokens || 900 }
  });
}

function openrouterPayload(system, norm, maxTokens, stream) {
  let userContent = norm.text;
  if (norm.images.length) {
    userContent = [{ type: 'text', text: norm.text || ' ' }];
    for (const img of norm.images) userContent.push({ type: 'image_url', image_url: { url: img.dataUrl } });
  }
  return JSON.stringify({
    model: null, // filled by caller
    max_tokens: maxTokens || 900,
    stream: !!stream,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userContent }
    ]
  });
}

// ── HTTP plumbing (https only; no new dependencies) ────────────────

function postJSON(url, headers, payload, { onData, timeoutMs, firstTokenMs } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'http:' ? require('http') : https;
    const opts = {
      hostname: u.hostname,
      port: u.port || (u.protocol === 'http:' ? 80 : 443),
      path: u.pathname + u.search,
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers, {
        'Content-Length': Buffer.byteLength(payload)
      })
    };
    let firstTimer = null;
    function clearFirstTimer() { if (firstTimer) clearTimeout(firstTimer); firstTimer = null; }
    const req = lib.request(opts, (res) => {
      res.setEncoding('utf8');
      let data = '';
      res.on('data', (chunk) => {
        const s = chunk.toString();
        data += s;
        if (onData && onData(s) === true) clearFirstTimer();
      });
      res.on('end', () => { clearFirstTimer(); resolve({ status: res.statusCode, body: data }); });
      res.on('error', err => { clearFirstTimer(); reject(err); });
    });
    req.on('error', err => { clearFirstTimer(); reject(err); });
    if (firstTokenMs > 0) firstTimer = setTimeout(() => req.destroy(new Error('LLM first response timeout')), firstTokenMs);
    req.setTimeout(timeoutMs || 45000, () => {
      req.destroy();
      reject(new Error('LLM request timeout'));
    });
    req.write(payload);
    req.end();
  });
}

/** Parse an SSE byte-stream into `data:` events. Feed it raw chunk strings. */
function makeSSEParser(onData) {
  let buffer = '';
  return function feed(chunk) {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      let line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.startsWith('data:')) onData(line.slice(5).trim());
    }
  };
}

// ── Provider adapters ──────────────────────────────────────────────

const adapters = {
  anthropic: {
    // Non-streaming call (streaming lives in streamAnthropic below).
    async call(p, system, content, maxTokens, opts = {}) {
      const norm = normalizeContent(content);
      const payload = JSON.parse(anthropicPayload(system, norm, maxTokens, false, opts));
      payload.model = modelFor(p, opts);
      const res = await postJSON(
        baseUrlFor(p) + '/v1/messages',
        { 'x-api-key': process.env[p.keyEnv], 'anthropic-version': '2023-06-01' },
        JSON.stringify(payload)
      );
      if (res.status !== 200) throw new Error('Anthropic HTTP ' + res.status + ': ' + res.body.slice(0, 300));
      const parsed = JSON.parse(res.body);
      const text = (parsed.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
      if (!text) throw new Error('Unexpected Anthropic response shape');
      return text;
    }
  }
};

// ── Streaming, provider by provider ────────────────────────────────
// Each adapter's stream() is an async generator that yields text chunks.
// Buffering note: postJSON collects the whole body; for true incremental
// delivery we hand it an onData collector that pushes into a queue and
// resolve chunks as they arrive via a small async queue.

function makeQueue() {
  const items = [];
  let wake = null;
  let done = false;
  let error = null;
  return {
    push(x) { items.push(x); if (wake) { const w = wake; wake = null; w(); } },
    finish() { done = true; if (wake) { const w = wake; wake = null; w(); } },
    fail(e) { error = e; done = true; if (wake) { const w = wake; wake = null; w(); } },
    async *drain() {
      for (;;) {
        while (items.length) yield items.shift();
        if (error) throw error;
        if (done) return;
        await new Promise((r) => { wake = r; });
      }
    }
  };
}

function streamAnthropic(p, system, content, maxTokens, requireComplete, firstTokenMs, opts = {}) {
  const q = makeQueue();
  let gotText = false;
  let complete = false;
  const norm = normalizeContent(content);
  const payload = JSON.parse(anthropicPayload(system, norm, maxTokens, true, opts));
  payload.model = modelFor(p, opts);
  const parser = makeSSEParser((data) => {
    if (data === '[DONE]') return;
    try {
      const evt = JSON.parse(data);
      if (evt.type === 'message_stop') complete = true;
      if (evt.type === 'content_block_delta' && evt.delta && typeof evt.delta.text === 'string') {
        if (evt.delta.text) { gotText = true; q.push(evt.delta.text); }
      } else if (evt.type === 'error') {
        q.fail(new Error('Anthropic stream error: ' + JSON.stringify(evt.error || {}).slice(0, 200)));
      }
    } catch (e) { /* keep-alive or partial — ignore */ }
  });
  postJSON(
    baseUrlFor(p) + '/v1/messages',
    { 'x-api-key': process.env[p.keyEnv], 'anthropic-version': '2023-06-01' },
    JSON.stringify(payload),
    { timeoutMs: 120000, firstTokenMs, onData: chunk => { parser(chunk); return gotText; } }
  ).then((res) => {
    if (res.status !== 200) {
      q.fail(new Error('Anthropic HTTP ' + res.status + ': ' + res.body.slice(0, 300)));
    } else if (requireComplete && !complete) {
      q.fail(new Error('Anthropic stream ended without completion'));
    } else {
      q.finish();
    }
  }).catch((e) => q.fail(e));
  return q.drain();
}

function streamGemini(p, system, content, maxTokens, requireComplete, firstTokenMs, opts = {}) {
  const q = makeQueue();
  let gotText = false;
  let complete = false;
  const norm = normalizeContent(content);
  const payload = geminiPayload(system, norm, maxTokens);
  const model = modelFor(p, opts);
  const parser = makeSSEParser((data) => {
    if (data === '[DONE]') return;
    try {
      const evt = JSON.parse(data);
      const candidate = evt.candidates && evt.candidates[0];
      if (candidate && candidate.finishReason) {
        if (candidate.finishReason === 'STOP' || candidate.finishReason === 'MAX_TOKENS') complete = true;
        else q.fail(new Error('Gemini stream did not complete normally'));
      }
      const parts = candidate && candidate.content && candidate.content.parts;
      if (parts) {
        const text = parts.map(x => x.text || '').join('');
        if (text) { gotText = true; q.push(text); }
      }
      if (evt.error) {
        q.fail(new Error('Gemini stream error: ' + JSON.stringify(evt.error).slice(0, 200)));
      }
    } catch (e) { /* ignore partials */ }
  });
  postJSON(
    baseUrlFor(p) + '/v1beta/models/' + model + ':streamGenerateContent?alt=sse',
    { 'x-goog-api-key': process.env[p.keyEnv] },
    payload,
    { timeoutMs: 120000, firstTokenMs, onData: chunk => { parser(chunk); return gotText; } }
  ).then((res) => {
    if (res.status !== 200) {
      q.fail(new Error('Gemini HTTP ' + res.status + ': ' + res.body.slice(0, 300)));
    } else if (requireComplete && !complete) {
      q.fail(new Error('Gemini stream ended without completion'));
    } else {
      q.finish();
    }
  }).catch((e) => q.fail(e));
  return q.drain();
}

function streamOpenRouter(p, system, content, maxTokens, requireComplete, firstTokenMs, opts = {}) {
  const q = makeQueue();
  let gotText = false;
  let complete = false;
  const norm = normalizeContent(content);
  const payload = JSON.parse(openrouterPayload(system, norm, maxTokens, true));
  payload.model = modelFor(p, opts);
  const parser = makeSSEParser((data) => {
    if (data === '[DONE]') { complete = true; return; }
    try {
      const evt = JSON.parse(data);
      if (evt.error) q.fail(new Error('OpenRouter stream error'));
      const delta = evt.choices && evt.choices[0] && evt.choices[0].delta;
      if (delta && typeof delta.content === 'string' && delta.content) { gotText = true; q.push(delta.content); }
    } catch (e) { /* ignore partials */ }
  });
  postJSON(
    baseUrlFor(p) + '/api/v1/chat/completions',
    {
      Authorization: 'Bearer ' + process.env[p.keyEnv],
      'HTTP-Referer': process.env.APP_URL || 'https://kaizen-trader.onrender.com',
      'X-Title': 'KAIZEN'
    },
    JSON.stringify(payload),
    { timeoutMs: 120000, firstTokenMs, onData: chunk => { parser(chunk); return gotText; } }
  ).then((res) => {
    if (res.status !== 200) {
      q.fail(new Error('OpenRouter HTTP ' + res.status + ': ' + res.body.slice(0, 300)));
    } else if (requireComplete && !complete) {
      q.fail(new Error('OpenRouter stream ended without completion'));
    } else {
      q.finish();
    }
  }).catch((e) => q.fail(e));
  return q.drain();
}

// ── Public API: call & stream with provider failover ───────────────

async function callLLM(system, content, opts = {}) {
  const request = sanitizeRequest(system, content, opts.user, opts);
  ({ system, content } = request);
  const list = configured();
  if (!list.length) throw new Error('No AI provider key configured');
  let lastErr = null;
  for (const p of list) {
    try {
      let response;
      if (p.name === 'anthropic') response = await adapters.anthropic.call(p, system, content, opts.maxTokens, opts);
      else if (p.name === 'gemini') response = await callGemini(p, system, content, opts.maxTokens, opts);
      else response = await callOpenRouter(p, system, content, opts.maxTokens, opts);
      return request.privacy.restore(response);
    } catch (err) {
      providerAlerts.providerFailed(p.name, err);
      lastErr = err;
    }
  }
  throw lastErr || new Error('All providers failed');
}

async function callGemini(p, system, content, maxTokens, opts = {}) {
  const norm = normalizeContent(content);
  const res = await postJSON(
    baseUrlFor(p) + '/v1beta/models/' + modelFor(p, opts) + ':generateContent',
    { 'x-goog-api-key': process.env[p.keyEnv] },
    geminiPayload(system, norm, maxTokens)
  );
  if (res.status !== 200) throw new Error('Gemini HTTP ' + res.status + ': ' + res.body.slice(0, 300));
  const parsed = JSON.parse(res.body);
  const parts = parsed.candidates && parsed.candidates[0] && parsed.candidates[0].content &&
    parsed.candidates[0].content.parts;
  const text = parts ? parts.map(x => x.text || '').join('') : '';
  if (!text) throw new Error('Unexpected Gemini response shape');
  return text;
}

async function callOpenRouter(p, system, content, maxTokens, opts = {}) {
  const norm = normalizeContent(content);
  const payload = JSON.parse(openrouterPayload(system, norm, maxTokens, false));
  payload.model = modelFor(p, opts);
  const res = await postJSON(
    baseUrlFor(p) + '/api/v1/chat/completions',
    {
      Authorization: 'Bearer ' + process.env[p.keyEnv],
      'HTTP-Referer': process.env.APP_URL || 'https://kaizen-trader.onrender.com',
      'X-Title': 'KAIZEN'
    },
    JSON.stringify(payload)
  );
  if (res.status !== 200) throw new Error('OpenRouter HTTP ' + res.status + ': ' + res.body.slice(0, 300));
  const parsed = JSON.parse(res.body);
  const text = parsed.choices && parsed.choices[0] && parsed.choices[0].message &&
    parsed.choices[0].message.content;
  if (!text) throw new Error('Unexpected OpenRouter response shape');
  return text;
}

/**
 * Async generator of text chunks. Callers that provide onReset can discard
 * partial text and retry another provider. Other callers retain the existing
 * behaviour and rethrow after a partial stream.
 */
async function* streamLLM(system, content, opts = {}) {
  const request = sanitizeRequest(system, content, opts.user, opts);
  ({ system, content } = request);
  const list = configured();
  if (!list.length) throw new Error('No AI provider key configured');
  let lastErr = null;
  for (const [index, p] of list.entries()) {
    let emitted = false;
    let received = false;
    const restorer = request.privacy.createRestorer();
    try {
      const gen = p.name === 'anthropic' ? streamAnthropic(p, system, content, opts.maxTokens, opts.requireComplete, opts.firstTokenMs, opts)
        : p.name === 'gemini' ? streamGemini(p, system, content, opts.maxTokens, opts.requireComplete, opts.firstTokenMs, opts)
        : streamOpenRouter(p, system, content, opts.maxTokens, opts.requireComplete, opts.firstTokenMs, opts);
      for await (const chunk of gen) {
        received = true;
        const restored = restorer.push(chunk);
        if (restored) { emitted = true; yield restored; }
      }
      if (!received) throw new Error('Empty provider stream');
      const tail = restorer.flush();
      if (tail) { emitted = true; yield tail; }
      return; // this provider completed the stream
    } catch (err) {
      providerAlerts.providerFailed(p.name, err);
      if (emitted) {
        if (typeof opts.onReset !== 'function') throw err;
        opts.onReset({ retrying: index + 1 < list.length });
      }
      lastErr = err;
    }
  }
  throw lastErr || new Error('All providers failed');
}

/**
 * Hide a trailing marker block while streaming (EXTRACTED: / PSYCH-STATE:).
 * push(chunk) → text safe to show (or '' ); flush() → { rest, tailFound }.
 */
function createTailHoldback(marker) {
  let buffer = '';
  let tailMode = false;
  return {
    push(chunk) {
      if (tailMode) { buffer += chunk; return ''; }
      buffer += chunk;
      const idx = buffer.indexOf(marker);
      if (idx >= 0) {
        const safe = buffer.slice(0, idx);
        buffer = buffer.slice(idx);
        tailMode = true;
        return safe;
      }
      // Hold back enough characters for the marker to still arrive split.
      const hold = Math.max(0, marker.length - 1);
      const safe = buffer.slice(0, Math.max(0, buffer.length - hold));
      buffer = buffer.slice(safe.length);
      return safe;
    },
    flush() {
      const rest = buffer;
      buffer = '';
      return { rest: tailMode ? '' : rest, tail: tailMode ? rest : '', tailFound: tailMode };
    }
  };
}

module.exports = {
  available,
  activeProvider,
  callLLM,
  streamLLM,
  createTailHoldback,
  makeSSEParser,
  normalizeContent,
  _internal: { configured, modelFor, baseUrlFor, geminiPayload, openrouterPayload, anthropicPayload }
};
