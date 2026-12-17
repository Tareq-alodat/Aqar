#!/bin/sh
# Forced command of the aqar-ci SSH key (authorized_keys `restrict,command=…`, installed by install_ci_access in
# deploy/lib.sh). Whatever the client asks for arrives in SSH_ORIGINAL_COMMAND; only the fixed action names pass,
# each through its own exact sudo rule. No arguments, no shell, no other command.
set -eu
case "${SSH_ORIGINAL_COMMAND:-}" in
  status | deploy | deploy-force | parity | backup)
    exec sudo -n "$(dirname "$0")/ci-action.sh" "$SSH_ORIGINAL_COMMAND" ;;
  *)
    echo "not allowed: the actions are status, deploy, deploy-force, parity, backup" >&2
    exit 2 ;;
esac
