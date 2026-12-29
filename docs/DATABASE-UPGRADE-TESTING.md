# Database upgrade: test before deployment

The application uses Mongoose for application data and connect-mongo for
sessions. Both resolve to the same MongoDB Node driver in this lockfile.
The database dependency upgrade is not evidence that the live Atlas instance
or existing sessions work: validate it against a **separate, disposable cluster**
first. The local protocol simulation and collection mocks are not MongoDB.

## Create a disposable Atlas cluster

In Atlas, create a separate project and select the Free cluster tier. Use no
production data and do not alter or upgrade the existing cluster. MongoDB
currently permits one Free cluster per project; confirm availability and cost
in the Atlas UI. Create a test-only database user with permissions limited to
the disposable database and an IP access rule suitable for your test machine.
Remove that user and access rule when finished.

Choose a database name `kaizen_test_` followed by a unique lowercase sequence
of at least eight letters, numbers or underscores. Create a connection URI for
that cluster and name. Keep the URI and credentials in a private environment;
never post them in chat or put them into a tracked file.

## Destructive test warning

`npm run test:live` **drops the entire named test database before and after
the test**. Never point it at a production cluster or valuable data. The guard
requires a test-specific name and explicit acknowledgement; when a production
URI is present, it rejects the same URI host, but cannot identify all aliases
or prove a cluster is safe. Verify the cluster independently. Use a completely
separate cluster and test-only credentials, not merely a different database name.

In a private terminal with only the throwaway URI in `TEST_MONGODB_URI`, use
an isolated environment to avoid sending test data to configured email or AI
providers:

```sh
env -i PATH="$PATH" HOME="$HOME" \
  TEST_MONGODB_URI="$TEST_MONGODB_URI" \
  TEST_MONGODB_DESTRUCTIVE_ACK=drop-only-this-test-database \
  npm run test:live
```

Set `TEST_MONGODB_URI` privately before running this command. Make sure the
repository has no `.env` file: the application loads it on startup even when
`env -i` is used. Never put credentials in tracked files or share the URI.

On Termux, the npm launcher or Node's test-runner subprocess may not work in a
stripped environment. The same test file can be run directly without `npm` or
`--test` (the file uses `node:test`):

```sh
env -i PATH="$PATH" HOME="$HOME" \
  TEST_MONGODB_URI="$TEST_MONGODB_URI" \
  TEST_MONGODB_DESTRUCTIVE_ACK=drop-only-this-test-database \
  node --test-force-exit test/live-journey.test.js
```

The test must report the journey as passed, not skipped. An interruption or
failure can leave fictional data behind; cleanup is not guaranteed in those
cases. Clear the shell variable with `unset TEST_MONGODB_URI` afterward.

The testing workspace may have network restrictions preventing Atlas access;
run from a trusted environment that can reach the disposable cluster. Review
the test output and delete the disposable cluster when done. Do not use this
command on production or grant test credentials access to production.

## Release checks

Confirm deployment Node >=20.19, MongoDB server/driver compatibility and the
actual live Atlas access policy. Test signup, password and Google sign-in,
existing signed-in session persistence, logout, session expiry, journal/goal
reads and writes, file handling, and account deletion with fictional test
users. Test a restart against the same test session database. Capture a verified
backup and rollback procedure before any release; deployment can interrupt
sessions or fail despite mocks passing. The actual Atlas free plan need not
change merely to update application libraries.
