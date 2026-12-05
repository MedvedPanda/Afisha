"""Build a self-contained Pages directory from the public Telegram channel."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import shutil
import time
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from lxml import html
from PIL import Image, ImageOps
from schedule import parse_dates

ROOT = Path(__file__).resolve().parents[1]
CHANNEL = "afisha_shanghai"
SHANGHAI = timezone(timedelta(hours=8))
COLLECTIONS = json.loads((ROOT / "scripts/collections.json").read_text("utf-8"))
DATE_MARK = re.compile(r"^(?:[📆📅🗓]\ufe0f?\s*|(?:Даты?|Когда)\s*:\s*)", re.I)
EMOJI = re.compile("[\U0001f000-\U0001faff\u2600-\u27bf\u200d\ufe0f]+")
CATEGORIES = {
    "Выставки": r"выставк|выставоч|фотовыстав|экспозиц|#музей|exhibition",
    "Сцена": r"балет|спектакл|мюзикл|театр|стендап|stand[ -]?up|опера\b|ледовое шоу",
    "Музыка": r"концерт|#музыка|джаз|клубная ночь|\bтур\b|рейв",
    "Маркеты": r"ярмарк|маркет|christmas market",
    "Спорт": r"марафон|чемпионат|теннис|#спорт",
    "Фестивали": r"фестивал",
}


def read_url(url):
    for attempt in range(3):
        try:
            req = Request(url, headers={"User-Agent": "MedvedPandaAfisha/1.0 (public channel reader)"})
            with urlopen(req, timeout=35) as response:
                return response.read()
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def clean(text):
    return " ".join(EMOJI.sub("", text).split()).strip()


def parse_page(raw):
    doc = html.fromstring(raw.decode("utf-8"))
    nodes = doc.xpath('//*[@data-post]')
    posts = {}
    for node in nodes:
        key = re.fullmatch(CHANNEL + r"/(\d+)", node.get("data-post", ""))
        if not key:
            continue
        pid = int(key[1])
        dates = node.xpath('.//a[contains(@class,"tgme_widget_message_date")]')
        if not dates or dates[-1].get("href") != f"https://t.me/{CHANNEL}/{pid}":
            continue
        timestamp = dates[-1].xpath('.//time/@datetime')[0]
        published = datetime.fromisoformat(timestamp).astimezone(SHANGHAI).date()
        text_nodes = node.xpath('.//*[contains(@class,"js-message_text")]')
        lines = []
        if text_nodes:
            body = text_nodes[-1]
            for br in body.xpath(".//br"):
                br.tail = "\n" + (br.tail or "")
            lines = [line.strip() for line in body.text_content().splitlines() if line.strip()]
        photos = []
        for el in node.xpath('.//*[contains(concat(" ",normalize-space(@class)," ")," tgme_widget_message_photo_wrap ")]'):
            match = re.search(r"background-image:\s*url\(['\"]?(https://[^'\")]+)", el.get("style", ""))
            if match and re.fullmatch(r"cdn\d*\.(?:telesco\.pe|telegram-cdn\.org)|cdn\d*\.cdn-telegram\.org", urlparse(match[1]).hostname or ""):
                photos.append(match[1])
        posts[pid] = (published, lines, photos)
    if not posts:
        raise RuntimeError("Telegram returned no identifiable channel posts")
    return posts


def weekday_mask(lines):
    text = " ".join(lines).lower()
    if re.search(r"понедельник и вторник закрыт", text):
        return [2, 3, 4, 5, 6]
    if re.search(r"по вторникам закрыт", text):
        return [0, 2, 3, 4, 5, 6]
    if re.search(r"(пн|понедельник\w*)\s*[-—–:,]?\s*(выходн|закрыт)|кроме понедельник|вт\s*[-—–]\s*вс|вторника по воскресенье", text):
        return [1, 2, 3, 4, 5, 6]
    if re.search(r"по выходным|только по |кроме |выходно[йе]|выходные дни|закрыт[оы] по", text):
        return []
    return list(range(7))


def classify(title, lines):
    for sample in (title, " ".join(s for s in lines if s.startswith("#")), " ".join(lines)):
        for category, pattern in CATEGORIES.items():
            if re.search(pattern, sample, re.I):
                return category
    return "Город"


def events_for(pid, post):
    published, lines, photos = post
    if not lines or not photos:
        return []
    title = clean(lines[0])
    if re.search(r"в (Пекине|Ханчжоу|Сучжоу|Гуанчжоу)|рядом с Шанхаем|отмен[её]н|перенес[её]н", title, re.I):
        return []
    source = " ".join(" ".join(lines).split())
    specs = []
    if str(pid) in COLLECTIONS:
        # Look up the title and date together. An edited or reordered caption
        # must not silently assign a neighbouring event's schedule.
        for name, label, photo_number, category in COLLECTIONS[str(pid)]:
            at = source.find(name)
            date_at = source.find(label, at + len(name))
            if at < 0 or date_at < 0 or date_at - at > len(name) + 75 or photo_number > len(photos):
                continue
            venue = ""
            if category == "Маркеты":
                nearby = source[date_at:].split("📍", 1)
                if len(nearby) == 2:
                    venue = re.split(r"[🎟🎫]|\s\(.*|[。]|\.\s", nearby[1].strip(), 1)[0]
            specs.append((name, label, photo_number, category, clean(venue), list(range(7))))
    else:
        date_lines = [DATE_MARK.sub("", line) for line in lines if DATE_MARK.match(line)]
        if len(date_lines) != 1:
            return []
        if pid in (5230, 5460) and len(lines) > 2 and DATE_MARK.match(lines[2]):
            title = clean(lines[1])
        venue = next((clean(re.sub(r"^адрес:\s*", "", clean(s), flags=re.I)) for s in lines if s.startswith("📍")), "")
        if re.search(r"\b(ханг?чжоу|пекин|сучжоу|hangzhou|beijing|suzhou)\b", venue, re.I):
            return []
        category = classify(title, lines)
        specs.append((title, date_lines[0], 1, category, venue, weekday_mask(lines)))
    events = []
    for title, label, photo, category, venue, weekdays in specs:
        spans = parse_dates(label, published)
        if spans and weekdays:
            events.append(dict(id=f"{pid}-{photo}", postId=pid, title=title, category=category,
                               venue=venue, dateLabel=label, spans=spans, weekdays=weekdays,
                               published=published.isoformat(), url=f"https://t.me/{CHANNEL}/{pid}",
                               sourcePhoto=photos[photo-1]))
    return events


def collect(today, prior, cache=None):
    since = today - timedelta(days=70)
    retained = {e["postId"] for e in prior if any(end >= today.isoformat() for _, end in e["spans"])}
    seen, events, cursor = set(), [], None
    counts = Counter()

    def ingest(posts):
        for pid, post in posts.items():
            if pid in seen:
                continue
            seen.add(pid)
            parsed = events_for(pid, post)
            counts["dated"] += bool(parsed)
            events.extend(e for e in parsed if any(end >= today.isoformat() for _, end in e["spans"]))

    while True:
        local = cache / f"{cursor or 'latest'}.html" if cache else None
        suffix = f"?before={cursor}" if cursor else ""
        raw = local.read_bytes() if local and local.exists() else read_url(f"https://t.me/s/{CHANNEL}{suffix}")
        posts = parse_page(raw)
        ingest(posts)
        oldest = min(posts)
        if min(post[0] for post in posts.values()) <= since or b"tme_messages_more" not in raw:
            break
        if cursor and oldest >= cursor:
            raise RuntimeError("Telegram pagination stopped advancing")
        cursor = oldest
        time.sleep(.12)
    for pid in sorted(retained - seen):
        posts = parse_page(read_url(f"https://t.me/s/{CHANNEL}/{pid}"))
        if pid in posts:
            ingest({pid: posts[pid]})
    if not counts["dated"]:
        raise RuntimeError("No verified dated posts. Inspect source markup before replacing live data.")
    print(f"Read {len(seen)} channel posts, {counts['dated']} with supported schedules, {len(events)} current cards.")
    return events


def build(out, prior=None, cache=None):
    now = datetime.now(SHANGHAI)
    events = collect(now.date(), prior or [], cache)
    shutil.copytree(ROOT / "site", out, dirs_exist_ok=True)
    media = out / "media"
    media.mkdir(exist_ok=True)

    def thumbnail(item):
        content = read_url(item.pop("sourcePhoto"))
        with Image.open(BytesIO(content)) as original:
            picture = ImageOps.exif_transpose(original).convert("RGB")
            picture.thumbnail((440, 520), Image.Resampling.LANCZOS)
            encoded = BytesIO()
            picture.save(encoded, format="WEBP", quality=82, method=5)
        data = encoded.getvalue()
        name = item["id"] + "-" + sha256(data).hexdigest()[:10] + ".webp"
        (media / name).write_bytes(data)
        item["image"] = "media/" + name

    with ThreadPoolExecutor(5) as pool:
        list(pool.map(thumbnail, events))
    catalog = dict(updatedAt=now.isoformat(timespec="seconds"), events=events)
    (out / "events.json").write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), "utf-8")
    print(f"Built {out} with {len(events)} verified photos.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    parser.add_argument("--prior", type=Path)
    parser.add_argument("--page-cache", type=Path, help="Optional cache for local reproducibility")
    args = parser.parse_args()
    previous = json.loads(args.prior.read_text("utf-8"))["events"] if args.prior else []
    build(args.out, previous, args.page_cache)
