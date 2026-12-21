import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/**
 * The systemd guide creates the user and folders that the unit file refers to. If the names drift apart,
 * the service does not start; if they are just "bedbooking", they look like the vendor's own software.
 */

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const unit = read('deploy/systemd/bedbooking-mcp.service');
const setting = (name: string) => new RegExp(`^${name}=(\\S+)`, 'm').exec(unit)?.[1];

describe.each(['docs/DEPLOY.md', 'docs/DEPLOY_PL.md'])('systemd names in %s', (file) => {
  const guide = read(file);
  const lines = guide.split(/\r?\n/);

  test('the guide creates the user the unit runs as, with the home folder the unit uses', () => {
    const [, home, user] = /useradd .*--home-dir (\S+) .* (\S+)$/m.exec(guide) ?? [];
    expect(user).toBe('bedbooking-mcp');
    expect(setting('User')).toBe(user);
    expect(setting('WorkingDirectory')).toBe(`${home}/bedbooking-mcp`);
    expect(guide).toMatch(new RegExp(`git clone .* ${setting('WorkingDirectory')}$`, 'm'));
  });

  test('no command uses a user or folder named just "bedbooking"', () => {
    const bare = /(?:\/home\/|~|-[ugo] |chown )bedbooking(?![\w-])/;
    expect(lines.filter((line) => bare.test(line))).toEqual([]);
  });
});
