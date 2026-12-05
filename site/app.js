import {brief, key, nextDay, today, utc, weekday, weekend} from './dates.js';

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
  document.querySelector('meta[name=theme-color]').content = paper;
  if (embedded && tg.isVersionAtLeast('6.9')) {
    tg.setHeaderColor(paper);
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
document.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (link && embedded && tg.isVersionAtLeast('6.1') && /^https:\/\/t\.me\/afisha_shanghai(?:\/\d+)?$/.test(link.href)) {
    event.preventDefault();
    tg.openTelegramLink(link.href);
  }
});

let catalog = [], period = 'all', custom = null, loaded = false;
let draft = [], mode = 'day', viewed;
const dialog = $('calendar'), calButton = $('calendar-open');
const dayButtons = document.querySelectorAll('[data-period]');
const normalize = text => text.toLocaleLowerCase('ru').replaceAll('ё','е').trim();

function meta(name, text) {
  const row = el('div','meta');
  row.append(icon(name), el('span','',text));
  return row;
}
function card(e, index) {
  const row = el('a', 'card');
  row.href = e.url;
  row.target = '_blank';
  row.rel = 'noopener';
  const photo = el('img', 'photo');
  photo.alt = '';
  photo.src = './' + e.image;
  photo.loading = index < 5 ? 'eager' : 'lazy';
  photo.decoding = 'async';
  const body = el('div','card-body');
  body.append(el('div','kicker',e.category), el('h2','',e.title), meta('calendar-days',e.dateLabel));
  if (e.venue) body.append(meta('map-pin',e.venue));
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
  $('search').value = ''; $('category').value = ''; setPeriod('all');
}
function setPeriod(value, dates = null) {
  period = value; custom = dates; render();
}
function render() {
  if (!loaded) return;
  const now = today(), windowDates = custom || (period === 'today' ? [now,now] : period === 'weekend' ? weekend(now) : [now, null]);
  const tokens = normalize($('search').value).split(/\s+/).filter(Boolean);
  const found = [];
  for (const event of catalog) {
    if ($('category').value && event.category !== $('category').value) continue;
    const text = normalize([event.title,event.venue,event.category].join(' '));
    if (!tokens.every(term => text.includes(term))) continue;
    const day = nextDay(event, windowDates[0], windowDates[1] || undefined);
    if (day) found.push({event,day});
  }
  found.sort((a,b) => ($('sort').value === 'date' ? a.day.localeCompare(b.day) : 0) || b.event.postId-a.event.postId);
  $('count').textContent = 'События · ' + found.length;
  $('category').parentElement.classList.toggle('active',Boolean($('category').value));
  dayButtons.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.period === period)));
  $('selection').hidden = !custom;
  if (custom) {
    $('selection').textContent = custom.map(brief).filter((v,i,a) => i === 0 || v !== a[0]).join(' – ') + ' ×';
    $('selection').setAttribute('aria-label','Сбросить выбранные даты');
  }
  calButton.classList.toggle('active', !!custom);
  $('events').replaceChildren(...(found.length ? found.map(({event},i) => card(event,i)) :
    [empty('Событий не найдено','Попробуйте другую дату, категорию или запрос.','Сбросить фильтры',reset)]));
  $('feed').scrollTop = 0;
}
async function load() {
  $('events').setAttribute('aria-busy','true');
  try {
    const response = await fetch('./events.json', {cache:'no-cache'});
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json();
    catalog = data.events;
    const categories = [...new Set(catalog.map(e => e.category))].sort((a,b) => a.localeCompare(b,'ru'));
    $('category').replaceChildren(new Option('Категория',''), ...categories.map(c => new Option(c,c)));
    $('updated').textContent = 'Обновлено ' + new Intl.DateTimeFormat('ru', {timeZone:'Asia/Shanghai',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}).format(new Date(data.updatedAt)) + ' · время Шанхая';
    loaded = true; render();
  } catch {
    $('count').textContent = 'События';
    $('events').replaceChildren(empty('Афиша не загрузилась','Проверьте соединение и попробуйте ещё раз.','Повторить',load));
  } finally { $('events').setAttribute('aria-busy','false'); }
}
dayButtons.forEach(btn => btn.onclick = () => setPeriod(btn.dataset.period));
$('search').oninput = render;
$('category').onchange = render;
$('sort').onchange = render;
$('selection').onclick = () => setPeriod('all');
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

