import {dateLabel, key, nextDay, shift, today, utc, weekday} from './dates.js';
import {mapUrls, mobileMapPlatform} from './map-links.js';
import {copyText, selectText} from './clipboard.js';

const $ = id => document.getElementById(id);
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function icon(name, extra = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg');
  svg.setAttribute('class','icon ' + extra);
  svg.setAttribute('aria-hidden','true');
  const use = document.createElementNS(ns,'use');
  use.setAttribute('href','./vendor/lucide.svg#' + name);
  svg.append(use);
  return svg;
}
document.querySelectorAll('[data-icon]').forEach(node => node.replaceWith(icon(node.dataset.icon)));

const tg = window.Telegram?.WebApp;
const embedded = !!tg && tg.platform !== 'unknown';
const dark = matchMedia('(prefers-color-scheme: dark)');
function theme() {
  const scheme = embedded ? tg.colorScheme : dark.matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = scheme;
  const paper = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim();
  const mast = getComputedStyle(document.documentElement).getPropertyValue('--mast').trim();
  document.querySelector('meta[name=theme-color]').content = mast;
  if (embedded && tg.isVersionAtLeast('6.9')) {
    tg.setHeaderColor(mast);
    tg.setBackgroundColor(paper);
  }
}
function viewport() {
  if (embedded && tg.viewportHeight > 0) document.documentElement.style.setProperty('--app-height', tg.viewportHeight + 'px');
}
dark.addEventListener('change', theme);
tg?.onEvent('themeChanged',theme);
tg?.onEvent('viewportChanged',viewport);
theme();
viewport();
if (embedded) { tg.ready(); tg.expand(); }
const launchEndpoint = document.querySelector('meta[name="launch-endpoint"]').content;
if (embedded && launchEndpoint && tg.initData) {
  const signed = new URLSearchParams(tg.initData);
  if (signed.has('signature') && signed.has('user')) {
    signed.delete('hash');
    $('launch-notice').hidden = false;
    fetch(launchEndpoint, {method:'POST', body:signed, credentials:'omit', redirect:'error',
      referrerPolicy:'no-referrer', keepalive:true}).catch(()=>{});
  }
}
document.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (link && embedded && tg.isVersionAtLeast('6.1') && /^https:\/\/t\.me\/(?:afisha_shanghai(?:\/\d+)?|MedvedPandaNews)$/.test(link.href)) {
    event.preventDefault();
    tg.openTelegramLink(link.href);
  }
});

