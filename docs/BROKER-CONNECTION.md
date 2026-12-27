# Broker history and read-only connections

## Current safety state

No real broker connection exists in KAIZEN yet. The old investor-password/API form set an `active` flag and could produce `VERIFIED` records without connecting to a broker. The new code rejects those credentials and does not trust that flag or existing legacy `VERIFIED` markers as evidence. Old records are retained; their prior verification status is not proof. Until this branch is deployed the old behavior remains live. If a credential was previously submitted, consider rotating or revoking it with the issuer. Historical credential hashes/metadata may still exist in the database and should be handled separately under a reviewed migration; don't delete session history.

The report upload and timestamp/paste forms are retired, and the old import endpoint returns HTTP 410 without accepting or processing files. Session recording and detail no longer calculate or reconcile report matches. The dossier no longer uses previously imported trades or match markers. Existing stored report, connection and match fields remain untouched; they are not evidence of a real connection. Old parsing and matching utilities remain in the codebase for historical compatibility but are not connected to these user flows. Until this branch is deployed the old behavior remains live.

The current P&L/R/profit-factor estimates used fabricated default values where data was missing. These metrics are now displayed as unavailable; the outcome counts are self-reported. Preserve the report and session history when designing a better performance calculation.

## Genuine read-only integration: needs requirements and testing

A broker API and an MT5 investor password are not interchangeable. A real integration needs an actual provider-specific read-only endpoint or an MT5 terminal bridge that retrieves records from the account's broker. MetaQuotes documents that the official Python integration communicates with an MT5 terminal, and connecting to a trading account needs an account login, server and appropriate password. Investor access is read-only but still exposes account information. The official Python setup describes a Windows terminal; it cannot simply be assumed to run on Android Termux or the existing Render service.

Before building or enabling a real connection: identify the prop firm, actual MT5 broker/server and whether a documented read-only API exists; determine acceptable runtime/hosting; verify provider terms, costs, privacy and credentials handling; define disconnect/revocation, least privilege and data retention; prove correct account and access permissions; use isolated demo accounts first; handle partial closes, trade IDs, timezones, retries and one-to-one matching atomically. Never request a master password. Do not mark any record verified until a successful authenticated source fetch and matching operation proves what was checked. An investor password supplied to an unknown field cannot by itself prove that it is read-only.

Official documentation:
- https://www.mql5.com/en/docs/python_metatrader5
- https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py
- https://www.metatrader5.com/en/terminal/help/startworking/authorization
