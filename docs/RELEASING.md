# Releasing

Single atomic command — `scripts/release.sh` bumps, verifies, commits, tags, publishes, and pushes. It refuses to run on a dirty tree, on a duplicate tag, or without a matching `CHANGELOG.md` entry, so you can't half-release.

## Steps

1. **Write the CHANGELOG entry first.** Open `CHANGELOG.md` and add a section header with the version you're about to release. The header must match `## [X.Y.Z]` exactly — the script greps for it:

   ```markdown
   ## [0.9.0] — 2026-MM-DD

   ### Added
   - ...

   ### Fixed
   - ...
   ```

2. **Commit anything pending.** The script refuses to run if `git status` is not clean.

   ```bash
   git add -A && git commit -m "feat: ..."
   ```

3. **Run the release.** The version is an explicit argument — no `npm version minor` auto-bump, no surprises.

   ```bash
   pnpm release 0.9.0              # publish to VSCE + Open VSX (default)
   pnpm release 0.9.0 vsce         # publish only to VSCE
   pnpm release 0.9.0 ovsx         # publish only to Open VSX
   ```

   The script will, in order:
   1. Validate the version format and refuse if tag `v0.9.0` already exists.
   2. Verify the CHANGELOG section is present.
   3. Bump `package.json` (only if it isn't already at the target version).
   4. Build the VSIX once. `vsce package` runs `pnpm package` (typecheck, lint, production build, bundle gates). Stop if the build changed any file besides `package.json`. Then run `pnpm test:unit`.
   5. Commit `package.json + CHANGELOG.md` as `chore: release v0.9.0` and create the `v0.9.0` tag.
   6. Publish that same VSIX to the chosen marketplace(s).
   7. Push the release commit and the tag (only after publish succeeds, so a failed publish does not leave a dangling remote tag).

## If something fails mid-release

- **Pre-publish failures** (typecheck, build, tests) — nothing was committed yet, but `package.json` is already bumped. Run `git checkout package.json`, fix and commit the cause, then re-run.
- **Publish failure after commit/tag** — the commit and tag exist locally but were not pushed yet. The script refuses to re-run while the tag exists, so either publish the VSIX it already built (`vsce publish --packagePath anywhere-terminal-0.9.0.vsix`, `ovsx publish anywhere-terminal-0.9.0.vsix`) and then push the commit and tag, or, if neither marketplace has the version, undo with `git tag -d v0.9.0 && git reset --hard HEAD~1` and start over.
- **Only one marketplace has it** — publish the same VSIX to the other one with the command above. A published version cannot be replaced, so never rebuild it.

## Don't do this

- Don't manually run `vsce publish` or `ovsx publish` without going through the script, except to finish a failed publish as above — you'll skip the CHANGELOG/tag/commit guarantees.
- Don't manually edit the `version` field in `package.json` and then run the release script unless you pass the exact same version as the argument. The script will detect the mismatch via the CHANGELOG check, but it's clearer to leave the bump to the script.
