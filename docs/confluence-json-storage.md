# ATGV Confluence JSON-only storage

All seven ATGV-managed Confluence application record types are stored and read as plain JSON in escaped preformatted storage XHTML. This covers independent BR cycles, number reservations, ownership and approvals, activity, AI memory, approved Jira templates and diagnostic summaries. Markdown stays readable HTML; source files stay binary attachments. Normal record parsing and writes remain JSON-only. The isolated migration helper can recover verified legacy BR cycles, their numbering ledger, and ownership registries on access using the current authenticated user's Confluence edit permissions. It validates the project, record, revision and schema before writing, preserves surrounding content, and reads back the converted record. If conversion fails or permission is denied, it fails closed; use the administrative migration below.

## Administrative migration for all managed record types

1. Stop all ATGV extension and background workers writing to the relevant Confluence space. Retain a verified backup of the space/page history.
2. On a trusted administrator machine, configure ATGV_CONFLUENCE_URL (HTTPS site URL), ATGV_CONFLUENCE_SPACE_ID (numeric ID), ATGV_ATLASSIAN_TOKEN (authorized API token via approved credential injection) and optionally ATGV_ATLASSIAN_EMAIL (for Basic auth; otherwise Bearer).
3. Run `node scripts/migrate-confluence-json.js` to scan the explicitly selected space without changing any pages. Resolve any reported page identity/format issue before applying.
4. Run `node scripts/migrate-confluence-json.js --apply`. The migration preserves record JSON and other page content, uses checked page versions, and verifies each readback. It never deletes pages or resets approvals. If interrupted, rerun after resolving the cause.
5. Run the dry run again and require toMigrate=0. Repeat for every ATGV space before installing/restarting JSON-only clients. Verify BR, approval and ownership continuity.

The shared one-time migration module is the only Confluence application-data component that reads the old encoding; the CLI and targeted BR/ownership recovery share it. Other record types still require the administrative migration. Older clients cannot read the new format. HTTP Basic authentication, GitHub API wire encoding, and unrelated binary image transport are protocol-specific and outside this Confluence JSON policy. Do not replace those formats with JSON.
