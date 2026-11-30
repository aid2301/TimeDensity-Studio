import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
const inputs=['tools/publish/worker.py','tools/publish/build_article.py','tools/publish/editorial_normalize.py',...fs.readdirSync('assets/publish-suite').map(n=>'assets/publish-suite/'+n)];
const stamp=crypto.createHash('sha256');for(const file of inputs)stamp.update(file).update(fs.readFileSync(file));const key=stamp.digest('hex');
const out='.runtime/publish-worker',exe=out+'/EditorialBuilder.exe',cache=out+'/source.sha256';
if(fs.existsSync(exe)&&fs.existsSync(cache)&&fs.readFileSync(cache,'utf8')===key){console.log('Local template component is current');process.exit(0);}
fs.mkdirSync(out,{recursive:true});
const result=spawnSync('python',['-m','PyInstaller','--noconfirm','--onefile','--name','EditorialBuilder','--distpath',out,'--workpath','.runtime/publish-worker-build','--specpath','.runtime','--add-data',path.resolve('assets/publish-suite')+';assets/publish-suite','tools/publish/worker.py'],{stdio:'inherit',windowsHide:true});
if(result.status!==0)throw Error('本地模板组件构建失败；开发环境需安装 Python、Pillow 与 PyInstaller');
fs.writeFileSync(cache,key);
