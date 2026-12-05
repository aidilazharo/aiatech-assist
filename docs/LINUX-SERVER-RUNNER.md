# Dedicated Linux ATGV server

The master server launcher and general server-management tools have moved to the independent [aidilazharo/run repository](https://github.com/aidilazharo/run). Install `run.sh` from that repository directly in the dedicated server home (for root, `/root/run.sh`), outside Git checkouts. See its [server operations guide](https://github.com/aidilazharo/run/blob/main/docs/LINUX-SERVER-RUNNER.md) for setup, module updates, source checkpoints, logging and credentials.

ATGV-specific modules remain here: `scripts/server-runner.sh`, `scripts/build-atgv-release.sh`, the full/package wrappers, headless and BR tests, health and cleanup helpers, and issue reconciliation. The independent launcher retrieves the ATGV runner from the pinned extension revision only when needed. Existing cron should continue to call the installed home launcher, not a repository copy. Launcher-only changes now belong in the independent repository and do not change ATGV main.

The existing ATGV release rules, source verification, daily cleanup of successful logs and preservation of unresolved issue evidence remain in effect. The real VS Code headless smoke and BR import tests are separate from live AI/Jira acceptance.
