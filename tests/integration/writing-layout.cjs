const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
(async()=>{
 const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:path.resolve('.runtime/tests/writing-layout-'+Date.now())};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['apps/studio'],env});
 try{
 const page=await app.firstWindow();
 const id=await page.evaluate(async()=>{const a=await window.studio.articlesCreate({title:'周报不再从零写：把一周记录变成可复用周报'});await window.studio.articlesSaveContent(a.id,JSON.stringify({type:'doc',content:Array.from({length:35},(_,i)=>({type:i%6===0?'heading':'paragraph',...(i%6===0?{attrs:{level:2}}:{}),content:[{type:'text',text:i%6===0?'从记录到周报：整理步骤':'每到周五下午，很多人打开文档，面对空白页开始回忆。记录事实、整理进展，把有价值的信息写清楚，让读者看到结果和下一步。'}]}))}));return a.id;});
 await page.getByRole('button',{name:'04发布日历',exact:true}).click();await page.locator('.cal-chip').first().click();await page.locator('.ProseMirror').waitFor();
 const out=path.resolve('artifacts/writing-layout-review');fs.mkdirSync(out,{recursive:true});
 for(const [w,h] of [[1440,900],[1280,800],[1782,1000]]){
 await page.setViewportSize({width:w,height:h});
 assert.equal(await page.getByRole('button',{name:'提纲建议',exact:true}).isVisible(),false);
 assert(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.screenshot({path:path.join(out,`writing-${w}.png`)});
 await page.getByRole('button',{name:'排版',exact:true}).click();await page.getByLabel('排版模板').waitFor({state:'visible'});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.screenshot({path:path.join(out,`layout-${w}.png`)});
 await page.getByRole('button',{name:'收起',exact:true}).click();
 }
 await page.getByRole('button',{name:'AI 助手',exact:true}).click();await page.getByRole('button',{name:'AI起草全文',exact:true}).waitFor({state:'visible'});await page.getByRole('button',{name:'素材',exact:true}).click();await page.getByRole('button',{name:'上传文件',exact:true}).waitFor({state:'visible'});
 await page.getByRole('button',{name:'审稿',exact:true}).click();assert.equal(await page.locator('.checkline:visible').count(),5);
 await page.getByRole('button',{name:'收起',exact:true}).click();
 await page.locator('.ProseMirror').click();await page.keyboard.press('Control+End');await page.keyboard.type('写作界面保存回归');
 await page.getByRole('button',{name:'04发布日历',exact:true}).click();await page.waitForTimeout(1300);
 assert((await page.evaluate(id=>window.studio.articlesGet(id),id)).contentPlain.includes('写作界面保存回归'));
 console.log('PASS: 三种尺寸无页面溢出、默认收起工具、排版/AI/素材/审稿切换、正文保存；截图 '+out);
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
