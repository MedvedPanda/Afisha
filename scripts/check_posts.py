"""Compare the channel head with the last successfully published catalog."""
import argparse
import json
from pathlib import Path
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit, urlunsplit

from build import CHANNEL, parse_page, read_url


def needs_update(latest, catalog):
    if type(latest) is not int or latest <= 0:
        raise ValueError("Invalid latest post ID")
    previous = catalog.get("sourceLatestPostId")
    if previous is None:
        return True  # Bootstrap older catalogs without a source watermark.
    if type(previous) is not int or previous <= 0:
        raise ValueError("Invalid published source watermark")
    return latest > previous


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
    args = parser.parse_args()
    catalog = read_catalog(args.catalog_url)
    latest = max(parse_page(read_url(f"https://t.me/s/{CHANNEL}", attempts=2, timeout=20)))
    changed = needs_update(latest, catalog)
    print(f"Published source head: {catalog.get('sourceLatestPostId')}; channel head: {latest}; update: {changed}")
    with args.github_output.open("a", encoding="utf-8") as out:
        out.write(f"changed={str(changed).lower()}\n")


if __name__ == "__main__":
    main()
