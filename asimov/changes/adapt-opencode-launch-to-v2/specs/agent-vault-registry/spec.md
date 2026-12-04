## MODIFIED Requirements

### Requirement: OpenCode launch templates

OpenCode resume SHALL use `opencode --session {{sessionId}} [-m <model>] [--agent <agent>]` while the installed OpenCode reports a 1.x version or its version cannot be determined.

When the installed OpenCode reports version 2.0 or later, OpenCode resume SHALL use `opencode --session {{sessionId}}` and OpenCode continue SHALL use `opencode --prompt <prompt>`, and neither SHALL pass `-m` or `--agent`. A copied resume command SHALL use the same form a launch would.

#### Scenario: A V2 resume of a session that recorded a model

- **WHEN** the installed OpenCode reports `opencode v2.4.4` and the user resumes a session whose entry records a model and an agent
- **THEN** the launch command is `opencode --session <id>` with no `-m` or `--agent`
