/* eslint-disable no-console */
import {execFileSync} from 'node:child_process';
import {globSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import semver from 'semver';
import {parse} from 'yaml';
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

function markdownRow(cells) {
  // Keep paths with Markdown punctuation or embedded newlines in a single cell.
  const escaped = cells.map(cell => cell.replace(/[\\|`*_~[\]<>&@]/g, c => `&#${c.charCodeAt(0)};`)
    .replace(/[\r\n]+/g, ' '));
  return `| ${escaped.join(' | ')} |`;
}

function checkRelease(markdown) {
  const tag = git('describe', '--tags', '--abbrev=0').trim();
  const packages = new Map();
  const dirs = new Map();
  const reasons = new Map();
  const errors = [];

  for (const pattern of readManifest('.').workspaces) {
    for (const file of globSync(pattern + '/package.json')) {
      const dir = path.dirname(file);
      const manifest = readManifest(dir);
      packages.set(manifest.name, manifest);
      dirs.set(dir.split(path.sep).join('/'), manifest.name);
    }
  }

  const dependents = new Map();
  for (const {name, dependencies, devDependencies, peerDependencies} of packages.values()) {
    for (const [field, deps] of Object.entries({dependencies, devDependencies, peerDependencies})) {
      for (const [dependency, range] of Object.entries(deps ?? {})) {
        const local = packages.get(dependency);
        if (!local) continue;
        if (!semver.satisfies(local.version, range)) {
          errors.push(`${name} ${field}.${dependency}: ${range} does not accept ${local.version}`);
        }
        if (!dependents.has(dependency)) dependents.set(dependency, new Set());
        dependents.get(dependency).add(name);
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

  // Map iteration visits newly added dependents and stops even for cycles.
  for (const name of reasons.keys()) {
    for (const dependent of dependents.get(name) ?? []) {
      if (!reasons.has(dependent)) reasons.set(dependent, `depends on ${name}`);
    }
  }

  if (!markdown) console.log(`Affected packages since ${tag}:`);
  if (reasons.size) {
    // Index by package name so moving a workspace does not reset its version history.
    const previous = new Map();
    for (const file of git('ls-tree', '-r', '--name-only', '-z', tag, '--', 'packages').split('\0')) {
      if (!/^packages\/[^/]+\/package\.json$/.test(file)) continue;
      const {name, version} = JSON.parse(git('show', `${tag}:${file}`));
      previous.set(name, version);
    }
    const rows = [];
    for (const name of [...reasons.keys()].sort()) {
      const current = packages.get(name).version;
      const before = previous.get(name);
      rows.push({package: name, [tag]: before ?? '(new)', current, reason: reasons.get(name)});
      if (before === current) errors.push(`${name} still has version ${current} from ${tag}`);
    }
    if (markdown) {
      console.log(markdownRow(['Package', `Version at ${tag}`, 'Current version', 'Reason']));
      console.log('| --- | --- | --- | --- |');
      for (const row of rows) console.log(markdownRow([row.package, row[tag], row.current, row.reason]));
    } else {
      console.table(rows);
    }
  } else {
    console.log(markdown ? `No affected packages since ${tag}.` : 'None.');
  }

  const version = packages.get('vega').version;
  const schemaVersion = packages.get('vega-schema').version;
  if (schemaVersion !== version) errors.push(`vega-schema must match vega ${version} (found ${schemaVersion}).`);
  const pin = packages.get('vega-cli').dependencies?.vega;
  if (pin !== version) errors.push(`vega-cli must pin vega to ${version} exactly (found ${pin}).`);
  const latest = parse(readFileSync('docs/_data/versions.yml', 'utf8')).vega__latest;
  if (latest !== version) errors.push(`docs/_data/versions.yml: expected vega__latest ${version} (found ${latest}).`);
  if (errors.length) throw new Error(errors.join('\n'));
}

try {
  const {values} = parseArgs({options: {markdown: {type: 'boolean'}}});
  checkRelease(values.markdown);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
