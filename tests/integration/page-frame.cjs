const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
(async()=>{
 const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:path.resolve('.runtime/tests/page-frame-'+Date.now())};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['apps/studio'],env});
 try{
 const page=await app.firstWindow();const out=path.resolve('artifacts/page-frame-review');fs.mkdirSync(out,{recursive:true});
 await page.evaluate(async()=>{await window.studio.articlesCreate({title:'页面比例回归'});await window.studio.topicsCreate({title:'统一页面比例'});});
 await page.getByRole('button',{name:'04发布日历',exact:true}).click();await page.locator('.cal-chip').first().click();await page.locator('.ProseMirror').waitFor();
 const evidence=[];
 for(const [width,height] of [[1280,800],[1440,900],[1782,1080]]){
 await page.setViewportSize({width,height});let baseline;
 for(const label of ['03文章工作室','01首页','02选题中心','04发布日历','05运营数据','06系统设置','03文章工作室']){
 await page.getByRole('button',{name:label,exact:true}).click();
 const frame=await page.evaluate(()=>{
 const box=s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(v=>Math.round(v*100)/100)};
 return {sidebar:box('.shell>aside'),navigation:box('nav'),header:box('main>header'),heading:box('.workspace>h1'),workspace:box('.workspace'),content:box('.page-content'),body:box('.page-body'),scrollX:document.documentElement.scrollWidth>innerWidth,scrollY:document.documentElement.scrollHeight>innerHeight};});
 assert.equal(frame.scrollX,false,label+' horizontal overflow');assert.equal(frame.scrollY,false,label+' outer scroll');
 if(!baseline)baseline=frame;else for(const key of ['sidebar','navigation','header','heading','workspace','content'])assert.deepEqual(frame[key],baseline[key],label+' '+key+' moved');
 if(label!=='06系统设置')assert.deepEqual(frame.body.slice(0,3),baseline.body.slice(0,3),label+' content alignment moved');
 else assert.equal(frame.body[0],frame.heading[0],'设置内容与页面标题左侧对齐');
 if(label==='06系统设置'){
 await page.getByRole('tab',{name:'AI 服务',exact:true}).click();
 const scroll=await page.locator('.page-content').evaluate(el=>{el.scrollTop=el.scrollHeight;return {top:el.scrollTop,height:el.clientHeight,total:el.scrollHeight,contentTop:el.getBoundingClientRect().top,tabsTop:el.querySelector('[role=tablist]').getBoundingClientRect().top};});
 if(scroll.total>scroll.height)assert(scroll.top>0);assert(Math.abs(scroll.tabsTop-scroll.contentTop)<1,'分类标签在页面滚动时保持可见');
 await page.getByRole('tab',{name:'常规与外观',exact:true}).click();
 await page.screenshot({path:path.join(out,`settings-flat-${width}.png`)});
 }
 if(['02选题中心','03文章工作室'].includes(label))await page.screenshot({path:path.join(out,`${width}-${label.slice(0,2)}.png`)});
 evidence.push({width,height,label,frame});
 }
 }
 fs.writeFileSync(path.join(out,'geometry.json'),JSON.stringify(evidence,null,2));
 console.log('PASS: 六页三种尺寸框架位置与比例完全一致、导航不移位、外层无滚动条、设置直接铺在主页面、统一滚动且顶部分类保持可见');
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
