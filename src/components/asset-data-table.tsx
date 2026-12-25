"use client";

import { useLiveAssets } from "@/hooks/use-equipment-status";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { MtaAsset } from "@/lib/mta-assets";
import {
  formatAssetCellValue,
  getAssetRoutes,
  getAssetRouteSortKey,
} from "@/lib/asset-display";
import { focusAssetOnMap } from "@/lib/map-focus";
import { matchesNormalizedSearch } from "@/lib/search-normalization";
import { SubwayRouteIcons } from "@/components/subway-route-icons";
import { SiteIcon } from "@/components/site-icon";
import { getEquipmentState } from "@/lib/stations";

type SortDirection = "asc" | "desc";

type AssetApiResponse = {
  assets: MtaAsset[];
  columns: string[];
};

type TableViewState = {
  adaCompliant: string;
  borough: string;
  facetColumn: string;
  facetValues: Record<string, string[]>;
  query: string;
  sortColumn: string;
  sortDirection: SortDirection;
  type: string;
};

const STORAGE_KEY = "mta-access-assets-table-view-v3";
const EMPTY_ASSETS: MtaAsset[] = [];
const EMPTY_COLUMNS: string[] = [];
const DEFAULT_TABLE_VIEW: TableViewState = {
  adaCompliant: "YES",
  borough: "All",
  facetColumn: "ada_compliant",
  facetValues: {},
  query: "",
  sortColumn: "subway_line",
  sortDirection: "asc",
  type: "All",
};

