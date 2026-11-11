import { describe, expect, test } from 'vitest';
import { normalizeDriveLetter } from '../scripts/run-vitest.mjs';

describe('normalizeDriveLetter', () => {
  test('upper-cases a lowercase Windows drive letter', () => {
    expect(normalizeDriveLetter('c:\\workspace\\bedbooking-mcp')).toBe('C:\\workspace\\bedbooking-mcp');
    expect(normalizeDriveLetter('d:/projects/x')).toBe('D:/projects/x');
  });

  test('leaves canonical, POSIX and relative paths unchanged', () => {
    for (const path of ['C:\\workspace', '/home/user/project', 'relative/dir', 'c:relative', '']) {
      expect(normalizeDriveLetter(path)).toBe(path);
    }
  });
});
