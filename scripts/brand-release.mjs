import fs from 'node:fs';import path from 'node:path';import {extractFile,extractAll,createPackageWithOptions} from '@electron/asar';
const root=path.resolve(process.argv[2]||'');
if(!root.startsWith(path.resolve('.runtime')+path.sep)||fs.existsSync(path.join(root,'data')))throw Error('需要.runtime内无业务数据的发行副本');
// Native .NET single-file tools must be rebuilt with ApplicationIcon: resource editors can break bundle offsets.
// Preserve the vendor PE; the old bundled resource editor can produce an invalid executable.
fs.copyFileSync('node_modules/electron/dist/electron.exe',path.join(root,'app/releases/1.0.3/TimeDensityApp.exe'));
const resources=path.join(root,'app/releases/1.0.3/resources');
fs.copyFileSync('assets/app-icon.ico',path.join(resources,'app.ico'));
const configuredIcon='icon: require("node:path").join(process.resourcesPath, "app.ico")';
if(extractFile(path.join(resources,'app.asar'),'dist/main.cjs').toString().includes(configuredIcon)) {
  console.log('Updated Electron EXE/resource icon; existing window configuration and ASAR preserved');
  process.exit(0);
}
const extracted=path.join(path.dirname(root),'asar-icon-'+Date.now());
extractAll(path.join(resources,'app.asar'),extracted);
const main=path.join(extracted,'dist/main.cjs');let code=fs.readFileSync(main,'utf8');
if(!code.includes('.BrowserWindow({ show:'))throw Error('未找到唯一窗口配置，不修改未知版本');
code=code.replace('.BrowserWindow({ show:', '.BrowserWindow({ icon: require("node:path").join(process.resourcesPath, "app.ico"), show:');fs.writeFileSync(main,code);
await createPackageWithOptions(extracted,path.join(resources,'app.asar'),{unpack:'**/*.node'});
console.log('Patched Electron EXE and explicit window icon in isolated release');
