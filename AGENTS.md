# ATGV Extension coding-agent instructions

The source repository's `.memory/` folder contains **approved development guidance for AI coding**, not installed extension user memory.

1. Read `.memory/manifest.json` and relevant `ai-agents.json`, `developer.json`, `security.json`, `workspace.json`, `regression-testing.json`, `versioning.json` and `release-management.json` and `.memory/role-boundaries.json` before modifying role AI or agent/harness code.
2. Do not bundle `.memory/` in the VSIX or source release ZIP; packaging verification enforces this.
3. Maintain `.atgv/src/extension` and `.atgv/src/library` as verified Git source checkouts, and collect sanitized errors in `.atgv/src/error-logs`. Never replace user-owned work.
4. During the trusted VS Code local-noon maintenance window, verify GitHub PAT read and actual write access by creating and deleting a temporary branch. Disable automatic repair for read-only credentials and preserve all logs.
5. Before fixing a new error, check GitHub for evidence-backed duplicates, read source `.memory` decisions, prepare a bounded patch, and run the relevant tests. Push ATGV changes directly to `main` without opening a PR. Use a non-force update against the verified current head. If required checks or branch protections block the push, report the blocker rather than bypassing it.
6. Respect user approval, security, existing ATGV folders, and the release checks. Do not record credentials.
7. Increment the release version by one base-100 step for each new release within 0.0.0–99.99.99, overwrite the one root `RELEASE.md`, and keep README limited to version and author metadata.
8. After verifying the `main` update, follow the existing dedicated-server release workflow for the VSIX and checksum. A source push is not a release. Report build failures and do not manually advance the version for a source-only change.

9. Use the trusted role skill for all 18 SDLC roles. If an explicit artifact request belongs to another role, propose a user-clickable role switch rather than producing it under the wrong role; never switch or assign roles automatically. Informational cross-role coordination remains allowed. Keep the persistent What to do next button available, including offline.

## Active implementation backlog

Read `.memory/implementation-backlog.json` before selecting work. It is the single active backlog document. Its `tasks` array is the implementation/audit queue; `verificationTasks` contains source-audited implementation-complete items awaiting acceptance. Do not regenerate those implementations. Resolve build/security blockers first, respect dependencies across both arrays, and close tasks only after task-specific local headless VS Code extension-host acceptance passes (remove the verified row and satisfied dependency references from both arrays in the same change). Moving a task into verificationTasks does not satisfy its dependencies or establish verification. If acceptance exposes missing implementation, return that item to tasks with a scoped repair. Live UAT, live provider access, remote CI, actual publication and production confirmation are not required for backlog closure. Use isolated local fixtures for external services, test actual workflow behavior and negative security cases, record exact source identity and named test outcomes, and never weaken runtime or release safeguards. Keep historical checklists as evidence. Direct authorized main pushes do not increment the release version; follow current release automation and branch protections.

The backlog is source-only and excluded from VSIX/source ZIP/git archive by `.memory` rules. To omit it from a working-tree clone, use `git clone --no-checkout <repository-url>` followed inside the clone by `git sparse-checkout set --no-cone '/*' '!/.memory/implementation-backlog.json'` and `git checkout main`. Normal full Git clones still contain tracked objects; sparse checkout is not a confidentiality boundary. Coding agents maintaining the backlog should use a full source checkout or explicitly include the file.

## Shared design and automated consistency gate

- Design tokens: `design-system/atgv-ui-theme.json` is the canonical source. Regenerate `media/atgv-ui-theme.css` using `npm run ui:generate`; never manually edit generated CSS.
- Shared component CSS: `media/atgv-consistency.css` owns common workflow stepper, workspace shell, controls, BR loading spinner and adjacent-meter visibility. Put new cross-role component styles here rather than copying declarations into individual role rules.
- Role-only layout and legacy compatibility remain in `media/start.css`. Migrate common styles incrementally without changing workflow behavior, IDs, accessibility or role permissions.
- The dedicated server runs a mandatory token and design contract audit during every `scripts/build-atgv-release.sh` cycle, including package-only cycles. Manual local check: `npm run ui:check` and `node --require ./test/local-network-only.js --test test/shared-ui-design-contract.test.js test/br-picker-loading.test.js`.
- A failed design audit permits one guarded Codex repair attempt restricted to the approved design files. The original checks must pass before source can be pushed; no test, token, release gate or version modifications are permitted in this repair mode. Publication is deferred until the next verified cycle. A source-level pass does not establish visual parity in a live VS Code webview.
