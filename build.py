"""Turns volunteers' star counts into the page's data.

python build.py           use the files already in raw/
python build.py --fresh   download them again first
"""
import json, re, sys, urllib.request
from pathlib import Path

import duckdb
import numpy as np

ROOT = Path(__file__).parent
RAW, DATA = ROOT / "raw", ROOT / "data"
SITE = "https://globeatnight.org"
FIRST_YEAR = 2011
MIN_REPORTS = 20
MINE = [("Mumbai", 19.1, 72.9), ("Boston", 42.4, -71.1), ("Philadelphia", 40.0, -75.2)]


def download():
    def get(url):
        return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=90).read()

    RAW.mkdir(exist_ok=True)
    page = get(SITE + "/maps-data/").decode("utf-8", "replace")
    links = {int(year): path for path, year in re.findall(r'"(/documents/\d+/GaN(20\d\d)\.csv)"', page)}
    for year, path in sorted(links.items()):
        if year >= FIRST_YEAR:
            (RAW / f"GaN{year}.csv").write_bytes(get(SITE + path))


def load():
    con = duckdb.connect()
    files = sorted(str(f) for f in RAW.glob("GaN*.csv") if int(f.stem[3:]) >= FIRST_YEAR)
    con.execute("set variable files = $1", [files])
    con.execute((ROOT / "sql/clean.sql").read_text(encoding="utf-8"))
    return con


def change(place, year, score, years, draws=300):
    """How the score changed by year within the same places, so it doesn't matter that different places report each year.

    Returns each year's difference from the first three years, and the change per decade, both with 95% ranges.
    The ranges come from redrawing the places at random.
    """
    _, p = np.unique(place, return_inverse=True)
    t, k = year.astype(int) - years[0], len(years)
    n = np.zeros((p.max() + 1, k))
    np.add.at(n, (p, t), 1)
    s = np.zeros_like(n)
    np.add.at(s, (p, t), score)
    n_all, s_all = n.sum(1), s.sum(1)
    b = s - n * (s_all / n_all)[:, None]
    x = np.arange(k) - 0.0
    mean_x = (n @ x) / n_all
    xx, xs = n @ (x * x) - n_all * mean_x**2, s @ x - s_all * mean_x

    def solve(w):
        a = np.diag((w[:, None] * n).sum(0)) - (n * (w / n_all)[:, None]).T @ n
        effect = np.linalg.lstsq(a, (w[:, None] * b).sum(0), rcond=None)[0]
        first = (w[:, None] * n).sum(0)[:3]
        return effect - np.average(effect[:3], weights=first), 10 * (w @ xs) / (w @ xx)

    rng = np.random.default_rng(1)
    count = len(n_all)
    runs = [solve(np.bincount(rng.integers(0, count, count), minlength=count).astype(float)) for _ in range(draws)]
    by_year, slope = solve(np.ones(count))
    low, high = np.percentile([r[0] for r in runs], [2.5, 97.5], axis=0)
    return {
        "years": [[int(y), round(float(v), 2), round(float(l), 2), round(float(h), 2)] for y, v, l, h in zip(years, by_year, low, high)],
        "decade": round(float(slope), 2),
        "range": [round(float(v), 2) for v in np.percentile([r[1] for r in runs], [2.5, 97.5])],
        "places": count,
        "reports": len(score),
    }


def trends(con):
    g = con.execute("select place, year, score, metered, coalesce(reading, 0) as reading from good").fetchnumpy()
    place, year, score, metered, reading = (np.asarray(g[c]) for c in ("place", "year", "score", "metered", "reading"))
    years = list(range(FIRST_YEAR, int(year.max()) + 1))
    # Only compare people with and without a meter in places that have at least three reports from each.
    _, p = np.unique(place, return_inverse=True)
    shared = (np.bincount(p, metered)[p] >= 3) & (np.bincount(p, ~metered)[p] >= 3)
    pick = lambda keep, value=score: change(place[keep], year[keep], value[keep].astype(float), years)
    return {"everyone": pick(np.ones(len(p), bool)), "eyes": pick(shared & ~metered), "meter": pick(shared & metered), "readings": pick(shared & metered, reading)}


def cities(con):
    places = json.loads((ROOT / "cities.json").read_text(encoding="utf-8"))
    con.execute("create or replace table cities (id int, lat double, lon double)")
    con.executemany("insert into cities values (?, ?, ?)", [(i, c[2], c[3]) for i, c in enumerate(places)])
    con.execute((ROOT / "sql/cities.sql").read_text(encoding="utf-8"))
    rings = {}
    for i, ring, score, reports in con.execute("select * from rings").fetchall():
        rings.setdefault(i, [None] * 3)[ring] = [round(score, 1), reports] if reports >= MIN_REPORTS else None
    kept = []
    for i, (name, region, lat, lon) in enumerate(places):  # biggest first
        near_bigger = any(abs(lat - c[2]) < 0.3 and abs(lon - c[3]) * np.cos(np.radians(lat)) < 0.3 for c in kept)
        if i in rings and rings[i][0] and not near_bigger:
            kept.append([name, region, lat, lon, rings[i]])
    return sorted(kept, key=lambda c: c[0])


def funnel(con):
    names = ["all", "backwards", "daylight", "good"]
    values = con.execute("""
        select count(*), count(*) filter (backwards),
          count(*) filter (score is not null and place_ok and clear and time_ok and sun > -6),
          (select count(*) from good) from reports""").fetchone()
    return dict(zip(names, values))


def mine(con):
    """The cities I've lived in, however few reports they have."""
    near = "69.1 * sqrt(pow(lat - $1, 2) + pow((lon - $2) * cos(radians($1)), 2)) < 10"
    rows = []
    for name, lat, lon in MINE:
        score, reports = con.execute(f"select avg(score), count(*) from good where {near}", [lat, lon]).fetchone()
        rows.append([name, lat, lon, round(score, 1), reports])
    return rows


def near_village(con):
    """Good reports from within 25 miles of Indapur in Raigad, where I first saw the Milky Way."""
    return con.execute("select count(*) from good where 69.1 * sqrt(pow(lat - 18.3, 2) + pow((lon - 73.25) * cos(radians(18.3)), 2)) < 25").fetchone()[0]


def main():
    if "--fresh" in sys.argv:
        download()
    con = load()
    site = {"counts": funnel(con), "trends": trends(con), "cities": cities(con), "mine": mine(con), "village": near_village(con)}
    DATA.mkdir(exist_ok=True)
    (DATA / "site.json").write_text(json.dumps(site, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(site["counts"], len(site["cities"]), "cities")
    for name, t in site["trends"].items():
        print(name, t["decade"], t["range"], t["places"], "places", t["reports"], "reports")


if __name__ == "__main__":
    main()
