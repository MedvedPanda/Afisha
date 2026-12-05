"""Format public venue lines for the English address displayed in the feed."""
import re
import unicodedata

# Literal source fragments. Keep house numbers and translated room names tied
# to the actual text, including when a channel editor revises an old post.
TRANSLATIONS = {
    "蜚声上海 PHASE LIVEHOUSE SHANGHAI": "PHASE LIVEHOUSE SHANGHAI",
    "上海市静安区中兴路1683号 金融街购物中心3层L3-27": "Unit L3-27, 3rd Floor, 1683 Zhongxing Road, Jing'an District",
    "上海文化广场主剧场": "Shanghai Culture Square — Main Theatre",
    "上海文化广场 主剧场": "Shanghai Culture Square — Main Theatre",
    "上海市黄浦区茂名南路178号（主剧场）": "178 Maoming South Road, Huangpu District",
    "CH8纪希演艺中心": "CH8 Jixi Performing Arts Center",
    "上海市杨浦区军工路1076号三号馆": "Hall 3, 1076 Jungong Road, Yangpu District",
    "YOUNG剧场 — Основная сцена (上海市杨浦区控江路1155号)": "YOUNG Theatre — Main Stage, 1155 Kongjiang Road, Yangpu District",
    "YOUNG剧场 · 绿匣子 / Green Box (上海市杨浦区控江路1155号)": "YOUNG Theatre — Green Box, 1155 Kongjiang Road, Yangpu District",
    "上海市浦东区丁香路425号": "425 Dingxiang Road, Pudong",
    "上海市黄浦区茂名南路57号": "57 Maoming South Road, Huangpu District",
    "黄浦区威海路48号": "48 Weihai Road, Huangpu District",
    "Fotografiska 影像艺术中心": "Fotografiska",
    "800 East Nangjing Road": "800 Nanjing East Road",
    "Shanghai University Museum — 1-й этаж": "Shanghai University Museum, 1st Floor",
    "специальный выставочный зал": "Special Exhibition Hall",
    "корпус C": "Building C",
    "3-й этаж": "3rd Floor",
    "浦东美术馆": "Museum of Art Pudong",
    "世博会博物馆 2号临展厅, 上海市黄浦区蒙自路818号 / World Expo Museum, Hall 2, No.818": "World Expo Museum, Hall 2, 818 Mengzi Road, Huangpu District",
    "上海文化广场 主剧场 / Shanghai Culture Square - Main Theatre": "Shanghai Culture Square — Main Theatre",
}
ADDRESS_LINE = re.compile(
    r"\b(?:road|avenue|lane|district|lu|street|square|floor|building|phase)\b|"
    r"(?:^|\s)No\.\s*\d|\d+号|^Адрес:", re.I
)


def latin(value):
    letters = [c for c in value if c.isalpha()]
    return bool(letters) and all("LATIN" in unicodedata.name(c, "") for c in letters)


def english_venue(text):
    for source in sorted(TRANSLATIONS, key=len, reverse=True):
        translation = TRANSLATIONS[source]
        text = text.replace(source, translation)
    text = re.sub(r"^(?:Адрес|Старт|Шанхай)\s*:\s*|^Главная площадка\s*—\s*", "", text, flags=re.I)
    pieces = []
    for part in re.split(r"\s*/\s*|,\s*(?![^()]*\))", text):
        part = part.strip(" ,;")
        if not part:
            continue
        if not latin(part):
            # Choose the English member of a bilingual parenthetical pair.
            inner = re.findall(r"\(([^()]*)\)", part)
            outer = re.sub(r"\([^()]*\)", "", part).strip()
            part = next((s for s in [outer, *inner] if latin(s)), "")
        if part and part not in pieces:
            pieces.append(part)
    return ", ".join(pieces)


def venue_from_lines(lines, index):
    first = lines[index].removeprefix("📍").strip()
    venue = english_venue(first)
    if index + 1 < len(lines):
        following = lines[index + 1]
        is_address = ADDRESS_LINE.search(following) or following.startswith("First Department Store,")
        if is_address and following[0].isalnum() and not re.match(r"[А-Яа-яЁё]", following.removeprefix("Адрес:").lstrip()):
            extra = english_venue(following)
            if extra and extra not in venue:
                venue = ", ".join(filter(None, [venue, extra]))
    return venue
