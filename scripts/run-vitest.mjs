// Starts vitest from a working directory with a canonical drive letter.
//
// On Windows a shell can sit in "c:\project" while Node resolves modules as
// "C:\project". Vitest then loads itself twice and every test file fails with
// "failed to find the current suite". Normalizing the directory avoids that.

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Upper-cases a Windows drive letter; leaves every other path untouched. */
export function normalizeDriveLetter(path) {
  return /^[a-z]:[\\/]/.test(path) ? path[0].toUpperCase() + path.slice(1) : path;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const require = createRequire(import.meta.url);
  // The entry point must use the same spelling as the working directory.
  const vitestCli = normalizeDriveLetter(join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs'));
  const result = spawnSync(process.execPath, [vitestCli, ...process.argv.slice(2)], {
    cwd: normalizeDriveLetter(process.cwd()),
    stdio: 'inherit',
  });
  process.exitCode = result.status ?? 1;
}