export function AssetDataTable() {
  const [data, setData] = useState<AssetApiResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<TableViewState>(() => readStoredTableView());

  useEffect(() => {
    let cancelled = false;

    async function loadRows() {
      try {
        const response = await fetch("/api/assets");

        if (!response.ok) {
          throw new Error(`API returned ${response.status}`);
        }

        const payload = (await response.json()) as AssetApiResponse;

        if (!cancelled) {
          setData(payload);
          setError(null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Unable to load asset rows.",
          );
        }
      }
    }

    loadRows();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(view));
  }, [view]);

  const assets = useLiveAssets(data?.assets ?? EMPTY_ASSETS);
  const columns = data?.columns ?? EMPTY_COLUMNS;
  const tableColumns = useMemo(() => columns.filter(isTableColumn), [columns]);
  const {
    adaCompliant,
    borough,
    facetColumn,
    facetValues,
    query,
    sortColumn,
    sortDirection,
    type,
  } = view;
  const activeFacetColumn = tableColumns.includes(facetColumn)
    ? facetColumn
    : DEFAULT_TABLE_VIEW.facetColumn;
  const activeSortColumn = tableColumns.includes(sortColumn)
    ? sortColumn
    : DEFAULT_TABLE_VIEW.sortColumn;

  const boroughs = useMemo(
    () => getUniqueValues(assets, "borough").filter((value) => value !== "-"),
    [assets],
  );
  const boroughOptions = useMemo(
    () => [
      { label: "All", value: "All" },
      ...boroughs.map((option) => ({ label: option, value: option })),
    ],
    [boroughs],
  );
  const tableColumnOptions = useMemo(
    () =>
      tableColumns.map((column) => ({
        label: formatColumnLabel(column),
        value: column,
      })),
    [tableColumns],
  );
  const sortColumnOptions = useMemo(
    () =>
      tableColumns.map((column) => ({
        label: `Sort: ${formatColumnLabel(column)}`,
        value: column,
      })),
    [tableColumns],
  );

  const selectedFacetValues = facetValues[activeFacetColumn] ?? [];
  const facetOptions = useMemo(
    () => getUniqueValues(assets, activeFacetColumn).slice(0, 80),
    [assets, activeFacetColumn],
  );

  const filteredAssets = useMemo(() => {
    const filtered = assets.filter((asset) => {
      const matchesQuery = matchesNormalizedSearch(
        tableColumns.flatMap((column) => [
          asset[column],
          formatAssetCellValue(asset, column),
        ]),
        query,
      );

      const matchesBorough = borough === "All" ? true : asset.borough === borough;
      const matchesType = type === "All" ? true : asset.elevator_or_escalator === type;
      const matchesAda =
        adaCompliant === "All" ? true : asset.ada_compliant === adaCompliant;
      const matchesFacets = Object.entries(facetValues).every(
        ([column, selectedValues]) =>
          !isTableColumn(column) || selectedValues.length === 0
            ? true
            : selectedValues.includes(normalizeCellValue(asset[column])),
      );

      return (
        matchesQuery &&
        matchesBorough &&
        matchesType &&
        matchesAda &&
        matchesFacets
      );
    });

    return filtered.sort((a, b) => {
      if (activeSortColumn === "subway_line") {
        const routeComparison =
          getAssetRouteSortKey(a) - getAssetRouteSortKey(b);

        if (routeComparison !== 0) {
          return sortDirection === "asc" ? routeComparison : -routeComparison;
        }
      }

      const left = normalizeCellValue(a[activeSortColumn]);
      const right = normalizeCellValue(b[activeSortColumn]);

      if (left === "-" && right !== "-") {
        return 1;
      }

      if (left !== "-" && right === "-") {
        return -1;
      }

      const comparison = left.localeCompare(right, undefined, {
        numeric: true,
        sensitivity: "base",
      });

      return sortDirection === "asc" ? comparison : -comparison;
    });
  }, [
    adaCompliant,
    assets,
    borough,
    facetValues,
    query,
    activeSortColumn,
    sortDirection,
    tableColumns,
    type,
  ]);

  const activeFacetCount = Object.entries(facetValues).reduce(
    (count, [column, values]) =>
      isTableColumn(column) ? count + values.length : count,
    0,
  );

  const clearFilters = () => {
    updateView({
      adaCompliant: "YES",
      borough: "All",
      facetValues: {},
      query: "",
      type: "All",
    });
  };

  const updateView = (nextView: Partial<TableViewState>) => {
    setView((current) => ({ ...current, ...nextView }));
  };

  const toggleFacetValue = (value: string) => {
    setView((current) => {
      const currentValues = current.facetValues[activeFacetColumn] ?? [];
      const nextValues = currentValues.includes(value)
        ? currentValues.filter((item) => item !== value)
        : [...currentValues, value];
      const nextFacetValues = { ...current.facetValues };

      if (nextValues.length === 0) {
        delete nextFacetValues[activeFacetColumn];
      } else {
        nextFacetValues[activeFacetColumn] = nextValues;
      }

      return {
        ...current,
        facetColumn: activeFacetColumn,
        facetValues: nextFacetValues,
      };
    });
  };

  const handleHeaderSort = (column: string) => {
    if (sortColumn === column) {
      updateView({ sortDirection: sortDirection === "asc" ? "desc" : "asc" });
      return;
    }

    updateView({ sortColumn: column, sortDirection: "asc" });
  };

  const clearFacetColumn = (column: string) => {
    setView((current) => {
      const nextFacetValues = { ...current.facetValues };
      delete nextFacetValues[column];

      return { ...current, facetValues: nextFacetValues };
    });
  };

  const clearFacetValue = (column: string, value: string) => {
    setView((current) => {
      const nextValues = (current.facetValues[column] ?? []).filter(
        (item) => item !== value,
      );
      const nextFacetValues = { ...current.facetValues };

      if (nextValues.length === 0) {
        delete nextFacetValues[column];
      } else {
        nextFacetValues[column] = nextValues;
      }

      return {
        ...current,
        facetColumn: column,
        facetValues: nextFacetValues,
      };
    });
  };

  if (error) {
    return (
      <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
        {error}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mt-6 rounded-2xl border border-zinc-100 bg-white p-5 text-sm text-zinc-500 shadow-lg shadow-zinc-800/5 ring-1 ring-zinc-900/5 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:ring-white/10">
        Loading interactive SQL data grid...
      </div>
    );
  }

  return (
    <div className="mt-6">
      <div className="rounded-2xl border border-zinc-100 bg-white p-4 shadow-lg shadow-zinc-800/5 ring-1 ring-zinc-900/5 dark:border-zinc-800 dark:bg-zinc-950 dark:ring-white/10">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(220px,1fr)_minmax(120px,160px)_minmax(120px,160px)_minmax(140px,160px)_minmax(180px,220px)_minmax(120px,140px)]">
          <input
            aria-label="Search any column"
            className="h-11 rounded-lg border border-zinc-200 bg-white px-3 text-sm text-zinc-900 shadow-sm outline-none transition placeholder:text-zinc-400 focus:border-[var(--accent-600)] focus:ring-2 focus:ring-[var(--accent-ring)] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
            onChange={(event) => updateView({ query: event.target.value })}
            placeholder="Search any column"
            value={query}
          />
          <CustomDropdown
            ariaLabel="Filter by borough"
            onChange={(value) => updateView({ borough: value })}
            options={boroughOptions}
            value={borough}
          />
          <CustomDropdown
            ariaLabel="Filter by equipment type"
            onChange={(value) => updateView({ type: value })}
            options={[
              { label: "All", value: "All" },
              { label: "Elevator", value: "Elevator" },
              { label: "Escalator", value: "Escalator" },
            ]}
            value={type}
          />
          <CustomDropdown
            ariaLabel="Filter by ADA compliance"
            onChange={(value) => updateView({ adaCompliant: value })}
            options={[
              { label: "ADA: YES", value: "YES" },
              { label: "ADA: NO", value: "NO" },
              { label: "ADA: All", value: "All" },
            ]}
            value={adaCompliant}
          />
          <CustomDropdown
            ariaLabel="Sort column"
            onChange={(value) => updateView({ sortColumn: value })}
            options={sortColumnOptions}
            value={activeSortColumn}
          />
          <button
            className="h-11 min-w-0 rounded-md bg-zinc-100 px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
            onClick={() =>
              updateView({
                sortDirection: sortDirection === "asc" ? "desc" : "asc",
              })
            }
            type="button"
          >
            {sortDirection === "asc" ? "↑ Ascending" : "↓ Descending"}
          </button>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[240px_1fr]">
          <div>
            <label className="font-mono text-xs font-semibold uppercase text-zinc-400 dark:text-zinc-500">
              Filter values by column
            </label>
            <div className="mt-2">
              <CustomDropdown
                ariaLabel="Choose column for value filters"
                onChange={(value) => updateView({ facetColumn: value })}
                options={tableColumnOptions}
                value={activeFacetColumn}
              />
            </div>
          </div>
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between gap-3">
              <p className="font-mono text-xs font-semibold uppercase text-zinc-400 dark:text-zinc-500">
                Click values to include
              </p>
              <button
                className="text-xs font-semibold text-[var(--accent-700)] hover:underline dark:text-zinc-200"
                onClick={() => clearFacetColumn(activeFacetColumn)}
                type="button"
              >
                Clear column
              </button>
            </div>
            <div className="mt-2 flex min-h-11 flex-1 flex-wrap content-center items-center gap-2 overflow-y-auto rounded-xl border border-zinc-100 bg-zinc-50 p-2 dark:border-zinc-800 dark:bg-zinc-900">
              {facetOptions.map((value) => {
                const active = selectedFacetValues.includes(value);

                return (
                  <button
                    className={[
                      "rounded-full px-3 py-1 text-xs font-semibold transition",
                      active
                        ? "bg-[var(--accent-600)] text-white"
                        : "bg-white text-zinc-700 ring-1 ring-zinc-900/5 hover:bg-[var(--accent-50)] dark:bg-zinc-800 dark:text-zinc-200 dark:ring-white/10",
                    ].join(" ")}
                    key={value}
                    onClick={() => toggleFacetValue(value)}
                    type="button"
                  >
                    {value}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {activeFacetCount > 0 ||
        query ||
        borough !== "All" ||
        type !== "All" ||
        adaCompliant !== "YES" ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold uppercase text-zinc-400 dark:text-zinc-500">
              Active filters
            </span>
            {query ? (
              <FilterChip label={`Search: ${query}`} onClear={() => updateView({ query: "" })} />
            ) : null}
            {borough !== "All" ? (
              <FilterChip
                label={`Borough: ${borough}`}
                onClear={() => updateView({ borough: "All" })}
              />
            ) : null}
            {type !== "All" ? (
              <FilterChip label={`Type: ${type}`} onClear={() => updateView({ type: "All" })} />
            ) : null}
            {adaCompliant !== "YES" ? (
              <FilterChip
                label={`ADA: ${adaCompliant}`}
                onClear={() => updateView({ adaCompliant: "YES" })}
              />
            ) : null}
            {Object.entries(facetValues).flatMap(([column, values]) =>
              isTableColumn(column) ? values.map((value) => (
                <FilterChip
                  key={`${column}-${value}`}
                  label={`${formatColumnLabel(column)}: ${value}`}
                  onClear={() => {
                    clearFacetValue(column, value);
                  }}
                />
              )) : [],
            )}
            <button
              className="ml-auto text-xs font-semibold text-[var(--accent-700)] hover:underline dark:text-zinc-200"
              onClick={clearFilters}
              type="button"
            >
              Clear all
            </button>
          </div>
        ) : null}
      </div>

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p
          aria-atomic="true"
          aria-live="polite"
          className="text-sm text-zinc-600 dark:text-zinc-400"
        >
          Showing all {filteredAssets.length.toLocaleString()} of{" "}
          {assets.length.toLocaleString()} loaded assets
        </p>
        <p className="font-mono text-xs text-zinc-400 dark:text-zinc-500">
          API: /api/assets
        </p>
      </div>

      <div className="surface-card overflow-hidden">
        <div className="divide-y divide-[var(--border)] md:hidden">
          {filteredAssets.map((asset) => (
            <MobileAssetCard asset={asset} key={asset.equipment_code} />
          ))}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1600px] border-collapse text-left text-[length:var(--asset-table-font-size)]">
            <thead className="bg-zinc-50 text-xs uppercase text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
              <tr>
                {tableColumns.map((column) => (
                  <HeaderCell
                    active={activeSortColumn === column}
                    direction={sortDirection}
                    key={column}
                    onClick={() => handleHeaderSort(column)}
                  >
                    {formatColumnLabel(column)}
                  </HeaderCell>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredAssets.map((asset) => (
                <tr
                  className="border-t border-zinc-100 align-top transition hover:bg-[var(--accent-50)] dark:border-zinc-800 dark:hover:bg-[rgb(var(--accent-600-rgb)_/_0.16)]"
                  key={asset.equipment_code}
                >
                  {tableColumns.map((column) => (
                    <AssetCell asset={asset} column={column} key={column} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function MobileAssetCard({ asset }: { asset: MtaAsset }) {
  const state = getEquipmentState(asset);
  const stateStyles = {
    operational:
      "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
    outage: "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300",
    unknown:
      "bg-slate-100 text-slate-600 dark:bg-slate-500/10 dark:text-slate-300",
    work: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  };
  const stateLabels = {
    operational: "Currently in service",
    outage: "Current outage",
    unknown: "Unknown",
    work: "Work / repair",
  };

  return (
    <article className="p-4 transition hover:bg-[var(--soft-blue)]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--soft)] text-[var(--muted-strong)]">
            <SiteIcon
              className="text-[21px]"
              name={
                asset.elevator_or_escalator === "Elevator"
                  ? "elevator"
                  : "escalator"
              }
            />
          </span>
          <div className="min-w-0">
            <p className="truncate font-extrabold text-[var(--ink)]">
              {formatAssetCellValue(asset, "station_description")}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] font-bold text-[var(--muted)]">
                {asset.equipment_code}
              </span>
              <SubwayRouteIcons className="mt-0" routes={getAssetRoutes(asset)} />
            </div>
          </div>
        </div>
        <span
          className={[
            "shrink-0 rounded-full px-2 py-1 text-[10px] font-extrabold",
            stateStyles[state],
          ].join(" ")}
        >
          {stateLabels[state]}
        </span>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
        <MobileFact
          label="Type"
          value={asset.elevator_or_escalator || "-"}
        />
        <MobileFact
          label="ADA compliant"
          value={formatAssetCellValue(asset, "ada_compliant")}
        />
        <MobileFact
          label="Borough"
          value={formatAssetCellValue(asset, "borough")}
        />
        <MobileFact
          label="Latest installation"
          value={formatAssetCellValue(asset, "latest_installation_date")}
        />
      </dl>

      {asset.future_outage === "YES" ? (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          Future outage scheduled
          {asset.future_outage_start ? ` · ${asset.future_outage_start}` : ""}
        </p>
      ) : null}

      <button
        className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-[var(--accent-600)] hover:underline"
        onClick={() => focusAssetOnMap(asset.equipment_code)}
        type="button"
      >
        <SiteIcon className="text-[17px]" name="my_location" />
        Show asset on map
      </button>
    </article>
  );
}

function MobileFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-[var(--soft)] p-2.5">
      <dt className="text-[9px] font-extrabold tracking-normal text-[var(--muted)]">
        {label}
      </dt>
      <dd className="mt-1 font-semibold leading-5 text-[var(--muted-strong)]">
        {value}
      </dd>
    </div>
  );
}

function HeaderCell({
  active,
  children,
  direction,
  onClick,
}: {
  active: boolean;
  children: React.ReactNode;
  direction: SortDirection;
  onClick: () => void;
}) {
  return (
    <th className="whitespace-nowrap px-4 py-3 font-semibold">
      <button
        className={[
          "inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-left transition hover:text-[var(--accent-700)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]",
          active ? "text-[var(--accent-700)] dark:text-zinc-100" : "",
        ].join(" ")}
        onClick={onClick}
        type="button"
      >
        {children}
        {active ? <span aria-hidden="true">{direction === "asc" ? "↑" : "↓"}</span> : null}
      </button>
    </th>
  );
}

function FilterChip({
  label,
  onClear,
}: {
  label: string;
  onClear: () => void;
}) {
  return (
    <button
      className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-50)] px-3 py-1 text-xs font-semibold text-[var(--accent-700)] ring-1 ring-[var(--accent-ring)] dark:bg-[rgb(var(--accent-600-rgb)_/_0.24)] dark:text-zinc-100"
      onClick={onClear}
      type="button"
    >
      {label}
      <span aria-hidden="true">x</span>
    </button>
  );
}

function AssetCell({ asset, column }: { asset: MtaAsset; column: string }) {
  const rawValue = asset[column];
  const value = column.endsWith("_date")
    ? formatDatasetDate(rawValue)
    : formatAssetCellValue(asset, column);
  const isImportant =
    column === "equipment_code" ||
    column === "station_description" ||
    column === "elevator_or_escalator";

  return (
    <td
      className={[
        "max-w-[24rem] whitespace-normal px-4 py-[var(--asset-row-padding-y)] leading-6 text-zinc-600 dark:text-zinc-400",
        isImportant ? "font-semibold text-zinc-800 dark:text-zinc-100" : "",
        column === "equipment_code" || column === "station_name"
          ? "font-mono text-xs"
          : "",
      ].join(" ")}
    >
      {column === "elevator_or_escalator" && rawValue ? (
        <span className="inline-flex rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
          {rawValue}
        </span>
      ) : column === "ada_compliant" && rawValue ? (
        <span
          className={[
            "inline-flex rounded-full px-2.5 py-1 text-xs font-semibold",
            rawValue === "YES"
              ? "bg-green-50 text-green-700 ring-1 ring-green-600/20 dark:bg-green-500/15 dark:text-green-300 dark:ring-green-400/20"
              : rawValue === "NO"
                ? "bg-red-50 text-red-700 ring-1 ring-red-600/20 dark:bg-red-500/15 dark:text-red-300 dark:ring-red-400/20"
                : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200",
          ].join(" ")}
        >
          {rawValue}
        </span>
      ) : column === "station_description" ? (
        <div>
          <button
            className="text-left underline-offset-4 transition hover:text-[var(--accent-600)] hover:underline"
            onClick={() => focusAssetOnMap(asset.equipment_code)}
            type="button"
          >
            {value}
          </button>
          <SubwayRouteIcons routes={getAssetRoutes(asset)} />
        </div>
      ) : (column === "alternative_route" || column === "notes") && rawValue ? (
        <ExpandableCell value={rawValue} />
      ) : column === "station_planned_ada" && rawValue ? (
        <span className="inline-flex rounded-full bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-700 ring-1 ring-green-600/20 dark:bg-green-500/15 dark:text-green-300 dark:ring-green-400/20">
          {rawValue} Planned
        </span>
      ) : column === "station_accessibility_status" && rawValue ? (
        <span
          className={[
            "inline-flex rounded-full px-2.5 py-1 text-xs font-semibold",
            rawValue === "Accessible"
              ? "bg-green-50 text-green-700 ring-1 ring-green-600/20 dark:bg-green-500/15 dark:text-green-300 dark:ring-green-400/20"
              : rawValue === "Partially accessible"
                ? "bg-amber-50 text-amber-700 ring-1 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/20"
                : "bg-red-50 text-red-700 ring-1 ring-red-600/20 dark:bg-red-500/15 dark:text-red-300 dark:ring-red-400/20",
          ].join(" ")}
        >
          {formatAccessibilityStatus(asset)}
        </span>
      ) : (
        value
      )}
    </td>
  );
}

function ExpandableCell({ value }: { value: string }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="max-w-72">
      {expanded ? (
        <p className="mb-2 whitespace-normal leading-6">{value}</p>
      ) : null}
      <button
        className="inline-flex rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
        onClick={() => setExpanded((current) => !current)}
        type="button"
      >
        {expanded ? "Collapse" : "Expand"}
      </button>
    </div>
  );
}

function formatColumnLabel(column: string) {
  return column.replaceAll("_", " ");
}

function CustomDropdown({
  ariaLabel,
  onChange,
  options,
  value,
}: {
  ariaLabel: string;
  onChange: (value: string) => void;
  options: Array<{ label: string; value: string }>;
  value: string;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const selectedOption = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        aria-expanded={open}
        aria-label={ariaLabel}
        className={[
          "flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 text-left text-sm text-zinc-900 shadow-sm outline-none transition focus:border-[var(--accent-600)] focus:ring-2 focus:ring-[var(--accent-ring)] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100",
          open ? "border-[var(--accent-600)] ring-2 ring-[var(--accent-ring)]" : "",
        ].join(" ")}
        onClick={() => setOpen((current) => !current)}
        type="button"
      >
        <span className="min-w-0 truncate">
          {selectedOption?.label ?? value}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={[
            "h-4 w-4 shrink-0 text-zinc-500 transition dark:text-zinc-400",
            open ? "rotate-180" : "",
          ].join(" ")}
          strokeWidth={2}
        />
      </button>

      {open ? (
        <div className="absolute left-0 z-50 mt-1 max-h-72 min-w-full w-max max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-zinc-200 bg-white p-1 text-sm shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
          {options.map((option) => {
            const selected = option.value === value;

            return (
              <button
                className={[
                  "flex w-full items-center justify-between gap-4 rounded-md px-3 py-2 text-left transition",
                  selected
                    ? "bg-[var(--accent-50)] font-semibold text-[var(--accent-700)] dark:bg-[rgb(var(--accent-600-rgb)_/_0.24)] dark:text-zinc-100"
                    : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800",
                ].join(" ")}
                key={option.value}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                type="button"
              >
                <span className="whitespace-nowrap">{option.label}</span>
                {selected ? <Check aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={2} /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}


function formatAccessibilityStatus(asset: MtaAsset) {
  const status = asset.station_accessibility_status || "-";
  const detail = getAccessibilityDetail(asset.station_accessibility_raw);

  if (status === "Partially accessible" && detail) {
    return `♿ ${status} (${detail})`;
  }

  return `♿ ${status}`;
}

function getAccessibilityDetail(value?: string) {
  return value?.match(/\(([^)]+)\)/)?.[1]?.trim();
}

function isTableColumn(column: string) {
  return (
    column !== "station_services" &&
    column !== "station_planned_ada" &&
    column !== "station_planned_ada_note"
  );
}

function getUniqueValues(assets: MtaAsset[], column: string) {
  return Array.from(
    new Set(assets.map((asset) => normalizeCellValue(asset[column]))),
  ).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
  );
}

function normalizeCellValue(value: string | undefined) {
  return value?.trim() || "-";
}

function formatDatasetDate(value?: string) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.valueOf())) {
    return value;
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function readStoredTableView(): TableViewState {
  if (typeof window === "undefined") {
    return DEFAULT_TABLE_VIEW;
  }

  try {
    const storedValue = window.localStorage.getItem(STORAGE_KEY);

    if (!storedValue) {
      return DEFAULT_TABLE_VIEW;
    }

    const parsed = JSON.parse(storedValue) as Partial<TableViewState>;

    return {
      adaCompliant:
        typeof parsed.adaCompliant === "string"
          ? parsed.adaCompliant
          : DEFAULT_TABLE_VIEW.adaCompliant,
      borough: typeof parsed.borough === "string" ? parsed.borough : DEFAULT_TABLE_VIEW.borough,
      facetColumn:
        typeof parsed.facetColumn === "string" && isTableColumn(parsed.facetColumn)
          ? parsed.facetColumn
          : DEFAULT_TABLE_VIEW.facetColumn,
      facetValues: isFacetValues(parsed.facetValues)
        ? Object.fromEntries(
            Object.entries(parsed.facetValues).filter(([column]) =>
              isTableColumn(column),
            ),
          )
        : DEFAULT_TABLE_VIEW.facetValues,
      query: typeof parsed.query === "string" ? parsed.query : DEFAULT_TABLE_VIEW.query,
      sortColumn:
        typeof parsed.sortColumn === "string"
          ? parsed.sortColumn
          : DEFAULT_TABLE_VIEW.sortColumn,
      sortDirection:
        parsed.sortDirection === "desc" || parsed.sortDirection === "asc"
          ? parsed.sortDirection
          : DEFAULT_TABLE_VIEW.sortDirection,
      type: typeof parsed.type === "string" ? parsed.type : DEFAULT_TABLE_VIEW.type,
    };
  } catch {
    return DEFAULT_TABLE_VIEW;
  }
}

function isFacetValues(value: unknown): value is Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  return Object.values(value).every(
    (items) =>
      Array.isArray(items) && items.every((item) => typeof item === "string"),
  );
}
