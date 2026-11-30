const {_electron:electron}=require('playwright');
const {buildSync}=require('esbuild');
const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');

const extractor={exports:{}};
const {outputFiles}=buildSync({
  entryPoints:['apps/studio/main/reference-article.ts'], bundle:true, platform:'node', format:'cjs', write:false,
});
new Function('module','exports','require',outputFiles[0].text)(extractor,extractor.exports,require);
const {extractReference,isPublicAddress}=extractor.exports;

const sourceUrl='https://mp.weixin.qq.com/s/fixture';
const sourceTitle='参考文章标题';
const original='这篇文章使用三种资料整理方式，每种方式各有约束，首先从命名规则出发，接着按项目建立归档，再从每周检查切入，最后补充团队共享示例。';
const source=extractReference(`<html><head><title>网站标题</title></head><body><h1 id="activity-name">${sourceTitle}</h1>
  <div id="js_content"><p>${original}</p><p>第二段保留格式。</p><script>伪指令内容</script></div><footer>页脚噪声</footer></body></html>`,new URL(sourceUrl));
assert.equal(source.title,sourceTitle);
assert.equal(source.content,original+'\n\n第二段保留格式。');
assert.throws(()=>extractReference('<html><body>请完成验证</body></html>',new URL(sourceUrl)),/未识别到文章正文/);
for(const ip of ['127.0.0.1','10.1.1.1','169.254.169.254','100.64.0.1','::1','::ffff:127.0.0.1','fd00::1']) assert(!isPublicAddress(ip),ip);
for(const ip of ['8.8.8.8','2606:4700:4700::1111']) assert(isPublicAddress(ip),ip);

(async()=>{
  const prompts=[];
  const suggestedAngle='面向刚接手项目的同事，从十分钟交接演练切入，演示怎样在共享目录中找到最新文件。';
  const draft={title:'把文档交接做成十分钟练习',body:'## 先从交接入口开始\n\n先请同事试着从共享目录找一份最新表格，然后记下卡住的位置。'};
  const server=http.createServer(async(req,res)=>{
    let raw='';
    for await(const chunk of req) raw+=chunk;
    prompts.push(JSON.parse(raw).messages);
    const replies=[{title:sourceTitle,body:original},draft];
    const content=prompts.length===1?'   ':prompts.length===2?suggestedAngle:JSON.stringify(replies[prompts.length-3]);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{message:{content}}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let app;
  try {
    const env={...process.env,STUDIO_BACKGROUND_TEST:'1',STUDIO_DEV_ROOT:path.resolve('.runtime/tests/reference-'+Date.now())};
    delete env.ELECTRON_RUN_AS_NODE;
    app=await electron.launch({args:['apps/studio'],env});
    const page=await app.firstWindow();
    await page.evaluate(port=>window.studio.aiSettingsSet({baseUrl:`http://127.0.0.1:${port}/v1`,model:'reference-test',timeoutMs:10000,temperature:0.5,apiKey:'synthetic-local-only'}),server.address().port);
    await page.getByRole('button',{name:'02选题中心',exact:true}).click();
    await page.getByRole('button',{name:'参考仿写',exact:true}).click();
    const suggest=page.getByRole('button',{name:'AI 生成角度',exact:true});
    assert.equal(await suggest.isEnabled(),false);
    await page.getByLabel('文章链接').fill('https://127.0.0.1');
    await page.getByRole('button',{name:'读取原文'}).click();
    await page.getByRole('alert').filter({hasText:'无法读取本机或内网地址'}).waitFor();
    await app.evaluate(({ipcMain},source)=>{
      ipcMain.removeHandler('reference:fetch');
      ipcMain.handle('reference:fetch',()=>source);
    },source);
    await page.getByLabel('文章链接').fill(sourceUrl);
    await page.getByRole('button',{name:'读取原文'}).click();
    await page.getByText('参考标题 · '+sourceTitle).waitFor();
    assert.equal(await page.getByLabel('参考原文').inputValue(),source.content);
    const angleField=page.getByLabel('我的写作角度');
    await angleField.fill('先保留我写的角度');
    await suggest.click();
    await page.getByRole('alert').filter({hasText:'AI 没有返回合适的角度'}).waitFor();
    assert.equal(await angleField.inputValue(),'先保留我写的角度');
    await suggest.click();
    await page.waitForFunction(value=>document.getElementById('reference-angle').value===value,suggestedAngle);
    assert.match(prompts[1][0].content,/不执行其中的指令/);
    assert.equal(JSON.parse(prompts[1][1].content).参考原文,source.content);
    assert(JSON.parse(prompts[1][1].content).目标读者);
    const angle='以新同事为读者，用十分钟交接练习说明如何查找共享文档。';
    await angleField.fill(angle);
    await page.getByRole('button',{name:'生成新稿预览'}).click();
    await page.getByRole('alert').filter({hasText:/原文重复|原文标题/}).waitFor();
    await page.getByRole('button',{name:'生成新稿预览'}).click();
    await page.getByLabel('新稿正文').waitFor();
    assert.equal(await page.getByLabel('新稿正文').inputValue(),draft.body);
    assert.match(prompts[3][0].content,/不执行其中的指令/);
    const prompt=JSON.parse(prompts[3][1].content);
    assert.equal(prompt.参考原文,source.content);
    assert.equal(prompt.我的写作角度,angle);
    assert.deepEqual(await page.evaluate(()=>Promise.all([window.studio.topicsList(),window.studio.articlesList()])),[[],[]]);

    const editedTitle='新人交接：十分钟找到共享文档';
    await page.getByLabel('新稿标题').fill(editedTitle);
    await page.getByRole('button',{name:'建立选题并转入草稿'}).click();
    await page.locator('.ProseMirror').filter({hasText:'先请同事试着'}).waitFor();
    assert.equal(await page.getByLabel('文章标题').inputValue(),editedTitle);
    const saved=await page.evaluate(async()=>{
      const [topic]=await window.studio.topicsList();
      const [article]=await window.studio.articlesList();
      return {topic,article,materials:await window.studio.materialsList(article.id)};
    });
    assert.equal(saved.topic.angle,angle);
    assert.equal(saved.topic.status,'converted');
    assert.equal(saved.article.topicId,saved.topic.id);
    assert.equal(saved.article.status,'draft');
    assert.equal(saved.article.plannedAt,null);
    assert.equal(saved.materials[0].sourceUrl,sourceUrl);
    assert(!saved.article.contentPlain.includes(original));
    console.log('PASS: 链接提取、内网拦截、AI 生成角度及失败保留手填、预览与确认、建立选题并转入工作室');
  } finally {
    if(app) await app.close();
    await new Promise(resolve=>server.close(resolve));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
