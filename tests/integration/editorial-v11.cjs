const {_electron:electron}=require('playwright');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
(async()=>{
 const work=path.resolve('.runtime/tests/editorial-v11-'+Date.now());const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:work};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['apps/studio'],env});
 try{
 const page=await app.firstWindow();await page.setViewportSize({width:1280,height:800});const out=path.resolve('artifacts/editorial-v11-review');fs.mkdirSync(out,{recursive:true});
 const source=JSON.parse(fs.readFileSync('tests/fixtures/editorial-v11.json','utf8'));
 source.closing={title:'把规则留下来',paragraphs:['先从一个文件开始，保持命名和归档规则一致。'],quote:'每周整理一次，让下次更容易找到。'};
 const id=await page.evaluate(async title=>(await window.studio.articlesCreate({title})).id,source.title);
 await page.getByRole('button',{name:'03文章工作室',exact:true}).click();await page.getByLabel('切换文章').selectOption(id);await page.locator('.ProseMirror').waitFor();
 await page.getByRole('button',{name:'推送到公众号',exact:true}).click();
 let footer=await page.getByRole('button',{name:'推送到草稿箱',exact:true}).boundingBox();assert(footer.y+footer.height<800);assert(await page.getByRole('button',{name:'推送到草稿箱',exact:true}).isDisabled());
 await page.getByRole('button',{name:'关闭发布套件',exact:true}).click();
 const preview=await page.evaluate(async({id,source})=>window.studio.publicationPrepare(id,JSON.stringify(source)),{id,source});const normalized=JSON.parse(preview.json);
 assert.equal(normalized.title,source.title);assert(normalized.title_lines.length<=3);assert(normalized.deck.length<=28);assert.equal(normalized.sections[0].eyebrow,'NAMING');assert.equal(normalized.sections[0].blocks[0].type,'subhead');assert(!normalized.sections[0].title.startsWith('一、'));
 const file=path.join(work,'data/drafts/publications',preview.jobId,'article.html');const html=fs.readFileSync(file,'utf8');assert(!html.includes('`'));assert(!html.includes('**'));assert(!html.includes('[参考]'));assert(!html.includes('“ 最终版'));assert(html.includes('font-family:Consolas'));assert(html.includes('01 / NAMING'));
 const newPage=app.waitForEvent('window');await app.evaluate(({BrowserWindow},file)=>{const w=new BrowserWindow({show:false,width:677,height:900,webPreferences:{sandbox:true,nodeIntegration:false}});void w.loadFile(file);},file);const rendered=await newPage;await rendered.waitForLoadState();
 const measurements=[];
 for(const width of [375,677]){await rendered.setViewportSize({width,height:900});const m=await rendered.locator('h1').evaluate(el=>{const css=getComputedStyle(el);return {height:el.getBoundingClientRect().height,lineHeight:parseFloat(css.lineHeight),size:parseFloat(css.fontSize),text:el.innerText};});assert(m.height/m.lineHeight<=3.05,JSON.stringify(m));assert(await rendered.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await rendered.screenshot({path:path.join(out,'corrected-'+width+'.png'),fullPage:true});measurements.push({width,...m});}
 fs.writeFileSync(path.join(out,'measurements.json'),JSON.stringify(measurements,null,2));await rendered.close();
 await page.getByRole('button',{name:'推送到公众号',exact:true}).click();await page.getByRole('button',{name:'生成封面并预览',exact:true}).click();await page.frameLocator('iframe[title="发布稿预览"]').locator('h1').waitFor();
 footer=await page.getByRole('button',{name:'推送到草稿箱',exact:true}).boundingBox();assert(footer.y+footer.height<800);await page.locator('.publication-fields').evaluate(el=>el.scrollTop=el.scrollHeight);const after=await page.getByRole('button',{name:'推送到草稿箱',exact:true}).boundingBox();assert.equal(after.y,footer.y);await page.screenshot({path:path.join(out,'visible-push-1280.png')});
 await page.getByRole('button',{name:'关闭发布套件',exact:true}).click();await page.getByRole('button',{name:'排版',exact:true}).click();assert.equal(await page.getByLabel('排版模板').locator('option').count(),1);await assert.rejects(page.evaluate(id=>window.studio.layoutSet(id,'festival'),id));
 console.log('PASS: 唯一模板、可见推送入口与固定底栏、整改案例自动清洗、标题<=3行、375/677无溢出、代码与公式断行检查');
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
