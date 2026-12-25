"use client";

import { SiteIcon } from "@/components/site-icon";
import { useLiveAssets } from "@/hooks/use-equipment-status";
import { formatAssetCellValue, getAssetCoordinates } from "@/lib/asset-display";
import type { MtaAsset } from "@/lib/mta-assets";
import { getEquipmentCounts, getEquipmentState, type EquipmentState } from "@/lib/stations";
import { formatDatasetDate } from "@/lib/dataset-date";

export function StationEquipment({ assets }: { assets: MtaAsset[] }) {
  const live = useLiveAssets(assets);
  return live.map((asset) => (
    <EquipmentCard asset={asset} key={asset.equipment_code} />
  ));
}

export function StationCounts({ assets }: { assets: MtaAsset[] }) {
  const equipment = getEquipmentCounts(useLiveAssets(assets));
  return (
    <dl className="mt-5 space-y-3">
      <StatusRow color="bg-emerald-500" label="Listed in service" value={equipment.operational} />
      <StatusRow color="bg-red-500" label="Current outages" value={equipment.outage} />
      <StatusRow color="bg-amber-400" label="Work / repair" value={equipment.work} />
      <StatusRow color="bg-slate-400" label="Unknown" value={equipment.unknown} />
    </dl>
  );
}

function EquipmentCard({ asset }: { asset: MtaAsset }) {
  const state = getEquipmentState(asset);
  const coordinates = getAssetCoordinates(asset);
  const statePresentation = getStatePresentation(state);

  return (
    <article className="p-5 transition hover:bg-[var(--soft-blue)] sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--soft)] text-[var(--muted-strong)]">
            <SiteIcon
              className="text-[21px]"
              name={asset.elevator_or_escalator === "Elevator" ? "elevator" : "escalator"}
            />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-[var(--ink)]">{asset.equipment_code}</h3>
              <span className="rounded-full border border-[var(--border)] bg-[var(--panel)] px-2 py-1 text-[10px] font-extrabold tracking-normal text-[var(--muted-strong)]">
                {asset.elevator_or_escalator}
              </span>
            </div>
            <p className="mt-1 text-xs font-semibold text-[var(--muted)]">
              {formatAssetCellValue(asset, "asset_class")} - Installed {formatDatasetDate(asset.latest_installation_date)}
            </p>
          </div>
        </div>
        <span className={["inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold", statePresentation.className].join(" ")}>
          <span className={["h-1.5 w-1.5 rounded-full", statePresentation.dot].join(" ")} />
          {statePresentation.label}
        </span>
      </div>

      {asset.current_outage === "YES" ? (
        <EquipmentOutageNotice asset={asset} timeframe="current" />
      ) : null}
      {asset.future_outage === "YES" ? (
        <EquipmentOutageNotice asset={asset} timeframe="future" />
      ) : null}

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <DetailBlock
          icon="door_open"
          label="Feature location"
          value={asset.notes || "Location description not listed."}
        />
        <DetailBlock
          icon="alt_route"
          label="Alternative route"
          value={asset.alternative_route || "No alternative route listed."}
        />
      </div>

      {coordinates ? (
        <a
          className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-[var(--accent-600)] hover:underline"
          href={
            "https://www.openstreetmap.org/?mlat=" +
            coordinates.latitude +
            "&mlon=" +
            coordinates.longitude +
            "#map=18/" +
            coordinates.latitude +
            "/" +
            coordinates.longitude
          }
          rel="noreferrer"
          target="_blank"
        >
          <SiteIcon className="text-[16px]" name="location_on" />
          {coordinates.latitude.toFixed(6)}, {coordinates.longitude.toFixed(6)}
        </a>
      ) : null}
    </article>
  );
}

function EquipmentOutageNotice({
  asset,
  timeframe,
}: {
  asset: MtaAsset;
  timeframe: "current" | "future";
}) {
  const current = timeframe === "current";
  const reason = current
    ? asset.current_outage_reason
    : asset.future_outage_reason;
  const start = current ? asset.current_outage_start : asset.future_outage_start;
  const estimatedReturn = current
    ? asset.current_outage_estimated_return
    : asset.future_outage_estimated_return;

  return (
    <div className="mt-4 rounded-xl border border-amber-400/35 bg-amber-50 p-3 text-xs leading-5 text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
      <p className="font-bold">
        {current ? "Current outage" : "Future outage scheduled"}
        {reason ? ` · ${reason}` : ""}
      </p>
      {start ? (
        <p>{current ? "Out since" : "Starts"}: {start}</p>
      ) : null}
      {estimatedReturn ? <p>Estimated return: {estimatedReturn}</p> : null}
      <a
        className="mt-1 inline-flex font-bold underline decoration-amber-500/60 underline-offset-2"
        href="https://www.mta.info/elevator-escalator-status"
        rel="noreferrer"
        target="_blank"
      >
        Official MTA equipment status ↗
      </a>
    </div>
  );
}

function DetailBlock({
  icon,
  label,
  value,
}: {
  icon: string;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl bg-[var(--soft)] p-3">
      <p className="flex items-center gap-1.5 text-[10px] font-extrabold tracking-normal text-[var(--muted)]">
        <SiteIcon className="text-[15px]" name={icon} />
        {label}
      </p>
      <p className="mt-2 text-xs leading-5 text-[var(--muted-strong)]">{value}</p>
    </div>
  );
}

function StatusRow({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: number;
}) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className={["h-2.5 w-2.5 rounded-full", color].join(" ")} />
      <dt className="flex-1 font-semibold text-[var(--muted-strong)]">{label}</dt>
      <dd className="font-mono font-bold text-[var(--ink)]">{value}</dd>
    </div>
  );
}

function getStatePresentation(state: EquipmentState) {
  const presentations = {
    operational: {
      className:
        "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
      dot: "bg-emerald-500",
      label: "Currently in service",
    },
    outage: {
      className: "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300",
      dot: "bg-red-500",
      label: "Current outage",
    },
    unknown: {
      className:
        "bg-slate-100 text-slate-600 dark:bg-slate-500/10 dark:text-slate-300",
      dot: "bg-slate-400",
      label: "Unknown",
    },
    work: {
      className:
        "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
      dot: "bg-amber-400",
      label: "Work / repair",
    },
  };

  return presentations[state];
}
