# Where did the stars go?

Compare the stars people see from 221 cities with a truly dark sky, using 15 years of reports from volunteers.

**[Open the page](https://kaustubhk28.github.io/where-did-the-stars-go/)**

![The sky from Philadelphia beside a truly dark sky](preview.png)

## What I found

Volunteers for [Globe at Night](https://globeatnight.org/) go outside, look up and report the faintest stars they can see. Scientists have used their reports to estimate that the night sky gets [9.6% brighter every year](https://www.nsf.gov/news/stars-disappear-our-eyes-light-pollution-citizen-scientists).

I see the same fall when I compare each place with itself. But it isn't there for everyone. In the 591 places where some people carried a light meter and others didn't:

| Since 2011, per decade | Change | Likely range |
|---|---|---|
| Faintest star seen, no meter | −0.75 | −0.88 to −0.60 |
| Faintest star seen, carrying a meter | +0.21 | +0.05 to +0.37 |
| The meter readings themselves | +0.26 | +0.08 to +0.44 |

All three are in magnitudes, where a lower number means a brighter sky and fewer stars. One magnitude is about a third as many stars.

So these reports alone can't say how much of the fall is the sky and how much is who's looking. New volunteers, bluer LED lights and seeing a meter reading first could all play a part.

## Problems in the data

- **Clocks that ran backwards.** In 161,531 of 267,971 reports, universal time was worked out in the wrong direction. That makes night look like day, so filtering by the sun's position would throw away most of the good reports. Each place's longitude shows which direction is right.
- **Stars in daylight.** 8,262 clear-sky reports are from daytime or just after sunset, even with the clocks fixed.
- **A scale that changed.** A score of 0 for "no stars" only became common in 2023. It counts as 1 here, so every year uses the same scale.
- **Different places every year.** The change is measured within places about 10 km across, so a year with more city reports doesn't look like a brighter sky. The ranges come from redrawing the places at random 300 times.

104,548 reports are left after keeping only clear, dark, moonless skies at a known time and place. Reports from before 2011 came in on paper forms, so they aren't used.

## How it works

| File | What it does |
|---|---|
| [build.py](build.py) | Downloads the reports, measures the change and writes the page's data |
| [sql/clean.sql](sql/clean.sql) | Fixes the clocks and works out where the Sun and Moon were for every report, in DuckDB |
| [sql/cities.sql](sql/cities.sql) | Averages the reports in and around each city |
| [app.js](app.js) | Draws the sky for the chosen city at midnight tonight, the three cities I've lived in, and the chart. Also checks if tonight is good for stars |
| [tests/test_build.py](tests/test_build.py) | Checks the astronomy, the cleaning and the claims on the page |

GitHub Actions rebuilds and tests everything on each push, and publishes only if every test passes. There's no server and nothing runs on a schedule.

The answer for tonight is worked out in the visitor's browser, from a free [Open-Meteo](https://open-meteo.com/) cloud forecast for the chosen city and the positions of the Sun and Moon. If the forecast isn't available, the page leaves the answer out.

To run it yourself:

```
pip install -r requirements.txt
python build.py --fresh
python -m pytest -q
python -m http.server
```

## Limits

- Star counts are estimates. They count the catalogue stars above the horizon that are brighter than the average report, and ignore haze and hills.
- Some cities have only 20 or so reports. The page says when there are few.
- "Truly dark" means magnitude 6, about the faintest most people can see without help.

## Credits

See [CREDITS.md](CREDITS.md).
