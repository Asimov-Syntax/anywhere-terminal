## ADDED Requirements

### Requirement: OpenCode 2 session detail

For an OpenCode session served from the 2.x store, the per-agent detail read SHALL read `session_message` rows in `seq` order and the assistant content held in `session_part` rows (or inline in a message that has no parts). It SHALL embed direct children from `session_v2` rows whose `parent_id` names the session. It SHALL meet the same selection, exclusion, bounding, head-and-tail retention and partial-read rules this specification sets for OpenCode sessions.

#### Scenario: Assistant reply stored as parts

- **WHEN** a 2.x assistant message row has empty inline content and its text is in `session_part` rows
- **THEN** that text is the preview's latest assistant message