function monthStart(iso, delta = 0) {
  const day = utc(iso);
  return key(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth()+delta, 1, 12)));
}
function positionCalendar() {
  if (!dialog.open) return;
  const rect = calButton.getBoundingClientRect();
  const width = document.documentElement.clientWidth, height = window.innerHeight;
  const left = Math.max(10,Math.min(rect.right-dialog.offsetWidth,width-dialog.offsetWidth-10));
  const top = rect.bottom + dialog.offsetHeight + 12 < height ? rect.bottom + 6 : Math.max(10,(height-dialog.offsetHeight)/2);
  dialog.style.left = left+'px'; dialog.style.top = top+'px';
}
function drawCalendar(focusDate) {
  $('month').textContent = new Intl.DateTimeFormat('ru',{timeZone:'UTC', month:'long',year:'numeric'}).format(utc(viewed)).replace(/\s*г\.$/,'');
  const days = [], nextMonth = monthStart(viewed,1);
  for (let i=0; i<weekday(viewed); i++) days.push(el('span'));
  const now = today();
  for (let n=1; n<=31; n++) {
    const iso = viewed.slice(0,8) + String(n).padStart(2,'0');
    if (key(utc(iso)) >= nextMonth) break;
    const btn = el('button','',String(n));
    btn.dataset.date = iso;
    btn.classList.toggle('today',iso===now);
    if (iso===now) btn.setAttribute('aria-current','date');
    btn.classList.toggle('edge',draft.includes(iso));
    btn.classList.toggle('within',Boolean(draft[1] && iso>draft[0] && iso<draft[1]));
    btn.setAttribute('aria-label',new Intl.DateTimeFormat('ru',{dateStyle:'full',timeZone:'UTC'}).format(utc(iso)));
    btn.setAttribute('aria-pressed',String(draft.includes(iso) || !!(draft[1] && iso>draft[0] && iso<draft[1])));
    btn.onclick = () => {
      draft = mode === 'range' && draft.length === 1 ? [draft[0],iso].sort() : [iso];
      drawCalendar(iso);
    };
    days.push(btn);
  }
  $('days').replaceChildren(...days);
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.mode === mode)));
  $('apply').disabled = mode==='range' ? draft.length!==2 : !draft.length;
  $('hint').textContent = mode==='range' && draft.length===1 ? 'Теперь выберите последнюю дату' : draft.length ? draft.map(brief).join(' – ') : mode==='day' ? 'Выберите день' : 'Выберите первую дату';
  positionCalendar();
  if (focusDate) $('days').querySelector('[data-date="'+focusDate+'"]')?.focus({preventScroll:true});
}
calButton.onclick = () => {
  mode = custom && custom[0]!==custom[1] ? 'range' : 'day';
  draft = custom ? (mode==='day' ? [custom[0]] : [...custom]) : [];
  viewed = monthStart(draft[0] || today());
  drawCalendar(); dialog.showModal(); positionCalendar();
};
document.querySelectorAll('[data-mode]').forEach(btn => btn.onclick = () => {
  if (mode!==btn.dataset.mode) {mode=btn.dataset.mode;draft=draft.slice(0,1);drawCalendar();}
});
$('prev').onclick = () => {viewed=monthStart(viewed,-1);drawCalendar();};
$('next').onclick = () => {viewed=monthStart(viewed,1);drawCalendar();};
$('apply').onclick = () => { setPeriod('custom',[draft[0],draft.at(-1)]);dialog.close(); };
$('calendar-reset').onclick = () => {setPeriod('all');dialog.close();};
$('calendar-close').onclick = () => dialog.close();
dialog.addEventListener('click',event => {
  if (event.target!==dialog) return;
  const r=dialog.getBoundingClientRect();
  if (event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) dialog.close();
});
window.addEventListener('resize',positionCalendar);
load();
