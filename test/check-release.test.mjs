import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { PINNED_DOCS, docsProblems, releaseProblems } from '../scripts/check-release.mjs';

const pkg = { name: 'bedbooking-mcp', version: '1.2.3', mcpName: 'io.github.owner/bedbooking-mcp' };
const server = {
  name: 'io.github.owner/bedbooking-mcp',
  version: '1.2.3',
  packages: [{ registryType: 'npm', identifier: 'bedbooking-mcp', version: '1.2.3' }],
};
const withPackage = (changes) => ({ ...server, packages: [{ ...server.packages[0], ...changes }] });

describe('releaseProblems', () => {
  test('a tag matching package.json and server.json may be published', () => {
    expect(releaseProblems('v1.2.3', pkg, server)).toEqual([]);
    const pre = { ...pkg, version: '2.0.0-rc.1' };
    const preServer = {
      ...server,
      version: '2.0.0-rc.1',
      packages: [{ ...server.packages[0], version: '2.0.0-rc.1' }],
    };
    expect(releaseProblems('v2.0.0-rc.1', pre, preServer)).toEqual([]);
  });

  test.each(['1.2.3', 'v1.2', 'vlatest', 'v1.2.3 ', '', undefined])('rejects the tag %j', (tag) => {
    expect(releaseProblems(tag, pkg, server)).toEqual([expect.stringMatching(/is not v<major>/)]);
  });

  test('each mismatch is reported', () => {
    expect(releaseProblems('v1.2.4', pkg, server)).toEqual([
      'package.json has version 1.2.3, the tag is v1.2.4',
      'server.json has version 1.2.3, the tag is v1.2.4',
      'server.json npm package has version 1.2.3, the tag is v1.2.4',
    ]);
    expect(releaseProblems('v1.2.3', pkg, withPackage({ version: '1.2.2' }))).toEqual([
      'server.json npm package has version 1.2.2, the tag is v1.2.3',
    ]);
    expect(releaseProblems('v1.2.3', pkg, withPackage({ identifier: 'other' }))).toEqual([
      'server.json names npm package "other", not "bedbooking-mcp"',
    ]);
    expect(releaseProblems('v1.2.3', { ...pkg, mcpName: 'io.github.x/y' }, server)).toEqual([
      'package.json mcpName "io.github.x/y" differs from server.json name "io.github.owner/bedbooking-mcp"',
    ]);
    expect(releaseProblems('v1.2.3', { ...pkg, private: true }, server)).toEqual([
      'package.json is marked private',
    ]);
  });

  test('the files in the repository are consistent with a tag of their own version', () => {
    const read = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
    const realPkg = read('package.json');
    expect(releaseProblems(`v${realPkg.version}`, realPkg, read('server.json'))).toEqual([]);
  });
});

describe('docsProblems', () => {
  test('a guide that installs the tagged version passes', () => {
    const docs = {
      'docs/INSTALL.md': 'npx -y bedbooking-mcp@1.2.3 auth login\n"args": ["-y", "bedbooking-mcp@1.2.3"]',
      'docs/DEPLOY.md': 'git clone --branch v1.2.3 https://github.com/krzysztof-p5/bedbooking-mcp.git',
    };
    expect(docsProblems('1.2.3', docs)).toEqual([]);
  });

  test('each stale version is reported once per guide', () => {
    const docs = {
      'README.md':
        'npx -y bedbooking-mcp@1.2.2 auth login\nclaude mcp add bedbooking -- npx -y bedbooking-mcp@1.2.2',
      'docs/DEPLOY.md': 'git clone --branch v1.0.0 https://github.com/krzysztof-p5/bedbooking-mcp.git',
      'docs/INSTALL.md': 'npx -y bedbooking-mcp@1.2.3 and later bedbooking-mcp@2.0.0-rc.1.',
    };
    expect(docsProblems('1.2.3', docs)).toEqual([
      'README.md installs version 1.2.2, the tag is v1.2.3',
      'docs/DEPLOY.md installs version 1.0.0, the tag is v1.2.3',
      'docs/INSTALL.md installs version 2.0.0-rc.1, the tag is v1.2.3',
    ]);
  });

  test('mentions without a pinned version are not checked', () => {
    const docs = {
      'README.md': 'The bedbooking-mcp package; `npx bedbooking-mcp --help`; git clone --depth 1',
    };
    expect(docsProblems('1.2.3', docs)).toEqual([]);
  });

  test('the guides in the repository install the version in package.json', () => {
    const text = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const { version } = JSON.parse(text('package.json'));
    const docs = Object.fromEntries(PINNED_DOCS.map((file) => [file, text(file)]));
    expect(docsProblems(version, docs)).toEqual([]);
    expect(Object.values(docs).some((t) => t.includes(`bedbooking-mcp@${version}`))).toBe(true);
  });
});
