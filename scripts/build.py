"""Build a self-contained Pages directory from the public Telegram channel."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from io import BytesIO
import json
from html import escape
import os
from pathlib import Path
import re
import shutil
import time
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from lxml import etree, html
from PIL import Image, ImageOps
from schedule import parse_dates
from venues import english_venue, venue_from_lines

ROOT = Path(__file__).resolve().parents[1]
CHANNEL = "afisha_shanghai"
SHANGHAI = timezone(timedelta(hours=8))
ARCHIVE_START = date(2026, 9, 1)
COLLECTIONS = json.loads((ROOT / "scripts/collections.json").read_text("utf-8"))
DATE_MARK = re.compile(r"^(?:[📆📅🗓]\ufe0f?\s*|(?:Даты?|Когда)\s*:\s*)", re.I)
EMOJI = re.compile("[\U0001f000-\U0001faff\u2600-\u27bf\u200d\ufe0f]+")
CATEGORIES = {
    "Выставки": r"выставк|выставоч|фотовыстав|экспозиц|#музей|exhibition",
    "Театр": r"балет|спектакл|мюзикл|театр|стендап|stand[ -]?up|опера\b|ледовое шоу",
    "Музыка": r"концерт|#музыка|джаз|клубная ночь|\bтур\b|рейв",
    "Ярмарки": r"ярмарк|маркет|christmas market",
    "Спорт": r"марафон|чемпионат|теннис|#спорт",
    "Фестивали": r"фестивал",
}


def read_url(url, attempts=3, timeout=35):
    for attempt in range(attempts):
        try:
            req = Request(url, headers={"User-Agent": "MedvedPandaAfisha/1.0 (public channel reader)"})
            with urlopen(req, timeout=timeout) as response:
                return response.read()
        except OSError:
            if attempt + 1 == attempts:
                raise
            time.sleep(2 ** attempt)


def clean(text):
    return " ".join(EMOJI.sub("", text).split()).strip()


def reaction_count(node):
    items = node.xpath('.//*[contains(concat(" ",normalize-space(@class)," ")," tgme_reaction ")]')
    counts = ["".join(item.xpath("./text()")).strip().replace("\u00a0", "").replace(" ", "") for item in items]
    if counts and all(re.fullmatch(r"[0-9]+", count) for count in counts):
        return sum(map(int, counts))
    return None


def discussion_count(raw, pid):
    doc = html.fromstring(raw.decode("utf-8"))
    links = doc.xpath('//*[contains(@class,"tgme_post_discussion_header")]//a/@href')
    if f"https://t.me/{CHANNEL}/{pid}" not in links:
        return None
    for script in doc.xpath("//script/text()"):
        match = re.search(r"TWidgetDiscussion\.init\((\{[^\n]*\})\);", script)
        if match:
            count = json.loads(match[1]).get("comments_cnt")
            return count if type(count) is int and count >= 0 else None
    return None


def add_comments(events, prior=()):
    previous = {e["postId"]: e.get("comments") for e in prior}
    def read_count(pid):
        try:
            raw = read_url(f"https://t.me/{CHANNEL}/{pid}?embed=1&discussion=1", attempts=2, timeout=10)
            count = discussion_count(raw, pid)
        except (OSError, ValueError, etree.ParserError):
            count = None
        return pid, count if count is not None else previous.get(pid)
    with ThreadPoolExecutor(4) as pool:
        counts = dict(pool.map(read_count, sorted({event["postId"] for event in events})))
    for event in events:
        event["comments"] = counts[event["postId"]]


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
        posts[pid] = (published, lines, photos, reaction_count(node))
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
    for line in lines:
        label = re.fullmatch(r"(?:Категория|Рубрика)\s*:\s*([^\W\d_][\w -]{0,39})", clean(line), re.I)
        if label:
            name = label[1].strip()
            aliases = {"маркеты": "Ярмарки", "сцена": "Театр"}
            return aliases.get(name.casefold(), name[:1].upper() + name[1:].lower())
    for sample in (title, " ".join(s for s in lines if s.startswith("#")), " ".join(lines)):
        for category, pattern in CATEGORIES.items():
            if re.search(pattern, sample, re.I):
                return category
    return "Город"


def events_for(pid, post):
    published, lines, photos, reactions = post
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
            if category == "Ярмарки":
                nearby = source[date_at:].split("📍", 1)
                if len(nearby) == 2:
                    venue = re.split(r"[🎟🎫]|\s\(.*|[。]|\.\s", nearby[1].strip(), 1)[0]
            specs.append((name, label, photo_number, category, english_venue(clean(venue)), list(range(7))))
    else:
        date_lines = [DATE_MARK.sub("", line) for line in lines if DATE_MARK.match(line)
                      and clean(DATE_MARK.sub("", line)).casefold() != "расписание"]
        if len(date_lines) != 1:
            return []
        if pid in (5230, 5460) and len(lines) > 2 and DATE_MARK.match(lines[2]):
            title = clean(lines[1])
        venue = next((clean(re.sub(r"^адрес:\s*", "", clean(s), flags=re.I)) for s in lines if s.startswith("📍")), "")
        if re.search(r"\b(ханг?чжоу|пекин|сучжоу|hangzhou|beijing|suzhou|ningbo|taizhou)\b", venue, re.I):
            return []
        venue = next((venue_from_lines(lines, i) for i, s in enumerate(lines) if s.startswith("📍")), "")
        category = classify(title, lines)
        specs.append((title, date_lines[0], 1, category, venue, weekday_mask(lines)))
    events = []
    for title, label, photo, category, venue, weekdays in specs:
        spans = parse_dates(label, published)
        if spans and weekdays:
            events.append(dict(id=f"{pid}-{photo}", postId=pid, title=title, category=category,
                               venue=venue, dateLabel=label, spans=spans, weekdays=weekdays, reactions=reactions,
                               published=published.isoformat(), url=f"https://t.me/{CHANNEL}/{pid}",
                               sourcePhoto=photos[photo-1]))
    return events


def collect(today, prior, cache=None):
    retained = {e["postId"] for e in prior if any(end >= today.isoformat() for _, end in e["spans"])}
    seen, events, cursor = set(), [], None
    counts = Counter()
    source_latest_post_id = None

    def ingest(posts):
        for pid, post in posts.items():
            if pid in seen:
                continue
            seen.add(pid)
            if post[0] < ARCHIVE_START and pid not in retained:
                continue
            parsed = events_for(pid, post)
            counts["dated"] += bool(parsed)
            events.extend(parsed)

    while True:
        local = cache / f"{cursor or 'latest'}.html" if cache else None
        suffix = f"?before={cursor}" if cursor else ""
        raw = local.read_bytes() if local and local.exists() else read_url(f"https://t.me/s/{CHANNEL}{suffix}")
        posts = parse_page(raw)
        if cursor is None:
            source_latest_post_id = max(posts)
        ingest(posts)
        oldest = min(posts)
        reached = min(post[0] for post in posts.values())
        if reached < ARCHIVE_START or b"tme_messages_more" not in raw:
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
    print(f"Read through {reached}. {len(seen)} posts checked, {counts['dated']} with supported schedules, {len(events)} cards including archive.")
    return events, source_latest_post_id


def build(out, prior=None, cache=None):
    now = datetime.now(SHANGHAI)
    events, source_latest_post_id = collect(now.date(), prior or [], cache)
    add_comments(events, prior or [])
    shutil.copytree(ROOT / "site", out, dirs_exist_ok=True)
    maps_version = sha256((out / "map-links.js").read_bytes()).hexdigest()[:12]
    for importer in ("app.js", "map.html"):
        path = out / importer
        path.write_text(path.read_text("utf-8").replace("'./map-links.js'", f"'./map-links.js?v={maps_version}'"), "utf-8")
    index = out / "index.html"
    page = index.read_text("utf-8")
    for asset in ("app.js", "style.css"):
        version = sha256((out / asset).read_bytes()).hexdigest()[:12]
        page = page.replace(f'"./{asset}"', f'"./{asset}?v={version}"')
    repository = os.environ.get("GITHUB_REPOSITORY", "")
    if re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        status_url = f"https://raw.githubusercontent.com/{repository}/status/status.json"
        page = page.replace('name="status-url" content=""',
                            f'name="status-url" content="{escape(status_url, quote=True)}"')
    endpoint = os.environ.get("LAUNCH_ENDPOINT", "").strip()
    if endpoint:
        address = urlparse(endpoint)
        if (address.scheme != "https" or not address.hostname or address.username or address.password
                or address.query or address.fragment or address.path != "/launch"):
            raise ValueError("LAUNCH_ENDPOINT must be a public HTTPS URL ending in /launch")
        page = page.replace('name="launch-endpoint" content=""',
                            f'name="launch-endpoint" content="{escape(endpoint, quote=True)}"')
    index.write_text(page, "utf-8")
    tencent_referer = os.environ.get("TENCENT_MAP_REFERER", "").strip()
    if tencent_referer:
        handoff = out / "map.html"
        handoff.write_text(handoff.read_text("utf-8").replace('name="tencent-map-referer" content=""',
                           f'name="tencent-map-referer" content="{escape(tencent_referer, quote=True)}"'), "utf-8")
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
    catalog = dict(updatedAt=now.isoformat(timespec="seconds"), sourceLatestPostId=source_latest_post_id, events=events)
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
