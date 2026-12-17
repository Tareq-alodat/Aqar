## Staging action: backup (2026-12-17)

- The **Staging action** workflow gets a fifth action, `backup`: it runs `backup.sh` on the server now (the same pg_dump + files tarball as the nightly timer, in `/var/backups/aqar`, kept 7 days) in its own systemd unit and prints only the backup's log line (file names and sizes). For a backup before a deploy with a migration that is hard to undo, such as OR-0c PR 4. Added to the forced command's list, the sudo rules (`CI_ACTIONS`) and the workflow's choices; `docs/deploy/staging.md` updated.
