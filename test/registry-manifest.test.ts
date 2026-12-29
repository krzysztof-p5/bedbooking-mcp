import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { resolveCredentials } from '../src/auth/credentials.js';
import { parseConfig } from '../src/config.js';
import { memoryStore } from './helpers.js';

/**
 * server.json is what the MCP Registry (and the catalogues built on it) shows and what clients use to
 * configure the server. The registry rejects it when it disagrees with package.json, and a variable it
 * advertises but the code ignores would silently do nothing for the user.
 */

interface EnvVar {
  name: string;
  description: string;
  isRequired?: boolean;
  isSecret?: boolean;
  format?: string;
  default?: string;
  choices?: string[];
}

const root = new URL('..', import.meta.url);
const readJson = (file: string) => JSON.parse(readFileSync(new URL(file, root), 'utf8'));
const pkg = readJson('package.json');
const server = readJson('server.json');
const [npmPackage] = server.packages;
const envVars: EnvVar[] = npmPackage.environmentVariables;
const envVar = (name: string): EnvVar => {
  const found = envVars.find((v) => v.name === name);
  if (!found) throw new Error(`${name} is not in server.json`);
  return found;
};

const parse = (env: Record<string, string>) =>
  parseConfig({
    argv: [],
    env,
    knownGroups: ['reservations', 'prices'],
    knownTools: ['bedbooking_rooms_delete'],
  });

describe('server.json agrees with package.json', () => {
  test('the registry name is the mcpName the registry checks on npm', () => {
    expect(pkg.mcpName).toBe(server.name);
    // GitHub login to the registry only allows the io.github.<owner>/ namespace of the repository owner.
    const owner = new URL(server.repository.url).pathname.split('/')[1];
    expect(server.name).toBe(`io.github.${owner}/${pkg.name}`);
  });

  test('it describes the npm package of this version', () => {
    expect(server.packages).toHaveLength(1);
    expect(npmPackage.registryType).toBe('npm');
    expect(npmPackage.registryBaseUrl).toBe('https://registry.npmjs.org');
    expect(npmPackage.identifier).toBe(pkg.name);
    expect(server.version).toBe(pkg.version);
    expect(npmPackage.version).toBe(pkg.version);
    expect(npmPackage.transport).toEqual({ type: 'stdio' });
  });

  test('the package can be published and run with npx', () => {
    expect(pkg.private).toBeUndefined();
    expect(Object.keys(pkg.bin)).toContain(pkg.name);
    expect(pkg.files).toContain('dist');
  });

  test('npm pack and npm publish build dist first, so the package never ships without the CLI', () => {
    // dist/ is not in git: a publish from a fresh clone without a build would ship a package whose bin is missing.
    expect(pkg.bin[pkg.name]).toMatch(/^dist\//);
    expect(pkg.scripts.prepack).toBe('npm run build');
  });

  test('it fits the registry limits', () => {
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.title.length).toBeLessThanOrEqual(100);
    expect(server.$schema).toMatch(
      /^https:\/\/static\.modelcontextprotocol\.io\/schemas\/.+\/server\.schema\.json$/,
    );
    for (const v of envVars) {
      expect(new TextEncoder().encode(v.description).length).toBeLessThanOrEqual(4096);
    }
  });
});

describe('advertised environment variables', () => {
  test('nothing is required: the default is the system credential store and read-only mode', () => {
    expect(envVars.filter((v) => v.isRequired)).toEqual([]);
  });

  test('every password-like variable is marked secret, so clients mask it', () => {
    const secretLooking = envVars.filter((v) => /PASSWORD|SECRET|TOKEN/.test(v.name));
    expect(secretLooking.length).toBeGreaterThan(0);
    for (const v of secretLooking) expect(v.isSecret, v.name).toBe(true);
  });

  test('the plain password and server-only variables are not offered', () => {
    const names = envVars.map((v) => v.name);
    expect(names).not.toContain('BEDBOOKING_PASSWORD');
    expect(names.filter((n) => /SERVER_SECRET|OAUTH|HTTP_/.test(n))).toEqual([]);
  });

  test('every variable is read by the code', () => {
    const sources = ['src/config.ts', 'src/auth/credentials.ts'].map((f) =>
      readFileSync(new URL(f, root), 'utf8'),
    );
    for (const v of envVars) {
      expect(
        sources.some((s) => s.includes(`env.${v.name}`)),
        v.name,
      ).toBe(true);
    }
  });

  test('the credentials pair logs in when nothing is in the credential store', () => {
    const hash = '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8';
    const result = resolveCredentials({
      store: memoryStore(),
      env: {
        [envVar('BEDBOOKING_USERNAME').name]: 'owner@example.com',
        [envVar('BEDBOOKING_PASSWORD_SHA1').name]: hash,
      },
    });
    expect(result.resolved).toEqual({
      credentials: { username: 'owner@example.com', passwordSha1: hash },
      source: 'environment',
    });
  });

  test('every mode choice is accepted and the default is the safe one', () => {
    const mode = envVar('BEDBOOKING_MODE');
    for (const choice of mode.choices ?? []) expect(parse({ BEDBOOKING_MODE: choice }).mode).toBe(choice);
    expect(mode.choices).toContain(mode.default);
    expect(parse({}).mode).toBe(mode.default);
  });

  test('boolean variables accept their advertised default and "true" switches them on', () => {
    const allow = envVar('BEDBOOKING_ALLOW_DESTRUCTIVE');
    const dryRun = envVar('BEDBOOKING_DRY_RUN');
    for (const v of [allow, dryRun]) expect(v.format).toBe('boolean');

    const defaults = parse({ [allow.name]: allow.default!, [dryRun.name]: dryRun.default! });
    expect(defaults.allowDestructive).toBe(false);
    expect(defaults.dryRun).toBe(false);

    const on = parse({ BEDBOOKING_MODE: 'read-write', [allow.name]: 'true', [dryRun.name]: 'true' });
    expect(on.allowDestructive).toBe(true);
    expect(on.dryRun).toBe(true);
  });

  test('the examples in the descriptions are valid values', () => {
    expect(envVar('BEDBOOKING_GROUPS').description).toContain('reservations:rw,prices:ro');
    expect(envVar('BEDBOOKING_DENY_TOOLS').description).toContain('bedbooking_rooms_delete');
    const config = parse({
      BEDBOOKING_MODE: 'read-write',
      [envVar('BEDBOOKING_GROUPS').name]: 'reservations:rw,prices:ro',
      [envVar('BEDBOOKING_DENY_TOOLS').name]: 'bedbooking_rooms_delete',
    });
    expect([...config.groups]).toEqual([
      ['reservations', 'rw'],
      ['prices', 'ro'],
    ]);
    expect([...config.denyTools]).toEqual(['bedbooking_rooms_delete']);
  });
});