let catalog = [], custom = null, loaded = false;
let category = '';
const categoryEmoji = {'':'🗂️','Выставки':'🖼️','Театр':'🎭','Музыка':'🎵','Ярмарки':'🛍️','Спорт':'🏃','Фестивали':'🎉','Город':'🏙️'};
let categoryStart;
const header = document.querySelector('header');
let lastScroll = 0, highestScroll = 0;
let toolbarMotions = [];
const toolbar = header.querySelector('.tools');
const searchField = toolbar.querySelector('.search');
const channels = header.querySelector('.channels');
// The overlay can uncover cards without resizing the scrollport or moving its contents.
// Only the resting, expanded header sets the space above the first result.
function measureExpandedHeader() {
  if (header.classList.contains('compact') || toolbar.getAnimations().some(a=>a.playState==='running')) return;
  $('feed').style.setProperty('--expanded-header-height',header.getBoundingClientRect().height+'px');
}
measureExpandedHeader();
new ResizeObserver(measureExpandedHeader).observe(header);
function compactHeader(compact) {
  if (header.classList.contains('compact') === compact) return;
  const animate = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const icons = animate ? [...toolbar.querySelectorAll('.emoji')] : [];
  // Measure the current positions before cancelling a transition reversed mid-scroll.
  const before = toolbar.getBoundingClientRect().height;
  const starts = icons.map(icon => icon.getBoundingClientRect());
  for (const motion of toolbarMotions) motion.cancel();
  toolbarMotions = [];
  channels.inert = compact;
  searchField.inert = compact;
  header.classList.toggle('compact',compact);
  if (!animate) return;
  const ends = icons.map(icon => icon.getBoundingClientRect());
  const timing = {duration:540, easing:'cubic-bezier(.4,0,.2,1)'};
  const resize = toolbar.animate([{height:before+'px'}, {height:toolbar.offsetHeight+'px'}],timing);
  if (!compact) resize.onfinish = measureExpandedHeader;
  toolbarMotions.push(resize);
  icons.forEach((icon,index) => {
    const dx = starts[index].left - ends[index].left;
    const dy = starts[index].top - ends[index].top;
    toolbarMotions.push(icon.parentElement.animate([
      {transform:`translate(${dx}px,${dy}px)`}, {transform:'none'}
    ],timing));
  });
}
function expandHeader() {
  compactHeader(false);
  highestScroll = lastScroll = $('feed').scrollTop;
}
$('feed').addEventListener('scroll', () => {
  const feed = $('feed'), y = feed.scrollTop;
  if (header.classList.contains('compact')) {
    highestScroll = Math.min(feed.scrollHeight-feed.clientHeight,Math.max(highestScroll,y));
    if (y < 8 || highestScroll-y > 70) expandHeader();
  } else if (y > 85 && y > lastScroll && feed.scrollHeight-feed.clientHeight > 220 && document.activeElement !== $('search')) {
    compactHeader(true);
    highestScroll = feed.scrollTop;
  }
  lastScroll = feed.scrollTop;
}, {passive:true});
function makeCategories(start) {
  if (categoryStart === start) return;
  categoryStart = start;
  const names = [...new Set(catalog.filter(event=>nextDay(event,start)).map(event=>event.category))].sort((a,b)=>a.localeCompare(b,'ru'));
  if (!names.includes(category)) category = '';
  $('categories').replaceChildren();
  for (const name of ['', ...names]) {
    const label = name || 'Все';
    const button = el('button','category-chip');
    button.dataset.category = name;
    button.title = label;
    button.setAttribute('aria-label',label);
    const emoji = el('span','emoji',categoryEmoji[name] || '📌');
    emoji.setAttribute('aria-hidden','true');
    button.append(emoji,el('span','chip-label',label));
    button.onclick = () => {category = name; render();};
    $('categories').append(button);
  }
}
function popularity(event) {
  return event.reactions ?? -1;
}
let anchor = null, viewed;
const dialog = $('calendar'), calButton = $('calendar-open');
const normalize = text => text.toLocaleLowerCase('ru').replaceAll('ё','е').normalize('NFD').replace(/([a-z])\p{M}+/gu,'$1').normalize('NFC').trim();

