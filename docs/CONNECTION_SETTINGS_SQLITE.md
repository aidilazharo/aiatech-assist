# ATGV shared connection settings — v0.0.71

Start and Settings use the same connection configuration database at <workspace>/.atgv/memory/settings.sqlite once the trusted workspace has been initialized.

- Non-secret Jira, Confluence and GitHub connection defaults, Library configuration and startup-completed status are persisted in SQLite.
- Provider tokens and API keys remain AES-256-GCM encrypted in credentials.sqlite, not the settings database.
- Settings save actions still require a successful connection test; failed tests do not persist changes.
- Only folder-scoped setup defaults migrate to SQLite on first initialization. SQLite is authoritative; the folder-scoped compatibility mirror never reads unbound global connection defaults.
- Start can test connections before a workspace has been initialized without creating folders or databases.
- Project-specific Jira keys, Confluence spaces and source checkouts remain independent in projects/<id>.
- Jira project mappings can be saved with verified Browse Projects access only; publishing still requires Create Issues permission.
- Jira inventory and BR links are indexed separately under `.atgv/memory/project-<id>.sqlite`; a Jira 404 never automatically removes approved BR records.
- The GitHub Library remains at .atgv/library and never receives SQLite files.
- A local backup includes the encrypted credential database but not its VS Code SecretStorage key. Backups must remain private.

The UI removes repeated help text and hides duplicate Library pull and API-key buttons; all permission tests and core settings controls remain intact.


## Shared account credential resolution

- Initialized workspace connection reads and writes go through `settings.sqlite`. The folder-scoped VS Code state is a compatibility mirror, not the preferred read source.
- Start, Settings, the SDLC Library and extension release operations use the same saved GitHub account authentication method. PATs are encrypted in `credentials.sqlite`; VS Code OAuth tokens remain managed by VS Code and the workspace authorization binding is stored in the encrypted vault.
- The public Library fallback sends no token. A token bound to a different API endpoint is never used for the GitHub distribution source.
- The Library no longer accepts a separate PAT. Verified saves delete identical obsolete Library PAT copies; a different legacy credential remains encrypted but is no longer selected automatically.
- Repository Sync reuses the shared account when no explicitly saved repository credential is available. A separately entered, tested credential may be retained for a repository requiring a different authorized identity. Shared credentials are referenced rather than copied into release jobs; jobs using them are restricted to the originating workspace.
- Start refreshes committed connection values when Settings changes, invalidates outdated verification, and does not send saved token values to the webview.
- Project-specific connection overrides remain intentional isolation boundaries. The standalone background AI CLI still requires separately injected OS-managed credentials; it is not granted access to the VS Code vault key.

Do not copy SQLite databases or credentials across workspaces or machines as a way to synchronize accounts. Test permissions for each repository and Atlassian target independently. A stored credential does not prove that a remote service currently authorizes it.

## Startup connection reuse

The startup form restores saved non-secret values from the initialized workspace's SQLite settings and project mappings. Tokens are resolved by the host from the encrypted credential vault; the form never redisplays them. An unchanged verified account configuration is reused without an automatic startup connection test. Select **Rerun Test** to explicitly check saved credentials, or **Edit** and **Test & Save Connections** to commit changed settings. The active Connection Logs view and its export clear after all connection checks succeed; failures and optional warnings remain available until resolved. Earlier events remain in the separate unified diagnostic ledger. Live permission checks for protected project operations are unchanged.
