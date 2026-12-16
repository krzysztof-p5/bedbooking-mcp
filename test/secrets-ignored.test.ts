import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/**
 * Config files with secrets (BEDBOOKING_SERVER_SECRET, the password hash) must never be
 * committable or copied into the image. docs/REMOTE.md tells the owner to create
 * deploy/bedbooking.env inside the clone, so that exact path is checked.
 */

const root = new URL('..', import.meta.url);

function ignoredByGit(path: string): boolean {
  try {
    // --no-index: the answer must not depend on whether the file happens to be tracked.
    execFileSync('git', ['check-ignore', '--quiet', '--no-index', path], { cwd: root, stdio: 'ignore' });
    return true;
  } catch (error) {
    if ((error as { status?: number }).status === 1) return false;
    throw error;
  }
}

describe('secret config files stay out of the repository and the image', () => {
  test.each(['deploy/bedbooking.env', 'bedbooking.env', '.env', '.env.production', 'deploy/.env'])(
    'git ignores %s',
    (path) => {
      expect(ignoredByGit(path)).toBe(true);
    },
  );

  test.each(['deploy/bedbooking.env.example', '.env.example'])('git keeps the example %s', (path) => {
    expect(ignoredByGit(path)).toBe(false);
  });

  test('the Docker build context leaves out env files and the deploy directory', () => {
    const lines = readFileSync(new URL('.dockerignore', root), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim());
    expect(lines).toEqual(expect.arrayContaining(['*.env', '.env', '.env.*', 'deploy']));
  });
});
