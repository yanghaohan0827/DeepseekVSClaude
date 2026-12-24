// 将 src/game/data/claudeMoveset.ts 导出为纯 JSON：node scripts/export-moveset.mjs
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname ?? new URL('.', import.meta.url).pathname, '..');
const outDir = resolve(root, 'node_modules/.cache/moveset');
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, 'package.json'), '{"type":"module"}');

execSync(
  `npx tsc src/game/data/claudeMoveset.ts --outDir "${outDir}" --module esnext --target es2022 --moduleResolution bundler --skipLibCheck --strict`,
  { cwd: root, stdio: 'inherit' },
);

const mod = await import(pathToFileURL(resolve(outDir, 'claudeMoveset.js')).href);
const target = resolve(root, 'src/game/data/claude.moveset.json');
writeFileSync(target, JSON.stringify(mod.CLAUDE_MOVESET, null, 2) + '\n', 'utf8');
console.log('written', target);
