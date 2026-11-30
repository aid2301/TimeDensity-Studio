import { build } from 'esbuild';
import { cpSync } from 'node:fs';
await build({entryPoints:['apps/studio/main/index.ts'],bundle:true,platform:'node',format:'cjs',outfile:'apps/studio/dist/main.cjs',external:['electron','better-sqlite3']});
await build({entryPoints:['apps/studio/preload/index.ts'],bundle:true,platform:'node',format:'cjs',outfile:'apps/studio/dist/preload.cjs',external:['electron']});
await build({entryPoints:['tests/core.ts'],bundle:true,platform:'node',format:'cjs',outfile:'apps/studio/dist/tests.cjs',external:['electron','better-sqlite3']});
cpSync('apps/studio/main/gzh-design','apps/studio/dist/gzh-design',{recursive:true});
cpSync('migrations','apps/studio/dist/migrations',{recursive:true});
