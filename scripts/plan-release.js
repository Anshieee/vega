/* eslint-disable no-console */
import {mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import semver from 'semver';
import {parseDocument} from 'yaml';
import {includeDependents, releaseState, simpleRange} from './release-state.js';

function writeEdits(edits) {
  // Stage complete files on the same filesystem. An interrupted rename loop
  // can be retried because the plan derives each bump from the tag.
  const stage = mkdtempSync('.release-plan-');
  try {
    const files = [...edits.keys()];
    for (const [i, file] of files.entries()) {
      writeFileSync(path.join(stage, String(i)), edits.get(file));
    }
    for (const [i, file] of files.entries()) renameSync(path.join(stage, String(i)), file);
  } finally {
    rmSync(stage, {recursive: true, force: true});
  }
}

function planRelease() {
  const {positionals, values} = parseArgs({
    allowPositionals: true,
    options: {bump: {type: 'string', multiple: true}, write: {type: 'boolean'}}
  });
  const [target] = positionals;
  if (positionals.length !== 1 || !semver.valid(target) || !/^\d/.test(target)) {
    throw new Error('Usage: npm run release:plan -- X.Y.Z [--bump package=minor|major] [--write]');
  }

  const {packages, previous, reasons, edges, manifests} = releaseState();
  if (!semver.gt(target, previous.get('vega'))) throw new Error('Choose a Vega version above the last release.');
  const versions = new Map([['vega', target], ['vega-schema', target]]);
  for (const bump of values.bump ?? []) {
    const [name, level] = bump.split('=');
    if (!previous.has(name) || !packages.has(name) || !['minor', 'major'].includes(level)
        || bump !== `${name}=${level}` || versions.has(name)) {
      throw new Error(`Invalid or duplicate bump: ${bump}. Vega and vega-schema use the release version.`);
    }
    versions.set(name, semver.inc(previous.get(name), level));
  }
  for (const name of versions.keys()) reasons.set(name, 'requested version');

  // Repair pre-existing stale ranges too: editing the dependent's manifest
  // makes it and its own dependents part of the release.
  for (const {name, dependency, range} of edges) {
    const minimum = simpleRange(range);
    if (minimum && semver.lt(minimum.version, packages.get(dependency).version)) {
      reasons.set(name, `raise minimum for ${dependency}`);
    }
  }
  // The CLI must have a runtime pin even if that entry was removed.
  reasons.set('vega-cli', 'pin vega');
  includeDependents(reasons, edges);

  const changes = [];
  const changed = new Set();
  function update(name, object, key, value, field) {
    if (object[key] === value) return;
    changes.push(`${name} ${field}: ${object[key] ?? '(missing)'} -> ${value}`);
    changed.add(name);
    object[key] = value;
  }
  for (const name of reasons.keys()) {
    const pkg = packages.get(name);
    const baseline = previous.get(name);
    const version = versions.get(name) ?? (baseline === pkg.version ? semver.inc(baseline, 'patch') : pkg.version);
    if (semver.lt(version, pkg.version) || (baseline && !semver.gt(version, baseline))) {
      throw new Error(`Review ${name}: proposed ${version}, current ${pkg.version}, last release ${baseline}.`);
    }
    update(name, pkg, 'version', version, 'version');
  }

  const cli = packages.get('vega-cli');
  cli.dependencies ??= {};
  update(cli.name, cli.dependencies, 'vega', target, 'dependencies.vega');
  for (const {name, field, dependency, range} of edges) {
    if (name === cli.name && field === 'dependencies' && dependency === 'vega') continue;
    const {version} = packages.get(dependency);
    const minimum = simpleRange(range);
    if (minimum) {
      if (semver.gt(minimum.version, version)) throw new Error(`Review ${name} ${field}.${dependency}: ${range} exceeds ${version}.`);
      update(name, packages.get(name)[field], dependency, minimum.prefix + version, `${field}.${dependency}`);
    } else {
      const review = `Review complex range ${name} ${field}.${dependency}: ${range} for ${version}.`;
      if (!semver.satisfies(version, range)) throw new Error(review);
      console.error(review);
    }
  }

  const docsFile = 'docs/_data/versions.yml';
  const docs = parseDocument(readFileSync(docsFile, 'utf8'));
  if (docs.errors.length) throw docs.errors[0];
  const edits = new Map();
  for (const name of changed) {
    edits.set(manifests.get(name), JSON.stringify(packages.get(name), null, 2) + '\n');
  }
  if (docs.get('vega__latest') !== target) {
    changes.push(`${docsFile} vega__latest: ${docs.get('vega__latest')} -> ${target}`);
    docs.set('vega__latest', target);
    edits.set(docsFile, docs.toString());
  }
  console.log(changes.join('\n') || 'Release versions are already up to date.');
  if (values.write && edits.size) writeEdits(edits);
}

try {
  planRelease();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
