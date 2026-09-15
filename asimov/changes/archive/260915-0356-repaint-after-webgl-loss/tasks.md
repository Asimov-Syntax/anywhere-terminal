# Tasks: repaint-after-webgl-loss

## 1. Complete canvas fallback recovery

- [x] 1_1 Repaint normal and restored terminals after WebGL context loss — verified: pnpm exec vitest run src/webview/terminal/TerminalFactory.webgl.test.ts exit 0
  - **Deps**: none
  - **Refs**: asimov/specs/webgl-renderer-hardening/spec.md#webgl-context-loss-recovery; docs/audit/2026-09-13-vscode-sidebar-terminal-learnings.md#vst-01--refresh-xterm-after-webgl-context-loss
  - **Boundary**: Preserve factory-scoped failure memory, warning text, renderer selection and retry policy.
  - **Acceptance**:
    - Outcome: Both terminal-open paths repaint every visible row after WebGL context loss.
    - Verify: command pnpm exec vitest run src/webview/terminal/TerminalFactory.webgl.test.ts
  - **Plan**:
    1. Update `src/webview/terminal/TerminalFactory.ts` so both normal and deferred WebGL context-loss callbacks trigger one full-row refresh after disposal.
    2. Add `src/webview/terminal/TerminalFactory.webgl.test.ts` with normal and deferred-terminal witnesses for disposal, failure memory, refresh bounds and no extra WebGL attempt.

- [x] 1_2 Reconcile renderer documentation with the repaint mechanism — verified: manual — Reviewed docs/design/xterm-integration.md: context-loss flow, diagram, and decision now record full-row repaint while construction failure remains refresh-free.
  - **Deps**: 1_1
  - **Refs**: docs/design/xterm-integration.md#webgl-loading-strategy; asimov/specs/design-doc-accuracy/spec.md#xtermjs-integration-documentation
  - **Acceptance**:
    - Outcome: Renderer documentation records full-row repaint as part of context-loss fallback.
    - Verify: none — documentation-only contract reconciliation
  - **Plan**: `docs/design/xterm-integration.md` records the repaint while preserving the existing canvas-fallback and failure-memory boundaries.
