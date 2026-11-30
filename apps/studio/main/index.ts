import {SyncEngine} from './sync';
import {SyncStore} from './sync-store';
import {PublicationService,fragment,articleToEditorial} from './publication';
import {publicationTheme} from '../../../packages/contracts/publication';
import {app,BrowserWindow,dialog,ipcMain,shell,Tray,Menu,clipboard,ClipboardItem,protocol} from 'electron';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {resolveRoot,initializeDirectories,assertNoLinks} from './paths';
import {openDatabase,migrateDatabase,PreferencesRepository} from './database';
import {ArticleRepository,ArticleVersionRepository,DashboardRepository,MaterialRepository,MetricRepository,ReviewRepository,TopicRepository} from './repositories';
import {toHtml,toMarkdown,writeExport} from './export';
import {LayoutRepository} from './layout';
import {AiService} from './ai';
import {fetchReference, referenceUrl} from './reference-article';
import {REFERENCE_DRAFT_LIMIT, REFERENCE_TEXT_LIMIT} from '../../../packages/contracts/reference';
import {draftDocument} from '../../../packages/contracts/writing';
import {PositioningRepository} from './positioning';
import type {AiTopicSuggestionInput,ArticleInput,SystemInfo,TopicInput,VersionInfo} from '../../../packages/contracts';
import type {StudioApiFull} from '../../../packages/contracts';

