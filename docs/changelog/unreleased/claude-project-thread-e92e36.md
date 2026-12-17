## Staging actions from GitHub, without an SSH session (2026-12-17)

- New manual workflow **Staging action** (`.github/workflows/staging-action.yml`): runs `status`, `deploy`, `deploy-force` or `parity` on the staging server from GitHub (web or mobile), with secrets in the `staging` environment (main only). No free-text input.
- Server side: a restricted SSH user `aqar-ci` whose key has a forced command (`deploy/ci-ssh-command.sh`) that accepts only those four names, each through one exact sudo rule to `deploy/ci-action.sh`. The public key is committed as `deploy/config/ci-staging.pub`; `deploy.sh` (every run) and `setup-server.sh` install or remove the access from it (`install_ci_access` in `deploy/lib.sh`).
- Deploys started this way run in their own systemd unit (they finish if the connection drops) and wait for a running timer deploy (`AQAR_LOCK_WAIT_S`) instead of skipping. The public log shows only the deploy scripts' own log lines.
- Docs: "Run actions from GitHub" in `docs/deploy/staging.md`, with the one-time setup.
