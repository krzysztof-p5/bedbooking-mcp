// Run by the release workflow before anything is published: the pushed tag, package.json and
// server.json must name the same version, or npm and the MCP Registry would get different releases
// (and a version, once on npm, can never be reused).
//
//   node scripts/check-release.mjs v1.0.0

import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** Returns the problems that block publishing; an empty list means the release may go out. */
export function releaseProblems(tag, pkg, server) {
  const problems = [];
  if (typeof tag !== 'string' || !tag.startsWith('v') || !SEMVER.test(tag.slice(1))) {
    return [`tag "${tag}" is not v<major>.<minor>.<patch>`];
  }
  const version = tag.slice(1);
  if (pkg.version !== version) problems.push(`package.json has version ${pkg.version}, the tag is ${tag}`);
  if (pkg.private) problems.push('package.json is marked private');
  if (pkg.mcpName !== server.name) {
    problems.push(`package.json mcpName "${pkg.mcpName}" differs from server.json name "${server.name}"`);
  }
  if (server.version !== version)
    problems.push(`server.json has version ${server.version}, the tag is ${tag}`);
  for (const p of server.packages ?? []) {
    if (p.registryType !== 'npm') continue;
    if (p.identifier !== pkg.name)
      problems.push(`server.json names npm package "${p.identifier}", not "${pkg.name}"`);
    if (p.version !== version)
      problems.push(`server.json npm package has version ${p.version}, the tag is ${tag}`);
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const read = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  const problems = releaseProblems(process.argv[2], read('package.json'), read('server.json'));
  for (const problem of problems) console.error(`release blocked: ${problem}`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
