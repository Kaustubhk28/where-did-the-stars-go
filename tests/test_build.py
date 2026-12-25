import json, sys
from pathlib import Path

import duckdb
import numpy as np
import pytest

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
import build

HEAD = "ID,ObsType,Latitude,Longitude,Elevation(m),LocalDate,LocalTime,UTDate,UTTime,LimitingMag,SQMReading,SQMSerial,CloudCover,Constellation,SkyComment,LocationComment,Country\n"


def days(text):
    return (np.datetime64(text) - np.datetime64("2000-01-01T12:00")) / np.timedelta64(1, "D")


@pytest.fixture
def clean(tmp_path, monkeypatch):
    """Cleans a few made-up reports, written as (lat, lon, local, universal, score, meter, clouds)."""
    def run(*rows):
        lines = [f"{i},GAN,{la},{lo},0,{l[:10]},{l[11:]},{u[:10]},{u[11:]},{m},{s},,{c},Orion,,,Somewhere" for i, (la, lo, l, u, m, s, c) in enumerate(rows)]
        (tmp_path / "GaN2012.csv").write_text(HEAD + "\n".join(lines) + "\n", encoding="utf-8")
        monkeypatch.setattr(build, "RAW", tmp_path)
        return build.load()
    return run


@pytest.fixture(scope="module")
def site():
    return json.loads((ROOT / "data/site.json").read_text(encoding="utf-8"))


def altitude(l, b, d, lat, lon):
    con = duckdb.connect()
    con.execute((ROOT / "sql/clean.sql").read_text(encoding="utf-8").split(";")[0])
    return con.execute("select altitude(?, ?, ?, ?, ?)", [l, b, d, lat, lon]).fetchone()[0]


def test_the_midsummer_sun_is_62_degrees_up_over_london_at_noon():
    assert altitude(90, 0, days("2020-06-20T12:00"), 51.5, 0) == pytest.approx(61.9, abs=0.3)


def test_sun_and_moon_meet_in_an_eclipse(clean):
    # The Sun and Moon lined up over northern India at 06:40 universal time on 21 June 2020.
    con = clean((30.5, 79.7, "2020-06-21 12:10", "2020-06-21 06:40", 3, "", "clear"))
    sun, moon = con.execute("select sun, moon from reports").fetchone()
    assert sun > 80 and abs(sun - moon) < 2


def test_backwards_clocks_are_put_right(clean):
    # 9 pm in Costa Rica is 3 am universal time the next day. The source files say 3 pm.
    wrong = (9.97, -84.22, "2012-03-20 21:00", "2012-03-20 15:00", 4, "", "clear")
    right = (9.97, -84.22, "2012-03-20 21:00", "2012-03-21 03:00", 4, "", "clear")
    rows = clean(wrong, right).execute("select backwards, sun from reports order by backwards").fetchall()
    assert [r[0] for r in rows] == [False, True]
    assert rows[0][1] == pytest.approx(rows[1][1]) and rows[0][1] < -15


def test_daylight_cloud_and_missing_scores_are_left_out(clean):
    night, late = "2012-03-20 21:00", "2012-03-21 03:00"
    con = clean((9.97, -84.22, night, late, 4, "", "clear"),
                (9.97, -84.22, "2012-03-20 12:00", "2012-03-20 18:00", 4, "", "clear"),
                (9.97, -84.22, night, late, 4, "", "over 1/2 of sky"),
                (9.97, -84.22, night, late, -9999, 20.1, "clear"),
                (0, 0, "2012-03-20 21:00", "2012-03-20 21:00", 4, "", "clear"))
    assert con.execute("select count(*) from good").fetchone()[0] == 1


def test_no_stars_counts_as_the_bottom_of_the_scale(clean):
    con = clean((9.97, -84.22, "2012-03-20 21:00", "2012-03-21 03:00", 0, "", "clear"))
    assert con.execute("select score from good").fetchone()[0] == 1


