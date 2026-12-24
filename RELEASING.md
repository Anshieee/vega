# Releasing Vega

`npm run release` runs [`scripts/publish.js`](scripts/publish.js), which checks permissions, runs tests and builds, creates and validates every pending package's tarball, and publishes those tarballs in dependency order using `npm publish --auth-type=web`.

`npm run release:lerna` is kept for maintainers who still have a legacy TOTP setup. Lerna only supports typed one-time codes for npm 2FA, whereas npm's web auth works with passkeys, security keys, and TOTP.

## 1. Prepare the release PR

1. Create a branch from `origin/main` named `release-v<version>` (for example, `release-v6.4.5`). The `release-v` prefix triggers `npm run release:check` in CI when you open the PR.
2. Bump versions in `packages/*/package.json` using semver against the last release tag (minor for features, patch for fixes or dependency-range updates):
   - Preview the edits with `npm run release:plan -- X.Y.Z`. For a feature or breaking change, add a repeatable override such as `--bump vega-parser=minor` or `--bump vega-view=major` using the affected workspace name. Review the field-by-field changes, then repeat with `--write` to apply them. The plan preserves existing bumps and defaults affected packages without a bump to a patch.
   - The planner updates exact, tilde, and caret dependency minimums, the CLI pin, and `vega__latest`. Review complex ranges manually. An incompatible complex range stops the plan before it writes files.
   - `vega` takes the release version and `vega-schema` tracks it.
   - `vega-cli` pins `vega` to an exact version. Bump its version and `vega` pin in lockstep, or npm installs a nested registry copy and CI fails (`vg2png` throws `ERR_MODULE_NOT_FOUND`).
   - Raise inter-package dependency ranges in dependents to match the new versions. When a shared package like `vega-dataflow` or `vega-util` changes, bump transitive dependents too so CDN ESM resolvers do not load duplicate copies.
3. Update `vega__latest` in `docs/_data/versions.yml`. If new `vega-expression` functions are shipping, update any `"unreleased"` badges in `docs/`.
4. Regenerate the lockfile and build bundles:

   ```sh
   npm install
   npm run build
   ```

   Include the regenerated bundles and schema in the PR. Release CI compares the four tracked Vega bundles and `docs/vega-schema.json` byte for byte with its production build and reports each stale file. `git status --short` should contain only the changed `packages/*/package.json`, `package-lock.json`, `docs/_data/versions.yml`, `docs/vega.js`, `docs/vega.min.js`, `docs/vega-core.js`, `docs/vega-core.min.js`, `docs/vega-schema.json`, and any doc badge edits. If running scene tests locally, set `TZ=America/Los_Angeles`.
5. Run `npm run release:check` before opening the PR. It compares the working tree (including uncommitted edits) with the tag from `git describe --tags --abbrev=0`. The table lists changed workspaces and their direct and transitive dependents, with the tagged version, current version, and reason for inclusion.
   - Changes under `test/`, `tests/`, and fixture directories, `*.test.*` files, and READMEs are ignored. Other documentation inside a workspace counts. Top-level `docs/` changes do not require a package bump.
   - Resolve any unchanged versions, incompatible local dependency, devDependency, or peerDependency ranges, stale minimums in simple ranges, mismatched `vega-schema` version, incorrect `vega-cli` pin, or stale `vega__latest` value.
