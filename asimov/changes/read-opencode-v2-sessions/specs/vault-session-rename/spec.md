## ADDED Requirements

### Requirement: OpenCode 2 sessions rename through the sidecar

An OpenCode session served from the 2.x `session_v2` table SHALL be renamed through the sidecar registry, and the system MUST NOT write to any 2.x table.

#### Scenario: A 2.x OpenCode session is renamed

- **WHEN** the user renames an OpenCode session whose served copy is in `session_v2`
- **THEN** the name is stored in the sidecar registry and no OpenCode table changes
