import fs from 'node:fs';import path from 'node:path';import {extractAll,createPackageWithOptions} from '@electron/asar';
const [source,destination,mode]=process.argv.slice(2);const out=path.resolve(destination||'');
if(!source||!out.startsWith(path.resolve('.runtime/tests')+path.sep)||fs.existsSync(out))throw Error('必须提供全新隔离测试目录');
fs.cpSync(source,out,{recursive:true});const extracted=out+'-contents';extractAll(path.join(out,'resources/app.asar'),extracted);
const infoPath=path.join(extracted,'app-version.json');const info=JSON.parse(fs.readFileSync(infoPath,'utf8'));Object.assign(info,{appVersion:'1.0.4',schemaTarget:4,schemaReadMin:4,schemaReadMax:4,schemaWriteMin:4,schemaWriteMax:4,productionReady:false,stage:'test-fixture'});fs.writeFileSync(infoPath,JSON.stringify(info));
fs.writeFileSync(path.join(extracted,'dist/migrations/003_probe.sql'),"CREATE TABLE upgrade_probe(value TEXT); INSERT INTO upgrade_probe VALUES ('step 3 committed');");
fs.writeFileSync(path.join(extracted,'dist/migrations/004_probe.sql'),mode==='failure'?'THIS IS AN INTENTIONAL MIGRATION ERROR;':"CREATE TABLE upgrade_probe4(value TEXT); INSERT INTO upgrade_probe4 VALUES ('step 4 committed');");
await createPackageWithOptions(extracted,path.join(out,'resources/app.asar'),{unpack:'**/*.node'});
console.log(JSON.stringify({ok:true,mode,out,version:'1.0.4',schemaTarget:4}));