function meta(name, text) {
  const row = el('div','meta');
  row.append(icon(name), el('span','',text));
  return row;
}
function showMaps(venue) {
  $('map-address').textContent = venue;
  $('copy-status').hidden = true;
  $('copy-status').textContent = '';
  const platform = mobileMapPlatform(tg?.platform);
  for (const link of $('maps').querySelectorAll('.map-options a')) {
    const provider = link.id;
    if (provider === 'didi') {
      const launch = new URL('./didi.html',document.baseURI);
      launch.hash = new URLSearchParams({venue,platform});
      link.href = launch.href;
      continue;
    }
    const urls = mapUrls(provider,venue,platform);
    if (platform && urls.app) {
      // Telegram opens HTTPS externally. The landing page can request the native app.
      const launch = new URL('./map.html',document.baseURI);
      launch.hash = new URLSearchParams({provider,venue,platform});
      link.href = launch.href;
    } else {
      link.href = urls.web;
    }
  }
  $('maps').showModal();
}
async function copyVenue() {
  const address = $('map-address');
  const copied = await copyText(address.textContent,$('maps'));
  if (!copied) selectText(address);
  $('copy-status').textContent = copied ? 'Адрес скопирован' : 'Скопируйте выделенный адрес вручную';
  $('copy-status').hidden = false;
  return copied;
}
$('copy-address').onclick = () => { void copyVenue(); };
$('maps-close').onclick = () => $('maps').close();
$('maps').addEventListener('click', async event => {
  const link = event.target.closest('.map-options a');
  if (link) {
    if (link.id === 'didi') {
      event.preventDefault();
      const launch = new URL(link.href);
      const copied = await copyVenue();
      const params = new URLSearchParams(launch.hash.slice(1));
      params.set('copied',copied ? '1' : '0');
      launch.hash = params;
      if (embedded && tg.isVersionAtLeast('6.1')) {
        try { tg.openLink(launch.href); } catch { location.assign(launch.href); }
      } else {
        location.assign(launch.href);
      }
      return;
    }
    if (embedded && tg.isVersionAtLeast('6.1')) {
      event.preventDefault();
      tg.openLink(link.href);
    }
    $('maps').close();
  } else if (event.target === $('maps')) {
    const rect = $('maps').getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) $('maps').close();
  }
});
function card(e, index, currentDay) {
  const row = el('article', 'card');
  const link = el('a','post-link',e.title);
  link.href = e.url;
  link.target = '_blank';
  link.rel = 'noopener';
  const photo = el('img', 'photo');
  photo.alt = '';
  photo.src = './' + e.image;
  photo.loading = index < 5 ? 'eager' : 'lazy';
  photo.decoding = 'async';
  const body = el('div','card-body');
  const heading = el('h2');
  heading.append(link);
  const top = el('div','card-top');
  const ended = e.spans.every(([, last]) => last < currentDay);
  top.append(el('div','kicker',ended ? e.category + ' · Прошло' : e.category));
  const counts = el('div','post-counts');
  for (const [value,symbol,label] of [[e.reactions,'heart','Реакции'],[e.comments,'message-circle','Комментарии']]) {
    if (!Number.isInteger(value)) continue;
    const stat = el('span','stat');
    stat.title = label + ': ' + value;
    stat.setAttribute('aria-label', stat.title);
    stat.append(icon(symbol), String(value));
    counts.append(stat);
  }
  top.append(counts);
  body.append(top, heading, meta('clock-3',e.dateLabel));
  if (e.venue) {
    const address = el('button','meta venue');
    address.append(icon('map-pin'),el('span','',e.venue));
    address.setAttribute('aria-haspopup','dialog');
    address.setAttribute('aria-label','Открыть в картах: ' + e.venue);
    address.onclick = () => showMaps(e.venue);
    body.append(address);
  }
  row.append(photo,body,icon('arrow-up-right','open'));
  return row;
}
function empty(title, description, label, action) {
  const block = el('section','empty'), button = el('button','',label);
  button.onclick = action;
  block.append(icon('calendar-x-2'), el('h2','',title), el('p','',description), button);
  return block;
}
function reset() {
  $('search').value = ''; category = ''; setDates(null);
}
function setDates(dates) {
  anchor = null;
  custom = dates;
  if (!dates) viewed = null;
  render();
}
function render(keepPosition = false) {
  if (!loaded) return;
  const dates = anchor ? [anchor,anchor] : custom;
  $('date-label').textContent = dates ? dateLabel(...dates) : 'Выбрать даты';
  calButton.setAttribute('aria-label',$('date-label').textContent);
  calButton.classList.toggle('active',Boolean(dates));
  const tokens = normalize($('search').value).match(/[\p{L}\p{N}]+/gu) || [];
  const currentDay = today();
  const windowDates = dates || [tokens.length ? '0001-01-01' : currentDay, undefined];
  if (!anchor) makeCategories(windowDates[0]);
  const found = [];
  for (const event of catalog) {
    if (category && event.category !== category) continue;
    const text = normalize([event.title,event.venue,event.category,event.dateLabel].join(' '));
    if (!tokens.every(term => text.includes(term))) continue;
    const day = nextDay(event, ...windowDates);
    if (day) found.push({event,day});
  }
  const sort = $('sort').value;
  $('sort-label').textContent = $('sort').selectedOptions[0].textContent;
  found.sort((a,b) => (sort === 'popular' ? popularity(b.event)-popularity(a.event) : 0)
    || b.event.postId-a.event.postId);
  const plural = new Intl.PluralRules('ru').select(found.length);
  $('count').textContent = found.length + ' ' + ({one:'событие',few:'события',many:'событий',other:'события'}[plural]);
  $('categories').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(b.dataset.category === category)));
  $('events').replaceChildren(...(found.length ? found.map(({event},i) => card(event,i,currentDay)) :
    [empty('Событий не найдено','Попробуйте другую дату, категорию или запрос.','Сбросить фильтры',reset)]));
  if (!anchor && keepPosition !== true) {
    $('feed').scrollTop = 0;
    expandHeader();
  }
}
function renderUpdateStamp(value, checked = false) {
  const updated = new Date(value);
  if (Number.isFinite(updated.getTime())) {
    const date = new Intl.DateTimeFormat('ru', {timeZone:'Asia/Shanghai',day:'numeric',month:'short'}).format(updated);
    const fullDate = new Intl.DateTimeFormat('ru', {timeZone:'Asia/Shanghai',day:'numeric',month:'long'}).format(updated);
    const time = new Intl.DateTimeFormat('ru', {timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(updated).replace(/^0/, '');
    $('updated').textContent = date + ', ' + time;
    $('updated').dateTime = updated.toISOString();
    $('update-stamp').title = (checked ? 'Проверено ' : 'Обновлено ') + fullDate + ' в ' + time;
    $('updated').setAttribute('aria-label', $('update-stamp').title);
    $('update-stamp').hidden = false;
  } else {
    $('update-stamp').hidden = true;
  }
}
async function refreshStatus(data) {
  const url = document.querySelector('meta[name="status-url"]')?.content;
  if (!url || !Number.isSafeInteger(data.sourceLatestPostId) || data.sourceLatestPostId <= 0) return;
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),3500);
  try {
    const endpoint = new URL(url, document.baseURI);
    // Reuse a CDN cache key within each five-minute window.
    endpoint.searchParams.set('v', String(Math.floor(Date.now()/300000)));
    const response = await fetch(endpoint.href, {cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
    if (!response.ok) return;
    const status = await response.json();
    if (!status || status.latestPostId !== data.sourceLatestPostId || typeof status.checkedAt !== 'string') return;
    const checked = Date.parse(status.checkedAt), built = Date.parse(data.updatedAt);
    const displayed = Date.parse($('updated').dateTime);
    if (Number.isFinite(checked) && checked > built && checked > displayed && catalog === data.events) {
      renderUpdateStamp(status.checkedAt,true);
    }
  } catch {
    // Optional metadata must never prevent opening the catalog.
  } finally {
    clearTimeout(timer);
  }
}
let publishedCatalog, refreshing = false;
async function load() {
  if (refreshing) return;
  refreshing = true;
  if (!loaded) $('events').setAttribute('aria-busy','true');
  try {
    const response = await fetch('./events.json', {cache:'no-cache'});
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json();
    if (publishedCatalog && Date.parse(data.updatedAt) <= Date.parse(publishedCatalog.updatedAt)) {
      await refreshStatus(publishedCatalog);
      return;
    }
    if (!Array.isArray(data.events)) throw new Error('Invalid catalog');
    publishedCatalog = data;
    catalog = data.events;
    for (const event of catalog) {
      if (event.category === 'Сцена') event.category = 'Театр';
      if (event.category === 'Маркеты') event.category = 'Ярмарки';
    }
    categoryStart = undefined;
    renderUpdateStamp(data.updatedAt);
    const keepPosition = loaded;
    loaded = true;
    render(keepPosition);
    $('events').setAttribute('aria-busy','false');
    await refreshStatus(data);
  } catch {
    if (loaded) return;
    $('count').textContent = 'События';
    $('update-stamp').hidden = true;
    $('events').replaceChildren(empty('Афиша не загрузилась','Проверьте соединение и попробуйте ещё раз.','Повторить',load));
  } finally { refreshing = false; $('events').setAttribute('aria-busy','false'); }
}
$('search').oninput = render;
$('sort').onchange = render;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { render(true); void load(); }
});
function scheduleHourlyRefresh() {
  // Shanghai 10:00–21:00 is 02:00–13:00 UTC year-round.
  const now = Date.now(), next = new Date(now);
  next.setUTCMinutes(0,0,0);
  next.setUTCHours(next.getUTCHours()+1);
  if (next.getUTCHours()<2) next.setUTCHours(2);
  if (next.getUTCHours()>13) next.setUTCHours(26);
  setTimeout(() => {
    scheduleHourlyRefresh();
    if (!document.hidden) void load();
  },next.getTime()-now);
}
scheduleHourlyRefresh();

