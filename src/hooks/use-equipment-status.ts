"use client";

import { useEffect, useMemo, useState } from "react";
import type { MtaAsset } from "@/lib/mta-assets";
import type { AssetMapMarker, StationExplorerRecord } from "@/lib/station-explorer-data";
import { mergeMtaEquipmentStatus, type fetchMtaEquipmentStatus } from "@/lib/mta-equipment-status.mjs";

type Snapshot = Awaited<ReturnType<typeof fetchMtaEquipmentStatus>>;
const interval = 300_000;
let pending: Promise<Snapshot> | undefined;

function loadStatus() {
  if (!pending) {
    pending = fetch("/api/status", { signal: AbortSignal.timeout(15000) })
      .then(async (response) => {
        if (!response.ok) throw new Error("No live status");
        const data: Snapshot = await response.json();
        if (!data.metadata?.generatedAt || !Array.isArray(data.equipmentCodes) ||
            !Array.isArray(data.currentOutages) || !Array.isArray(data.futureOutages)) {
          throw new Error("Invalid live status");
        }
        return data;
      })
      .finally(() => { pending = undefined; });
  }
  return pending;
}

export function useEquipmentStatus() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_ADA_EXPORT !== "1") return;
    let active = true;
    function refresh() {
      if (document.hidden) return;
      loadStatus().then((data) => {
        if (active) setSnapshot((previous) =>
          previous?.metadata.generatedAt === data.metadata.generatedAt ? previous : data);
      }).catch(() => { /* Retain the last successful inventory during outages. */ });
    }
    refresh();
    const timer = window.setInterval(refresh, interval);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return snapshot;
}

export function useLiveAssets(assets: MtaAsset[]) {
  const status = useEquipmentStatus();
  return useMemo(() => status
    ? mergeMtaEquipmentStatus(assets, status) as MtaAsset[]
    : assets, [assets, status]);
}

function indexStatus(status: Snapshot) {
  const result = new Map<string, "operational" | "outage">();
  for (const code of status.equipmentCodes) result.set(code, "operational");
  for (const outage of status.currentOutages) result.set(outage.equipmentCode, "outage");
  return result;
}

export function updateCounts(
  counts: StationExplorerRecord["equipment"],
  states: StationExplorerRecord["equipmentStates"],
  live: ReturnType<typeof indexStatus>,
) {
  const updated = { ...counts };
  for (const [code, previous] of states ?? []) {
    const next = live.get(code);
    if (next && next !== previous) {
      updated[previous]--;
      updated[next]++;
    }
  }
  return updated;
}

export function useLiveCounts(
  counts: StationExplorerRecord["equipment"],
  states: StationExplorerRecord["equipmentStates"],
) {
  const status = useEquipmentStatus();
  return {
    counts: status ? updateCounts(counts, states, indexStatus(status)) : counts,
    status,
  };
}

export function useLiveExplorer(markers: AssetMapMarker[], records: StationExplorerRecord[]) {
  const status = useEquipmentStatus();
  return useMemo(() => {
    if (!status) return { mapAssets: markers, stationRecords: records };
    const live = indexStatus(status);
    const assets = mergeMtaEquipmentStatus(
      markers.map(({ code }) => ({ equipment_code: code })), status,
    ) as MtaAsset[];
    const mapAssets = markers.map((marker, i): AssetMapMarker => ({
      ...marker,
      status: assets[i].current_outage === "YES" ? "work" : marker.baseStatus ?? marker.status,
      currentOutage: assets[i].current_outage === "YES",
      currentOutageDetails: assets[i].current_outage_details ?? "[]",
      futureOutage: assets[i].future_outage === "YES",
      futureOutageDetails: assets[i].future_outage_details ?? "[]",
    }));
    const stationRecords = records.map((record) => record.equipmentStates?.length
      ? { ...record, equipment: updateCounts(record.equipment, record.equipmentStates, live) }
      : record);
    return { mapAssets, stationRecords };
  }, [markers, records, status]);
}
