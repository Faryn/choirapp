import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from weekly_tasks import parse_weekly_plan


class WeeklyTasksTest(unittest.TestCase):
    def test_parses_schedule_and_forwarded_date(self):
        message = """---------- Forwarded message ---------
Date: Tue, Sep 1, 2026 at 11:37 AM

*Wann*
*Was*
*Inhalt*
19.00
WUP
Einsingen
19.25
Thank you
auswendig am ganzen Song feilen
„Heys“ im Chorus etablieren
20.00
PAUSE + TALK
——————————
20.15
Nur ein Wort
durchsingen, proben, wo nötig
LG und bis morgen
"""
        self.assertEqual(parse_weekly_plan(message), {
            "date": "2026-09-01",
            "items": [
                {"time": "19:00", "activity": "WUP", "details": ["Einsingen"]},
                {"time": "19:25", "activity": "Thank you", "details": ["auswendig am ganzen Song feilen", "„Heys“ im Chorus etablieren"]},
                {"time": "20:00", "activity": "PAUSE + TALK", "details": []},
                {"time": "20:15", "activity": "Nur ein Wort", "details": ["durchsingen, proben, wo nötig"]},
            ],
        })

    def test_uses_rehearsal_date_and_stops_before_practice_assignments(self):
        message = """---------- Forwarded message ---------
Date: Fri, Oct 16, 2026 at 2:04 PM

Übersichtsplan der Proben bis zum Konzert:
21.10.
Probe

Probenplan & Übeauftrag:
Wann
Was
Inhalt
19.00
WUP
kurzes Einsingen
20.15
Thank you
WDH: Intonation und Klangfarben
Übeaufträge:
- persönliche Lernlücken schließen
Tickets fürs Herbstkonzert sind freigeschaltet
"""
        self.assertEqual(parse_weekly_plan(message), {
            "date": "2026-10-21",
            "items": [
                {"time": "19:00", "activity": "WUP", "details": ["kurzes Einsingen"]},
                {"time": "20:15", "activity": "Thank you", "details": ["WDH: Intonation und Klangfarben"]},
            ],
        })


    def test_ignores_noise_and_stops_at_links(self):
        message = "Wann\nWas\nInhalt\n19.00\nWarmup\n---\nSing\nLinksammlung\n20.00\nNot a row"
        result = parse_weekly_plan(message)
        self.assertEqual(result['items'], [{'time': '19:00', 'activity': 'Warmup', 'details': ['Sing']}])

    def test_missing_headings_or_rows_returns_none(self):
        self.assertIsNone(parse_weekly_plan('No schedule'))
        self.assertIsNone(parse_weekly_plan('Wann\nWas\nInhalt\nLG'))


if __name__ == "__main__":
    unittest.main()
