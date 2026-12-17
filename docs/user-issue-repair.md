# ATGV user-reported issues

The repository-managed `scripts/build-atgv-release.sh` polls GitHub Issues in both `aidilazharo/aiatech-assist` and `aiamalaysia/my-fow-technology-app-techassists-dev-sdlc`. The Ubuntu launcher automatically retrieves the script on its next run. No GitHub Pages API or other backend is used.

- The extension submits a sanitized GitHub issue directly using the configured GitHub Issues credential. The **Development** issue type detects the current ATGV page or BR workflow section and lists allowlisted, repository-relative source files associated with that screen. The screen mapping identifies relevant implementation files, not a verified execution stack. The user description remains local; no project data or source contents are exported.
- After a confirmed submission, select **Open Issue / Attach Screenshot** to open the matching GitHub issue. Review and redact the screenshot before manually pasting or uploading it into a GitHub comment. No screenshot is captured or uploaded automatically; files on a public repository are publicly accessible.
- The script scans up to 500 open issues per repository and validates the exact ATGV-USER-REPORT-V1 metadata envelope, excluding free text, comments, and unknown fields.
- Maintainers apply the `atgv-approved` label after triage. The script attempts to create this label if absent. Never approve confidential or untrusted reports without review.
- Specific, approved extension reports are grouped by fingerprint, version and platform; one group is selected per execution. Unclassified and Library reports remain open for manual review.
- A new regression test must show an assertion failure before the source fix and pass afterward. The full extension audit, test suite, packaging, source ZIP checks and Library build must pass before a non-force source push. Existing tests and release scripts cannot be modified by this repair path. No version bump is performed by this path.
- A durable private `.atgv-user-issue-state.json` beside the launcher records retries and pending releases. Attempts are limited to three per group with a one-hour cooldown. Inspect the ledger and investigate manually before resetting an exhausted group.
- After a verified canonical release containing the fix is published, the next execution closes the original matching, still-approved GitHub issues with the fix commit and release links. Missing permissions, edits to the report or release verification failures leave issues open. The script only closes reports it repaired, not unrelated open issues.
- The Ubuntu GitHub CLI credential needs issue read/write access in both repositories and the existing source push access. If one repo is inaccessible, the other is still polled.
- Set `ATGV_USER_ISSUES=0` to disable this queue. Run `bash scripts/build-atgv-release.sh --check` for offline embedded Python syntax and queue self-tests; normal execution must be outside the checkout using the launcher.

The dedicated server shell script is the official release publisher. A fix on main is not a published fix until the release succeeds.

## Scheduled build test policy

Routine same-base builds skip the Extension and Library regression/unit suites, SDK smoke tests and starter test/build suites. They still validate package identity, VSIX activation, catalog and vendor integrity, archive CRCs and checksums. Release notes explicitly identify package-only builds. Before the script increments the base version on a Malaysian weekday, it runs the full Extension and Library test gates against the current source; a failure stops the increment. Automated issue fixes retain their independent red/green regression proof and full validation before source push. Run `bash scripts/build-atgv-release.sh --check` for offline syntax and mocked scheduling/gate checks.
