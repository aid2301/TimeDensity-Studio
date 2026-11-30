const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
(async()=>{
 const root=path.resolve('.runtime/tests/appearance-'+Date.now());
 const out=path.resolve('artifacts/settings-flat-review');fs.mkdirSync(out,{recursive:true});
 const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:root};delete env.ELECTRON_RUN_AS_NODE;
 const launch=()=>electron.launch({args:['apps/studio'],env});
 let app=await launch();
 const errors=[];
 try{
 let page=await app.firstWindow();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(String(error)));
 const settings=async()=>{await page.getByRole('button',{name:'06系统设置',exact:true}).click();await page.getByRole('status').filter({hasText:'配置已读取'}).waitFor();};
 await page.evaluate(async()=>{const article=await window.studio.articlesCreate({title:'白色界面测试'});await window.studio.articlesSaveContent(article.id,JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'在简洁的界面里，专注把内容写清楚。'}]}]}));});
 await page.getByRole('button',{name:'04发布日历',exact:true}).click();await page.locator('.cal-chip').first().click();await page.locator('.ProseMirror').waitFor();
 await settings();
 assert.equal(await page.locator('html').getAttribute('data-theme'),'white');
 assert.equal(await page.getByRole('radio').count(),4);
 const geometry=[];const backgrounds=new Set();
 for(const [id,name] of [['white','纯白'],['paper','纸白'],['mist','雾白'],['silver','银白']]){
  console.log('palette',id);await page.getByRole('radio',{name,exact:true}).check();
  assert.equal(await page.locator('html').getAttribute('data-theme'),id);
  backgrounds.add(await page.locator('.shell>aside').evaluate(el=>getComputedStyle(el).backgroundColor));
  for(const [width,height] of [[960,640],[1280,800],[1440,900]]){
   await page.setViewportSize({width,height});
   const frame=await page.evaluate(()=>({outerX:document.documentElement.scrollWidth>innerWidth,outerY:document.documentElement.scrollHeight>innerHeight,theme:document.documentElement.dataset.theme}));
   assert.equal(frame.outerX,false);assert.equal(frame.outerY,false);assert.equal(frame.theme,id);
   for(const name of ['常规与外观','AI 服务','公众号','多端同步','关于与数据']){
    await page.getByRole('tab',{name,exact:true}).click();
    assert.equal(await page.getByRole('tabpanel').count(),1);
    const bounds=await page.locator('.settings-page').evaluate(el=>({x:el.scrollWidth>el.clientWidth,body:el.querySelector('.settings-panel-body').scrollWidth>el.querySelector('.settings-panel-body').clientWidth,left:el.getBoundingClientRect().left,headingLeft:document.querySelector('.workspace>h1').getBoundingClientRect().left}));
    assert.equal(bounds.x,false);assert.equal(bounds.body,false);assert.equal(bounds.left,bounds.headingLeft);
    const tabs=await page.getByRole('tab').evaluateAll(items=>items.map(el=>el.getBoundingClientRect().top));assert(tabs.every(top=>Math.abs(top-tabs[0])<1));
    geometry.push({id,width,name,...bounds});
   }
   await page.getByRole('tab',{name:'常规与外观',exact:true}).click();
   assert.equal(await page.getByRole('radio',{name,exact:true}).isChecked(),true);
  }
  await page.screenshot({path:path.join(out,'settings-'+id+'-1440.png')});
 }
 assert.equal(backgrounds.size,4,'palettes must have distinct backgrounds');
 // Form drafts survive category changes; connection tests use saved credentials only.
 await page.getByRole('tab',{name:'AI 服务',exact:true}).click();
 await page.getByLabel('模型名称',{exact:true}).fill('appearance-test-model');
 await page.getByRole('tab',{name:'公众号',exact:true}).click();
 await page.getByLabel('作者',{exact:true}).fill('本地界面测试');
 await page.getByRole('tab',{name:'AI 服务',exact:true}).click();
 assert.equal(await page.getByLabel('模型名称',{exact:true}).inputValue(),'appearance-test-model');
 assert.equal(await page.getByLabel('API Key',{exact:true}).getAttribute('type'),'password');
 assert(await page.getByRole('button',{name:'测试连接',exact:true}).isDisabled());
 await page.getByRole('button',{name:'保存 AI 设置',exact:true}).click();
 await page.locator('.settings-actions [role=status]').filter({hasText:'AI 设置已保存'}).waitFor();
 assert.equal((await page.evaluate(()=>window.studio.aiSettingsGet())).model,'appearance-test-model');
 await page.setViewportSize({width:1280,height:800});
 await page.screenshot({path:path.join(out,'settings-ai-1280.png')});
 await page.getByRole('tab',{name:'公众号',exact:true}).click();
 assert.equal(await page.getByLabel('作者',{exact:true}).inputValue(),'本地界面测试');
 await page.getByLabel('公众号 AppID').fill('wx' + 'test'.repeat(4));
 await page.getByRole('button',{name:'保存公众号配置',exact:true}).click();
 await page.getByRole('status').filter({hasText:'公众号配置已保存'}).waitFor();
 assert.equal((await page.evaluate(()=>window.studio.wechatSettingsGet())).author,'本地界面测试');
 await page.getByRole('tab',{name:'常规与外观',exact:true}).click();
 await page.getByLabel('显示时区').selectOption('UTC');
 await page.getByRole('button',{name:'保存配置',exact:true}).click();
 await page.getByRole('status').filter({hasText:'已保存到本地数据库'}).waitFor();
 await page.getByRole('radio',{name:'纸白',exact:true}).check();
 // Roving settings tabs and native radios remain keyboard operable.
 await page.getByRole('tab',{name:'常规与外观',exact:true}).focus();
 await page.keyboard.press('ArrowRight');assert.equal(await page.getByRole('tab',{name:'AI 服务',exact:true}).getAttribute('aria-selected'),'true');
 await page.keyboard.press('Home');
 await page.getByRole('radio',{name:'纸白',exact:true}).focus();await page.keyboard.press('ArrowRight');
 assert.equal(await page.locator('html').getAttribute('data-theme'),'mist');
 await app.close();app=await launch();page=await app.firstWindow();
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='mist');
 assert.equal(await page.locator('html').getAttribute('data-theme'),'mist','palette must survive restart');
 await settings();assert.equal(await page.getByLabel('显示时区').inputValue(),'UTC');
 // Invalid cached values safely fall back; blocked storage keeps a clear error.
 await page.evaluate(()=>localStorage.setItem('timedensity.appearance.theme','invalid'));
 await page.reload();await page.getByRole('button',{name:'06系统设置',exact:true}).click();
 assert.equal(await page.locator('html').getAttribute('data-theme'),'white');
 await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new Error('storage unavailable');};});
 await page.locator('.theme-option').filter({hasText:'纸白'}).click();
 await page.getByRole('alert').filter({hasText:'无法保存配色'}).waitFor();
 assert.equal(await page.locator('html').getAttribute('data-theme'),'white');
 assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(out,'geometry.json'),JSON.stringify(geometry,null,2));
 console.log('PASS: 四套白色配色、设置分类三种尺寸无溢出且与页面标题对齐、分类键盘操作与表单保留、AI/公众号/时区保存、配色重启恢复及异常回退；截图 '+out);
 }finally{await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
