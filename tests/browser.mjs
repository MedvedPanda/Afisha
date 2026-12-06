import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, extname, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {dateLabel, nextDay, today} from '../site/dates.js';
const {chromium,webkit,devices} = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE) : 'playwright-core');
const root = resolve(process.argv[2] || 'dist');
const data = JSON.parse(await readFile(resolve(root,'events.json'),'utf8'));
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.webp':'image/webp','.woff2':'font/woff2'};
let statusFixture = null;
const server = createServer(async (req,res) => {
  const path = new URL(req.url,'http://localhost').pathname.replace(/^\/Afisha\//,'');
  if (path === 'status.json') {
    if (statusFixture) res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(statusFixture));
    else res.writeHead(404).end();
    return;
  }
  const file = resolve(root,path || 'index.html');
  try {
    assert(file.startsWith(root + sep));
    let body = await readFile(file);
    if (file === resolve(root,'index.html')) body = body.toString('utf8').replace(/name="status-url" content="[^"]*"/,'name="status-url" content="./status.json"');
    res.writeHead(200,{'content-type':mime[extname(file)] || 'application/octet-stream'}).end(body);
  } catch {res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url = 'http://127.0.0.1:'+server.address().port+'/Afisha/';
const beaconUrl = 'https://static.cloudflareinsights.com/beacon.min.js';
async function blockAnalytics(page) {
  await page.route(beaconUrl, route=>route.abort('failed'));
}
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,channel:process.env.CHROME_PATH ? undefined : 'chrome',headless:true});
  const page = await browser.newPage({viewport:{width:390,height:844},colorScheme:'light',locale:'ru'});
  await blockAnalytics(page);
  const errors = [], external = new Set();
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('request',r=>{if (!r.url().startsWith(url)) external.add(r.url());});
  await page.goto(url); await page.waitForSelector('#events[aria-busy=false]');
  const beacon = page.locator('script[data-cf-beacon]');
  assert.equal(await beacon.count(),1);
  assert.equal(await beacon.getAttribute('src'),beaconUrl);
  assert.equal(await beacon.getAttribute('type'),'module');
  assert.equal(await beacon.getAttribute('referrerpolicy'),'no-referrer');
  assert(await beacon.evaluate(s=>s.async));
  assert.match(JSON.parse(await beacon.getAttribute('data-cf-beacon')).token,/^[0-9a-f]{32}$/);
  const cards = page.locator('.card');
  const expected = data.events.filter(e=>nextDay(e,today()));
  assert.equal(await cards.count(),expected.length);
  assert.equal(await page.locator('#sort').inputValue(),'recent');
  assert.equal(await page.locator('#sort option:checked').textContent(),'Сначала новые');
  assert.deepEqual(await page.locator('#sort option').evaluateAll(options=>options.map(o=>[o.value,o.textContent])),[['recent','Сначала новые'],['popular','Сначала популярное']]);
  const recent=[...expected].sort((a,b)=>b.postId-a.postId);
  assert.deepEqual(await cards.locator('h2').allTextContents(),recent.map(e=>e.title));
  const score=e=>e.reactions ?? -1;
  const popular=[...expected].sort((a,b)=>score(b)-score(a)||b.postId-a.postId);
  const countWord = {one:'событие',few:'события',many:'событий',other:'события'}[new Intl.PluralRules('ru').select(expected.length)];
  assert.equal(await page.locator('#count').textContent(),expected.length+' '+countWord);
  assert.equal(await page.locator('.list-head #updated').count(),1);
  assert(await page.locator('#updated').isVisible());
  const timestamp = new Date(data.updatedAt);
  assert.equal(await page.locator('#updated').getAttribute('datetime'),timestamp.toISOString());
  const updateDay = timestamp.toLocaleDateString('ru',{timeZone:'Asia/Shanghai',day:'numeric',month:'short'});
  const clock = timestamp.toLocaleTimeString('ru',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).replace(/^0/,'');
  assert.equal(await page.locator('#updated').textContent(),updateDay+', '+clock);
  assert.equal(await page.locator('.list-head .refresh-icon').count(),1);
  assert.equal(await page.locator('.list-head .sort-icon').count(),1);
  if (Number.isSafeInteger(data.sourceLatestPostId)) {
    const statusPage = await browser.newPage();
    await blockAnalytics(statusPage);
    await statusPage.clock.install({time:new Date('2026-12-06T03:49:00Z')});
    let catalogReads=0;
    statusPage.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/events.json'))catalogReads++;});
    const later = new Date(timestamp.getTime()+60000).toISOString();
    statusFixture = {checkedAt:later,latestPostId:data.sourceLatestPostId};
    await statusPage.goto(url);
    await statusPage.waitForFunction(value=>document.getElementById('updated').dateTime===value,later);
    assert.match(await statusPage.locator('#update-stamp').getAttribute('title'),/^Проверено /);
    const newest = new Date(timestamp.getTime()+120000).toISOString();
    statusFixture = {checkedAt:newest,latestPostId:data.sourceLatestPostId};
    await statusPage.clock.fastForward('05:00');
    assert.equal(catalogReads,1);
    await statusPage.clock.fastForward('06:00');
    await statusPage.waitForFunction(value=>document.getElementById('updated').dateTime===value,newest);
    assert.equal(catalogReads,2);
    statusFixture = {checkedAt:later,latestPostId:data.sourceLatestPostId+1};
    const mismatch = statusPage.waitForResponse(r=>r.url().includes('/status.json'));
    await statusPage.reload();
    await mismatch;
    await statusPage.waitForSelector('#events[aria-busy=false]');
    assert.equal(await statusPage.locator('#updated').getAttribute('datetime'),timestamp.toISOString());
    assert.match(await statusPage.locator('#update-stamp').getAttribute('title'),/^Обновлено /);
    await statusPage.close();
    statusFixture = null;
  }
  const hrefs = await cards.locator('.post-link').evaluateAll(a=>a.map(x=>x.href));
  for (const event of expected) {
    assert.equal(event.url,'https://t.me/afisha_shanghai/'+event.postId);
    assert(hrefs.includes(event.url));
    assert(/^media\/\d+-\d+-[a-f0-9]+\.webp$/.test(event.image));
    assert((await readFile(resolve(root,event.image))).length>100);
  }
  if (expected.length) {
    await cards.first().locator('img').evaluate(img=>img.decode());
    const before = await page.locator('header').boundingBox();
    const titleSize = () => page.locator('h1').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
    const expandedTitle = await titleSize();
    if (await page.locator('main').evaluate(n=>n.scrollHeight-n.clientHeight>220)) {
      const contentOrigin=()=>cards.first().evaluate(c=>c.getBoundingClientRect().top+document.querySelector('main').scrollTop);
      const origin=await contentOrigin();
      const bottom=await page.locator('main').evaluate(n=>{n.scrollTop=n.scrollHeight;return n.scrollTop;});
      await page.waitForSelector('header.compact');
      await page.locator('header').evaluate(h=>Promise.all(h.getAnimations({subtree:true}).map(a=>a.finished)));
      assert(Math.abs(await contentOrigin()-origin)<1);
      assert.equal(await page.locator('main').evaluate(n=>n.scrollTop),bottom);
      assert((await page.locator('header').boundingBox()).height < before.height);
      assert.equal(await page.locator('#search').isVisible(),false);
      assert.equal(await page.locator('.channels').evaluate(n=>n.inert && n.offsetHeight===0),true);
      assert((await titleSize()) < expandedTitle);
      assert(await page.locator('#date-label').isVisible());
      await page.locator('main').evaluate(n=>{n.scrollTop-=110;});
      await page.waitForSelector('header:not(.compact)');
      await page.locator('header').evaluate(h=>Promise.all(h.getAnimations({subtree:true}).map(a=>a.finished)));
      assert(Math.abs(await contentOrigin()-origin)<1);
    }
    assert.equal(await page.evaluate(()=>window.scrollY),0);
    await page.locator('main').evaluate(n=>{n.scrollTop=0;});
    const sample = expected[0];
    await page.locator('#search').fill(sample.title);
    assert.equal(await page.locator('.channels').evaluate(n=>n.inert),false);
    assert((await cards.allTextContents()).some(t=>t.includes(sample.title)));
    await page.getByRole('button',{name:sample.category,exact:true}).click();
    assert((await page.locator('.kicker').allTextContents()).every(c=>c.split(' · ')[0]===sample.category));
    await page.locator('#search').fill('несуществующий-запрос-000');
    assert.equal(await cards.count(),0);
    await page.getByRole('button',{name:'Сбросить фильтры'}).click();
  }
  const day = page.locator('[data-date="'+today()+'"]');
  await page.locator('#calendar-open').click();
  await day.dblclick();
  assert.equal(await page.locator('#calendar').isVisible(),false);
  assert.equal(await page.locator('#date-label').textContent(),dateLabel(today(),today()));
  assert.equal(await cards.count(),data.events.filter(e=>nextDay(e,today(),today())).length);
  await page.locator('#calendar-open').click();
  await page.locator('#next').click();
  const end = await page.locator('[data-date]').first().getAttribute('data-date');
  await page.locator('[data-date]').first().click();
  await page.locator('#prev').click();
  await day.click();
  assert.equal(await page.locator('#calendar').isVisible(),false);
  assert.equal(await page.locator('#date-label').textContent(),dateLabel(today(),end));
  assert.equal(await cards.count(),data.events.filter(e=>nextDay(e,today(),end)).length);
  await page.locator('#calendar-open').click();
  await day.click(); await page.keyboard.press('Escape');
  assert.equal(await page.locator('#calendar').isVisible(),false);
  await page.waitForFunction(label=>document.getElementById('date-label').textContent===label,dateLabel(today(),end));
  assert.equal(await page.locator('#date-label').textContent(),dateLabel(today(),end));
  await page.locator('#calendar-open').click();
  await page.locator('#calendar-reset').click();
  assert.equal(await page.locator('#date-label').textContent(),'Выбрать даты');
  const calendarOpen=page.locator('#calendar-open');
  const dateButtons=page.locator('#days [data-date]');
  const selectedDays=()=>page.locator('#days [aria-pressed=true]').evaluateAll(nodes=>nodes.map(n=>n.dataset.date));
  const dateAt=index=>dateButtons.nth(index).getAttribute('data-date');
  await calendarOpen.click();
  await page.locator('#prev').click();
  await dateButtons.nth(11).click(); await dateButtons.nth(13).click();
  await calendarOpen.click();
  await page.locator('#next').click();
  assert.deepEqual(await selectedDays(),[]);
  const startDay=await dateAt(11), middleDay=await dateAt(12), lastDay=await dateAt(13);
  await dateButtons.nth(11).click(); await dateButtons.nth(13).click();
  assert.equal(await page.locator('#date-label').textContent(),dateLabel(startDay,lastDay));
  const actualLinks=await cards.locator('.post-link').evaluateAll(nodes=>nodes.map(n=>n.href).sort());
  assert.deepEqual(actualLinks,data.events.filter(e=>nextDay(e,startDay,lastDay)).map(e=>e.url).sort());
  await calendarOpen.click();
  assert.deepEqual(await selectedDays(),[startDay,middleDay,lastDay]);
  await page.locator('#prev').click();
  assert.deepEqual(await selectedDays(),[]);
  const earlierStart=await dateAt(11), earlierEnd=await dateAt(13);
  await dateButtons.nth(11).click();
  assert.equal(await page.locator('#date-label').textContent(),dateLabel(earlierStart,earlierStart));
  await dateButtons.nth(13).click();
  assert.equal(await page.locator('#date-label').textContent(),dateLabel(earlierStart,earlierEnd));
  assert.deepEqual(await cards.locator('.post-link').evaluateAll(nodes=>nodes.map(n=>n.href).sort()),
    data.events.filter(e=>nextDay(e,earlierStart,earlierEnd)).map(e=>e.url).sort());
  await calendarOpen.click();
  await dateButtons.last().click();
  await page.locator('#next').click();
  await dateButtons.nth(1).click();
  await calendarOpen.click();
  assert.equal((await dateAt(0)).slice(0,7),startDay.slice(0,7));
  assert.deepEqual(await selectedDays(),[await dateAt(0),await dateAt(1)]);
  await page.locator('#calendar-reset').click();
  await page.selectOption('#sort','popular');
  assert.equal(await page.locator('#sort-label').textContent(),'Сначала популярное');
  assert.deepEqual(await cards.locator('h2').allTextContents(),popular.map(e=>e.title));
  await page.selectOption('#sort','recent');
  assert.deepEqual(await cards.locator('h2').allTextContents(),recent.map(e=>e.title));
  const past = data.events.find(e=>e.spans.every(([,last])=>last < today()));
  if (past) {
    await page.locator('#search').fill(past.title);
    const hit=cards.locator('a.post-link').filter({hasText:past.title}).first();
    assert(await hit.isVisible());
    await page.locator('#search').fill('');
    assert.equal(await cards.locator('a.post-link').filter({hasText:past.title}).evaluateAll((a,url)=>a.filter(e=>e.href===url).length,past.url),0);
  }
  const shot = async name=>{if(process.env.SCREEN_DIR) await page.screenshot({path:resolve(process.env.SCREEN_DIR,name+'.png')});};
  await page.evaluate(()=>document.fonts.ready); await shot('mobile');
  await page.locator('#calendar-open').click(); await shot('calendar'); await page.keyboard.press('Escape');
  await page.emulateMedia({colorScheme:'dark'}); await page.waitForSelector('html[data-theme=dark]'); await shot('dark');
  for (const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:760});
    const overflow = await page.evaluate(()=>({width:innerWidth, measured:document.documentElement.scrollWidth,
      outside:[...document.querySelectorAll('body *')].filter(n=>n.getBoundingClientRect().right>innerWidth).slice(0,8).map(n=>[n.tagName,n.id,n.className])}));
    assert(overflow.measured<=width,JSON.stringify(overflow));
    for (const option of ['recent','popular']) {
      await page.selectOption('#sort',option);
      const [count,updated,sorter,head] = await Promise.all(['#count','#update-stamp','.sort','.list-head'].map(selector=>page.locator(selector).boundingBox()));
      assert(count && updated && sorter && head);
      assert(count.x+count.width<=updated.x+1 && updated.x+updated.width<=sorter.x+1 && sorter.x+sorter.width<=head.x+head.width+1,JSON.stringify({width,option,count,updated,sorter,head}));
      assert(Math.abs(count.y+count.height/2-updated.y-updated.height/2)<=2);
      assert(Math.abs(count.y+count.height/2-sorter.y-sorter.height/2)<=2);
    }
    await page.selectOption('#sort','recent');
    await page.locator('#calendar-open').click();
    const r=await page.locator('#calendar').boundingBox();
    assert(r.x>=0 && r.x+r.width<=width && r.y>=0 && r.y+r.height<=760);
    await page.keyboard.press('Escape');
  }
  await page.emulateMedia({colorScheme:'light'}); await shot('desktop');
  assert.deepEqual([...external],[beaconUrl],'Only optional Cloudflare analytics may load from a third-party origin');
  await page.goto('about:blank');
  await page.addInitScript(()=>{window.bridgeEvents=[];window.TelegramWebviewProxy={postEvent:(type,value)=>window.bridgeEvents.push([type,value])};});
  await page.goto(url+'#tgWebAppPlatform=android&tgWebAppVersion=8.0&tgWebAppThemeParams='+encodeURIComponent(JSON.stringify({bg_color:'#171717',text_color:'#ffffff'})));
  await page.waitForSelector('html[data-theme=dark]');
  await page.waitForSelector('#events[aria-busy=false]');
  if (expected.length) {
    const first = await cards.first().locator('.post-link').getAttribute('href');
    const imageBox=await cards.first().locator('img').boundingBox();
    await page.mouse.click(imageBox.x+imageBox.width/2,imageBox.y+imageBox.height/2);
    assert(await page.evaluate(path=>window.bridgeEvents.some(([name,raw])=>name==='web_app_open_tg_link' && JSON.parse(raw).path_full===path),new URL(first).pathname));
    const venue = page.locator('.venue').first();
    if (await venue.count()) {
      const address=await venue.innerText();
      assert.deepEqual(await page.locator('#maps .map-options a').evaluateAll(links=>links.map(link=>link.id)),['amap','baidu-map','apple-map','didi']);
      for (const [id,host,param] of [['amap','uri.amap.com','keyword'],['baidu-map','api.map.baidu.com','query'],['apple-map','maps.apple.com','destination']]) {
        const postsBefore=await page.evaluate(()=>window.bridgeEvents.filter(([k])=>k==='web_app_open_tg_link').length);
        await venue.click();
        assert.equal(await page.locator('#map-address').innerText(),address);
        const link=page.locator('#'+id);
        const launch=new URL(await link.getAttribute('href'));
        if (id==='apple-map') {
          assert.equal(launch.host,host);
          assert.equal(launch.pathname,'/directions');
          assert.deepEqual([...launch.searchParams.keys()],['destination']);
          assert(launch.searchParams.get(param).includes(address));
        } else {
          assert.equal(launch.origin+launch.pathname,url+'map.html');
          assert.equal(new URLSearchParams(launch.hash.slice(1)).get('venue'),address);
          const handoff=await browser.newPage();
          await handoff.goto(launch.href);
          const app=new URL(await handoff.locator('#native').getAttribute('href'));
          const web=new URL(await handoff.locator('#web').getAttribute('href'));
          assert.equal(app.protocol,{'amap':'androidamap:','baidu-map':'baidumap:'}[id]);
          assert(app.searchParams.get(id==='amap'?'keywords':param).includes(address));
          assert.equal(web.host,host);
          assert(web.searchParams.get(param).includes(address));
          await handoff.close();
        }
        await link.click();
        assert(await page.evaluate(u=>window.bridgeEvents.some(([k,v])=>k==='web_app_open_link' && JSON.parse(v).url===u),launch.href));
        assert.equal(await page.evaluate(()=>window.bridgeEvents.filter(([k])=>k==='web_app_open_tg_link').length),postsBefore);
      }
      await page.evaluate(()=>{
        window.copiedAddress = '';
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.copiedAddress=value;}}});
        document.execCommand = ()=>false;
      });
      await venue.click();
      await page.locator('#copy-address').click();
      await page.waitForFunction(()=>document.getElementById('copy-status').textContent==='Адрес скопирован');
      assert.equal(await page.evaluate(()=>window.copiedAddress),address);
      await page.evaluate(()=>{window.copiedAddress='';});
      await page.locator('#didi').click();
      await page.waitForFunction(()=>window.bridgeEvents.some(([k,v])=>k==='web_app_open_link' && JSON.parse(v).url.includes('/didi.html#')));
      const taxiUrl = new URL(await page.evaluate(()=>JSON.parse(window.bridgeEvents.filter(([k])=>k==='web_app_open_link').at(-1)[1]).url));
      assert.equal(taxiUrl.origin+taxiUrl.pathname,url+'didi.html');
      assert.equal(new URLSearchParams(taxiUrl.hash.slice(1)).get('venue'),address);
      assert.equal(new URLSearchParams(taxiUrl.hash.slice(1)).get('copied'),'1');
      assert.equal(await page.evaluate(()=>window.copiedAddress),address);
      const taxiPage=await browser.newPage();
      await taxiPage.goto(taxiUrl.href);
      assert.equal(await taxiPage.locator('#venue').innerText(),address);
      assert.equal(await taxiPage.locator('#native').getAttribute('href'),'diditaxi://');
      await taxiPage.close();
      await page.locator('#maps-close').click();
      const venues=page.locator('.venue'), addresses=await venues.allTextContents();
      const second=addresses.findIndex(a=>a!==address);
      if (second>=0) {
        await venues.nth(second).click();
        await page.locator('#apple-map').click();
        const route=new URL(await page.evaluate(()=>JSON.parse(window.bridgeEvents.filter(([k])=>k==='web_app_open_link').at(-1)[1]).url));
        assert.equal(route.pathname,'/directions');
        assert.deepEqual([...route.searchParams],[['destination',/\bshanghai\b/i.test(addresses[second])?addresses[second]:addresses[second]+', Shanghai']]);
      }
    }
  }
  await page.evaluate(()=>window.Telegram.WebView.receiveEvent('theme_changed',{theme_params:{bg_color:'#ffffff',text_color:'#000000'}}));
  await page.waitForSelector('html[data-theme=light]');
  const previewEndpoint='https://collector.invalid/launch';
  const payloads=[];
  await page.route(previewEndpoint, async route=>{
    payloads.push(route.request().postData());
    await route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.route(url, async route=>{
    const index=await readFile(resolve(root,'index.html'),'utf8');
    await route.fulfill({contentType:'text/html',body:index.replace(/name="launch-endpoint" content="[^"]*"/,'name="launch-endpoint" content="'+previewEndpoint+'"')});
  });
  const sampleInit=new URLSearchParams({auth_date:'1',user:'{"id":123,"first_name":"Test"}',signature:'fixture',hash:'unused'});
  await page.goto('about:blank');
  await page.goto(url+'#tgWebAppPlatform=android&tgWebAppVersion=8.0&tgWebAppData='+encodeURIComponent(sampleInit));
  await page.waitForSelector('#launch-notice',{state:'attached'});
  await page.waitForSelector('#launch-notice:not([hidden])',{state:'attached'});
  await page.locator('#search').fill('Шанхай');
  await page.locator('#calendar-open').click();
  await page.keyboard.press('Escape');
  assert.equal(payloads.length,1);
  assert.equal(new URLSearchParams(payloads[0]).get('signature'),'fixture');
  assert.equal(new URLSearchParams(payloads[0]).has('hash'),false);
  assert.deepEqual(errors,[]);
  if (process.env.CHECK_WEBKIT === 'true') {
    const safari=await webkit.launch();
    try {
      const phone=await safari.newPage({...devices['iPhone 13'],locale:'ru',timezoneId:'Asia/Shanghai'});
      await blockAnalytics(phone);
      const calendarErrors=[];
      const address="Shanghai Arts & Crafts Museum, 79 Fen Yang Road";
      const mapPage=url+'map.html#'+new URLSearchParams({provider:'amap',venue:address,platform:'ios'});
      await phone.goto(mapPage);
      const app=new URL(await phone.locator('#native').getAttribute('href'));
      assert.equal(app.protocol,'iosamap:');
      assert.equal(app.host,'poi');
      assert.equal(app.searchParams.get('name'),address);
      assert.equal(app.href.includes('+'),false);
      phone.on('pageerror',e=>calendarErrors.push(String(e)));
      for (const [initial,month,length] of [['2026-12','2026-11',30],['2027-03','2027-02',28],['2028-03','2028-02',29]]) {
        await phone.clock.setFixedTime(new Date(initial+'-06T12:00:00+08:00'));
        await phone.goto(url);
        await phone.locator('#events[aria-busy=false]').waitFor();
        await phone.locator('#calendar-open').tap();
        await phone.locator('#prev').tap();
        const buttons=phone.locator('#days [data-date]');
        assert.deepEqual(await buttons.evaluateAll(ns=>ns.map(n=>n.dataset.date)),
          Array.from({length},(_,i)=>month+'-'+String(i+1).padStart(2,'0')));
        await buttons.nth(11).tap();
        await buttons.nth(13).tap();
        const start=month+'-12', stop=month+'-14';
        assert.deepEqual(await phone.locator('.post-link').evaluateAll(ns=>ns.map(n=>n.href).sort()),
          data.events.filter(e=>nextDay(e,start,stop)).map(e=>e.url).sort());
      }
      assert.deepEqual(calendarErrors,[]);
    } finally { await safari.close(); }
  }
  console.log('Browser checks passed. '+expected.length+' cards, local assets, search, dates, filters, scroll, Telegram bridge and themes.');
} finally {
  if (browser) await browser.close();
  server.close();
}
