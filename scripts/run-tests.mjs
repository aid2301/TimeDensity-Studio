import {spawnSync} from 'node:child_process';
import electron from 'electron';
import path from 'node:path';
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;env.STUDIO_TEST_NODE=process.execPath;env.STUDIO_DEV_ROOT=path.resolve('.runtime/tests/harness-'+Date.now());
const r=spawnSync(electron,['apps/studio','--core-tests'],{stdio:'inherit',env});process.exit(r.status??1);
