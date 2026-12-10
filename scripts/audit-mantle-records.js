#!/usr/bin/env node
'use strict';

// No provider keys or private wallet keys are read. Connects to the explicitly
// named database only; never uses the app's MONGODB_URI as a fallback.
const readline = require('readline');
const mongoose = require('mongoose');
const { ethers } = require('ethers');
const audit = require('../services/mantleAudit');

const HELP = `KAIZEN Mantle audit (READ ONLY)
Usage: node scripts/audit-mantle-records.js [--from-block NUMBER] [--to-block NUMBER]
       node scripts/audit-mantle-records.js --demo
Requires MANTLE_AUDIT_MONGODB_URI (use a read-only database user),
MANTLE_AUDIT_DB (explicit database name), MANTLE_CONTRACT_ADDRESS,
and optionally MANTLE_RPC_URL. Prompts for the KAIZEN account email locally.
Default scan: latest 9,500 blocks. --from-block 0 scans from genesis and may
be very slow. No writes, no private key and no automatic repair.`;

async function promptEmail() {
  if (!process.stdin.isTTY) throw new Error('This tool requires an interactive terminal for account selection.');
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try { return await new Promise(resolve => rl.question('KAIZEN account email (used only to find your account in the selected database): ', resolve)); }
  finally { rl.close(); }
}

function printReport(report) {
  console.log('\n=== KAIZEN MANTLE AUDIT: READ ONLY ===');
  console.log(report.notice);
  console.log('Network: Mantle Sepolia testnet (chain ' + report.coverage.chainId + '). Block range: ' + report.coverage.fromBlock + ' to ' + report.coverage.toBlock + '.');
  console.log(report.coverage.statement);
  console.log('Local account score: ' + (report.accountScore == null ? 'not recorded' : report.accountScore));
  console.log('\nJOURNAL SESSIONS (' + report.sessions.length + ')');
  for (const s of report.sessions) {
    console.log('Session ' + s.id + ' | created ' + (s.created || 'unknown') + ' | reflected ' + (s.reflected || 'unknown') + ' | ' + s.state + ' | saved score ' + (s.score == null ? 'unknown' : s.score));
    console.log('  Possible score-event hints (NOT confirmed matches): ' + (s.possibleScoreEvents.length ? s.possibleScoreEvents.join(', ') : 'none in the scanned range'));
  }
  console.log('\nON-CHAIN EVENTS (' + report.events.length + ')');
  for (const e of report.events) {
    let label = e.type === 'score' ? 'score ' + e.previous + ' -> ' + e.score + ' | ' + e.reason : e.type === 'milestone' ? e.milestone + ' | score ' + e.score : e.detail;
    console.log((e.timestamp || 'unknown time') + ' | block ' + e.block + ' | ' + label + ' | tx ' + e.tx);
  }
  console.log('\n' + report.explanation);
}

async function main() {
  const args = audit.parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }
  if (args.demo) {
    printReport(audit.makeReport({ docs: [{ _id: 'fictional-session', createdAt: new Date('2026-01-01T10:00:00Z'), state: 'ANALYZED', sessionScore: 75 }], chainEvents: [{ type: 'score', previous: 70, score: 75, reason: 'Compliant session', timestamp: '2026-01-01T10:05:00.000Z', block: 12, tx: 'fictional-transaction' }], from: 10, to: 20, chainId: 5003, accountScore: 75 }));
    return;
  }
  const uri = process.env.MANTLE_AUDIT_MONGODB_URI;
  const dbName = process.env.MANTLE_AUDIT_DB;
  const address = process.env.MANTLE_CONTRACT_ADDRESS;
  const rpc = process.env.MANTLE_RPC_URL || 'https://rpc.sepolia.mantle.xyz';
  if (!uri || !dbName || !address) throw new Error('Missing required audit settings. Run with --help; no app database URI is used by default.');
  if (!ethers.isAddress(address)) throw new Error('Invalid contract address.');
  if (!/^mongodb(?:\+srv)?:\/\//.test(uri)) throw new Error('Invalid MongoDB connection string.');
  const email = (await promptEmail()).trim().toLowerCase();
  if (!email || email.length > 320 || !email.includes('@')) throw new Error('Enter the account email, not the MongoDB connection string.');

  let connection;
  try {
    connection = mongoose.createConnection(uri, { dbName, serverSelectionTimeoutMS: 15000, autoCreate: false, autoIndex: false, maxPoolSize: 1, readPreference: 'primary' });
    await connection.asPromise();
    // Equality query and projection only; no user text, passwords or images loaded.
    const account = await audit.readAccount(connection.db, email);
    if (!account) throw new Error('Account not found in the selected database. Check the database name and account email.');
    const { user, docs } = account;
    const provider = new ethers.JsonRpcProvider(rpc);
    const network = await provider.getNetwork();
    if (network.chainId !== 5003n) throw new Error('The selected RPC is not Mantle Sepolia (chain 5003).');
    if (await provider.getCode(address) === '0x') throw new Error('The contract has no code on Mantle Sepolia.');
    const latest = await provider.getBlockNumber();
    const to = args.toBlock == null ? latest : args.toBlock;
    const from = args.fromBlock == null ? Math.max(0, to - 9499) : args.fromBlock;
    if (from > to || to > latest) throw new Error('Block range is invalid or ends after the current chain head.');
    console.error('Scanning Mantle Sepolia blocks ' + from + ' through ' + to + '. Large ranges can take a long time.');
    const chainEvents = await audit.scan({ provider, contract: address, userId: user._id, from, to, onProgress(end, limit) { console.error('Scanned through block ' + end + ' of ' + limit); } });
    printReport(audit.makeReport({ docs, chainEvents, from, to, chainId: 5003, accountScore: user.disciplineScore }));
  } finally {
    if (connection) await connection.close();
  }
}
if (require.main === module) {
  main().catch(err => {
    // Do not print raw driver/RPC errors: they can include connection strings,
    // secrets or internal server details. Aborted means no complete report.
    const safe = ['Missing required audit settings.', 'Invalid contract address.', 'Invalid MongoDB connection string.', 'Account not found in the selected database.', 'Enter the account email, not the MongoDB connection string.', 'This tool requires an interactive terminal', 'The selected RPC is not Mantle Sepolia', 'The contract has no code on Mantle Sepolia.', 'Block range is invalid', 'Block numbers must be', 'Block number is too large.', 'Repeated block option.', 'Unknown option.', 'Demo does not accept block options.'];
    const msg = String(err && err.message || '');
    console.error('\nAudit stopped. No completed report was produced. ' + (safe.some(x => msg.startsWith(x)) ? msg : 'Check the read-only database connection, RPC, permissions, and block range; then retry. No raw error was printed.'));
    process.exitCode = 1;
  });
}
module.exports = { printReport };
