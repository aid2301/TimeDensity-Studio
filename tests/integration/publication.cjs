const {_electron:electron}=require('playwright');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
(async()=>{
 const work=path.resolve('.runtime/tests/publication-ui-'+Date.now());const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:work};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['apps/studio'],env});
 try{
 const page=await app.firstWindow();await page.setViewportSize({width:1440,height:900});const out=path.resolve('artifacts/publication-review');fs.mkdirSync(out,{recursive:true});
 const id=await page.evaluate(async()=>{const a=await window.studio.articlesCreate({title:'让每一篇文章都清楚好读',summary:'原文与配套封面一起检查'});await window.studio.articlesSaveContent(a.id,JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'原文保持完整，模板只处理排版。'}]},{type:'heading',attrs:{level:2},content:[{type:'text',text:'从具体问题开始'}]},{type:'paragraph',content:[{type:'text',text:'这是带加粗的重点。',marks:[{type:'bold'}]}]}]}));return a.id;});
 const before=await page.evaluate(id=>window.studio.articlesGet(id),id);
 await page.getByRole('button',{name:'03文章工作室',exact:true}).click();await page.getByLabel('切换文章').selectOption(id);await page.locator('.ProseMirror').waitFor();await page.getByRole('button',{name:'推送到公众号',exact:true}).click();
 await page.getByRole('button',{name:'对照套件示例',exact:true}).click();const frame=page.frameLocator('iframe[title="发布稿预览"]');await frame.locator('h1').waitFor();assert(await page.getByRole('button',{name:'推送到草稿箱',exact:true}).isVisible());assert(await page.getByRole('button',{name:'推送到草稿箱',exact:true}).isDisabled());
 await page.getByRole('button',{name:'677px',exact:true}).click();
 assert.equal(await frame.locator('h2').count(),5);assert.equal(await frame.locator('script').count(),0);
 await frame.locator('body').screenshot({path:path.join(out,'sample-677.png')});await page.screenshot({path:path.join(out,'suite-sample.png')});
 for(const width of [320,375]){await page.getByRole('button',{name:width+'px',exact:true}).click();assert(await frame.locator('body').evaluate(el=>el.scrollWidth<=el.ownerDocument.documentElement.clientWidth));await frame.locator('body').screenshot({path:path.join(out,'sample-'+width+'.png')});}
 await page.getByRole('button',{name:'生成封面并预览',exact:true}).click();await frame.getByText('原文保持完整，模板只处理排版。',{exact:true}).waitFor();assert(await page.getByRole('button',{name:'推送到草稿箱',exact:true}).isDisabled());
 const image=await page.locator('.publication-cover').evaluate(img=>({w:img.naturalWidth,h:img.naturalHeight}));assert.deepEqual(image,{w:900,h:384});
 await page.locator('summary').filter({hasText:'章节内容与卡片'}).click();await page.locator('.editorial-section>summary').first().click();await page.getByLabel('第1章第1块类型',{exact:true}).selectOption('facts');await page.getByLabel('标签 1',{exact:true}).fill('关键事实');await page.locator('.editorial-block textarea').first().fill('根据实际材料核对');await page.getByRole('button',{name:'生成封面并预览',exact:true}).click();await frame.locator('strong').filter({hasText:'关键事实'}).waitFor();
 await page.screenshot({path:path.join(out,'suite-current.png')});assert.equal((await page.evaluate(id=>window.studio.articlesGet(id),id)).contentJson,before.contentJson);
 await page.getByRole('button',{name:'关闭发布套件',exact:true}).click();
 await page.getByRole('button',{name:'排版',exact:true}).click();await page.getByLabel('排版模板').selectOption('minimal-editorial-v1');await page.getByRole('button',{name:'排版预览',exact:true}).click();await page.frameLocator('iframe[title="公众号排版预览"]').getByText('原文保持完整，模板只处理排版。',{exact:true}).waitFor();await page.getByRole('button',{name:'关闭预览',exact:true}).click();
 const exported=await page.evaluate(id=>window.studio.exportArticle(id,'html'),id);assert(fs.readFileSync(exported.path,'utf8').includes('#a4844f'));
 assert(!fs.existsSync(path.join(work,'data/settings/wechat.bin')));
 console.log('PASS: 套件示例与当前发布稿预览、320/375无溢出、900×384封面、示例禁推送、未确认禁推送、正文不变、新模板导出');
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
