const { _electron: electron }=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
 const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:path.resolve('.runtime/tests/calendar-'+Date.now())};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['apps/studio'],env});
 try {
  const page=await app.firstWindow();
  const title='历史日期回归：这是一篇标题足够长、需要日历别名的文章';
  const id=await page.evaluate(async title=>{const a=await window.studio.articlesCreate({title});return a.id;},title);
  await page.getByRole('button',{name:'04发布日历',exact:true}).click();
  await page.getByLabel('查看日期',{exact:true}).fill('2025-01-01');
  assert.equal(await page.locator('.cal-day button').count(),0);
  const register=page.getByRole('button',{name:'登记排期 / 发布',exact:true});
  await register.click();
  assert.equal(await page.getByLabel('登记日期').inputValue(),'2025-01-01');
  await page.getByLabel('登记文章',{exact:true}).selectOption(id);
  await page.getByRole('button',{name:'保存登记',exact:true}).click();
  await page.locator('.modal').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(id=>window.studio.articlesGet(id).then(a=>a.plannedAt),id),'2025-01-01T12:30:00.000Z');
  const planned=page.locator('[data-date="2025-01-01"] .cal-chip');
  assert.equal(await planned.textContent(),title);
  await page.getByRole('button',{name:'设置别名',exact:true}).click();
  await page.getByRole('textbox',{name:'日历别名'}).fill('历史回归');
  await page.getByRole('button',{name:'保存别名'}).click();
  await page.locator('.modal').waitFor({state:'hidden'});
  assert.equal(await planned.textContent(),'历史回归');
  assert((await planned.getAttribute('title')).startsWith(title));
  assert.equal(await page.evaluate(id=>window.studio.articlesGet(id).then(a=>a.title),id),title);
  await page.reload();
  await page.getByRole('button',{name:'04发布日历',exact:true}).click();
  await page.getByLabel('查看日期',{exact:true}).fill('2025-01-01');
  await planned.waitFor();
  assert.equal(await planned.textContent(),'历史回归');
  await page.evaluate(async id=>{await window.studio.articlesUpdate(id,{status:'writing'});await window.studio.articlesUpdate(id,{status:'review'});for(const key of ['fact-check','title-review','compliance','originality','final-read'])await window.studio.reviewsSet(id,key,true);await window.studio.articlesUpdate(id,{status:'ready'});},id);
  await page.getByRole('button',{name:'01首页',exact:true}).click();await page.getByRole('button',{name:'04发布日历',exact:true}).click();
  await register.click();await page.getByLabel('登记日期').fill('2025-01-02');await page.getByLabel('登记类型').selectOption('publish');await page.getByLabel('登记文章',{exact:true}).selectOption(id);await page.getByRole('button',{name:'保存登记',exact:true}).click();await page.locator('.modal').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(id=>window.studio.articlesGet(id).then(a=>a.publishedAt),id),'2025-01-02T12:30:00.000Z');
  assert.equal(await page.locator('[data-date="2025-01-02"] .cal-chip').count(),1);
  assert.equal(await page.locator('[data-date="2025-01-01"] .cal-chip').count(),0);
  assert.equal(await page.getByLabel('查看日期',{exact:true}).inputValue(),'2025-01-02');
  assert.equal(await page.locator('[data-date="2025-01-02"] .cal-chip').textContent(),'历史回归');
  for(const [width,height] of [[960,640],[1440,900]]){
    await page.setViewportSize({width,height});
    const frame=await page.locator('.cal-week').evaluate(week=>({
      columnWidths:[...week.children].map(day=>day.getBoundingClientRect().width),
      overflow:week.closest('.page-content').scrollWidth>week.closest('.page-content').clientWidth,
    }));
    assert(Math.max(...frame.columnWidths)-Math.min(...frame.columnWidths)<1);
    assert.equal(frame.overflow,false);
  }
  await page.evaluate(id=>window.studio.articlesUpdate(id,{status:'archived'}),id);
  await page.getByRole('button',{name:'01首页',exact:true}).click();await page.getByRole('button',{name:'04发布日历',exact:true}).click();
  await page.getByRole('button',{name:/查看归档/}).click();await page.getByRole('button',{name:'取消归档',exact:true}).click();
  await page.getByRole('button',{name:/查看归档（0）/}).waitFor();
  assert.equal(await page.evaluate(id=>window.studio.articlesGet(id).then(a=>a.status),id),'published');
  await page.getByRole('button',{name:'编辑别名',exact:true}).click();
  await page.getByRole('textbox',{name:'日历别名'}).fill('');
  await page.getByRole('button',{name:'保存别名'}).click();
  await page.locator('.modal').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(id=>window.studio.calendarArticles().then(list=>list.find(a=>a.id===id).calendarAlias),id),null);
  console.log('PASS: 顶部登记、计划与实际日期、七列等宽、别名保存与清除、归档与取消归档');
 } finally {await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
