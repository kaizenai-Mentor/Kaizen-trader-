const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  constructor() { this.children = []; this.parentNode = null; this.hidden = false; this.style = {}; this.dataset = {}; this.value = ''; this.events = {}; this._text = ''; }
  appendChild(child) { if (child.parentNode) child.remove(); child.parentNode = this; this.children.push(child); return child; }
  remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter(c => c !== this); this.parentNode = null; } }
  replaceChildren() { for (const child of this.children) child.parentNode = null; this.children = []; this._text = ''; }
  set innerHTML(value) { this.replaceChildren(); this._text = value; }
  set textContent(value) { this.replaceChildren(); this._text = value; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  addEventListener(name, fn) { this.events[name] = fn; }
  focus() {}
}

function harness(streaming = true) {
  const src = fs.readFileSync('views/kaizen-ai.ejs', 'utf8');
  let script = src.match(/<script>\s*(\(function \(\) \{[\s\S]*?\}\)\(\);)\s*<\/script>/)[1];
  script = script.replace(/<%-[\s\S]*?%>/g, 'null');
  const ids = Object.fromEntries(['ai-input', 'ai-send', 'typing', 'chatlog'].map(id => [id, new Element()]));
  ids.typing.hidden = true;
  const document = { getElementById: id => ids[id] || null, querySelectorAll: () => [], createElement: () => new Element(), createTextNode: text => { const node = new Element(); node.textContent = text; return node; } };
  let callbacks;
  let settle;
  const window = { createChatImageAttachment: () => ({ clear() {}, isLoading: () => false, getData: () => null }), history: { replaceState() {} }, innerWidth: 1000 };
  if (streaming) window.kaizenStream = (url, payload, handlers) => { callbacks = handlers; return new Promise(resolve => { settle = resolve; }); };
  const fetch = () => new Promise(resolve => { settle = resolve; });
  vm.runInNewContext(script, { document, window, fetch, encodeURIComponent, JSON, String });
  const start = () => { ids['ai-input'].value = 'A journal question'; ids['ai-send'].events.click(); };
  const messages = () => ids.chatlog.children.filter(c => c.className === 'k-msg k-msg-kai');
  return { ids, start, messages, get callbacks() { return callbacks; }, settle: value => settle(value) };
}

test('kanji replaces dots, obeys hidden and reduced-motion preferences', () => {
  const view = fs.readFileSync('views/kaizen-ai.ejs', 'utf8');
  const css = fs.readFileSync('public/css/style.css', 'utf8');
  assert.equal((view.match(/class="k-typing" id="typing"/g) || []).length, 2);
  assert.equal((view.match(/k-typing-kanji/g) || []).length, 2);
  assert.doesNotMatch(view, /k-typingdots/);
  assert.match(css, /\.k-typing\[hidden\]\s*\{\s*display:\s*none/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.k-typing-kanji\s*\{\s*animation:\s*none/);
});

test('indicator waits for visible text, returns after reset, and stops on completion or error', () => {
  const h = harness(); h.start();
  assert.equal(h.ids.typing.hidden, false); assert.equal(h.messages().length, 0);
  h.callbacks.onDelta('  '); assert.equal(h.ids.typing.hidden, false); assert.equal(h.messages().length, 0);
  h.callbacks.onDelta('Hello'); assert.equal(h.ids.typing.hidden, true); assert.equal(h.messages().length, 1);
  h.callbacks.onReset(); assert.equal(h.ids.typing.hidden, false); assert.equal(h.messages().length, 0);
  h.callbacks.onDelta('Retry'); assert.equal(h.ids.typing.hidden, true); assert.equal(h.messages().length, 1);
  h.callbacks.onDone({ final: 'Retry complete' }); assert.equal(h.ids.typing.hidden, true);
  h.start(); h.callbacks.onError('Failed'); assert.equal(h.ids.typing.hidden, true);
  assert.equal(h.messages().at(-1).textContent.includes('Failed'), true);
});

test('JSON and network failures stop waiting without an empty assistant message', async () => {
  const h = harness(); h.start(); h.callbacks.onJson({ reply: 'JSON reply' });
  assert.equal(h.ids.typing.hidden, true); assert.equal(h.messages().at(-1).textContent.includes('JSON reply'), true);
  const n = harness(false); n.start(); assert.equal(n.ids.typing.hidden, false);
  n.settle({ json: () => Promise.resolve({ error: 'Not available' }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(n.ids.typing.hidden, true); assert.equal(n.messages().at(-1).textContent.includes('Not available'), true);
});
