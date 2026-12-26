// Fails when a production dependency has a license outside the allowlist (run it with `pnpm licenses`).
//
// It reads `pnpm licenses list --json --prod -r` (-r: every workspace project, not only the root, which
// has no dependencies of its own) and checks the license of each package. This repository is public, so
// the allowlist is permissive licenses only. There are no per-package exceptions: a package that fails
// is removed, replaced, or the allowlist is changed on purpose in a reviewed pull request.
//
// A license can be an SPDX expression. `(MIT OR GPL-3.0-or-later)` passes because the user may pick MIT;
// `(MIT AND Zlib)` passes only when both parts are on the list. Anything the script cannot read fails.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ALLOWED_LICENSES = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'CC-BY-4.0',
  'Unlicense',
  'Python-2.0',
  'MPL-2.0',
  'Zlib',
]);

/** Splits an SPDX expression into license ids, parentheses and the words AND, OR and WITH. */
function tokenize(expression) {
  return expression.match(/\(|\)|[^\s()]+/g) ?? [];
}

/**
 * True when the license expression is covered by the allowlist. AND binds tighter than OR.
 * An expression that cannot be parsed, or that uses WITH, is not allowed.
 */
export function isAllowed(expression, allowed = ALLOWED_LICENSES) {
  if (typeof expression !== 'string' || expression.trim() === '') return false;
  const tokens = tokenize(expression);
  let position = 0;

  function parseOr() {
    let result = parseAnd();
    while (tokens[position] === 'OR') {
      position += 1;
      const right = parseAnd();
      result = result || right;
    }
    return result;
  }

  function parseAnd() {
    let result = parseTerm();
    while (tokens[position] === 'AND') {
      position += 1;
      const right = parseTerm();
      result = result && right;
    }
    return result;
  }

  function parseTerm() {
    const token = tokens[position];
    if (token === undefined) throw new Error('unexpected end');
    position += 1;
    if (token === '(') {
      const inner = parseOr();
      if (tokens[position] !== ')') throw new Error('missing )');
      position += 1;
      return inner;
    }
    if (token === ')' || token === 'AND' || token === 'OR' || token === 'WITH') throw new Error(`unexpected ${token}`);
    return allowed.has(token);
  }

  try {
    const result = parseOr();
    return position === tokens.length && result;
  } catch {
    return false;
  }
}

/** The names of the packages of this repository, which are not third-party dependencies. */
function workspacePackageNames(root) {
  const names = new Set();
  for (const folder of ['.', 'apps/api', 'apps/web', 'packages/contracts']) {
    try {
      const manifest = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8'));
      if (manifest.name) names.add(manifest.name);
    } catch {
      // A folder without a package.json has no package to skip.
    }
  }
  return names;
}

/** Turns the JSON of `pnpm licenses list` ({ "<license>": [{ name, versions }] }) into one row per package version. */
export function rowsOf(report, skipNames = new Set()) {
  const rows = [];
  for (const [license, packages] of Object.entries(report)) {
    for (const entry of packages) {
      if (skipNames.has(entry.name)) continue;
      for (const version of entry.versions ?? ['?']) rows.push({ name: entry.name, version, license });
    }
  }
  return rows;
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const output = execFileSync('pnpm', ['licenses', 'list', '--json', '--prod', '-r'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  const rows = rowsOf(JSON.parse(output), workspacePackageNames(root));

  // An empty list would pass by accident (for example when pnpm is run without -r), so it fails instead.
  if (rows.length === 0) {
    console.error('No production dependencies were listed, so nothing was checked. Check the pnpm command in scripts/check-licenses.mjs.');
    process.exit(1);
  }

  const failures = rows.filter((row) => !isAllowed(row.license));
  if (failures.length > 0) {
    console.error(`${failures.length} production dependenc${failures.length === 1 ? 'y has' : 'ies have'} a license outside the allowlist:`);
    for (const row of failures) console.error(`  ${row.name}@${row.version}  ${row.license}`);
    console.error(`Allowed: ${[...ALLOWED_LICENSES].join(', ')}`);
    process.exit(1);
  }
  console.log(`Licenses OK: ${rows.length} production dependencies, all on the allowlist.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