def test_change_ignores_where_people_reported_from():
    # Two places that never change. Early reports come from the dark one, later ones from the bright one.
    place = np.repeat([1, 2, 1, 2], [90, 10, 10, 90])
    year = np.repeat([2011, 2011, 2014, 2014], [90, 10, 10, 90])
    score = np.where(place == 1, 6.0, 2.0)
    assert score[year == 2014].mean() - score[year == 2011].mean() == pytest.approx(-3.2)
    result = build.change(place, year, score, [2011, 2012, 2013, 2014], draws=5)
    assert result["years"][-1][1] == pytest.approx(0, abs=0.01)


def test_change_finds_a_real_fall():
    rng = np.random.default_rng(0)
    place, year = rng.integers(0, 200, 6000), rng.integers(2011, 2026, 6000)
    score = 3 + place % 3 - 0.04 * (year - 2011) + rng.normal(0, 0.5, 6000)
    result = build.change(place, year, score, list(range(2011, 2026)), draws=100)
    assert result["decade"] == pytest.approx(-0.4, abs=0.05)
    assert result["range"][0] < -0.4 < result["range"][1]


def test_the_page_says_what_the_data_says(site):
    page, script, trends = (ROOT / "index.html").read_text(encoding="utf-8"), (ROOT / "app.js").read_text(encoding="utf-8"), site["trends"]
    assert page.count(f"{len(site['cities'])} cities") == 2
    assert trends["everyone"]["years"][-1][3] < -0.3 and trends["eyes"]["range"][1] < -0.3   # "far fewer than in 2011"
    assert trends["meter"]["range"][0] > -0.1 and trends["readings"]["range"][0] > -0.1       # "With one, they don't"
    fall = {y: b - a for (_, a, *_), (y, b, *_) in zip(trends["everyone"]["years"], trends["everyone"]["years"][1:])}
    assert min(fall, key=fall.get) == 2020                                                    # "The big fall came in 2020"
    mumbai, boston, philadelphia = site["mine"]
    assert mumbai[0] == "Mumbai" and 0 < mumbai[4] < build.MIN_REPORTS and "Mumbai" not in {c[0] for c in site["cities"]}   # "Mumbai isn't one of them"
    assert "Mumbai isn’t one of them, and nobody has sent a good report from within 25 miles of Indapur" in script and site["village"] == 0
    assert philadelphia[3] < min(mumbai[3], boston[3])                                        # "the fewest stars of the three"


def test_every_city_has_enough_reports(site):
    for name, _, lat, lon, rings in site["cities"]:
        assert rings[0], name
        assert all(r is None or (r[1] >= build.MIN_REPORTS and 1 <= r[0] <= 7) for r in rings), name
        assert -90 <= lat <= 90 and -180 <= lon <= 180
    assert {"Philadelphia", "Boston"} <= {c[0] for c in site["cities"]}


def test_reports_nearly_tripled_in_2020():
    count = lambda year: duckdb.sql(f"select count(*) from read_csv('{(ROOT / 'raw' / f'GaN{year}.csv').as_posix()}', all_varchar=true, quote='\"', ignore_errors=true)").fetchall()[0][0]
    assert 2.7 < count(2020) / count(2019) < 3


def test_no_comments_or_exact_places_are_published(site):
    text = json.dumps(site)
    assert "omment" not in text and all(round(c[2], 1) == c[2] and round(c[3], 1) == c[3] for c in site["cities"])


def test_the_star_map_is_complete():
    sky = json.loads((ROOT / "stars.json").read_text(encoding="utf-8"))
    brightness = [s[2] for s in sky["stars"]]
    assert len(brightness) == 5044 and brightness == sorted(brightness) and sky["stars"][0][:2] == [101.29, -16.72]  # Sirius
    assert len(sky["lines"]) == 89 and len(sky["milkyway"]) > 500
