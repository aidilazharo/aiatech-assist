# ATGV AIATECH Assist v0.1.74

## Changes

- Validate Git commit IDs and local commit availability before Developer Workspace ancestry checks.
- Distinguish non-ancestor history from invalid or missing revisions and fatal Git failures; preserve existing work and merge safeguards.
- Fetch full history for shallow project clones through the existing verified GitHub transport.

## Validation

- Two focused Node tests passed locally using real Git and a simulated fatal Git exit; full CI, Windows extension-host verification and VSIX publication remain pending.
