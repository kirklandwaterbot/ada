import data from "../../data/trip-patterns.json";

export const stops = data.stops;
export type Stop = typeof stops[number];
const byId = new Map(stops.map(s => [s.id, s]));
const patterns = data.patterns.map(p => ({ ...p, ids: p.path.split(" ") }));
type Pattern = typeof patterns[number];
export type Leg = { line: string; toward: string; end: Stop; count: number };

export function permits(s: Stop, platform: string, line: string) {
  // Lexington Av 86 St has a lift only to the uptown local platform.
  return s.id === platform.slice(0,-1) && s.access.includes(platform.slice(-1))
    && (s.id !== "626" || line === "6" || line === "6X");
}

function leg(p: Pattern, start: number, finish: number, end: Stop): Leg {
  return { line: ["GS","FS","H"].includes(p.line) ? "S" : p.line,
    toward: p.toward, end, count: finish - start };
}

export function plan(from: Stop, to: Stop, day: string, blocked: Set<string>) {
  if (from.complex === to.complex || blocked.has(from.complex) || blocked.has(to.complex)) return [];
  const runs = patterns.filter(p => p.day === day);
  const trips: Leg[][] = [];
  for (const p of runs) {
    const start = p.ids.findIndex(id => permits(from,id,p.line));
    if (start < 0) continue;
    const finish = p.ids.findIndex(id => permits(to,id,p.line));
    if (finish > start) {
      trips.push([leg(p,start,finish,to)]);
      continue;
    }
    for (const q of runs) {
      if (p.line === q.line) continue;
      const last = q.ids.findIndex(id => permits(to,id,q.line));
      if (last <= 0) continue;
      // Only change trains at an identical directional GTFS stop.
      for (let i = start + 1; i < p.ids.length; i++) {
        const id = p.ids[i];
        const mid = byId.get(id.slice(0,-1));
        if (!mid || blocked.has(mid.complex) || !permits(mid,id,p.line) || !permits(mid,id,q.line)) continue;
        const j = q.ids.indexOf(id);
        if (j >= 0 && j < last) trips.push([leg(p,start,i,mid),leg(q,j,last,to)]);
      }
    }
  }
  const score = (t: Leg[]) => t.reduce((n,l) => n + l.count,0);
  const seen = new Set<string>();
  return trips.sort((a,b) => a.length-b.length || score(a)-score(b)).filter(t => {
    const key = t.map(l => l.line).join("/");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0,3);
}

export function nearby(origin: Stop, blocked: Set<string>) {
  return stops.filter(s => s.access === "NS" && s.complex !== origin.complex && !blocked.has(s.complex))
    .map(s => ({ s, miles: Math.hypot(69*(origin.lat-s.lat),52.4*(origin.lon-s.lon)) }))
    .filter(item => item.miles <= 2).sort((a,b) => a.miles-b.miles).slice(0,2);
}

export function inSeason(date: string) {
  return date >= data.start && date <= data.end;
}