protocol.registerSchemesAsPrivileged([{scheme:'studio-preview',privileges:{standard:true,secure:true}}]);
const headless = process.argv.includes('--import-wechat-env') || process.argv.includes('--run-migrations') || process.argv.includes('--self-check');
const previewDocuments=new Map<string,string>();
let db: ReturnType<typeof openDatabase>|undefined;
let root = '';
try {
  root = resolveRoot(app.isPackaged, process.execPath, process.env.STUDIO_DEV_ROOT || path.resolve(__dirname,'../../../.runtime/dev'));
  const data = initializeDirectories(root);
  app.setPath('userData',path.join(data,'electron'));
  app.setPath('sessionData',path.join(data,'chromium'));
  app.setPath('crashDumps',path.join(data,'crashes'));
  app.setAppLogsPath(path.join(data,'logs'));
} catch(e) { if(headless) {console.log(JSON.stringify({ok:false,error:String(e)}));app.exit(1);}
if(process.env.STUDIO_BACKGROUND_TEST!=='1')dialog.showErrorBox('时间密度 Studio 启动失败',String(e));console.error(e); app.exit(1); }
// 无窗口入口（迁移/自检）不参与单实例锁，否则 Studio 运行时会被静默请退出导致升级器误判。
let primaryWindow:BrowserWindow|undefined;let primaryTray:Tray|undefined;let quitPrimary:(()=>void)|undefined;
const backgroundTest=process.env.STUDIO_BACKGROUND_TEST==='1'&&!app.isPackaged;
function revealPrimary(){if(primaryWindow&&!primaryWindow.isDestroyed()&&!backgroundTest){if(primaryWindow.isMinimized())primaryWindow.restore();primaryWindow.show();primaryWindow.focus();}}
if (!headless) {if(!app.requestSingleInstanceLock())app.exit(0);else app.on('second-instance',(_event,args)=>{if(args.includes('--quit-for-update'))quitPrimary?.();else revealPrimary();});}
app.on('activate',revealPrimary);
app.on('window-all-closed',()=>app.quit());
app.on('will-quit',()=>db?.close());
function loadVersionInfo(): VersionInfo {
  for (const candidate of [path.join(__dirname,'app-version.json'), path.join(__dirname,'..','app-version.json')]) {
    if (fs.existsSync(candidate)) return JSON.parse(fs.readFileSync(candidate,'utf8')) as VersionInfo;
  }
  throw new Error('找不到 app-version.json');
}
app.whenReady().then(async()=>{
  protocol.handle('studio-preview',request=>{const url=new URL(request.url);const html=request.method==='GET'&&url.hostname==='article'?previewDocuments.get(url.pathname.slice(1)):undefined;return new Response(html??'Preview expired',{status:html?200:404,headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox",'X-Content-Type-Options':'nosniff'}});});
  if(process.argv.includes('--import-wechat-env')) {
    try {const file=process.argv[process.argv.indexOf('--import-wechat-env')+1];const probe=openDatabase(path.join(root,'data/db/studio.sqlite'),path.join(__dirname,'migrations'));try{const service=new PublicationService(probe,path.join(root,'data'),'');const result=service.importEnv(file);console.log(JSON.stringify({ok:true,configured:result.hasSecret}));}finally{probe.close();}app.exit(0);}catch{console.log(JSON.stringify({ok:false,error:'公众号凭据导入失败'}));app.exit(1);}return;
  }
  if (process.argv.includes('--run-migrations')) {
    // 无窗口迁移入口：供升级器在新版程序就位后调用；输出机器可读 JSON 并以退出码表态。
    try {
      const dbArg = process.argv.indexOf('--migrate-db');
      const file = dbArg >= 0 && process.argv[dbArg+1] ? process.argv[dbArg+1] : path.join(root,'data/db/studio.sqlite');
      const report = migrateDatabase(file, path.join(__dirname,'migrations'));
      console.log(JSON.stringify(report)); app.exit(report.ok ? 0 : 1);
    } catch(e) { console.log(JSON.stringify({ok:false,error:String(e)})); app.exit(1); }
    return;
  }
  if (process.argv.includes('--self-check')) {
    // 启动自检：不建窗口，验证数据库可打开、版本与 schema 符合预期；供升级器切换指针后调用。
    try {
      const versionInfo = loadVersionInfo();
      if(app.isPackaged&&!fs.existsSync(path.join(process.resourcesPath,'EditorialBuilder.exe')))throw new Error('本地模板组件缺失');
      const probe = openDatabase(path.join(root,'data/db/studio.sqlite'), path.join(__dirname,'migrations'));
      const schema = probe.pragma('user_version',{simple:true}) as number;
      probe.close();
      console.log(JSON.stringify({ok:true,version:versionInfo.appVersion,stage:versionInfo.stage,schema,root,dataPath:path.join(root,'data')}));
      app.exit(0);
    } catch(e) { console.log(JSON.stringify({ok:false,error:String(e)})); app.exit(1); }
    return;
  }
  if (process.argv.includes('--core-tests') && !app.isPackaged) {
    try { await require('./tests.cjs').run(); app.exit(0); } catch(e) { console.error(e); app.exit(1); } return;
  }
  try {
    const versionInfo = loadVersionInfo();
    if(fs.existsSync(path.join(root,'state/maintenance.lock')))throw new Error('维护进行中，请先关闭维护工具或恢复中断事务');
    const toolsJournal=path.join(root,'state/maintenance-update.json');
    if(fs.existsSync(toolsJournal) && !['Completed','Restored'].includes(JSON.parse(fs.readFileSync(toolsJournal,'utf8')).State))throw new Error('维护工具更新未完成，请使用独立安装器恢复');
    const activation=path.join(root,'state/current.json');
    if(fs.existsSync(activation) && JSON.parse(fs.readFileSync(activation,'utf8')).transactionState!=='idle')throw new Error('存在未完成维护事务，请先恢复');
    const transactions=path.join(root,'state/transactions');
    if(fs.existsSync(transactions))for(const file of fs.readdirSync(transactions).filter(f=>/^tx-.*\.json$/.test(f))) {if(JSON.parse(fs.readFileSync(path.join(transactions,file),'utf8')).State==='InProgress')throw new Error('存在未完成维护事务，请先恢复');}
    db = openDatabase(path.join(root,'data/db/studio.sqlite'),path.join(__dirname,'migrations'));
    const repo = new PreferencesRepository(db);
    const topics = new TopicRepository(db);
    const articles = new ArticleRepository(db);
    const versions = new ArticleVersionRepository(db);
    const materials = new MaterialRepository(db);
    const reviews = new ReviewRepository(db);
    const metrics = new MetricRepository(db);
    const dashboard = new DashboardRepository(db);
    const ai = new AiService(db, path.join(root,'data'));
    const positioning = new PositioningRepository(db);
    const dataPath = path.join(root,'data');
    const publication=new PublicationService(db,dataPath,app.isPackaged?path.join(process.resourcesPath,'EditorialBuilder.exe'):path.resolve('.runtime/publish-worker/EditorialBuilder.exe'));
    const previewUrl=(html:string)=>{const token=randomUUID();previewDocuments.set(token,html);while(previewDocuments.size>12)previewDocuments.delete(previewDocuments.keys().next().value!);return 'studio-preview://article/'+token;};
    const articleLayout=async(a:ReturnType<ArticleRepository['get']>)=>publication.layout(a).then(b=>({html:b.html,fragment:fragment(b.html)}));
    const info = (): SystemInfo => ({version:versionInfo.appVersion,stage:versionInfo.stage,schema:db!.pragma('user_version',{simple:true}) as number,root,dataPath,timezone:repo.timezone()});
    const entry = path.join(__dirname,'renderer/index.html');
    const appIcon = app.isPackaged ? path.join(process.resourcesPath,'app.ico') : path.resolve(__dirname,'../../../assets/app-icon.ico');
    const win = new BrowserWindow({
      show: !backgroundTest,
      width: 1440, height: 900, minWidth: 960, minHeight: 640,
      backgroundColor: '#fafafa', icon: appIcon, title: '时间密度 Studio',
      ...(process.platform === 'win32' && {
        titleBarStyle: 'hidden',
        titleBarOverlay: {color: '#00000000', symbolColor: '#343a44', height: 32},
      }),
      webPreferences: {preload: path.join(__dirname,'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false},
    });
    primaryWindow=win;
    const sync=new SyncEngine(new SyncStore(db!,dataPath),()=>{if(!win.isDestroyed())win.webContents.send('sync:changed');});
    win.removeMenu();
    win.webContents.session.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
    win.webContents.session.setPermissionCheckHandler(()=>false);
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',(event,url)=>{if(url!==pathToFileURL(entry).href) event.preventDefault();});
    const validate = (event: Electron.IpcMainInvokeEvent) => {
      if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== pathToFileURL(entry).href) throw new Error('拒绝未授权 IPC');
    };
    const str = (value: unknown, field: string, max = 20000): string => {
      if (typeof value !== 'string') throw new Error(field + ' 必须是字符串');
      if (value.length > max) throw new Error(field + ' 超长');
      return value;
    };
    const id = (value: unknown, field: string): string => {
      const s = str(value, field, 64);
      if (!/^[0-9a-f-]{36}$/.test(s)) throw new Error(field + ' 不是有效 ID');
      return s;
    };
    const optional = (value: unknown, field: string): string | null | undefined => value === undefined ? undefined : value === null ? null : str(value, field);
    const handlers: Record<string, (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown> = {
      'reference:fetch': (_e, url) => fetchReference(str(url, '文章链接', 2048)),
      'reference:angle': (_e, title, body) => ai.suggestReferenceAngle(
        str(title, '参考标题', 240), str(body, '参考原文', REFERENCE_TEXT_LIMIT)),
      'reference:generate': (_e, url, title, body, angle) => {
        referenceUrl(str(url, '文章链接', 2048));
        return ai.writeFromReference(str(title, '参考标题', 240), str(body, '参考原文', REFERENCE_TEXT_LIMIT), str(angle, '写作角度', 3000));
      },
      'reference:create': (_e, value, referenceTitle, referenceAngle, draft) => {
        const url = referenceUrl(str(value, '文章链接', 2048)).href;
        const sourceTitle = str(referenceTitle, '参考标题', 240).trim();
        const angle = str(referenceAngle, '写作角度', 3000).trim();
        const title = str((draft as {title?: unknown} | null)?.title, '新稿标题', 240).trim();
        const body = str((draft as {body?: unknown} | null)?.body, '新稿正文', REFERENCE_DRAFT_LIMIT).trim();
        if (!angle || !title || !body) throw new Error('请补齐写作角度、新稿标题和正文');
        return db!.transaction(() => {
          const topic = topics.create({title, audience: positioning.get().audience, angle, sourceType: '参考仿写',
            sourceNote: sourceTitle ? sourceTitle + '\n' + url : url});
          const article = articles.create({title, topicId: topic.id, plannedAt: null});
          const result = articles.saveContent(article.id, draftDocument(body));
          materials.addLink(article.id, {url, title: sourceTitle || '参考原文'});
          return result.article;
        })();
      },
      'sync:status':()=>sync.status(),
      'sync:login':(_e,input)=>sync.login(input),
      'sync:logout':()=>sync.logout(),
      'sync:test':()=>sync.test(),
      'sync:enable':(_e,value)=>sync.enable(value),
      'sync:now':()=>sync.run(),
      'sync:conflicts':()=>sync.store.conflicts(),
      'sync:resolve':(_e,key,choice)=>{if(!['local','remote','both'].includes(String(choice)))throw Error('冲突处理选项无效');return sync.resolve(id(key,'冲突ID'),choice as 'local'|'remote'|'both');},
      'sync:editing':(_e,value)=>{sync.editing(value===null?null:id(value,'文章ID'));},
      'studio:info': () => info(),
      'studio:timezone': (_e, value) => { repo.setTimezone(value); return info(); },
      'topics:list': () => topics.list(),
      'topics:create': (_e, input) => topics.create(input as TopicInput),
      'topics:update': (_e, topicId, input) => topics.update(id(topicId, '选题 ID'), input as Partial<TopicInput> & {status?: never}),
      'topics:archive': (_e, topicId) => topics.archive(id(topicId, '选题 ID')),
      'articles:list': () => articles.list(),
      'calendar:articles': () => articles.calendarList(),
      'calendar:save-alias': (_e, articleId, alias) => articles.saveCalendarAlias(id(articleId, '文章 ID'), str(alias, '日历别名', 20)),
      'articles:set-category': (_e, articleId, category) => articles.setCategory(id(articleId, '文章 ID'), category === null ? null : str(category, '分类', 40)),
      'articles:delete': (_e, articleId) => articles.delete(id(articleId, '文章 ID')),
      'articles:get': (_e, articleId) => articles.get(id(articleId, '文章 ID')),
      'articles:create': (_e, input) => articles.create(input as ArticleInput),
      'articles:update': (_e, articleId, input) => articles.update(id(articleId, '文章 ID'), input as Partial<ArticleInput>),
      'articles:save-content': (_e, articleId, contentJson, title, summary) =>
        articles.saveContent(id(articleId, '文章 ID'), str(contentJson, '正文', 4 * 1024 * 1024), optional(title, '标题') ?? undefined, 10, optional(summary,'摘要')),
      'articles:snapshot': (_e, articleId, reason) => versions.create(id(articleId, '文章 ID'), articles.get(id(articleId, '文章 ID')).contentJson, articles.get(id(articleId, '文章 ID')).title, str(reason, '版本说明', 200)),
      'articles:versions': (_e, articleId) => versions.list(id(articleId, '文章 ID')),
      'articles:restore-version': (_e, articleId, versionId) => versions.restore(id(articleId, '文章 ID'), id(versionId, '版本 ID')),
      'articles:publish': (_e, articleId, publishedAt, publishedUrl) =>
        articles.publish(id(articleId, '文章 ID'), str(publishedAt, '发布时刻', 40), optional(publishedUrl, '文章链接')),
      'materials:list': (_e, articleId) => materials.list(id(articleId, '文章 ID')),
      'materials:add-file': async (_e, articleId) => {
        const result = await dialog.showOpenDialog(win, {title: '选择素材文件', properties: ['openFile'],
          filters: [{name: '图片与文档', extensions: ['png','jpg','jpeg','gif','webp','txt','md','pdf','docx']}]});
        if (result.canceled || result.filePaths.length === 0) return null;
        const source = result.filePaths[0];
        const targetDir = path.join(dataPath, 'attachments', id(articleId, '文章 ID'));
        articles.get(id(articleId,'文章 ID'));
        assertNoLinks(targetDir);
        fs.mkdirSync(targetDir, {recursive: true});
        const target = path.join(targetDir,randomUUID()+path.extname(source).toLowerCase());
        fs.copyFileSync(source, target,fs.constants.COPYFILE_EXCL);
        const ext = path.extname(source).toLowerCase();
        const type = ['.png','.jpg','.jpeg','.gif','.webp'].includes(ext) ? 'image' : 'document';
        return materials.addFile(id(articleId, '文章 ID'), path.relative(dataPath, target), path.basename(source), type);
      },
      'materials:add-link': (_e, articleId, input) => materials.addLink(id(articleId, '文章 ID'), {url: str((input as {url: unknown}).url, '链接'), title: optional((input as {title?: unknown}).title, '标题') ?? undefined, note: optional((input as {note?: unknown}).note, '备注') ?? undefined}),
      'materials:open': async (_e, materialId) => {
        const material = materials.get(id(materialId, '素材 ID'));
        if (material.relativeFilePath) {
          const full = path.resolve(dataPath, material.relativeFilePath);
          if (!full.startsWith(dataPath + path.sep)) throw new Error('素材路径越界，已拒绝打开');
          if (!fs.existsSync(full)) throw new Error('素材文件不存在：' + full);
          assertNoLinks(full);
          const error=await shell.openPath(full);if(error)throw new Error(error);return true;
        }
        if (material.sourceUrl) { if(!['https:','http:'].includes(new URL(material.sourceUrl).protocol))throw new Error('链接协议不允许');await shell.openExternal(material.sourceUrl);return true; }
        return false;
      },
      'materials:delete': (_e, materialId) => { materials.delete(id(materialId, '素材 ID')); },
      'reviews:list': (_e, articleId) => reviews.list(id(articleId, '文章 ID')),
      'reviews:set': (_e, articleId, checkKey, checked) => reviews.set(id(articleId, '文章 ID'), str(checkKey, '检查项', 40), checked === true),
      'export:article': async (_e, articleId, format) => {
        const article = articles.get(id(articleId, '文章 ID'));
        const f = format === 'html' ? 'html' : 'markdown';
        const content = f === 'html' ? (await articleLayout(article)).html : toMarkdown(article);
        const file = writeExport(root, article.id, article.title, f, content);
        return {path: file, format: f, fileName: path.basename(file)};
      },
      'layout:get':(_e,articleId)=>{const a=articles.get(id(articleId,'文章 ID'));return new LayoutRepository(db!).get(a.id);},
      'layout:set':(_e,articleId,value)=>{const a=articles.get(id(articleId,'文章 ID'));return new LayoutRepository(db!).set(a.id,value);},
      'layout:preview':async(_e,articleId)=>{const a=articles.get(id(articleId,'文章 ID'));return previewUrl((await articleLayout(a)).html);},
      'layout:copy':async(_e,articleId)=>{const a=articles.get(id(articleId,'文章 ID'));return clipboard.write([new ClipboardItem({'text/html':(await articleLayout(a)).fragment,'text/plain':a.contentPlain??''})]);},
      'wechat:settings:get':()=>publication.settings(),
      'wechat:settings:set':(_e,value)=>publication.saveSettings(value as never),
      'wechat:import':async()=>{const selected=await dialog.showOpenDialog(win,{title:'导入公众号凭据文件',properties:['openFile']});if(selected.canceled||!selected.filePaths[0])return null;return publication.importEnv(selected.filePaths[0]);},
      'publication:get':(_e,articleId,fromCurrent)=>{const a=articles.get(id(articleId,'文章 ID'));return fromCurrent===true?{json:JSON.stringify(articleToEditorial(a),null,2),stale:false,theme:publication.source(a).theme}:publication.source(a);},
      'publication:prepare':async(_e,articleId,json,theme)=>{const a=articles.get(id(articleId,'文章 ID'));const result=await publication.prepare(a,str(json,'发布稿',2000000),publicationTheme(theme));return {jobId:result.jobId,url:previewUrl(result.built.html),cover:'data:image/png;base64,'+result.built.cover,warnings:result.built.warnings,title:result.built.data.title,json:JSON.stringify(result.built.data,null,2)};},
      'publication:example':async(_e,theme)=>{const built=await publication.themedBuild(null,true,publicationTheme(theme));return {jobId:'',url:previewUrl(built.html),cover:'data:image/png;base64,'+built.cover,warnings:built.warnings,title:built.data.title,json:JSON.stringify(built.data,null,2),sample:true};},
      'publication:import':async()=>{const selected=await dialog.showOpenDialog(win,{title:'导入套件文章JSON',properties:['openFile'],filters:[{name:'文章JSON',extensions:['json']}]});if(selected.canceled||!selected.filePaths[0])return null;const file=selected.filePaths[0];assertNoLinks(file);if(fs.statSync(file).size>2000000)throw new Error('文章JSON过大');const json=fs.readFileSync(file,'utf8');await publication.build(JSON.parse(json));return json;},
      'publication:image':async()=>{const selected=await dialog.showOpenDialog(win,{title:'选择发布稿正文图片',properties:['openFile'],filters:[{name:'正文图片',extensions:['png','jpg','jpeg','gif']}]});if(selected.canceled||!selected.filePaths[0])return null;const file=selected.filePaths[0];assertNoLinks(file);if(fs.statSync(file).size>2*1024*1024)throw new Error('正文图片请控制在2MB以内');const ext=path.extname(file).toLowerCase();if(!['.png','.jpg','.jpeg','.gif'].includes(ext))throw new Error('不支持的图片格式');return 'data:image/'+(ext==='.jpg'||ext==='.jpeg'?'jpeg':ext.slice(1))+';base64,'+fs.readFileSync(file).toString('base64');},
      'publication:copy':(_e,jobId)=>{const job=publication.readJob(str(jobId,'发布任务',36));return clipboard.write([new ClipboardItem({'text/html':fragment(job.html),'text/plain':fragment(job.html).replace(/<br\s*\/?\s*>/gi,'\n').replace(/<\/(?:p|h[1-6]|section)>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&amp;/g,'&').trim()})]);},
      'publication:push':(_e,jobId,retryUnknown)=>publication.push(str(jobId,'发布任务',36),retryUnknown===true),
      'dashboard:info': () => dashboard.info(),
      'positioning:get':()=>positioning.get(),
      'positioning:set':(_e,value)=>positioning.set(value),
      'studio:quit':()=>{quitPrimary?.();},
      'ai:settings:get': () => ai.settings(),
      'ai:usage':()=>ai.usageSummary(),
      'ai:write':(_e,articleId,mode,brief)=>ai.writeArticle(id(articleId,'文章 ID'),articles.get(id(articleId,'文章 ID')),mode as 'draft'|'rewrite',str(brief,'写作要求',12000)),
      'ai:settings:set': (_e, input) => ai.saveSettings(input as never),
      'ai:test-connection': async () => ai.testConnection(),
      'ai:suggest-topics': async (_e, input) => ai.suggestTopics(input as AiTopicSuggestionInput),
      'ai:suggest-outline': async (_e, articleId) => ai.suggestOutline(id(articleId, '文章 ID'), articles.get(id(articleId, '文章 ID'))),
      'ai:polish': async (_e, articleId, selection) => ai.polish(id(articleId, '文章 ID'), selection as {from: number; to: number; text: string}),
      'ai:fact-checks': async (_e, articleId) => ai.factChecks(id(articleId, '文章 ID'), articles.get(id(articleId, '文章 ID'))),
      'ai:decide': (_e, suggestionId, decision) => {
        if (decision !== 'accepted' && decision !== 'rejected') throw new Error('decision 必须是 accepted 或 rejected');
        return ai.decide(id(suggestionId, '建议 ID'), decision);
      },
      'ai:accept': (_e,suggestionId)=>articles.acceptSuggestion(id(suggestionId,'建议 ID')),
      'ai:pending': (_e, articleId) => ai.pending(id(articleId, '文章 ID')),
      'metrics:list': (_e, articleId) => metrics.list(articleId === undefined ? undefined : id(articleId, '文章 ID')),
      'metrics:add': (_e, input) => metrics.add(input as never),
      'metrics:delete': (_e, metricId) => { metrics.delete(id(metricId, '指标 ID')); },
    };
    for (const [channel, handler] of Object.entries(handlers)) {
      ipcMain.handle(channel, (event, ...args) => { validate(event); const result=handler(event,...args); if(!channel.startsWith('sync:')&&/:(create|update|save-content|set-category|delete|archive|restore-version|publish|set|add-file|add-link|accept|prepare)$/.test(channel))return Promise.resolve(result).then(value=>{sync.schedule();return value;});return result; });
    }
    // Keep the window alive until every draft has actually reached SQLite.
    let allowQuit = false;
    let closing = false;
    let pendingFlush: {token:string;resolve:(ok:boolean)=>void}|null = null;
    ipcMain.handle('studio:flush-done',(event,token,ok)=>{
      validate(event);
      if(pendingFlush && pendingFlush.token===token) {pendingFlush.resolve(ok===true);pendingFlush=null;}
    });
    const requestQuit = async () => {
      if(closing)return;
      closing=true;
      const token=randomUUID();
      let timer:ReturnType<typeof setTimeout>;
      const done=new Promise<boolean>(resolve=>{
        pendingFlush={token,resolve};
        timer=setTimeout(()=>resolve(false),10000);
      });
      win.webContents.send('studio:flush',token);
      const ok=await done;clearTimeout(timer!);pendingFlush=null;closing=false;
      if(!ok) {
        if(!(process.env.STUDIO_BACKGROUND_TEST==='1' && !app.isPackaged)) dialog.showErrorBox('尚有稿件未保存','保存失败或超时，程序已取消退出。请检查保存状态并重试。');
        return;
      }
      await sync.stop();allowQuit=true;primaryTray?.destroy();primaryTray=undefined; db?.close(); db=undefined;app.quit();
    };
    quitPrimary=()=>{void requestQuit();};
    if(!backgroundTest || process.env.STUDIO_TEST_TRAY==='1'){try{primaryTray=new Tray(appIcon);primaryTray.setToolTip('时间密度 Studio');primaryTray.setContextMenu(Menu.buildFromTemplate([{label:'打开软件',click:revealPrimary},{type:'separator'},{label:'退出',click:()=>{void requestQuit();}}]));primaryTray.on('double-click',revealPrimary);}catch(e){console.error('托盘创建失败，关闭按钮将正常保存退出');}}
    win.on('close',event=>{if(!allowQuit){event.preventDefault();if(primaryTray)win.hide();else void requestQuit();}});
    app.on('before-quit',event=>{if(!allowQuit){event.preventDefault();void requestQuit();}});
    await win.loadFile(entry);
    sync.start();
  } catch(e) {
    fs.appendFileSync(path.join(root,'data/logs/startup.log'),new Date().toISOString()+' '+String(e)+'\n');
    if(!(process.env.STUDIO_BACKGROUND_TEST==='1' && !app.isPackaged))dialog.showErrorBox('时间密度 Studio 启动失败',String(e));
    console.error(e);app.exit(1);
  }
});
