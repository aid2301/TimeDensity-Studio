const { _electron: electron }=require('playwright');
const assert=require('node:assert/strict');const path=require('node:path');const fs=require('node:fs');
(async()=>{
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;env.STUDIO_BACKGROUND_TEST='1';env.STUDIO_DEV_ROOT=path.resolve('.runtime/tests/ui-'+Date.now());
 const executable=process.env.STUDIO_TEST_EXE;
 if(executable)throw Error('打包版界面测试可能显示窗口，本轮禁止；使用 --self-check 后台验证');
 const options=executable?{executablePath:executable,args:[],env}:{args:['apps/studio'],env};
 const evidence=path.resolve('.runtime/tests/evidence-'+Date.now());fs.mkdirSync(evidence,{recursive:true});
 let app=await electron.launch(options);let page=await app.firstWindow();await page.getByRole('button',{name:'06系统设置'}).click();
 await page.getByRole('status').filter({hasText:'配置已读取'}).waitFor();
 const info=await page.evaluate(()=>window.studio.info());
 const versionInfo=JSON.parse(fs.readFileSync(path.resolve('apps/studio/app-version.json'),'utf8'));
 assert.equal(info.schema,versionInfo.schemaTarget);assert.equal(info.version,versionInfo.appVersion);assert.equal(info.stage,versionInfo.stage);
 const target=info.timezone==='UTC'?'Asia/Shanghai':'UTC';
 await page.getByLabel('显示时区').selectOption(target);await page.getByRole('button',{name:'保存配置',exact:true}).click();await page.getByRole('status').filter({hasText:'已保存到本地数据库'}).waitFor();
 await assert.rejects(page.evaluate(()=>window.studio.saveTimezone('bogus')));
 for(const [width,height] of [[1440,900],[1280,800]]){
   await page.setViewportSize({width,height});
   for(const label of ['01首页','02选题中心','03文章工作室','04发布日历','05运营数据','06系统设置']){await page.getByRole('button',{name:label,exact:true}).click();assert.equal(await page.locator('h1').count(),1);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));}
   await page.screenshot({path:path.join(evidence,`settings-${width}.png`),fullPage:true});
 }
 assert.equal(await page.evaluate(()=>typeof window.require),'undefined');
 await page.getByRole('button',{name:'01首页',exact:true}).click();await page.screenshot({path:path.join(evidence,'home.png'),fullPage:true});
 await app.close();
 app=await electron.launch(options);page=await app.firstWindow();await page.getByRole('button',{name:'06系统设置'}).click();await page.getByRole('status').filter({hasText:'配置已读取'}).waitFor();assert.equal(await page.getByLabel('显示时区').inputValue(),target);
 const actual=await app.evaluate(({app})=>({userData:app.getPath('userData'),sessionData:app.getPath('sessionData'),logs:app.getPath('logs'),crashes:app.getPath('crashDumps')}));
 for(const p of Object.values(actual))assert(p.startsWith(info.dataPath+path.sep));
 await app.close();console.log(JSON.stringify({result:'PASS',tests:['六页真实点击','双分辨率无水平溢出','配置真实保存并重启保留','非法 IPC 参数拒绝','renderer 无 Node','Electron 持久路径在 data 内'],info,actual,evidence},null,2));
})().catch(e=>{console.error(e);process.exit(1)});

// ===== P2 全流程（在同一个测试根上继续）=====
(async()=>{
  const assert=require('node:assert/strict');const path=require('node:path');const fs=require('node:fs');
  const { _electron: electron } = require('playwright');
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;env.STUDIO_BACKGROUND_TEST='1';env.STUDIO_DEV_ROOT=path.resolve('.runtime/tests/ui-p2-'+Date.now());
  const options={args:['apps/studio'],env};
  let app=await electron.launch(options);let page=await app.firstWindow();
  const step=(m)=>console.log('STEP: '+m);
  // 仪表盘空状态
  await page.getByRole('button',{name:'01首页',exact:true}).click();
  step('dashboard empty state visible');
  await page.getByText('还没有文章',{exact:false}).first().waitFor();
  // 建选题
  await page.getByRole('button',{name:'02选题中心',exact:true}).click();
  await page.getByRole('button',{name:'新建选题'}).click();
  await page.getByLabel('标题').fill('UI 流程测试选题');
  await page.getByLabel('栏目').fill('工具实测');
  await page.getByRole('button',{name:'保存'}).click();
  await page.getByRole('cell',{name:'UI 流程测试选题'}).waitFor();
  step('topic created');
  // 转入文章
  await page.getByRole('row',{name:/UI 流程测试选题/}).getByRole('button',{name:'转入文章'}).click();
  await page.locator('.ProseMirror').waitFor();
  step('converted to article, editor visible');
  // 编辑并等待真实保存
  await page.locator('.ProseMirror').click();
  await page.keyboard.type('第一段：这是通过 UI 测试写入的正文。');
  await page.getByText('已保存到本地数据库').waitFor({timeout:15000});
  step('autosave persisted');
  const wordCount=await page.locator('.save-state + .muted').textContent();
  if(!wordCount || !wordCount.includes('字')) throw new Error('word count missing');
  // 导出 Markdown
  await page.getByRole('button',{name:'导出 MD'}).click();
  await page.getByText(/已导出 .*\.md/).waitFor({timeout:15000});
  const root=env.STUDIO_DEV_ROOT;
  const exportsDir=path.join(root,'data','exports');
  const files=fs.readdirSync(exportsDir);
  if(files.length!==1||!files[0].endsWith('.md')) throw new Error('export file missing: '+files.join(','));
  const content=fs.readFileSync(path.join(exportsDir,files[0]),'utf8');
  if(!content.includes('这是通过 UI 测试写入的正文')) throw new Error('export content mismatch');
  step('export verified: '+files[0]);
  await app.close();
  // 重启后内容仍在
  app=await electron.launch(options);page=await app.firstWindow();
  await page.getByRole('button',{name:'01首页',exact:true}).click();
  await page.getByRole('cell',{name:'UI 流程测试选题（测试稿）'}).or(page.getByText('UI 流程测试选题',{exact:false}).first()).waitFor();
  step('restart: dashboard shows article');
  await page.getByRole('button',{name:'03文章工作室',exact:true}).click();
  await page.getByText('UI 流程测试选题',{exact:false}).first().click();
  await page.locator('.ProseMirror').waitFor();
  const text=await page.locator('.ProseMirror').textContent();
  if(!text.includes('这是通过 UI 测试写入的正文')) throw new Error('content lost after restart: '+text);
  step('restart: editor content persisted');
  await app.close();
  console.log('UI-P2 FLOW PASS');
})().catch(e=>{console.error(e);process.exit(1);});
