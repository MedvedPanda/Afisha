import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, extname, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {nextDay, today, weekend} from '../site/dates.js';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE) : 'playwright-core');
const root = resolve(process.argv[2] || 'dist');
const data = JSON.parse(await readFile(resolve(root,'events.json'),'utf8'));
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.webp':'image/webp','.woff2':'font/woff2'};
const server = createServer(async (req,res) => {
  const path = new URL(req.url,'http://localhost').pathname.replace(/^\/MedvedPandaAfisha\//,'');
  const file = resolve(root,path || 'index.html');
  try {
    assert(file.startsWith(root + sep));
    const body = await readFile(file);
    res.writeHead(200,{'content-type':mime[extname(file)] || 'application/octet-stream'}).end(body);
  } catch {res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url = 'http://127.0.0.1:'+server.address().port+'/MedvedPandaAfisha/';
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,channel:process.env.CHROME_PATH ? undefined : 'chrome',headless:true});
  const page = await browser.newPage({viewport:{width:390,height:844},colorScheme:'light',locale:'ru'});
  const errors = [], external = new Set();
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('request',r=>{if (!r.url().startsWith(url)) external.add(r.url());});
  await page.goto(url); await page.waitForSelector('#events[aria-busy=false]');
  const cards = page.locator('.card');
  const expected = data.events.filter(e=>nextDay(e,today()));
  assert.equal(await cards.count(),expected.length);
  const hrefs = await cards.evaluateAll(a=>a.map(x=>x.href));
  for (const event of expected) {
    assert.equal(event.url,'https://t.me/afisha_shanghai/'+event.postId);
    assert(hrefs.includes(event.url));
    assert(/^media\/\d+-\d+-[a-f0-9]+\.webp$/.test(event.image));
    assert((await readFile(resolve(root,event.image))).length>100);
  }
  if (expected.length) {
    await cards.first().locator('img').evaluate(img=>img.decode());
    const before = await page.locator('header').boundingBox();
    await page.locator('main').evaluate(n=>{n.scrollTop=n.scrollHeight;});
    assert.deepEqual(await page.locator('header').boundingBox(),before);
    assert.equal(await page.evaluate(()=>window.scrollY),0);
    await page.locator('main').evaluate(n=>{n.scrollTop=0;});
    const sample = expected[0];
    await page.locator('#search').fill(sample.title);
    assert((await cards.allTextContents()).some(t=>t.includes(sample.title)));
    await page.selectOption('#category',sample.category);
    assert((await page.locator('.kicker').allTextContents()).every(c=>c===sample.category));
    await page.locator('#search').fill('несуществующий-запрос-000');
    assert.equal(await cards.count(),0);
    await page.getByRole('button',{name:'Сбросить фильтры'}).click();
  }
  await page.locator('[data-period=today]').click();
  assert.equal(await cards.count(),data.events.filter(e=>nextDay(e,today(),today())).length);
  await page.locator('[data-period=weekend]').click();
  assert.equal(await cards.count(),data.events.filter(e=>nextDay(e,...weekend(today()))).length);
  await page.locator('#calendar-open').click();
  await page.locator('[data-date="'+today()+'"]').click();
  await page.locator('#apply').click();
  assert.equal(await cards.count(),data.events.filter(e=>nextDay(e,today(),today())).length);
  await page.locator('#calendar-open').click();
  await page.locator('[data-mode=range]').click();
  await page.locator('#next').click();
  const end = await page.locator('[data-date]').first().getAttribute('data-date');
  await page.locator('[data-date]').first().click();
  await page.locator('#apply').click();
  assert.equal(await cards.count(),data.events.filter(e=>nextDay(e,today(),end)).length);
  await page.locator('#calendar-open').click();
  await page.locator('#prev').click(); await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog').isVisible(),false);
  await page.locator('#selection').click();
  await page.selectOption('#sort','date');
  const expectedOrder = expected.sort((a,b)=>nextDay(a,today()).localeCompare(nextDay(b,today())) || b.postId-a.postId);
  assert.deepEqual(await cards.locator('h2').allTextContents(),expectedOrder.map(e=>e.title));
  await page.selectOption('#sort','recent');
  const shot = async name=>{if(process.env.SCREEN_DIR) await page.screenshot({path:resolve(process.env.SCREEN_DIR,name+'.png')});};
  await page.evaluate(()=>document.fonts.ready); await shot('mobile');
  await page.locator('#calendar-open').click(); await shot('calendar'); await page.keyboard.press('Escape');
  await page.emulateMedia({colorScheme:'dark'}); await page.waitForSelector('html[data-theme=dark]'); await shot('dark');
  for (const width of [320,768,1280]) {
    await page.setViewportSize({width,height:760});
    const overflow = await page.evaluate(()=>({width:innerWidth, measured:document.documentElement.scrollWidth,
      outside:[...document.querySelectorAll('body *')].filter(n=>n.getBoundingClientRect().right>innerWidth).slice(0,8).map(n=>[n.tagName,n.id,n.className])}));
    assert(overflow.measured<=width,JSON.stringify(overflow));
    await page.locator('#calendar-open').click();
    const r=await page.locator('dialog').boundingBox();
    assert(r.x>=0 && r.x+r.width<=width && r.y>=0 && r.y+r.height<=760);
    await page.keyboard.press('Escape');
  }
  await page.emulateMedia({colorScheme:'light'}); await shot('desktop');
  assert.deepEqual([...external],[],'All page resources should be on the Pages origin');
  await page.goto('about:blank');
  await page.addInitScript(()=>{window.bridgeEvents=[];window.TelegramWebviewProxy={postEvent:(type,value)=>window.bridgeEvents.push([type,value])};});
  await page.goto(url+'#tgWebAppPlatform=android&tgWebAppVersion=8.0&tgWebAppThemeParams='+encodeURIComponent(JSON.stringify({bg_color:'#171717',text_color:'#ffffff'})));
  await page.waitForSelector('html[data-theme=dark]');
  await page.waitForSelector('#events[aria-busy=false]');
  if (expected.length) {
    const first = await cards.first().getAttribute('href');
    await cards.first().click();
    assert(await page.evaluate(path=>window.bridgeEvents.some(([name,raw])=>name==='web_app_open_tg_link' && JSON.parse(raw).path_full===path),new URL(first).pathname));
  }
  await page.evaluate(()=>window.Telegram.WebView.receiveEvent('theme_changed',{theme_params:{bg_color:'#ffffff',text_color:'#000000'}}));
  await page.waitForSelector('html[data-theme=light]');
  assert.deepEqual(errors,[]);
  console.log('Browser checks passed. '+expected.length+' cards, local assets, search, dates, filters, scroll, Telegram bridge and themes.');
} finally {
  if (browser) await browser.close();
  server.close();
}
