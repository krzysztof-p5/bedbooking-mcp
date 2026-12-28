import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

/**
 * Apache refuses to start ("Invalid command") when the config uses a directive from a module that is not
 * enabled, so every active directive must come from a module the guide tells the user to enable.
 */

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

const MODULE_OF: [RegExp, string][] = [
  [/^SSL/, 'ssl'],
  [/^Proxy/, 'proxy'],
  [/^(Request)?Header$/, 'headers'],
  [/^Rewrite/, 'rewrite'],
];
const CORE = ['ServerName'];

test.each(['docs/DEPLOY.md', 'docs/DEPLOY_PL.md'])(
  '%s enables every module the Apache config needs',
  (file) => {
    const enabled = /^sudo a2enmod (.+)$/m.exec(read(file))?.[1]?.trim().split(/\s+/) ?? [];
    const config = read('deploy/apache/bedbooking-mcp.conf');
    const directives = [...config.matchAll(/^\s*([A-Za-z]\w*)/gm)].map((m) => m[1]!);
    expect(directives).toContain('ProxyPass');
    const needed = directives
      .filter((name) => !CORE.includes(name))
      .map((name) => MODULE_OF.find(([pattern]) => pattern.test(name))?.[1] ?? `unknown module of ${name}`);
    if (/^\s*ProxyPass\s+\S+\s+http:/m.test(config)) needed.push('proxy_http');
    expect(enabled).toEqual(expect.arrayContaining([...new Set(needed)]));
  },
);
