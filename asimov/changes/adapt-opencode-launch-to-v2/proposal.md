# Proposal: adapt-opencode-launch-to-v2

## Why
OpenCode 1.19.6 now prompts `opencode upgrade --major`. On 2.x our vault launches pass `-m`/`--agent`, which the V2 root command rejects, and opted-in identity reporting sets `OPENCODE_CONFIG_DIR`, which V2 treats as a replacement for `~/.config/opencode`. Both break with no error raised by us. Task #1 of the CLI drift audit (2026-12-04).

## Appetite
M (≤3d)

## Scope

### In scope
- Detecting the installed OpenCode generation (1.x vs 2.x) from `opencode --version`.
- Vault resume, continue and copy-resume-command using the V2 command forms on 2.x.
- Not selecting a configuration directory for terminals when 2.x is installed (identity reporting forfeited there).

### Out of scope
- Reading V2 sessions in the vault: `read-opencode-v2-sessions`.
- Identity reporting on V2 (dual-export plugin + per-pane TUI copy, as in orca): a later change.
- Carrying the source model/agent into V2 launches through `OPENCODE_CONFIG_CONTENT` + `--standalone` (Gate 1: rejected).
- Pre-assigning `ses_…` ids through `--session` (finding F).
- Rewriting commands the user types themselves.

### Must not
- Change any launch or environment behaviour while the installed OpenCode reports 1.x or its version can't be determined.
- Add, remove or rewrite files in a configuration directory the user owns (specs/agent-hook-identity).
- Block the spawn of an ordinary terminal (its environment contribution) or extension activation on the version probe. A vault OpenCode resume/continue may wait for the probe, bounded by its timeout, as Cursor launches already wait for their executable probe.

## Risk Level
MEDIUM — it touches the launch argv and every terminal's environment. A wrong classification either keeps a flag V2 rejects or drops identity on V1. The unknown-version fallback (today's behaviour) bounds that risk.
