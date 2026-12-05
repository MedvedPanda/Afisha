from datetime import date
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build import events_for, weekday_mask
from schedule import parse_dates


class ChannelSchedules(unittest.TestCase):
    def test_source_formats(self):
        published = date(2026, 12, 4)
        cases = {
            "9, 10 и 11 декабря": [["2026-12-09","2026-12-09"],["2026-12-10","2026-12-10"],["2026-12-11","2026-12-11"]],
            "15.12.2026 - 03.01.2027": [["2026-12-15","2027-01-03"]],
            "18 декабря 2026 — 3 января 2027": [["2026-12-18","2027-01-03"]],
            "31 декабря – 3 января": [["2026-12-31","2027-01-03"]],
            "до 6 декабря 2026": [[None,"2026-12-06"]],
            "2026.12.16 — 2027.8.15": [["2026-12-16","2027-08-15"]],
            "12 декабря — 19:30": [["2026-12-12","2026-12-12"]],
            "21 ноября 2026 (суббота) | 20:00": [["2026-11-21","2026-11-21"]],
            "24 и 25 октября, 2026": [["2026-10-24","2026-10-24"],["2026-10-25","2026-10-25"]],
            "до 3 января 2027 | 10:00–18:00 (вход до 17:30)": [[None,"2027-01-03"]],
            "6 — 8 ноября & 13 — 15 ноября 2026": [["2026-11-06","2026-11-08"],["2026-11-13","2026-11-15"]],
            "31 февраля": [], "до уточнения": [], "по выходным": [],
            "4–27 декабря (по выходным + 24 декабря)": [],
        }
        for source, expected in cases.items():
            with self.subTest(source=source):
                self.assertEqual(parse_dates(source, published), expected)

    def test_closures_in_real_captions(self):
        self.assertEqual(weekday_mask(["⏰ Вт–Вс: 10:00 — 18:00"]), [1,2,3,4,5,6])
        self.assertEqual(weekday_mask(["(понедельник и вторник закрыто)"]), [2,3,4,5,6])
        self.assertNotIn(1,weekday_mask(["по вторникам закрыто"]))

    def test_do_not_substitute_publication_date(self):
        self.assertEqual(events_for(5524, (date(2026,12,5),["Мюзикл Moulin Rouge!"],["photo"],None)), [])
        self.assertEqual(events_for(5524, (date(2026,12,5),["Мюзикл Moulin Rouge!","📅 15.12.2026 - 03.01.2027"],[],None)), [])
