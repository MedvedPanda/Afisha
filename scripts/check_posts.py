"""Compare the channel head with the last successfully published catalog."""
import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit, urlunsplit

from build import CHANNEL, SHANGHAI, parse_page, read_url


def needs_update(latest, catalog):
    if type(latest) is not int or latest <= 0:
        raise ValueError("Invalid latest post ID")
    previous = catalog.get("sourceLatestPostId")
    if previous is None:
        return True  # Bootstrap older catalogs without a source watermark.
    if type(previous) is not int or previous <= 0:
        raise ValueError("Invalid published source watermark")
    return latest > previous


def confirmed_status(latest, catalog, checked_at):
    # Only an exact match confirms that the published catalog is current.
    if type(latest) is not int or latest <= 0:
        return None
    previous = catalog.get("sourceLatestPostId")
    if type(previous) is not int or latest != previous:
        return None
    return {"checkedAt": checked_at.isoformat(timespec="seconds"), "latestPostId": latest}


def missed_full_build(catalog, now):
    local = now.astimezone(SHANGHAI)
    morning = local.replace(hour=11, minute=17, second=0, microsecond=0)
    evening = morning.replace(hour=19)
    if local >= evening:
        slot = evening
    elif local >= morning:
        slot = morning
    else:
        slot = evening - timedelta(days=1)
    try:
        built = datetime.fromisoformat(catalog["updatedAt"])
    except (KeyError, TypeError, ValueError):
        return True
    return built.tzinfo is None or built < slot


def read_catalog(url):
    parts = urlsplit(url)
    # The Pages CDN can serve an older catalog under its normal URL.
    query = parts.query + ("&" if parts.query else "") + "check=" + str(time.time_ns())
    fresh = urlunsplit(parts._replace(query=query))
    try:
        return json.loads(read_url(fresh, attempts=2, timeout=20))
    except HTTPError as exc:
        if exc.code == 404:
            return {}
        raise


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--catalog-url", required=True)
    parser.add_argument("--github-output", type=Path, required=True)
    parser.add_argument("--status-file", type=Path, required=True)
    args = parser.parse_args()
    catalog = read_catalog(args.catalog_url)
    latest = max(parse_page(read_url(f"https://t.me/s/{CHANNEL}", attempts=2, timeout=20)))
    changed = needs_update(latest, catalog)
    print(f"Published source head: {catalog.get('sourceLatestPostId')}; channel head: {latest}; update: {changed}")
    now = datetime.now(timezone.utc)
    catch_up = missed_full_build(catalog, now)
    print(f"Missed full build as of {now.isoformat()}: {catch_up}")
    status = confirmed_status(latest, catalog, now)
    if status is not None:
        args.status_file.write_text(json.dumps(status, separators=(",", ":")) + "\n", encoding="utf-8")
    with args.github_output.open("a", encoding="utf-8") as out:
        out.write(f"changed={str(changed).lower()}\n")
        out.write(f"catch_up={str(catch_up).lower()}\n")
        out.write(f"confirmed={str(status is not None).lower()}\n")


if __name__ == "__main__":
    main()