6. Open a PR (`chore: vX.Y.Z`) against `main` with a changelog and package version table. CI applies the `release-candidate` label to PRs from `release-v*` branches in this repository. For a release PR from a fork, add the label manually.
   - With the GitHub CLI authenticated, run `npm run --silent release:changelog` and paste the Markdown draft into the PR. It groups merged PRs since the last tag by title, credits human authors from GitHub, and appends the checked package table. Review the draft for user-facing highlights, direct commits, and superseded PRs.
   - Lead with a short **Highlights** TL;DR of user-facing changes.
   - Group entries under **Features**, **Fixes**, and **Maintenance** with one bullet per item. When **Maintenance** has many entries, split it into semantic subsections (e.g. Documentation, Release & dependencies, Tests, CI & build) instead of comma-separated lists.
   - To refresh just the package table, run `npm run --silent release:check -- --markdown`.
   - Credit every human PR author with `thanks @handle`, including maintainers and external contributors. Skip bots such as Dependabot, Renovate, and github-actions. Verify each handle with `gh pr view <PR> --json author -q .author.login`. When a PR supersedes an external contributor's PR, credit both human authors and note `supersedes #<orig>`.
   - End with a brief note pointing readers to [vega.github.io/sponsor](https://vega.github.io/sponsor/).

## 2. Tag and publish

### Prerequisites

- Maintainer access on npm for every pending package. All packages belong under the [vega-vis npm org](https://www.npmjs.com/settings/vega-vis/packages); an existing owner can also grant per-package access with `npm owner add <user> <package>`.
- An active `npm login` session in an interactive terminal. `npm publish --auth-type=web` requires a TTY; non-interactive shells and CI fail immediately with a redacted auth URL.
- GitHub SSH write access to [vega/schema](https://github.com/vega/schema) for the schema deployment step.
- A clean working tree on the release merge commit on `main`.

### Steps

1. Squash-merge the release PR and wait for CI to pass on the merge commit on `main`. If the `xmllint` `apt-get` step flakes, rerun failed jobs with `gh run rerun <id> --failed`.
2. Tag the merge commit SHA directly with a lightweight unsigned tag and push it (`scripts/publish.js` refuses to publish `vega` unless `HEAD` is tagged `v<vega version>`):

   ```sh
   git checkout main && git pull
   git tag --no-sign vX.Y.Z <merge-commit-sha>
   git push origin vX.Y.Z
   ```

3. Preview the release (optional):

   ```sh
   npm run release -- --dry-run
   ```

   Checks that pending prereleases have an explicit dist-tag, then runs tests and builds, creates the tarballs, validates their declared public entry points, and checks for files missing from the previous non-deprecated release. It discards the tarballs after the check.

4. Publish:

   ```sh
   npm run release
   ```

   Optional flags: `--skip-tests`, `--skip-build`, `--tag <dist-tag>`, and `--allow-missing <pkg,...>` if a file from a previous release was removed on purpose. Declared entry points must still be present. Supply a dist-tag explicitly for prereleases or backports, such as `--tag next` for a prerelease. Run it directly in an interactive terminal: piping or redirecting output (for example `| tee publish.log`) hides npm's browser approval link and fails with `EOTP`, and a log file inside the repo fails the clean-tree check. To keep a record beyond npm's 10-log rolling history, record the session to a file outside the repo with `script -q /tmp/vega-publish.log npm run release` (macOS) or `script -q -c "npm run release" /tmp/vega-publish.log` (Linux).

   With `--skip-build`, run `npm run build` beforehand to prepare production output. If the release command ran tests, rebuild before the next invocation with `--skip-build`, including after a dry run or failed upload. Tests can replace the production bundles with test output. A retry without `--skip-build` rebuilds automatically.
5. Approve the npm browser prompt (`https://www.npmjs.com/auth/cli/...`). One approval typically covers several packages; if the session expires mid-release, npm prints a fresh link and waits for approval before continuing.
6. If the run fails partway through, fix the issue and re-run `npm run release`. Packages already on npm are skipped (wait a minute if npm has not yet indexed the last published package).
7. When publishing a new `vega` version, deploy its schema from npm and verify the release:

   ```sh
   npm run release:schema -- X.Y.Z
   ```

   Run this after either npm publishing command. It reads the `vega/vega-schema.json` export from the published tarball and pushes the schema to `vega/schema` over SSH. If npm has yet to index the version or the schema push fails, rerun this command with the same version. Prereleases publish a versioned schema and leave the stable aliases in place. Confirm the schema in `vega/schema` and check `npm view vega dist-tags`. Then run `npm run release:smoke -- X.Y.Z` to install the exact published version in a temporary project, load its schema export, and render a spec to SVG.
8. Purge jsDelivr caches so CDN ESM users get the release right away:

   ```sh
   curl https://purge.jsdelivr.net/npm/vega@<major>/+esm
   curl https://purge.jsdelivr.net/npm/vega@<version>/+esm
   ```

9. Create the GitHub release on `vX.Y.Z` with the changelog (`gh release create vX.Y.Z --verify-tag --latest`). The docs site updates on the next Pages deploy via `docs/_data/versions.yml`.
10. Bump `vega-cli` in [vega/editor](https://github.com/vega/editor) (`package.json` and `package-lock.json`) so the online editor picks up the new version and example specs.
11. Optional follow-ups: close the GitHub milestone for the release and post an announcement in Vega Slack (`#announcements`) or Bluesky.

## Maintenance branches and recovery

- Legacy v5 releases on `long-term-support/vega-5`: publish with `--tag v5-maintenance` so `latest` stays on v6 (`npm run release -- --tag v5-maintenance`).
- Fixing a wrong `latest` dist-tag:

  ```sh
  npm dist-tag add <pkg>@<v5-ver> v5-maintenance
  npm dist-tag add <pkg>@<latest-v6-ver> latest
  ```

- Rolling back a broken publish (npm version numbers cannot be reused, even after unpublishing):

  ```sh
  npm dist-tag add <pkg>@<last-good> latest
  npm deprecate <pkg>@<bad> "Broken publish (<reason>). Use <last-good>."
  ```

  Then ship the fix as the next patch version and note the breakage on the broken GitHub release.
- Interrupted `lerna publish` leaves `"gitHead"` in `packages/*/package.json`. Revert with `git checkout -- packages/*/package.json` before retrying.
