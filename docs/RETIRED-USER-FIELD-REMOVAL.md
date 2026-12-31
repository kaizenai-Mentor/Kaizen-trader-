# Retired user field removal

The external reputation integration has been removed. The user model no longer
declares the retired `zaUserId` field, so new accounts no longer receive it.
Existing database documents are unchanged by deploying this code. The field may
be present with an empty or nonempty value; the cleanup removes both.

## Before changing production data

1. Test the dry-run and write operation on the independently verified disposable
   cluster with fictional user documents. Never use production data for the test.
2. Prefer a private, recent backup of the production database with a verified
   restore procedure. An export alone is not a verified restore. If the owner
   explicitly accepts proceeding without a verified backup, acknowledge that
   risk honestly using the alternative below; removed field values and any other
   data affected by an unexpected failure may be unrecoverable. Atlas Free tier
   may not include automated backups. Do not put data or credentials in chat.
3. Verify the exact production cluster, database, and `users` collection using
   trusted Atlas and Render configuration. Counts alone do not identify a target.
4. Deploy the application version that no longer defines the field, and ensure
   every old application instance has stopped. Old code could otherwise add it
   to new accounts again. Do not deploy without the separate release checks and
   approval. Plan for concurrent signups and other writers.
5. Run the tool in dry-run mode first using a narrowly privileged database user.
   Review the count and confirm the target. The script requires the database
   name in the URI to exactly match an explicitly supplied database name; that
   check does not prove the intended cluster or backup.
6. Only then authorize and run the write. It uses `updateMany` to `$unset` only
   `zaUserId` from matching `users` documents; it does not delete user records,
   collections, or a database. It reports counts, not usernames or field values.
   The operation is not transactional across the collection. An interruption or
   permission error can leave some records changed. Verify `remaining: 0` and
   repeat only after checking the target and recovery situation. Backups and
   third-party systems, if any, are not modified by this operation.

## Disposable Atlas check

Use only a separately verified throwaway cluster and test database. The check
creates one random temporary collection containing three fictional records,
checks dry-run behavior and a field-only write, and drops only that collection.
It does not access the real users collection or drop a database. It requires
`TEST_MONGODB_URI` and `TEST_MONGODB_DESTRUCTIVE_ACK` with the same safety guard
as the live journey. Those guards cannot establish that a cluster is disposable.
Interruptions or connection failures can leave a temporary collection behind.

```sh
env -i PATH="$PATH" HOME="$HOME" \
  TEST_MONGODB_URI="$TEST_MONGODB_URI" \
  TEST_MONGODB_DESTRUCTIVE_ACK=drop-only-this-test-database \
  node scripts/check-retired-user-field-live.js
```

The disposable collection test verifies the cleanup operation, not the identity
of the production cluster, the contents of its users, or the correctness of any
backup. It does not itself execute the production CLI.

## Tool behavior and safeguards

`scripts/remove-retired-user-field.js` is manual and is never called by the app.
It defaults to dry-run, takes no production URI from the app's environment,
prints no connection string or field values, and requires explicit write and
deployment acknowledgements plus exactly one backup-status acknowledgement
before the `--apply` write. These acknowledgements do not verify the target,
backup status, owner approval, or that old application instances have stopped;
the operator must independently verify each condition.

Configure `FIELD_CLEANUP_MONGODB_URI` privately and `FIELD_CLEANUP_DATABASE` to
the same database name found in the URI. Do not save credentials in tracked
files, command history, or chat. With those environment variables set privately,
run the dry-run only:

```sh
node scripts/remove-retired-user-field.js
```

For a previously approved target, the write additionally requires:

- `FIELD_CLEANUP_ACK=remove-retired-user-field-only`
- `FIELD_CLEANUP_DEPLOY_ACK=old-app-instances-stopped`
- exactly one of `FIELD_CLEANUP_BACKUP_ACK=verified-restorable-backup` or, only
  with explicit informed owner approval to proceed without one,
  `FIELD_CLEANUP_NO_BACKUP_ACK=accept-unrecoverable-data-loss`
- the `--apply` argument

Never claim a verified backup exists when it does not. The no-backup option
prints a warning and does not establish a recovery path; the owner accepts
that field values and other data affected by an unexpected failure could be
permanently lost. It does not waive target verification, release checks, or
stopping old application instances.

After use, clear the URI and acknowledgements from the shell. Deleting this
field does not remove records held by any third party or from backups. Retain
backups according to the owner's separate data retention decisions.
