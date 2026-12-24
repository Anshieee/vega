/* eslint-disable no-console */
import {readFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import semver from 'semver';
import {parse} from 'yaml';
import {includeDependents, releaseState, simpleRange} from './release-state.js';

function markdownRow(cells) {
  // Keep paths with Markdown punctuation or embedded newlines in a single cell.
  const escaped = cells.map(cell => cell.replace(/[\\|`*_~[\]<>&@]/g, c => `&#${c.charCodeAt(0)};`)
    .replace(/[\r\n]+/g, ' '));
  return `| ${escaped.join(' | ')} |`;
}

function checkRelease(markdown) {
  const {tag, packages, reasons, edges, previous} = releaseState();
  const errors = [];
  for (const {name, field, dependency, range} of edges) {
    const {version} = packages.get(dependency);
    const minimum = simpleRange(range);
    if (!semver.satisfies(version, range)) {
      errors.push(`${name} ${field}.${dependency}: ${range} does not accept ${version}`);
    } else if (minimum && semver.lt(minimum.version, version)) {
      errors.push(`${name} ${field}.${dependency}: raise the minimum from ${range} to ${version}`);
    }
  }
  includeDependents(reasons, edges);

  if (!markdown) console.log(`Affected packages since ${tag}:`);
  if (reasons.size) {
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
