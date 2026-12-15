# ATGV Confluence JSON storage

New and updated ATGV-managed Confluence application records are stored as escaped, readable JSON in a preformatted storage XHTML block. This covers independent BR cycles, number reservations, ownership and approvals, project activity, AI memory, approved Jira templates and diagnostic summaries. Markdown and binary source attachments retain their existing formats.

Existing encoded records remain readable by the updated clients and are converted on their next authorized write. No bulk overwrite, new ownership, or implicit reapproval is performed. Upgrade every extension and background worker before writing the new format; old clients cannot interpret new JSON markers. Existing scope, validation, optimistic page version and secret checks remain in place. Archived or unchanged legacy pages are not automatically rewritten.

Base64 is not used for new Confluence application record payloads. Legacy decoding remains for safe migration; HTTP Basic authentication and GitHub API encodings are separate protocol requirements, not Confluence data storage.
