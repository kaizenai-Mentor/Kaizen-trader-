# Mantle record comparison (read-only)

This tool is for comparing one account's journal metadata with actual Mantle Sepolia contract events. It never starts the app, loads the app `.env`, calls the reputation page, reads a wallet private key, submits a transaction, writes to MongoDB, or modifies any records. It makes only MongoDB `find` queries and RPC network/getCode/getBlockNumber/getLogs reads. **Use a separate database user with only `read` permission for the specific database**, not the app's write-capable connection string. Code that only reads is not a substitute for a database-enforced read-only account. Do not share database credentials, complete connection strings, account email, private keys, or full audit output.

## Try safely without credentials

```bash
cd ~/Kaizen-trader-
node scripts/audit-mantle-records.js --demo
```

The demo is fictional and uses no database or network. `--help` shows options.

## Before a live read

1. The current Render service uses `main`; PR #22 is not deployed. Run the audit from the PR branch on your own Termux device only after pulling it. It does not change Render.
2. Use the correct Atlas project and cluster that backs the **live** app, and determine the actual database name from its private settings. The phone's local `.env` and local database are often different. Do **not** copy a write-capable Render connection string as the audit URI.
3. In MongoDB Atlas, create a separate temporary database user with the built-in `read` role restricted to the actual KAIZEN database, and restrict its cluster access if available. If the UI doesn't offer database-scoped privileges, stop and consult Atlas documentation/admin rather than granting a broader role. Prefer an expiring user. Database users differ from Atlas website users. Never use your Atlas website password as a database password.
4. Atlas Network Access may need a **temporary IP entry for the phone's current public IP**. Mobile IPs may change. Do not open access to the entire internet just to run this audit. If the phone cannot connect securely, stop; this is optional.
5. In Atlas use Connect > Drivers for the same cluster to construct a connection string for that read-only user. A password with reserved URI characters must be percent-encoded. Treat the whole connection string as a secret. Do not paste it into chat, commands stored in history, or screenshots.
6. The contract address must match Render's `MANTLE_CONTRACT_ADDRESS`; it is public, not a private key. The tool only accepts Mantle Sepolia chain ID 5003 and refuses an address without deployed code. Do not enter the Mantle private key.

Atlas guides: https://www.mongodb.com/docs/atlas/security-add-mongodb-users/ and https://www.mongodb.com/docs/atlas/security/ip-access-list/.

## Run from Android Termux

After the audit code is available on your phone's PR branch and dependencies installed:

```bash
cd ~/Kaizen-trader-
set +x
read -r -s -p 'Paste read-only Atlas connection string (hidden): ' MANTLE_AUDIT_MONGODB_URI; echo
export MANTLE_AUDIT_MONGODB_URI
read -r -p 'Live database name: ' MANTLE_AUDIT_DB
export MANTLE_AUDIT_DB
read -r -p 'Mantle Sepolia contract address: ' MANTLE_CONTRACT_ADDRESS
export MANTLE_CONTRACT_ADDRESS
node scripts/audit-mantle-records.js
unset MANTLE_AUDIT_MONGODB_URI MANTLE_AUDIT_DB MANTLE_CONTRACT_ADDRESS
```

The hidden prompt does not display the URI; paste it directly rather than typing it as a shell command. The script next asks for the KAIZEN account email, uses it in an equality query to the chosen database, and does not print it. The audit environment variables are temporary for that Termux shell. If you cancel with Ctrl+C, run the `unset` line manually. Clipboard contents may remain in Android clipboard history; clear them using your phone's controls. When finished, remove/expire the temporary Atlas database user and IP access entry.

If you explicitly use an alternate RPC, set `MANTLE_RPC_URL` in the same shell without putting API keys in shell history; the default is the public Mantle Sepolia RPC. Its network and availability must be verified. Progress messages identify database connection, database read, Mantle connection and event-scan stages. Fixed, sanitized error categories give possible next checks but do not establish the cause; raw driver messages are never printed because they can contain secrets. The tool fails closed on an RPC/DB error; it does not quietly treat an incomplete scan as an empty chain.

## What the results mean

- The report shows journal session IDs, timestamps, state and saved score, and on-chain transaction hashes, score values and recognized milestone labels. These may be sensitive. It does not fetch journal notes, AI text, images or passwords. Do not upload the output to a public site or share it without redacting it.
- The default scan covers **only the latest 9,500 blocks** through the observed head. It may not include a previously discussed transaction; the report states its exact range. No event in the range does **not** prove an event is missing.
- To cover an earlier known block, run `node scripts/audit-mantle-records.js --from-block 47670600` after confirming the correct contract/network. Use `--to-block NUMBER` to limit the scan. That example is near the supplied December transactions; it is **not** proof that the scan covers contract history. `--from-block 0` requests all history from genesis, but can take many thousands of requests, be rate limited, fail, and does not prove RPC completeness or finality. Use a reliable archival RPC and independently confirm coverage when complete history matters. If any range fails, the script stops without presenting a complete report.
- "Possible score-event hints" use only a score and a two-hour window around session creation/reflection. They may be wrong or absent even when a transaction exists. They are **not verified matches**, and a single event can appear as a hint for several sessions.
- There is no session ID in the legacy on-chain events, and recording/reflection can each create a score event. Session counts are not equivalent to score-event counts. No item is automatically marked missing or duplicate, and the output must not be used to blindly resend events.
- Transaction logs are read from the RPC; verify important events independently in the explorer, including the receipt and chain. A block-range scan can be affected by chain reorganizations and RPC omissions. Opening the live Reputation page can itself trigger a catch-up transaction; avoid using it as a read-only audit until that behavior is corrected.
