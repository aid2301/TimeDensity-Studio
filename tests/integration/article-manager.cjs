const {_electron:electron}=require('playwright');const assert=require('node:assert/strict');const path=require('node:path');const fs=require('node:fs');
(async()=>{
 const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:path.resolve('.runtime/tests/article-manager-'+Date.now())};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['apps/studio'],env});
 try{
 const page=await app.firstWindow();await page.setViewportSize({width:1440,height:900});
 const [id,other]=await page.evaluate(async()=>{const a=await window.studio.articlesCreate({title:'文章管理回归'});const b=await window.studio.articlesCreate({title:'保留的文章'});return [a.id,b.id];});
 await page.getByRole('button',{name:'03文章工作室',exact:true}).click();await page.getByLabel('切换文章').selectOption(id);await page.locator('.ProseMirror').waitFor();
 await page.locator('.ProseMirror').click();await page.getByRole('button',{name:'加粗',exact:true}).click();await page.keyboard.type('格式工具和未保存正文回归');
 assert.equal(await page.locator('.formatting-slot button').count(),6);assert.equal(await page.locator('.editor-shell button').count(),0);
 const toolbar=await page.locator('.formatting-slot').boundingBox(),title=await page.getByLabel('文章标题',{exact:true}).boundingBox();assert(toolbar.y<title.y);
 await page.getByRole('button',{name:'文章管理',exact:true}).click();await page.getByRole('heading',{name:'文章管理',exact:true}).waitFor();
 assert((await page.evaluate(id=>window.studio.articlesGet(id),id)).contentJson.includes('bold'));
 const row=page.getByRole('row').filter({has:page.getByRole('cell',{name:'文章管理回归',exact:true})});
 await row.getByRole('button',{name:'分类',exact:true}).click();await page.locator('#manager-category').fill('实用教程');await page.getByRole('button',{name:'保存分类',exact:true}).click();await page.locator('#manager-category').waitFor({state:'hidden'});
 await page.getByLabel('筛选文章分类').selectOption('cat:实用教程');assert.equal(await page.locator('.manager-table tbody tr').count(),1);
 const before=await page.evaluate(id=>window.studio.articlesGet(id),id);await row.getByRole('button',{name:'归档',exact:true}).click();await row.getByRole('button',{name:'取消归档',exact:true}).waitFor();
 await row.getByRole('button',{name:'取消归档',exact:true}).click();await row.getByRole('button',{name:'归档',exact:true}).waitFor();
 const after=await page.evaluate(id=>window.studio.articlesGet(id),id);assert.equal(after.contentJson,before.contentJson);assert.equal(after.plannedAt,before.plannedAt);assert.equal(after.category,'实用教程');
 fs.mkdirSync(path.resolve('artifacts/page-frame-review'),{recursive:true});await page.screenshot({path:path.resolve('artifacts/page-frame-review/article-manager.png')});
 await row.getByRole('button',{name:'删除',exact:true}).click();assert(await page.getByRole('button',{name:'确认删除',exact:true}).isDisabled());await page.getByRole('button',{name:'取消',exact:true}).click();assert(await page.evaluate(id=>window.studio.articlesGet(id),id));
 await row.getByRole('button',{name:'删除',exact:true}).click();await page.locator('#delete-confirmation').fill('文章管理回归');await page.getByRole('button',{name:'确认删除',exact:true}).click();await row.waitFor({state:'hidden'});
 await assert.rejects(page.evaluate(id=>window.studio.articlesGet(id),id));assert(await page.evaluate(id=>window.studio.articlesGet(id),other));
 await page.getByRole('button',{name:'关闭管理',exact:true}).click();assert.equal(await page.locator('.ProseMirror:visible').count(),0);
 await page.getByLabel('切换文章').selectOption(other);await page.locator('.ProseMirror').waitFor();
 console.log('PASS: 格式工具位置及加粗保存、管理前flush、自定义分类筛选、归档保留排期、删除确认取消与当前编辑器清理');
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
