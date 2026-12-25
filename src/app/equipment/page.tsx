import type { Metadata } from "next";
import { AssetDataTable } from "@/components/asset-data-table";
import { PageHeader } from "@/components/page-header";
import { RegionalEquipmentExplorer } from "@/components/regional-equipment-explorer";
import { SiteIcon } from "@/components/site-icon";
import {
  CSV_DOWNLOAD_URL,
  DATASET_PAGE_URL,
  formatTimestamp,
  getMtaAssetDataset,
} from "@/lib/mta-assets";
import { EquipmentSummary } from "@/components/equipment-summary";
import { equipmentStates } from "@/lib/station-explorer-data";
import { getEquipmentCounts } from "@/lib/stations";
import {
  getRegionalEquipmentCounts,
  regionalEquipmentRecords,
} from "@/lib/regional-transit-data";

export const revalidate = 300;

export const metadata: Metadata = {
  title: "Equipment inventory",
  description:
    "Search elevator and escalator records across NYCTA, PATH, LIRR, Metro-North, NJ Transit, CTrail, and AirTrain.",
};

export default async function EquipmentPage() {
  const dataset = await getMtaAssetDataset().catch(() => null);
  const nyctaCounts = getEquipmentCounts(dataset?.assets ?? []);
  const regionalCounts = getRegionalEquipmentCounts();

  return (
    <div className="page-enter space-y-7">
      <PageHeader
        actions={
          <>
            <a
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-[var(--nav-active)] px-4 text-sm font-bold text-white shadow-lg shadow-blue-950/15 transition hover:-translate-y-0.5"
              href={CSV_DOWNLOAD_URL}
            >
              <SiteIcon className="text-[19px]" name="download" />
              NYCTA CSV
            </a>
            <a
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--panel)] px-4 text-sm font-bold text-[var(--muted-strong)] shadow-sm transition hover:bg-[var(--soft)]"
              href={DATASET_PAGE_URL}
              rel="noreferrer"
              target="_blank"
            >
              NYCTA dataset
              <SiteIcon className="text-[17px]" name="open_in_new" />
            </a>
          </>
        }
        description="Search synchronized equipment across subway, PATH, commuter rail, light rail, CTrail, and AirTrain. Operator source detail and live-status coverage vary by system."
        eyebrow="Regional equipment inventory"
        title="Elevators and escalators across every system"
      />

      <EquipmentSummary
        inventory={nyctaCounts}
        states={equipmentStates(dataset?.assets ?? [])}
        regional={regionalCounts}
        future={dataset?.metadata.futureOutageCount ?? 0}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--panel)] px-4 py-3 text-xs font-medium text-[var(--muted-strong)]">
        <span className="inline-flex items-center gap-2">
          <SiteIcon className="text-[17px] text-[var(--accent-600)]" name="sync" />
          {dataset
            ? `MTA synchronized ${formatTimestamp(dataset.metadata.lastSyncedAt)}`
            : "MTA detailed inventory is temporarily unavailable"}
        </span>
        <span>Verify current conditions with the operating agency before traveling</span>
      </div>

      <RegionalEquipmentExplorer records={regionalEquipmentRecords} />

      <section className="space-y-4">
        <div>
          <p className="text-xs font-extrabold tracking-normal text-[var(--accent-600)]">
            NYCTA detailed inventory
          </p>
          <h2 className="mt-1 text-xl font-bold tracking-[-0.02em] text-[var(--ink)]">
            Subway asset records and scheduled outages
          </h2>
          <p className="mt-2 text-sm leading-6 text-[var(--muted-strong)]">
            The MTA source includes the deepest field-level inventory, including
            installation details and current and future outage schedules.
          </p>
        </div>
      {dataset ? (
        <AssetDataTable />
      ) : (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm leading-6 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          The detailed NYCTA asset feed could not be loaded. Regional equipment
          records above remain available.
        </div>
      )}
      </section>
    </div>
  );
}
