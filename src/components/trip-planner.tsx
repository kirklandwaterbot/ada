"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight, Route } from "lucide-react";
import { useEquipmentStatus } from "@/hooks/use-equipment-status";
import { inSeason, nearby, plan, stops, type Stop } from "@/lib/subway-trips";

type Lift = { code: string; complex: string; down: boolean };
const label = (s: Stop) => [s.name, s.routes, s.borough].join(" · ");
const field = "min-h-12 w-full min-w-0 rounded-xl border border-[var(--border-strong)] bg-[var(--panel)] px-3 text-base text-[var(--ink)]";

export function TripPlanner({ elevators }: { elevators: Lift[] }) {
  const [open,setOpen] = useState(false);
  return <details className="surface-card p-4 sm:p-5" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-bold">
      <Route className="mx-2 inline" size={20} aria-hidden />Plan a step-free subway trip
    </summary>
    {open && <Planner elevators={elevators} />}
  </details>;
}

function Planner({ elevators }: { elevators: Lift[] }) {
  const [from,setFrom] = useState("");
  const [to,setTo] = useState("");
  const [day,setDay] = useState("Weekday");
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick,30000);
    document.addEventListener("visibilitychange",tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",tick);
    };
  },[]);
  const status = useEquipmentStatus();
  const timestamp = Date.parse(status?.metadata.generatedAt ?? "");
  const age = now - timestamp;
  const fresh = age >= -30000 && age < 600000;
  const known = new Set(status?.equipmentCodes);
  const down = new Set(status?.currentOutages.map(o => o.equipmentCode));
  const blocked = new Set(elevators.filter(e => down.has(e.code) ||
    (e.down && (!fresh || !known.has(e.code)))).map(e => e.complex));
  const date = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York"}).format(now).replaceAll("-","");
  const a = stops.find(s => s.id === from);
  const b = stops.find(s => s.id === to);
  const trips = a && b && inSeason(date) ? plan(a,b,day,blocked) : [];

  function endpoint(title: string, stop: Stop | undefined, select: (id:string)=>void) {
    return <label className="grid min-w-0 gap-1 text-sm font-bold">
      {title}
      <select className={field} value={stop?.id ?? ""} onChange={e => select(e.target.value)}>
        <option value="">Select a station</option>
        {stops.map(s => <option key={s.id} value={s.id}>{label(s)}{s.note ? " · "+s.note : !s.access ? " · No ADA access listed" : ""}</option>)}
      </select>
    </label>;
  }

  function warning(s: Stop) {
    const lifts = elevators.filter(e => e.complex === s.complex);
    if (blocked.has(s.complex)) return "Elevator outage reported in this complex. Excluded as a precaution.";
    if (!s.access) return "No step-free access listed.";
    if (!fresh || !lifts.length || lifts.some(e => !known.has(e.code))) return "Elevator coverage unverified.";
    return "No current outage reported for listed elevators.";
  }

  return <div className="mt-4 space-y-4 text-sm">
    <p>Typical midday service. Direct trains or one change at the same directional stop. Check platforms and service changes before leaving.</p>
    <div className="grid items-end gap-2 md:grid-cols-[1fr_auto_1fr_9rem]">
      {endpoint("From",a,setFrom)}
      <button type="button" aria-label="Swap stations" className="grid h-11 w-11 place-items-center rounded-full bg-[var(--soft)] justify-self-center"
        onClick={() => { setFrom(to); setTo(from); }}><ArrowLeftRight size={18} /></button>
      {endpoint("To",b,setTo)}
      <label className="grid gap-1 font-bold">Service
        <select className={field} value={day} onChange={e=>setDay(e.target.value)}>
          {["Weekday","Saturday","Sunday"].map(d => <option key={d}>{d}</option>)}
        </select>
      </label>
    </div>
    <div aria-live="polite" className="space-y-3">
      <p className="font-semibold">{fresh ? "Elevator report from "+new Date(timestamp).toLocaleTimeString() :
        "Live status unavailable or stale. Routes are unverified and may use older outage reports."}</p>
      {[a,b].map((s,i) => s && <div key={i}>
        <strong>{s.name}</strong> · {s.note && s.note+". "}{warning(s)}
        {(!s.access || blocked.has(s.complex) || (a && b && !trips.length)) &&
          nearby(s,blocked).map(({s:other,miles}) => <button type="button" key={other.id}
            className="block min-h-11 text-left font-semibold text-[var(--accent-600)] underline"
            onClick={() => (i ? setTo : setFrom)(other.id)}>
            Try {label(other)} · {miles.toFixed(1)} mi straight-line
          </button>)}
      </div>)}
      {!inSeason(date) ? <p>Schedule outside its validity period. Check the MTA planner.</p> :
        a && b && (a.complex === b.complex ? <p>Choose two different station complexes.</p> :
        !trips.length ? <p>No matching step-free route found in these midday patterns.</p> :
        trips.map(t => <div key={t.map(l=>l.line).join("-")} className="rounded-xl bg-[var(--soft)] p-4">
          <strong>{t.length === 1 ? "Direct" : "One transfer"}</strong>
          {t.map((l,i) => <p key={i} className="mt-2">
            {i ? "Change to" : "Take"} <strong>{l.line}</strong> toward {l.toward} for {l.count} {l.count === 1 ? "stop" : "stops"} to <strong>{l.end.name}</strong>.
            {i < t.length-1 && " "+warning(l.end)}
          </p>)}
        </div>))}
    </div>
    <p>Nearby distances do not account for street access. Future outages and train disruptions are excluded. Verify with the <a className="font-bold underline" href="https://www.mta.info/elevator-escalator-status">MTA elevator report</a> and <a className="font-bold underline" href="https://www.mta.info/">MTA trip planner</a>.</p>
  </div>;
}
