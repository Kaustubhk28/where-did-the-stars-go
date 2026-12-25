-- One row per report made since 2011, with its problems worked out but nothing dropped yet.
-- Earlier reports came in on paper forms and don't compare well with later ones.

-- How high something is in the sky, in degrees, from its position along the ecliptic.
create or replace macro altitude(l, b, d, lat, lon) as degrees(asin(
    sin(radians(lat)) * (sin(radians(b)) * cos(radians(23.4393)) + cos(radians(b)) * sin(radians(23.4393)) * sin(radians(l)))
  + cos(radians(lat)) * sqrt(greatest(0, 1 - pow(sin(radians(b)) * cos(radians(23.4393)) + cos(radians(b)) * sin(radians(23.4393)) * sin(radians(l)), 2)))
    * cos(radians(280.46062 + 360.98564737 * d + lon)
      - atan2(sin(radians(l)) * cos(radians(23.4393)) - tan(radians(b)) * sin(radians(23.4393)), cos(radians(l))))));

create or replace table reports as
with typed as (
  select
    try_cast(Latitude as double) as lat,
    try_cast(Longitude as double) as lon,
    try_cast(LimitingMag as int) as raw_score,
    trim(CloudCover) = 'clear' as clear,
    case when try_cast(SQMReading as double) between 14 and 22.2 then try_cast(SQMReading as double) end as reading,
    cast(substr(LocalDate, 1, 4) as int) as year,
    epoch(try_cast(LocalDate || ' ' || LocalTime as timestamp)) as local_time,
    epoch(try_cast(UTDate || ' ' || UTTime as timestamp)) as recorded_utc
  from read_csv(getvariable('files'), all_varchar = true, header = true, union_by_name = true, quote = '"', ignore_errors = true)
),
-- Most files work out universal time backwards: 9 pm in Costa Rica becomes 3 pm, not 3 am the next day.
-- A place's longitude says roughly what the difference should be, so use whichever direction fits it.
clock as (
  select *,
    abs((local_time - recorded_utc) / 3600 - lon / 15) as hours_off,
    abs((recorded_utc - local_time) / 3600 - lon / 15) as hours_off_reversed
  from typed
),
fixed as (
  select *,
    hours_off > 3 and hours_off_reversed <= 3 as backwards,
    least(hours_off, hours_off_reversed) <= 3 as time_ok,
    case when hours_off <= hours_off_reversed then recorded_utc else 2 * local_time - recorded_utc end / 86400 - 10957.5 as d
  from clock
),
sky as (
  select *,
    altitude(280.46 + 0.9856474 * d + 1.915 * sin(radians(357.528 + 0.9856003 * d)) + 0.02 * sin(radians(2 * (357.528 + 0.9856003 * d))), 0, d, lat, lon) as sun,
    altitude(218.316 + 13.176396 * d + 6.289 * sin(radians(134.963 + 13.064993 * d)), 5.128 * sin(radians(93.272 + 13.22935 * d)), d, lat, lon) as moon
  from fixed
)
select lat, lon, year, clear, reading, reading is not null as metered, backwards, time_ok, sun, moon,
  -- The scale gained a 0 for "no stars" in 2023. Count it as 1 so every year uses the same scale.
  case when raw_score between 0 and 7 then greatest(raw_score, 1) end as score,
  lat between -90 and 90 and lon between -180 and 180 and not (lat = 0 and lon = 0) as place_ok,
  -- Reports about 10 km apart or less share a place.
  floor(lat * 10) * 100000 + floor(lon * 10 * greatest(cos(radians(floor(lat * 10) / 10)), 0.1)) as place
from sky;

-- The reports worth comparing: a clear, dark, moonless sky at a known time and place.
create or replace table good as
select * from reports where score is not null and place_ok and clear and time_ok and sun < -15 and moon < 0;
