'use strict';

const $ = (id) => document.getElementById(id);
const RAD = Math.PI / 180;
const DARK = 6;                       // the faintest star most people can see under a truly dark sky
const RINGS = ['In the city', '10–25 miles out', '25–75 miles out'];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const number = (n) => n.toLocaleString('en-US');
const rough = (n) => number(n < 100 ? Math.round(n / 5) * 5 : +n.toPrecision(2));

let site, sky, city, ring = 0, limit = DARK;

/* ---------- the sky ---------- */

const canvas = document.querySelector('#sky canvas');
const front = canvas.getContext('2d');
// Each side is painted once on its own hidden canvas, so dragging the line only has to show more or less of it.
const layers = { city: document.createElement('canvas'), dark: document.createElement('canvas') };

// Which part of the sky is overhead at the middle of tonight, in degrees.
function overhead(lon) {
  const now = new Date();
  const midnight = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + 1) - lon * 240000;
  return 280.46062 + 360.98564737 * (midnight / 86400000 - 10957.5) + lon;
}

// Turns a star's map position into height above the horizon and compass direction, in radians.
function horizon(ra, dec, side, lat) {
  const h = (side - ra) * RAD, d = dec * RAD, l = lat * RAD;
  const alt = Math.asin(Math.sin(l) * Math.sin(d) + Math.cos(l) * Math.cos(d) * Math.cos(h));
  const az = Math.atan2(-Math.cos(d) * Math.sin(h), Math.sin(d) * Math.cos(l) - Math.cos(d) * Math.cos(h) * Math.sin(l));
  return [alt, az];
}

