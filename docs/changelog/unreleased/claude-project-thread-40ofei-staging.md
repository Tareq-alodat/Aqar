## Staging: test markets Kuwait, Egypt and Germany in the demo seed (2026-12-16)

- `deploy/config/staging.env` sets `SEED_MARKETS=KW,EG,DE`, and `setup-server.sh` writes it into the server's environment, so a staging reseed adds 1,000 synthetic listings per country and switches those countries on in the staging database only (owner decision, 2026-12-16). Production has no `SEED_MARKETS` and never seeds.
