#!/bin/sh
# Run only against a separately verified disposable test cluster.
set -eu
umask 077

if [ -e .env ]; then
  echo 'STOP: .env exists in the working directory.' >&2
  exit 1
fi
if [ ! -f scripts/session-store-compat.js ] || [ ! -f package.json ]; then
  echo 'Run this script from the repository root.' >&2
  exit 1
fi
if [ -z "${TEST_MONGODB_URI:-}" ] || [ "${TEST_MONGODB_DESTRUCTIVE_ACK:-}" != 'drop-only-this-test-database' ]; then
  echo 'A test URI and the explicit test acknowledgement are required.' >&2
  exit 1
fi
if [ ! -f test/fixtures/legacy-session-store/node_modules/connect-mongo/package.json ]; then
  echo 'Install the isolated legacy session-store fixture first; see the test documentation.' >&2
  exit 1
fi
state_dir=$(mktemp -d "${TMPDIR:-$HOME}/kaizen-session-test.XXXXXXXX")
state_file="$state_dir/state.json"
run_phase() {
  env -i PATH="$PATH" HOME="$HOME" \
    TEST_MONGODB_URI="$TEST_MONGODB_URI" \
    TEST_MONGODB_DESTRUCTIVE_ACK="$TEST_MONGODB_DESTRUCTIVE_ACK" \
    TEST_SESSION_STATE_FILE="$state_file" \
    node scripts/session-store-compat.js "$1"
}
finish() {
  status=$?
  trap - EXIT HUP INT TERM
  if [ -f "$state_file" ]; then
    if ! run_phase cleanup; then
      echo 'WARNING: fictional test data cleanup failed; inspect the disposable cluster.' >&2
      status=1
    fi
    rm -f -- "$state_file"
  fi
  if ! rmdir -- "$state_dir"; then
    echo 'WARNING: could not remove the private test fixture directory.' >&2
    status=1
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
run_phase seed
run_phase verify
