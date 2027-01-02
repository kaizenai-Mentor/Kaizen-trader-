'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const axios = require('axios');
const chart = require('../controllers/chartController');

test('upgraded HTTP client sends query parameters and handles redirects and HTTP errors', async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { Location: '/data?symbol=BTCUSDT' }); return res.end(); }
    if (req.url === '/fail') { res.writeHead(503); return res.end('unavailable'); }
    const url = new URL(req.url, 'http://localhost');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ symbol: url.searchParams.get('symbol'), interval: url.searchParams.get('interval') }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const result = await axios.get(base + '/data', { params: { symbol: 'EURUSD', interval: '1h' }, timeout: 2000, proxy: false });
  assert.deepEqual(result.data, { symbol: 'EURUSD', interval: '1h' });
  const redirect = await axios.get(base + '/redirect', { timeout: 2000, proxy: false });
  assert.equal(redirect.data.symbol, 'BTCUSDT');
  await assert.rejects(axios.get(base + '/fail', { timeout: 2000, proxy: false }), e => e.response.status === 503);
});

test('chart data continues to send expected options and interpret a provider response', async () => {
  const original = axios.get;
  let requested;
  axios.get = async (url, options) => {
    requested = { url, options };
    return { data: { result: { list: [['1700000000000', '1', '2', '0.5', '1.5', '10']] } } };
  };
  let result;
  try {
    await chart.getChartData({ query: { source: 'bybit', symbol: 'BTCUSDT', timeframe: '60', limit: 200 } }, { json(value) { result = value; } });
    assert.match(requested.url, /\/v5\/market\/kline$/);
    assert.equal(requested.options.params.symbol, 'BTCUSDT');
    assert.equal(requested.options.timeout, 8000);
    assert.equal(result.success, true);
    assert.deepEqual(result.candles[0], { time: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 });
  } finally { axios.get = original; }
});

test('the dependency lock and served assets do not include the retired Stacks wallet chain', () => {
  const fs = require('node:fs');
  const lock = require('../package-lock.json');
  assert.equal(Object.keys(lock.packages).filter(key => /node_modules\/(?:@stacks|@reown|@walletconnect)(?:\/|$)/.test(key)).length, 0);
  assert.equal(fs.existsSync('public/vendor/stacks-connect.js'), false);
  assert.equal(fs.existsSync('public/js/kaizen-wallet.js'), false);
  const deletion = require('../services/accountDeletion');
  assert(deletion.ownedModels.some(model => model.modelName === 'ConnectedWallet'));
  assert(deletion.ownedModels.some(model => model.modelName === 'WalletConnectNonce'));
});
