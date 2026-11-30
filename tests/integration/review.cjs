const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');const path=require('node:path');const fs=require('node:fs');
(async()=>{
 const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:path.resolve('.runtime/tests/hidden-review-'+Date.now())};delete env.ELECTRON_RUN_AS_NODE;
 const options={args:['apps/studio'],env};let app;
 try {
  app=await electron.launch(options);let page=await app.firstWindow();page.setDefaultTimeout(12000);await page.waitForLoadState('domcontentloaded');console.log('STEP: hidden window loaded');
  assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible())));
  const [a,b]=await page.evaluate(async()=>{
   const a=await window.studio.articlesCreate({title:'稿件 A'}),b=await window.studio.articlesCreate({title:'稿件 B'});
   await window.studio.articlesSaveContent(a.id,JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'A 的原稿'}]}]}));
   await window.studio.articlesSaveContent(b.id,JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'B 的原稿'}]}]}));return [a,b];
  });
  await page.getByRole('button',{name:'03文章工作室',exact:true}).click();
  console.log('STEP: seed ready');
  await page.getByText('稿件 A',{exact:true}).click();await page.locator('.ProseMirror').waitFor();
  const title=page.locator('.title-input');await title.fill('A 只改标题');
  console.log('STEP: title changed');
  await page.getByText('稿件 B',{exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.title-input')?.value==='稿件 B');
  let persisted=await page.evaluate(id=>window.studio.articlesGet(id),a.id);
  assert.equal(persisted.title,'A 只改标题');assert.equal(persisted.contentPlain,'A 的原稿');
  // Use the renderer protocol only, no native mouse/keyboard automation.
  console.log('STEP: switch persisted');
  await page.locator('.ProseMirror').fill('B 的修改，不等防抖');
  await page.getByRole('button',{name:'01首页',exact:true}).click();
  await page.getByRole('button',{name:'03文章工作室',exact:true}).click();
  assert.equal(await page.locator('.ProseMirror').textContent(),'B 的修改，不等防抖');
  console.log('STEP: page navigation preserved');
  await page.evaluate(()=>{window.removeFlushBlocker=window.studio.onFlush(async()=>false);});
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
  await page.waitForTimeout(200);assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
  console.log('STEP: failed flush blocks close');
  await page.evaluate(()=>window.removeFlushBlocker());
  await page.locator('.ProseMirror').fill('退出前最后一个字！');
  await Promise.all([app.waitForEvent('close'),app.evaluate(({BrowserWindow})=>{BrowserWindow.getAllWindows()[0].close();})]);
  app=await electron.launch(options);page=await app.firstWindow();
  persisted=await page.evaluate(id=>window.studio.articlesGet(id),b.id);assert.equal(persisted.contentPlain,'退出前最后一个字！');
  await app.close();app=null;
  fs.writeFileSync(path.join(env.STUDIO_DEV_ROOT,'state/maintenance.lock'),'test lock');
  const {spawn}=require('node:child_process');const executable=require('electron');
  const child=spawn(executable,['apps/studio'],{env,windowsHide:true,stdio:'ignore'});
  const blocked=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{child.kill();reject(Error('maintenance lock did not stop GUI startup'));},10000);child.once('exit',code=>{clearTimeout(timer);resolve(code);});});
  assert.equal(blocked,1);fs.unlinkSync(path.join(env.STUDIO_DEV_ROOT,'state/maintenance.lock'));
  fs.writeFileSync(path.join(env.STUDIO_DEV_ROOT,'state/transactions/tx-review.json'),JSON.stringify({State:'InProgress'}));
  const pending=spawn(executable,['apps/studio'],{env,windowsHide:true,stdio:'ignore'});
  const pendingExit=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.kill();reject(Error('unfinished transaction did not block startup'));},10000);pending.once('exit',code=>{clearTimeout(timer);resolve(code);});});
  assert.equal(pendingExit,1);fs.unlinkSync(path.join(env.STUDIO_DEV_ROOT,'state/transactions/tx-review.json'));
  console.log('PASS: 维护锁或未完成事务存在时隐藏主程序拒绝启动，不弹窗');
  console.log('PASS: 隐藏窗口不显示；切稿仅改标题保留原文；切页不丢草稿；保存失败取消关闭；立即关闭真实 flush 后重启保留末字');
 } finally {if(app) {await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}}
})().catch(e=>{console.error(e);process.exitCode=1;});
