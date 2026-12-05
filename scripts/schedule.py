"""Interpret explicit dates on the channel's schedule lines."""
from datetime import date
import re

MONTHS = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()
MONTH = "(?:" + "|".join(MONTHS) + ")"
ATOM = rf"(?:\d{{4}}\.\d{{1,2}}\.\d{{1,2}}|\d{{1,2}}\.\d{{1,2}}(?:\.\d{{4}})?|\d{{1,2}}\s+{MONTH}(?:\s+\d{{4}})?|\d{{1,2}})"


def parts(token):
    fields = re.split(r"[.\s]+", token)
    if len(fields[0]) == 4:
        return tuple(map(int, reversed(fields)))
    day = int(fields[0])
    month = fields[1] if len(fields) > 1 else None
    if month in MONTHS:
        month = MONTHS.index(month) + 1
    return day, int(month) if month else None, int(fields[2]) if len(fields) > 2 else None


def parse_dates(label, published):
    clean = re.sub(r"[–—−‑]", "-", label.lower()).strip(" ;.")
    clean = re.sub(r"\s+год(?:а)?\b", "", clean)
    clean = re.sub(rf"({MONTH}),\s*(\d{{4}})\b", r"\1 \2", clean)
    clean = re.sub(r"\s*\(вход до \d{1,2}:\d{2}\)$", "", clean)
    clean = re.sub(r"\s*\(продолжительность:\s*(?:около )?\d+ минут(?: без антракта)?\)$", "", clean)
    clean = re.sub(r"\s*\|\s*(?:двери в )?\d{1,2}:\d{2}\s*(?:/|, начало в)\s*\d{1,2}:\d{2}$", "", clean)
    clean = re.sub(r"\s*&\s*", ", ", clean)
    # Only drop a time suffix when it contains no further event date.
    clean = re.sub(r"\s*[,|—-]?\s*(?:[а-я]+\s+)?\d{1,2}:\d{2}(?:(?:\s*(?:-|до|и)\s*\d{1,2}:\d{2})?)(?:\s*\([^()0-9]*\))?$", "", clean)
    clean = re.sub(r"\s*\((понедельник|вторник|среда|четверг|пятница|суббота|воскресенье)\)$", "", clean).strip(" ,|;")
    clean = re.sub(r"^(?:выставка:\s*|ярмарка\s+)", "", clean)
    until = bool(re.match(r"^(до|по)\s", clean))
    clean = re.sub(r"^(с|до|по)\s+", "", clean)
    clean = re.sub(r"\s+по\s+", "-", clean)
    if not re.fullmatch(rf"{ATOM}(?:\s*(?:-|,|\bи\b)\s*{ATOM})*", clean):
        return []
    tokens = re.findall(ATOM, clean)
    fields = [parts(t) for t in tokens]
    separators = re.split(ATOM, clean)[1:-1]
    if until and len(fields) != 1:
        return []
    dates = []
    for i, (day, month, year) in enumerate(fields):
        month = month or next((m for _, m, _ in fields[i:] if m), None)
        if not month:
            return []
        explicit = next(((j, y) for j, (_, _, y) in enumerate(fields) if y), None)
        if year is None and explicit:
            j, year = explicit
            if i < j and month > fields[j][1]:
                year -= 1
            elif i > j and month < fields[j][1]:
                year += 1
        if year is None:
            year = published.year + (published.month >= 11 and month <= 2)
            if dates and month < dates[-1].month:
                year = dates[-1].year + 1
        try:
            current = date(year, month, day)
        except ValueError:
            return []
        if dates and current < dates[-1]:
            return []
        dates.append(current)
    spans = []
    for i, current in enumerate(dates):
        day = current.isoformat()
        if i and "-" in separators[i-1]:
            spans[-1][1] = day
        else:
            spans.append([None if until else day, day])
    return spans
