"use client";

import { SiteIcon } from "@/components/site-icon";
import { useLiveCounts } from "@/hooks/use-equipment-status";
import type { StationExplorerRecord } from "@/lib/station-explorer-data";
import type { getRegionalEquipmentCounts } from "@/lib/regional-transit-data";

export function EquipmentSummary({ inventory, states, regional, future }: {
  inventory: StationExplorerRecord["equipment"];
  states: StationExplorerRecord["equipmentStates"];
  regional: ReturnType<typeof getRegionalEquipmentCounts>;
  future: number;
}) {
  const { counts: nyctaCounts, status } = useLiveCounts(inventory, states);
  const counts = {
    elevators: nyctaCounts.elevators + regional.elevators,
    escalators: nyctaCounts.escalators + regional.escalators,
    operational: nyctaCounts.operational + regional.operational,
    outage:
      nyctaCounts.outage +
      regional.outage +
      regional.long_term_outage,
    total: nyctaCounts.total + regional.total,
  };
  return (
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <EquipmentMetric icon="database" label="Assets" value={counts.total} />
        <EquipmentMetric icon="elevator" label="Elevators" value={counts.elevators} />
        <EquipmentMetric icon="escalator" label="Escalators" value={counts.escalators} />
        <EquipmentMetric
          icon="check_circle"
          label="Currently in service"
          tone="green"
          value={counts.operational}
        />
        <EquipmentMetric
          icon="warning"
          label="Current outages"
          tone={counts.outage > 0 ? "red" : "green"}
          value={counts.outage}
        />
        <EquipmentMetric
          icon="schedule"
          label="MTA future outages"
          tone="amber"
          value={status?.metadata.futureOutageCount ?? future}
        />
      </div>
  );
}

function EquipmentMetric({
  icon,
  label,
  tone = "blue",
  value,
}: {
  icon: string;
  label: string;
  tone?: "amber" | "blue" | "green" | "red";
  value: number;
}) {
  const tones = {
    amber: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
    blue: "bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300",
    green:
      "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300",
    red: "bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300",
  };

  return (
    <div className="surface-card flex items-center gap-3 p-4">
      <span className={["grid h-10 w-10 place-items-center rounded-xl", tones[tone]].join(" ")}>
        <SiteIcon className="text-[21px]" name={icon} />
      </span>
      <div>
        <p className="text-[11px] font-extrabold tracking-normal text-[var(--muted)]">
          {label}
        </p>
        <p className="mt-0.5 text-2xl font-bold tracking-[-0.02em] text-[var(--ink)]">
          {value.toLocaleString()}
        </p>
      </div>
    </div>
  );
}
