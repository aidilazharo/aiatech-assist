# SQLite synchronization implementation

Extend the existing project SQLite read projections; do not create parallel databases.

Implemented in this batch: periodic read-only roster refresh, shared stack status snapshot and offline display, cached Jira role/developer ticket details (read-only), complete activity snapshot persistence, and verified shared UX handoff persistence. Shared stack cache is excluded from readiness gates. Shared UX read still requires a live verified record; no cached approval is used by development. Activity cache is not represented as live evidence. Each Atlassian projection is bound to project, configured mapping and saved credential. Reconnect refreshes the existing services; remote publication and ownership gates stay unchanged.

Remaining tasks are recorded as SQLITE-001 through SQLITE-006 in the source-only implementation backlog. This batch does not migrate canonical JSON registers or cache entire Git repositories, attachments or build archives. New issue-detail snapshots require an initial successful online view. Cross-platform CI and real offline validation remain required.

## Business Requirements and shared Jira inventory

The BA document overview and BA/PM project Jira inventory read complete, previously visibility-filtered projections from the existing project SQLite database before remote requests. Bindings include the exact Atlassian credential, account configuration, Jira project and Confluence mapping. BA and non-BA Jira inventory projections use separate scopes. Raw issue-cache rows are never used to populate the page. Remote scans keep the prior display while in flight and replace it with complete results; incomplete refreshes retain the last complete cache. Cached views are marked as saved records, and cached BR delete and PM Kanban transitions are disabled. Sensitive host-side actions still require live authorization. An indeterminate header indicator reports refresh without inventing a percentage. A first-time project with no projection still requires an online synchronization. These changes cover the BA overview and shared project Jira inventory, not every remaining SQLite migration.
