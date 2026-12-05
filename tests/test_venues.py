import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from venues import english_venue, venue_from_lines


class VenueTests(unittest.TestCase):
    def test_bilingual_address(self):
        self.assertEqual(english_venue("上海当代艺术博物馆 / Power Station of Art (PSA)"), "Power Station of Art (PSA)")
        self.assertEqual(english_venue("未知场馆"), "")

    def test_address_continuation(self):
        self.assertEqual(venue_from_lines(["📍 Modern Art Museum / 艺仓美术馆", "4777 Binjiang Avenue / 滨江大道4777号"], 0),
                         "Modern Art Museum, 4777 Binjiang Avenue")

    def test_unrelated_next_line(self):
        self.assertEqual(venue_from_lines(["📍 Главная площадка — Jing’an Sculpture Park (静安雕塑公园)",
                                         "Дополнительные локации: Nanjing West Road, Suzhou Creek"], 0),
                         "Jing’an Sculpture Park")
