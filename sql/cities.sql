-- The average score in each city and further out, for cities with enough reports near the middle.
create or replace table rings as
with near as (
  select c.id, g.score, 69.1 * sqrt(pow(g.lat - c.lat, 2) + pow((g.lon - c.lon) * cos(radians(c.lat)), 2)) as miles
  from cities c join good g
    on g.lat between c.lat - 1.1 and c.lat + 1.1
   and abs(g.lon - c.lon) * cos(radians(c.lat)) < 1.1
)
select id, case when miles < 10 then 0 when miles < 25 then 1 else 2 end as ring, avg(score) as score, count(*) as reports
from near where miles < 75 group by all;