// A wide view of the sky with a flat horizon: south from the northern half of the world, north from the southern half.
// It's the map-maker's Mercator view, which keeps the shapes of constellations right.
function camera(width, height, lat) {
  const face = lat >= 0 ? Math.PI : 0;
  const scale = Math.max(height * 0.9 / 1.35, width / 4);
  return (alt, az) => {
    const across = ((az - face) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
    return [width / 2 + scale * across, height * 0.9 - scale * Math.log(Math.tan(Math.PI / 4 + Math.min(alt, 1.5) / 2))];
  };
}

// One soft puff of light, drawn many times to make the Milky Way.
const puff = document.createElement('canvas');
puff.width = puff.height = 64;
{
  const c = puff.getContext('2d'), g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgb(186 200 246 / .8)');
  g.addColorStop(0.5, 'rgb(170 186 240 / .3)');
  g.addColorStop(1, 'rgb(170 186 240 / 0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
}

const tint = (bv) => (bv < 0.1 ? '#cfdcff' : bv < 0.7 ? '#ffffff' : bv < 1.2 ? '#ffeccd' : '#ffd2a1');

// The ground: a skyline on the city's side, hills on the dark side.
function ground(ctx, width, height, buildings) {
  const middle = width / 2, unit = height * 0.9;
  ctx.beginPath();
  ctx.moveTo(-10, height + 10);
  if (buildings) {
    for (let i = -80, x = middle - 80 * 17; x < width + 40; i++) {
      const r = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1, wide = 13 + 22 * (r * 7 % 1);
      const high = unit - 8 - height * 0.15 * r * r * (0.35 + Math.exp(-(((x - middle * 0.55) / 300) ** 2)));
      ctx.lineTo(x, high);
      ctx.lineTo(x + wide, high);
      x += wide;
    }
  } else {
    for (let x = -10; x <= width + 10; x += 6) ctx.lineTo(x, unit - 14 - height * (0.022 * Math.sin(x / 210) + 0.012 * Math.sin(x / 83 + 1)));
  }
  ctx.lineTo(width + 40, height + 10);
  ctx.fill();
}

function paint(layer, scene, faintest, bright) {
  const { width, height, dpr, stars, lines, milkyway } = scene, ctx = layer.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const mix = (a, b) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * bright)).join(' ')})`;
  const glow = ctx.createLinearGradient(0, 0, 0, height);
  glow.addColorStop(0, mix([6, 9, 28], [44, 43, 66]));
  glow.addColorStop(0.6, mix([13, 20, 50], [83, 71, 86]));
  glow.addColorStop(1, mix([26, 37, 76], [168, 118, 84]));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  if (!bright) {
    for (const [x, y, size, depth] of milkyway) {
      ctx.globalAlpha = 0.05 + depth * 0.035;
      ctx.drawImage(puff, x - size, y - size, size * 2, size * 2);
    }
    ctx.globalAlpha = 1;
  }

  ctx.strokeStyle = 'rgb(178 193 240 / .3)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const line of lines) line.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
  ctx.stroke();

  for (const [x, y, mag, colour] of stars) {
    const seen = Math.min(1, (faintest + 0.25 - mag) / 0.5);
    if (seen <= 0) break;             // the brightest stars come first
    ctx.globalAlpha = seen * Math.min(1, 1.05 - mag * 0.1);
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.7, 3.9 - mag * 0.56), 0, 7);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = bright ? '#17152a' : '#04060f';
  ground(ctx, width, height, bright > 0);
}

const screenScale = () => Math.min(devicePixelRatio || 1, 2);

// Everything above the horizon at one place in the middle of tonight, in the position it takes on a canvas of this size.
function look(width, height, lat, lon) {
  const dpr = screenScale(), side = overhead(lon), point = camera(width, height, lat);
  const place = ([ra, dec]) => point(...horizon(ra, dec, side, lat));
  const near = ([x, y]) => x > -40 && x < width + 40 && y > -40 && y < height;
  const turn = point(0, (lat >= 0 ? Math.PI : 0) + 3.1)[0] * 2 - width;
  // Shapes that wrap round behind you would be drawn straight across the view, so leave those out.
  const whole = (shape) => shape.some(near) && Math.max(...shape.map((p) => p[0])) - Math.min(...shape.map((p) => p[0])) < turn / 2;
  const scene = { width, height, dpr, up: [], stars: [], lines: [], names: [], milkyway: [] };
  for (const [ra, dec, mag, bv] of sky.stars) {
    const [alt, az] = horizon(ra, dec, side, lat);
    if (alt <= 0) continue;
    scene.up.push(mag);
    const p = point(alt, az);
    if (near(p)) scene.stars.push([p[0], p[1], mag, tint(bv)]);
  }
  for (const [name, rank, middle, groups] of sky.lines) {
    for (const group of groups) {
      const line = group.map(place);
      if (whole(line)) scene.lines.push(line);
    }
    const p = place(middle);
    if (rank === 1 && near(p) && p[1] > 104 && p[1] < height * 0.8) scene.names.push([name, p]);
  }
  for (const [ra, dec, depth] of sky.milkyway) {
    const [alt, az] = horizon(ra, dec, side, lat), p = point(alt, az);
    if (alt > -0.1 && near(p)) scene.milkyway.push([...p, turn / 360 * 5.5 / Math.cos(alt), depth]);
  }
  return scene;
}

const visible = (scene, faintest) => scene.up.filter((mag) => mag <= faintest).length;
const brightness = (faintest) => Math.min(1, Math.max(0.25, (6.4 - faintest) / 4));

let scene;
function setScene() {
  scene = look(canvas.clientWidth, canvas.clientHeight, city[2], city[3]);
  for (const c of [canvas, layers.city, layers.dark]) [c.width, c.height] = [scene.width * scene.dpr, scene.height * scene.dpr];
}

function paintDark() {
  paint(layers.dark, scene, DARK, 0);
  const ctx = layers.dark.getContext('2d');
  ctx.font = 'italic 500 16px Alegreya, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgb(190 203 245 / .8)';
  for (const [name, [x, y]] of scene.names) ctx.fillText(name, x, y);
}

const paintCity = () => paint(layers.city, scene, limit, brightness(limit));

// Shows the city's side up to the line and the dark side after it.
function draw() {
  const at = $('split').value / 100, line = Math.round(canvas.width * at);
  front.drawImage(layers.dark, 0, 0);
  if (line) front.drawImage(layers.city, 0, 0, line, canvas.height, 0, 0, line, canvas.height);
  $('grip').style.left = `${at * 100}%`;
  const x = scene.width * at, here = $('here'), dark = $('dark');
  here.style.opacity = +(x > here.offsetLeft + here.offsetWidth);
  dark.style.opacity = +(x < dark.offsetLeft);
}

let moving;
function goTo(target) {
  cancelAnimationFrame(moving);
  const from = limit, start = performance.now();
  const step = (now) => {
    const t = calm.matches ? 1 : Math.min(1, (now - start) / 700);
    limit = from + (target - from) * (1 - (1 - t) ** 3);
    paintCity();
    draw();
    if (t < 1) moving = requestAnimationFrame(step);
  };
  step(start);
}

function show() {
  const rings = city[4];
  if (!rings[ring]) ring = 0;
  const [score, reports] = rings[ring], name = city[0];
  const place = ring ? `${RINGS[ring].replace(' out', '')} from ${name}` : `In ${name}`;
  $('here').innerHTML = `<strong>About ${rough(visible(scene, score))} stars</strong>`;
  $('here').append(place);
  $('dark').innerHTML = `<strong>About ${rough(visible(scene, DARK))} stars</strong>Under a truly dark sky`;
  $('about').textContent = `Based on ${number(reports)} reports from clear, moonless nights since ${site.trends.everyone.years[0][0]}.`
    + (reports < 50 ? ' That’s not many, so treat it as a rough guide.' : '')
    + ` You’re facing ${city[2] >= 0 ? 'south' : 'north'} at around midnight.`;
  $('rings').replaceChildren(...RINGS.map((label, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.disabled = !rings[i];
    if (!rings[i]) b.title = 'Not enough reports';
    b.setAttribute('aria-pressed', i === ring);
    b.onclick = () => { ring = i; show(); $('rings').children[i].focus(); };
    return b;
  }));
  goTo(score);
}

/* ---------- the skies I've lived under ---------- */

function drawMine() {
  document.querySelectorAll('#mine li').forEach((item, i) => {
    const [name, lat, lon, score, reports] = site.mine[i], small = item.querySelector('canvas');
    const view = look(small.clientWidth, small.clientHeight, lat, lon);
    [small.width, small.height] = [view.width * view.dpr, view.height * view.dpr];
    paint(small, view, score, brightness(score));
    const stars = item.querySelector('strong') || item.querySelector('h3').insertAdjacentElement('afterend', document.createElement('strong'));
    stars.textContent = `About ${rough(visible(view, score))} stars`;
    if (reports < 20 && !item.querySelector('.note')) {
      const note = item.appendChild(document.createElement('p'));
      note.className = 'note';
      note.textContent = `Only ${reports} good reports in ${site.trends.everyone.years.length} years, so this one is a rough guess.`;
    }
  });
}

/* ---------- is tonight any good? ---------- */

// How high the Sun and Moon are, in degrees, and how much of the Moon is lit.
function sunAndMoon(time, lat, lon) {
  const d = time / 86400000 - 10957.5, side = 280.46062 + 360.98564737 * d + lon, tilt = 23.4393 * RAD;
  const height = (l, b) => {
    [l, b] = [l * RAD, b * RAD];
    const ra = Math.atan2(Math.sin(l) * Math.cos(tilt) - Math.tan(b) * Math.sin(tilt), Math.cos(l)) / RAD;
    const dec = Math.asin(Math.sin(b) * Math.cos(tilt) + Math.cos(b) * Math.sin(tilt) * Math.sin(l)) / RAD;
    return horizon(ra, dec, side, lat)[0] / RAD;
  };
  const g = (357.528 + 0.9856003 * d) * RAD, sun = 280.46 + 0.9856474 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g);
  const moon = 218.316 + 13.176396 * d + 6.289 * Math.sin((134.963 + 13.064993 * d) * RAD);
  return { sun: height(sun, 0), moon: height(moon, 5.128 * Math.sin((93.272 + 13.22935 * d) * RAD)), lit: (1 - Math.cos((moon - sun) * RAD)) / 2 };
}

const clock = (hour) => (hour % 24 === 0 ? 'midnight' : hour % 24 === 12 ? 'noon' : `${hour % 12 || 12} ${hour % 24 < 12 ? 'am' : 'pm'}`);

// Finds the longest run of dark, clear, moonless hours in the coming night. Clouds are percentages, one per hour.
function plan(times, clouds, offset, now, lat, lon) {
  const night = [];
  for (let i = 0; i < times.length; i++) {
    const time = Date.parse(times[i] + 'Z') - offset * 1000;
    if (time < now - 1800000) continue;
    // An hour only counts if it's dark, and the Moon is down, at both ends of it.
    const start = sunAndMoon(time, lat, lon), end = sunAndMoon(time + 3600000, lat, lon);
    const sun = Math.max(start.sun, end.sun), moon = Math.max(start.moon, end.moon), { lit } = start;
    if (sun >= -15) { if (night.length) break; else continue; }
    night.push({ hour: +times[i].slice(11, 13), problem: clouds[i] > 30 ? 'clouds' : moon > 0 && lit > 0.2 ? 'moon' : '' });
  }
  if (!night.length) return ['No', 'It doesn’t get fully dark at this time of year.'];
  let best = [0, 0];
  for (let i = 0, start = 0; i <= night.length; i++) {
    if (i === night.length || night[i].problem) { if (i - start > best[1] - best[0]) best = [start, i]; start = i + 1; }
  }
  const [from, to] = best, moonlit = night.filter((h) => h.problem === 'moon').length, cloudy = night.filter((h) => h.problem === 'clouds').length;
  if (to - from < 2) {
    if (cloudy >= moonlit) return ['Probably not', cloudy === night.length ? 'It looks cloudy all night.' : 'It looks cloudy for most of the night.'];
    return ['Not the best night', 'It looks clear, but the moon will hide the fainter stars.'];
  }
  if (to - from === night.length) return ['Yes', `It looks clear, dark and moonless from ${clock(night[0].hour)} to ${clock(night.at(-1).hour + 1)}.`];
  const after = to < night.length ? (night[to].problem === 'moon' ? ' After that, the moon is in the way.' : ' After that, it looks cloudy.') : '';
  return ['Yes', `Go between ${clock(night[from].hour)} and ${clock(night[to - 1].hour + 1)}, when it looks clear, dark and moonless.${after}`];
}

let asked = 0;
async function checkTonight() {
  const ask = ++asked, [name, , lat, lon] = city;
  $('tonight').hidden = true;
  try {
    const reply = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=cloud_cover&timezone=auto&forecast_days=3`);
    if (!reply.ok) return;
    const { hourly, utc_offset_seconds: offset } = await reply.json();
    if (ask !== asked) return;          // someone has picked another city since
    const [answer, why] = plan(hourly.time, hourly.cloud_cover, offset, Date.now(), lat, lon);
    $('tonight').innerHTML = '<strong></strong> ';
    $('tonight').firstChild.textContent = `Good for stars in ${name} tonight? ${answer}.`;
    $('tonight').append(why);
    $('tonight').hidden = false;
  } catch { /* no forecast, so leave the answer out */ }
}