function monthStart(iso, delta = 0) {
  const day = utc(iso);
  return key(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth()+delta, 1, 12)));
}
function positionCalendar() {
  if (!dialog.open) return;
  const rect = calButton.getBoundingClientRect();
  const width = document.documentElement.clientWidth, height = window.innerHeight;
  const left = Math.max(10,Math.min(rect.left,width-dialog.offsetWidth-10));
  const top = rect.bottom + dialog.offsetHeight + 12 < height ? rect.bottom + 6 : Math.max(10,(height-dialog.offsetHeight)/2);
  dialog.style.left = left+'px'; dialog.style.top = top+'px';
}
function paintSelection() {
  const [start, end] = anchor ? [anchor, anchor] : custom || [];
  for (const btn of $('days').querySelectorAll('[data-date]')) {
    const date = btn.dataset.date;
    const edge = date === start || date === end;
    const within = start < date && date < end;
    btn.classList.toggle('edge',edge);
    btn.classList.toggle('within',within);
    btn.setAttribute('aria-pressed',String(edge || within));
  }
  $('calendar-reset').hidden = !custom && !anchor;
}
function drawCalendar() {
  $('month').textContent = new Intl.DateTimeFormat('ru',{timeZone:'UTC', month:'long',year:'numeric'}).format(utc(viewed)).replace(/\s*г\.$/,'');
  const days = [], nextMonth = monthStart(viewed,1);
  for (let i=0; i<weekday(viewed); i++) days.push(el('span'));
  const now = today();
  for (let iso=viewed; iso<nextMonth; iso=shift(iso,1)) {
    const btn = el('button','',String(Number(iso.slice(-2))));
    btn.dataset.date = iso;
    btn.classList.toggle('today',iso===now);
    if (iso===now) btn.setAttribute('aria-current','date');
    btn.setAttribute('aria-label',new Intl.DateTimeFormat('ru',{dateStyle:'full',timeZone:'UTC'}).format(utc(iso)));
    days.push(btn);
  }
  $('days').replaceChildren(...days);
  paintSelection();
  positionCalendar();
}
$('days').addEventListener('click', event => {
  const date = event.target.closest('button[data-date]')?.dataset.date;
  if (!date) return;
  if (anchor) {
    setDates([anchor, date].sort());
    dialog.close();
  } else {
    anchor = date;
    paintSelection();
    render();
  }
});
dialog.addEventListener('close', () => {
  if (anchor && !dialog.open) {
    anchor = null;
    render();
  }
});
calButton.onclick = () => {
  anchor = null;
  viewed ??= monthStart(today());
  drawCalendar(); dialog.showModal(); positionCalendar();
};
$('prev').onclick = () => {viewed=monthStart(viewed,-1);drawCalendar();};
$('next').onclick = () => {viewed=monthStart(viewed,1);drawCalendar();};
$('calendar-reset').onclick = () => {setDates(null);dialog.close();};
$('calendar-close').onclick = () => dialog.close();
dialog.addEventListener('click',event => {
  if (event.target!==dialog) return;
  const r=dialog.getBoundingClientRect();
  if (event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) dialog.close();
});
window.addEventListener('resize',positionCalendar);
load();
