import {execFileSync} from 'node:child_process';
import {globSync} from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import {readManifest} from './read-manifest.js';

function git(...args) {
  return execFileSync('git', args, {encoding: 'utf8'});
}

function ignored(file) {
  const parts = file.split('/');
  const name = parts.pop();
  return parts.some(dir => ['test', 'tests', 'fixtures', '__fixtures__'].includes(dir))
    || /\.test\./.test(name) || /^readme(?:\.|$)/i.test(name);
}

// These are the local range forms whose lower bound we can update unambiguously.
export function simpleRange(range) {
  const prefix = range.startsWith('~') || range.startsWith('^') ? range[0] : '';
  const version = range.slice(prefix.length);
  return semver.valid(version) && /^\d/.test(version) ? {prefix, version} : null;
}

export function releaseState() {
  const tag = git('describe', '--tags', '--abbrev=0').trim();
  const packages = new Map();
  const dirs = new Map();
  const reasons = new Map();
  const manifests = new Map();

  for (const pattern of readManifest('.').workspaces) {
    for (const file of globSync(pattern + '/package.json')) {
      const dir = path.dirname(file);
      const manifest = readManifest(dir);
      manifests.set(manifest.name, file);
      packages.set(manifest.name, manifest);
      dirs.set(dir.split(path.sep).join('/'), manifest.name);
    }
  }

  const edges = [];
  for (const {name, dependencies, devDependencies, peerDependencies} of packages.values()) {
    for (const [field, deps] of Object.entries({dependencies, devDependencies, peerDependencies})) {
      for (const [dependency, range] of Object.entries(deps ?? {})) {
        const local = packages.get(dependency);
        if (!local) continue;
        edges.push({name, field, dependency, range});
      }
    }
  }

  // Include pending release edits. Treat moves as a deletion and an addition
  // so a move between packages affects both owners.
  const files = git('diff', '--no-renames', '--name-only', '-z', tag, '--') +
    git('ls-files', '--others', '--exclude-standard', '-z');
  for (const file of files.split('\0').filter(Boolean)) {
    let dir = path.posix.dirname(file);
    while (dir !== '.' && !dirs.has(dir)) dir = path.posix.dirname(dir);
    const name = dirs.get(dir);
    if (name && !reasons.has(name) && !ignored(file.slice(dir.length + 1))) {
      reasons.set(name, `changed ${file}`);
    }
  }

  // Index by package name so moving a workspace does not reset its version history.
  const previous = new Map();
  for (const file of git('ls-tree', '-r', '--name-only', '-z', tag, '--', 'packages').split('\0')) {
    if (!/^packages\/[^/]+\/package\.json$/.test(file)) continue;
    const {name, version} = JSON.parse(git('show', `${tag}:${file}`));
    previous.set(name, version);
  }

  return {tag, packages, reasons, edges, manifests, previous};
}

export function includeDependents(reasons, edges) {
  const dependents = new Map();
  for (const {name, dependency} of edges) {
    if (!dependents.has(dependency)) dependents.set(dependency, new Set());
    dependents.get(dependency).add(name);
  }
  // Map iteration visits newly added dependents and stops even for cycles.
  for (const name of reasons.keys()) {
    for (const dependent of dependents.get(name) ?? []) {
      if (!reasons.has(dependent)) reasons.set(dependent, `depends on ${name}`);
    }
  }
}
