import { TripPlanner } from "@/components/trip-planner";
import { Suspense } from "react";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { StationExplorer } from "@/components/station-explorer";
import { getMtaAssetDataset } from "@/lib/mta-assets";
import { createStationExplorerData } from "@/lib/station-explorer-data";

export const revalidate = 300;

export const metadata: Metadata = {
  title: "Explore stations and the system map",
  description:
    "Search subway, PATH, AirTrain, commuter rail, light rail, and CTrail stations and inspect accessibility on one interactive map.",
};

export default async function StationsPage() {
  const dataset = await getMtaAssetDataset().catch(() => null);
  const explorerData = createStationExplorerData(dataset?.assets ?? []);

  return (
    <div className="page-enter space-y-7">
      <PageHeader
        description="Search and filter NYCTA, PATH, AirTrain, LIRR, Metro-North, NJ Transit, and CTrail stations beside the accessibility map."
        eyebrow="System explorer"
        title="Explore stations and accessibility"
      />
      <TripPlanner elevators={(dataset?.assets ?? []).flatMap(a =>
        a.elevator_or_escalator === "Elevator" && a.station_complex_mrn
          ? [{ code: a.equipment_code, complex: a.station_complex_mrn, down: a.current_outage === "YES" }]
          : []
      )} />
      <Suspense fallback={<p role="status">Loading stations…</p>}>
        <StationExplorer
          mapAssets={explorerData.mapAssets}
          stationRecords={explorerData.stationRecords}
        />
      </Suspense>
    </div>
  );
}
