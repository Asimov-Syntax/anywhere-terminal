## MODIFIED Requirements

### Requirement: Reporting preserves the user's own OpenCode configuration

Enabling OpenCode reporting SHALL NOT add, remove, or rewrite any file in a configuration directory the user owns.

When the environment already selects an OpenCode configuration directory, that selection SHALL be preserved and reporting SHALL be forfeited for that terminal rather than replaced.

When the installed OpenCode reports version 2.0 or later, a new terminal SHALL NOT have an OpenCode configuration directory selected by the system, and reporting SHALL be forfeited for that terminal.

#### Scenario: The user already selects a configuration directory

- **WHEN** a terminal is launched with an OpenCode configuration directory already selected in its environment
- **THEN** that selection reaches OpenCode unchanged, and the terminal's identity resolves without a report

#### Scenario: OpenCode 2 is installed

- **WHEN** reporting is enabled, the installed OpenCode reports a 2.x version, and a terminal is launched without a configuration directory selected
- **THEN** the terminal's environment selects no OpenCode configuration directory, and its identity resolves without a report
