// Run from the repo root. Optional local inputs: subway.zip stations.json
import { readFile, writeFile } from "node:fs/promises";
import { parseCsv, readZipEntries } from "./gtfs-utils.mjs";

async function input(path, url) {
  if (path) return readFile(path);
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ": " + response.status);
  return Buffer.from(await response.arrayBuffer());
}
const zip = await input(process.argv[2], "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip");
const stations = JSON.parse((await input(process.argv[3],
  "https://data.ny.gov/resource/39hk-dx4f.json?$limit=1000")).toString());
const files = readZipEntries(zip, new Set(["trips.txt", "stop_times.txt", "feed_info.txt"]));
const rows = name => parseCsv(files.get(name + ".txt"));
const feed = rows("feed_info")[0];
const trips = new Map(rows("trips").map(t => [t.trip_id, { ...t, stops: [] }]));
for (const row of rows("stop_times")) {
  trips.get(row.trip_id).stops.push(row);
}
// Require repeated midday runs. Retain whole trips so branches never splice together.
const counts = new Map();
for (const t of trips.values()) {
  t.stops.sort((a,b) => a.stop_sequence - b.stop_sequence);
  const hour = Number(t.stops[0]?.departure_time.slice(0,2));
  if (!(hour >= 10 && hour < 15) || t.route_id === "SI") continue;
  const key = JSON.stringify({day:t.service_id, line:t.route_id, toward:t.trip_headsign,
    path:t.stops.map(s => s.stop_id).join(" ")});
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
const patterns = [...counts].filter(([,n]) => n >= 3).map(([key]) => JSON.parse(key));
const ids = new Set(patterns.flatMap(p => p.path.split(" ").map(s => s.slice(0,-1))));
const stops = stations.filter(s => ids.has(s.gtfs_stop_id)).map(s => ({
  id:s.gtfs_stop_id, name:s.stop_name, borough:s.borough, routes:s.daytime_routes,
  complex:s.complex_id, lat:Number(s.gtfs_latitude), lon:Number(s.gtfs_longitude),
  access:(s.ada_northbound === "1" ? "N" : "") + (s.ada_southbound === "1" ? "S" : ""),
  note:s.ada === "2" ? s.ada_notes : ""
})).sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
if (stops.length < 400 || !["Weekday","Saturday","Sunday"].every(day => patterns.some(p => p.day === day)))
  throw new Error("Incomplete subway feed");
await writeFile("data/trip-patterns.json", JSON.stringify({
  start:feed.feed_start_date, end:feed.feed_end_date, stops, patterns
}) + "\n");
