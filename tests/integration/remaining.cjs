const {_electron:electron}=require('playwright');const assert=require('node:assert/strict');const path=require('node:path');
(async()=>{
 const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:path.resolve('.runtime/tests/remaining-ui-'+Date.now())};delete env.ELECTRON_RUN_AS_NODE;let app;
 try {
  app=await electron.launch({args:['apps/studio'],env});const page=await app.firstWindow();page.setDefaultTimeout(12000);
  const session=await page.context().newCDPSession(page);await session.send('Emulation.setTimezoneOverride',{timezoneId:'America/Los_Angeles'});
  await page.waitForLoadState('domcontentloaded');assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible())));
  const article=await page.evaluate(async()=>{
   const a=await window.studio.articlesCreate({title:'时区与审稿 UI',plannedAt:'2026-11-04T16:30:00.000Z'});
   await window.studio.articlesSaveContent(a.id,JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'已审稿的原文'}]}]}));
   await window.studio.articlesUpdate(a.id,{status:'writing'});await window.studio.articlesUpdate(a.id,{status:'review'});
   for(const key of ['fact-check','title-review','compliance','originality','final-read'])await window.studio.reviewsSet(a.id,key,true);
   await window.studio.articlesUpdate(a.id,{status:'ready'});return a;
  });
  await page.getByRole('button',{name:'06系统设置',exact:true}).click();await page.getByLabel('显示时区').selectOption('Asia/Shanghai');await page.getByRole('button',{name:'保存配置',exact:true}).click();await page.getByText('已保存到本地数据库',{exact:true}).waitFor();
  await page.getByRole('button',{name:'04发布日历',exact:true}).click();await page.getByRole('row',{name:/时区与审稿 UI/}).getByRole('button',{name:'安排日期'}).click();
  assert.equal(await page.locator('input[type="datetime-local"]').inputValue(),'2026-11-05T00:30');
  await page.getByRole('button',{name:'取消',exact:true}).click();
  await page.getByRole('button',{name:'06系统设置',exact:true}).click();await page.getByLabel('显示时区').selectOption('UTC');await page.getByRole('button',{name:'保存配置',exact:true}).click();await page.getByText('已保存到本地数据库',{exact:true}).waitFor();
  await page.getByRole('button',{name:'04发布日历',exact:true}).click();await page.getByRole('row',{name:/时区与审稿 UI/}).getByRole('button',{name:'安排日期'}).click();
  assert.equal(await page.locator('input[type="datetime-local"]').inputValue(),'2026-11-04T16:30');await page.locator('input[type="datetime-local"]').fill('2026-11-05T12:00');await page.getByRole('button',{name:'保存',exact:true}).click();
  assert.equal((await page.evaluate(id=>window.studio.articlesGet(id),article.id)).plannedAt,'2026-11-05T12:00:00.000Z');
  await page.getByRole('button',{name:'03文章工作室',exact:true}).click();await page.getByText('时区与审稿 UI',{exact:true}).click();await page.locator('.ProseMirror').waitFor();
  assert.equal(await page.locator('.checkline input:checked').count(),5);
  await page.locator('.ProseMirror').fill('审稿后新增的重要内容');await page.getByText('已保存到本地数据库',{exact:true}).waitFor();
  const saved=await page.evaluate(id=>window.studio.articlesGet(id),article.id);assert.equal(saved.status,'review');
  await page.waitForFunction(()=>document.querySelectorAll('.checkline input:checked').length===0);
  assert.equal(await page.getByRole('button',{name:'标记已发布',exact:true}).count(),0);
  console.log('PASS: 隐藏 UI：浏览器模拟洛杉矶时区，设置 Shanghai/UTC 后输入一致、保存转 UTC；已审稿改文后退回 review 并清空勾选');
 } finally {if(app){await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}}
})().catch(e=>{console.error(e);process.exitCode=1});