/* ---------- the chart ---------- */

const LINES = {
  everyone: { name: 'Everyone', colour: 'var(--ink)' },
  eyes: { name: 'No meter', colour: 'var(--eyes)' },
  meter: { name: 'Carrying a meter', colour: 'var(--meter)' },
};

let shown = 'all';
function chart(view = shown) {
  shown = view;
  const w = Math.max(300, $('chart').clientWidth), h = w < 480 ? 300 : 350, left = 40, right = 118, top = 14, bottom = 30;
  const years = site.trends.everyone.years.map((y) => y[0]);
  const x = (year) => left + (w - left - right) * (year - years[0]) / (years.at(-1) - years[0]);
  const y = (v) => top + (h - top - bottom) * (0.75 - v) / 2.25;
  let svg = '';
  for (const v of [0.5, 0, -0.5, -1, -1.5]) {
    svg += `<line x1="${left}" x2="${w - right}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? 'var(--line)' : 'var(--edge)'}"/>`
      + `<text x="${left - 8}" y="${y(v) + 5}" text-anchor="end">${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}</text>`;
  }
  for (const year of years) if ((year - years[0]) % (w < 480 ? 7 : 2) === 0) svg += `<text x="${x(year)}" y="${h - 6}" text-anchor="middle">${year}</text>`;
  for (const key of view === 'all' ? ['everyone'] : ['eyes', 'meter']) {
    const { name, colour } = LINES[key], data = site.trends[key].years, last = data.at(-1);
    const band = [...data.map((d) => [x(d[0]), y(d[3])]), ...data.toReversed().map((d) => [x(d[0]), y(d[2])])];
    svg += `<path d="M${band.map((p) => p.map((v) => v.toFixed(1))).join('L')}Z" fill="${colour}" opacity=".13"/>`
      + `<path d="M${data.map((d) => `${x(d[0]).toFixed(1)},${y(d[1]).toFixed(1)}`).join('L')}" fill="none" stroke="${colour}" stroke-width="2.5" stroke-linejoin="round"/>`
      + `<circle cx="${x(last[0])}" cy="${y(last[1])}" r="4.5" fill="${colour}"/>`
      + `<text class="name" x="${x(last[0]) + 11}" y="${y(last[1]) + 5}" style="fill:${colour}">${name.replace('Carrying a', '').trim().replace(/^meter$/, 'With a meter')}</text>`;
    for (const d of data) svg += `<circle cx="${x(d[0])}" cy="${y(d[1])}" r="13" fill="transparent"><title>${name}, ${d[0]}: ${d[1] > 0 ? '+' : ''}${d[1]} (likely between ${d[2]} and ${d[3]})</title></circle>`;
  }
  const t = site.trends, ends = view === 'all'
    ? `Everyone: ${t.everyone.years.at(-1)[1]} by ${years.at(-1)}`
    : `No meter: ${t.eyes.years.at(-1)[1]}. With a meter: ${t.meter.years.at(-1)[1]}, by ${years.at(-1)}`;
  $('chart').innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${ends}">${svg}</svg>`;
  $('reading').textContent = view === 'all'
    ? `${number(t.everyone.reports)} reports from clear, dark, moonless nights. The shaded band shows the likely range.`
    : `The ${number(t.eyes.places)} places where people reported both ways. Without a meter, reports fall sharply. With one, they don’t, and the meter readings don’t either.`;
  $('why').hidden = view === 'all';
  document.querySelectorAll('#view button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === view));
}

/* ---------- start ---------- */

Promise.all(['data/site.json', 'stars.json'].map((f) => fetch(f).then((r) => r.json()))).then(async ([a, b]) => {
  [site, sky] = [a, b];
  const { counts, cities } = site;
  $('city').append(...cities.map(([name, region], i) => new Option(`${name}, ${region}`, i)));
  $('city').value = cities.findIndex((c) => c[0] === 'Philadelphia');
  $('fix-clock').textContent = `In ${number(counts.backwards)} of ${number(counts.all)} reports, universal time was worked out the wrong way round. 9 pm in Costa Rica became 3 pm, not 3 am the next day. I used each place’s longitude to put them right.`;
  $('fix-day').textContent = `Even then, ${number(counts.daylight)} clear-sky reports say people saw stars while the sun was up or had only just set. I left them out, along with cloudy and moonlit nights.`;
  $('help').textContent = `Only ${cities.length} cities have enough reports to show here. Mumbai isn’t one of them, and nobody has sent a good report from within 25 miles of Indapur, my village. You don’t need any equipment, just a few minutes outside on a clear night.`;
  const pick = () => { city = cities[$('city').value]; ring = 0; setScene(); paintDark(); show(); checkTonight(); };
  $('split').value = innerWidth < 700 ? 50 : 36;
  $('city').onchange = pick;
  $('split').oninput = draw;
  document.querySelectorAll('#view button').forEach((b) => { b.onclick = () => chart(b.dataset.view); });
  chart('all');
  pick();
  const redraw = () => { setScene(); paintDark(); paintCity(); draw(); };
  new ResizeObserver(() => { redraw(); drawMine(); chart(); }).observe(canvas);
  await document.fonts.load('italic 500 16px Alegreya');
  redraw();
});
