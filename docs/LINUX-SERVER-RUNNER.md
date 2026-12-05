# Dedicated Linux ATGV server

Install `scripts/run.sh` as `~/run.sh` (`/root/run.sh` for root) (outside both Git checkouts). It fetches the trusted extension main revision, validates and atomically updates `server-runner.sh`, then executes pinned modules. Existing cron invocations with no arguments retain scheduled release behavior.

| Command | Purpose |
|---|---|
| `~/run.sh --check` | Validate shell modules and existing embedded builder checks |
| `~/run.sh --health-only` | Resource, repository, native SQLite, npm, Xvfb and VS Code checks |
| `~/run.sh --cleanup` | Move positively identified legacy home files into a private `cleanup-archive/` with a restore manifest |
| `~/run.sh --build-full` | Full extension and library tests; existing weekday/source/release rules decide whether the base version advances |
| `~/run.sh --build-package` | Skip full regression suites, never advance base version or run AI source repair; retain mandatory design, catalog and package verification and existing verified-release publication |
| `~/run.sh --headless` | Isolated actual VS Code extension-host activation, command registration and native SQLite smoke |
| `~/run.sh --br-upload` | Import PDF/DOCX/XLSX files from `business-requirements/`, using production extraction and chunking without sending contents to AI or Jira |
| `~/run.sh --issues` | Create/deduplicate metadata-only GitHub issues for eligible new failed runs and remove exact linked logs only after GitHub marks those issues closed/completed |

Create `~/credentials/` with mode 700 and `~/credentials/.env` with mode 600 outside both checkouts. Copy the four literal assignments from `scripts/credentials.env.example` and fill them locally. The launcher first uses existing authentication, without reading the dotenv file. Only an explicit remote permission/authentication failure (including HTTP 401/403) enables a single retry with protected dotenv values. The launcher never sources or executes dotenv content. GitHub PAT is used for GitHub CLI and HTTPS Git. Offline test processes do not use Atlassian credentials. Do not upload credentials or raw logs to GitHub.

Launcher session logs, detailed build/test logs, and machine-readable issue receipts are in `~/logs/` (`/root/logs/` for root). Each launcher run creates a private timestamped `run-*.log` with redacted console output and exit status. Build/test logs are the authoritative issue-linked evidence; launcher transcripts are retained separately. Run `~/run.sh --cleanup` to move recognized legacy logs and their receipts from `extension-library/logs/` without overwriting existing files. Review remaining legacy entries manually. Existing fallback repair logs remain under their existing issue workflow; legacy logs without trusted receipts are preserved. Successful or skipped runs do not produce failure issues. Set `ATGV_SERVER_REPORT_ISSUES=0` to disable automatic issue reporting. The cleanup command is conservative: it moves files, never deletes source, and leaves ambiguous npm files or mixed directories in place for review. Stop other manually started jobs before consolidation. Global OS packages and isolated temporary profiles are not moved.

The installer provides the non-root `atgv-test` account; headless tests use it when the launcher runs as root. Real headless smoke is not full visual or multi-user BR acceptance, and the BR import probe is not a live AI/Jira workflow. Do not close backlog items on this evidence alone.

Existing scheduled release behavior remains dedicated-checkout-only and may discard local non-ignored uncommitted changes. Explicit build modes instead refuse dirty checkouts. Package-only may publish a verified same-base build through the existing release mechanism; it is not a full-test release.

## Migration from the previous layout

Stop scheduled runs, replace the home launcher with the current source copy, move the old credentials directory only if the new destination does not exist, and update cron to call `~/run.sh` (use an absolute path in cron). Preserve existing credentials on conflict. Do not leave old scheduled launchers enabled. The canonical home launcher and credentials are excluded from cleanup. Legacy copies are reported for manual review.

## Sibling project checkouts

The launcher manages nested checkouts `~/esports/esports`, `~/phd/phd`, and `~/schoolday/schoolday` on the corresponding `aidilazharo` repositories' main branches. Each project runner is `scripts/server-runner.sh` inside its own checkout. A legacy flat checkout is reported and preserved, not overwritten or nested into automatically.

- `~/run.sh --projects`: clone missing/empty nested folders and report status.
- `~/run.sh --sync-projects`: also fast-forward clean main branches without local-only commits.
- `~/run.sh --run-projects`: sync, validate and execute each project's tracked, unchanged runner from its own repository root.
- `~/run.sh`: run all three projects sequentially, then the existing ATGV pipeline. Continue independent projects on failure and return nonzero when a project or ATGV fails.
- `~/run.sh --health-only`: inspect projects without cloning or executing their runners.

A missing, untracked, modified, symlinked or invalid runner is not executed. No application runner is automatically replayed after an ambiguous failure: to opt into one credential retry, a project runner must report a remote authentication/permission error and exit 77 **before any build, deployment or publication side effects**. Git clone/fetch and read-only GitHub authentication checks may retry once on an explicit auth failure. Credential fallback is subprocess-scoped, not exported permanently to the launcher or unrelated projects. Local filesystem permission failures do not trigger token loading. The ATGV release pipeline is never automatically replayed. Separate redacted project runner transcripts and the central launcher transcript live in `~/logs/`.

As of the launcher implementation, the three sibling repositories did not contain tracked `scripts/server-runner.sh` files on main. Add their project-specific runners before expecting successful scheduled execution. Do not substitute unrelated scripts or invent build/deployment policies.
