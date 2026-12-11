# Integrated offline Prototype

Status: source-selection foundation only. The navigation and runtime are not yet wired. Track PROTOTYPE-001 in the implementation backlog; do not advertise an offline-ready preview until browser acceptance passes.

The source selector reads only development refs. A successful fetch selects the remote integrated revision. When offline or fetch fails, it chooses the last known remote revision or a provably newer local development commit. Divergence favors the last known integrated remote. It never checks out a branch, resets files, or falls back to main. Offline/unverified status must remain amber. Fingerprints combine the commit and versioned build configuration; caller must supply all relevant configuration.

The next implementation should use the existing architect preview worktree, developer preview and mock contract components where suitable, without changing the BR-scoped globe or UI/UX artifact prototype. Build from an isolated immutable checkout, generate synthetic local API responses, verify external network blocking in a real browser and only then promote artifacts/prototype/current. Never run production API or database services. See PROTOTYPE-001 for remaining acceptance criteria.

Focused local fixture verification: node --test test/offline-prototype-source.test.js (4 passed, 0 failed). This does not establish full extension-host acceptance or cross-platform runtime compatibility.
