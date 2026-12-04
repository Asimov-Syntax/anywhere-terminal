## MODIFIED Requirements

### Requirement: Read OpenCode sessions

The system SHALL read OpenCode sessions from the 1.x `session` table of `<dataDir>/opencode.db` and, when that database also holds the 2.x `session_v2` table, from `session_v2`, merged and ordered `time_updated DESC`, mapping `session id = id`, `cwd = directory`, `title = title` (else the first user message text), `modified = time_updated`, and `model`/`agent` from the session's own columns where recorded, else from its latest assistant message. `dataDir` is `$XDG_DATA_HOME/opencode` when set else `~/.local/share/opencode` on every OS (OpenCode uses the OS-agnostic `xdg-basedir`, NOT `%APPDATA%`). When the DB is absent, OpenCode contributes zero entries (not an error).

## ADDED Requirements

### Requirement: One OpenCode entry per session id

When the 1.x `session` and 2.x `session_v2` tables both hold a session id, the system SHALL list that session once, served from the `session_v2` copy unless the `session` copy's `time_updated` is strictly greater.

#### Scenario: A session copied by the 2.x migration and continued on 2.x

- **WHEN** `session` and `session_v2` both hold id `ses_a` and the `session_v2` copy is newer
- **THEN** the vault lists `ses_a` once, with the `session_v2` title and modified time

### Requirement: Archived OpenCode sessions are not listed

The system SHALL NOT list an OpenCode session whose served copy has `time_archived` set.

#### Scenario: A session archived on 2.x

- **WHEN** the `session_v2` copy of `ses_a` has `time_archived` set and its stale `session` copy does not
- **THEN** `ses_a` is not listed
