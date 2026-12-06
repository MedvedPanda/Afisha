from datetime import date
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build import collect
from check_posts import needs_update


class NewPosts(unittest.TestCase):
    def test_watermark_comparison(self):
        self.assertTrue(needs_update(102, {"sourceLatestPostId": 101}))
        self.assertFalse(needs_update(102, {"sourceLatestPostId": 102}))
        self.assertFalse(needs_update(101, {"sourceLatestPostId": 102}))
        self.assertTrue(needs_update(102, {"events": [{"postId": 101}]}))
        with self.assertRaises(ValueError):
            needs_update(102, {"sourceLatestPostId": "101"})
        with self.assertRaises(ValueError):
            needs_update(0, {})

    def test_watermark_includes_non_event_posts(self):
        today = date(2026, 12, 6)
        posts = {
            101: (today, ["Выставка", "📅 6 декабря"], ["photo"], 2),
            102: (today, ["Объявление без даты"], [], None),
        }
        with patch("build.read_url", return_value=b"page"), patch("build.parse_page", return_value=posts):
            events, latest = collect(today, [])
        self.assertEqual([e["postId"] for e in events], [101])
        self.assertEqual(latest, 102)
        self.assertFalse(needs_update(102, {"sourceLatestPostId": latest}))
