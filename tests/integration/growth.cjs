const {_electron:electron}=require('playwright');const http=require('node:http');const path=require('node:path');const fs=require('node:fs');const assert=require('node:assert/strict');
(async()=>{
 const work=path.resolve('.runtime/tests/growth-ui-'+Date.now());fs.mkdirSync(work,{recursive:true});let requests=0,systems=[],users=[];
 const server=http.createServer((req,res)=>{let body='';req.on('data',c=>body+=c);req.on('end',()=>{requests++;const data=JSON.parse(body);systems.push(data.messages.map(m=>m.content).join('\n'));users.push(data.messages.find(m=>m.role==='user').content);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify([{title:'AI推荐：周报跟做系列',audience:'职场新人',painPoint:'周报写得慢',angle:'真实步骤',materialBasis:'用三群进度汇总示范表格去重',needsVerification:'自行测试每个步骤',recommendationReason:'解决高频问题',growthAction:'关注后持续获得系列教程'},{title:'AI推荐：整理资料清单',audience:'职场新人',painPoint:'资料杂乱',angle:'清单跟做',needsVerification:'测试工具能力',recommendationReason:'问题具体',growthAction:'每周一个练习'}])}}]}));});});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let app;
 try{
  const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:work};delete env.ELECTRON_RUN_AS_NODE;app=await electron.launch({args:['apps/studio'],env});const page=await app.firstWindow();
  await page.getByRole('button',{name:'05运营数据',exact:true}).click();await page.getByLabel('粉丝总量').fill('99');await page.getByRole('button',{name:'录入',exact:true}).click();await page.locator('.toast').filter({hasText:'已录入'}).waitFor();assert.equal(await page.locator('progress').getAttribute('value'),'99');
  await page.getByRole('button',{name:'01首页',exact:true}).click();await page.getByRole('heading',{name:'当前优先：达到首个100粉丝'}).waitFor();
  await page.evaluate(async port=>{await window.studio.aiSettingsSet({baseUrl:`http://127.0.0.1:${port}/v1`,model:'local-test',timeoutMs:10000,temperature:0.5,apiKey:'synthetic-local-only'});await window.studio.topicsCreate({title:'原有选题不覆盖',audience:'新人',category:'工具实测'});},server.address().port);
  const reference = {url:'https://example.com/weekly-report', title:'周报案例', content:'原表用任务编号去重，并保留最近一次更新。', truncated:false};
  const question = '如何从三个群汇总项目进度？希望用现有表格，不安装插件。';
  await app.evaluate(({ipcMain}, source)=>{
    ipcMain.removeHandler('reference:fetch');
    ipcMain.handle('reference:fetch',(_event,url)=>{
      if (url !== source.url) throw new Error('未能读取网页');
      return source;
    });
  }, reference);
  await page.getByRole('button',{name:'02选题中心',exact:true}).click();
  await page.getByText('主主题：AI 工具分享、AI 探讨与实用应用', {exact:true}).waitFor();
  assert.equal(requests,0);
  await page.getByRole('row',{name:/原有选题不覆盖/}).getByRole('button',{name:'AI推荐',exact:true}).click();
  const link = page.getByLabel('参考链接（可选）');
  await page.getByLabel('补充问题 / 素材（可选）').fill(question);
  await link.fill('https://example.com/unavailable');
  await page.getByRole('button',{name:'生成AI推荐'}).click();
  await page.getByText(/无法读取参考链接的正文/).waitFor();
  assert.equal(requests,0);
  await link.fill(reference.url);
  await page.getByRole('button',{name:'生成AI推荐'}).click();
  await page.getByRole('heading',{name:'AI推荐：周报跟做系列'}).waitFor();
  await page.getByText('素材依据：用三群进度汇总示范表格去重').waitFor();
  assert.match(systems[0],/当前99粉丝/);
  const submitted = JSON.parse(users[0]);
  assert.equal(submitted['账号主主题'], 'AI 工具分享、AI 探讨与实用应用');
  assert.equal(submitted['本次补充问题和素材'], question);
  assert.deepEqual(submitted['参考文章'], reference);
  assert.equal(submitted['已有选题背景'].title, '原有选题不覆盖');
  assert.equal((await page.evaluate(()=>window.studio.topicsList())).length,1);await page.getByRole('button',{name:'加入选题库',exact:true}).first().click();await page.getByRole('button',{name:'已加入选题库'}).waitFor();await page.getByRole('button',{name:'加入选题库',exact:true}).click();await page.getByRole('button',{name:'关闭',exact:true}).click();
  const list=await page.evaluate(()=>window.studio.topicsList());assert.equal(list.length,3);assert(list.some(t=>t.title==='原有选题不覆盖'&&t.audience==='新人'));assert.equal(list.find(t=>t.title==='AI推荐：周报跟做系列').category,'工具实测');
  assert.match(list.find(t=>t.title==='AI推荐：周报跟做系列').sourceNote,/素材依据：用三群进度汇总示范表格去重/);
  await page.getByRole('button',{name:'05运营数据',exact:true}).click();await page.getByLabel('粉丝总量').fill('100');await page.getByRole('button',{name:'录入',exact:true}).click();await page.getByRole('heading',{name:'粉丝增长与留存'}).waitFor();
  await page.getByRole('button',{name:'02选题中心',exact:true}).click();await page.getByRole('button',{name:'调整账号定位'}).click();await page.getByLabel('目标读者',{exact:true}).selectOption('creator');await page.getByRole('button',{name:'保存账号定位',exact:true}).click();await page.getByRole('button',{name:'AI推荐选题',exact:true}).click();await page.getByRole('button',{name:'生成AI推荐'}).click();await page.getByRole('heading',{name:'AI推荐：周报跟做系列'}).waitFor();assert.match(systems[1],/当前100粉丝，已达到/);assert.match(users[1],/内容创作者/);assert.match(users[1],/不承诺流量或收益/);await page.getByRole('button',{name:'关闭',exact:true}).click();
  for(const [width,height] of [[1280,800],[1440,900]]){await page.setViewportSize({width,height});for(const nav of ['02选题中心','05运营数据']){await page.getByRole('button',{name:nav,exact:true}).click();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(work,`${nav}-${width}.png`),fullPage:true});}}
  await app.close();app=await electron.launch({args:['apps/studio'],env});const reopened=await app.firstWindow();await reopened.getByRole('button',{name:'05运营数据',exact:true}).click();await reopened.getByRole('heading',{name:'粉丝增长与留存'}).waitFor();assert.equal((await reopened.evaluate(()=>window.studio.dashboardInfo())).followersTotal,100);
  const second=require('node:child_process').spawnSync(require('electron'),['apps/studio'],{env,timeout:10000});assert.equal(second.status,0);assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
  fs.writeFileSync(path.join(work,'report.json'),JSON.stringify({ok:true,work,requests,checks:['99/100目标切换','新/旧选题AI推荐','逐条采纳与不覆盖原选题','无自动联网请求','双分辨率与持久化'],visibleWindows:false},null,2));console.log('PASS: growth hidden UI '+work);
 }finally{if(app)await app.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
