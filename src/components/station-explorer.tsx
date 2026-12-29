"use client";

import { useLiveExplorer } from "@/hooks/use-equipment-status";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Bookmark, Moon, Sun } from "lucide-react";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AssetMapFocusRequest, MapTheme } from "@/components/asset-map";
import { SiteIcon } from "@/components/site-icon";
import { StationStatusBadge } from "@/components/station-status-badge";
import { TransitRouteIcons } from "@/components/transit-route-icons";
import type { MapFocusDetail } from "@/lib/map-focus";
import { matchesNormalizedSearch } from "@/lib/search-normalization";
import {
  type AssetMapMarker,
  type DirectoryStation,
  type StationExplorerRecord,
} from "@/lib/station-explorer-data";
import { getStationSearchAliases } from "@/lib/stations";
import {
  normalizeStoredPositiveInteger,
  normalizeStoredString,
  usePersistentState,
} from "@/hooks/use-persistent-state";

const AssetMap = dynamic(
  () => import("@/components/asset-map").then((module) => module.AssetMap),
  {
    loading: () => (
      <div
        aria-live="polite"
        className="surface-card grid min-h-[580px] place-items-center p-8 text-center text-sm font-semibold text-[var(--muted-strong)]"
        role="status"
      >
        Loading the interactive system map…
      </div>
    ),
    ssr: false,
  },
);

type StatusFilter =
  | "all"
  | "accessible"
  | "not-accessible"
  | "partial"
  | "planned";
type SortKey = "name" | "ridership";
export type ExploreWorkspaceView = "explorer" | "map" | "split";
const INITIAL_RESULT_COUNT = 30;
const MAP_THEME_CHANGE_EVENT = "mta-access-assets-map-theme-change";
const MAP_THEME_STORAGE_KEY = "mta-access-assets-map-theme";
const STATION_EXPLORER_STORAGE_KEYS = {
  query: "access-nyc:station-explorer-query:v1",
  route: "access-nyc:station-explorer-route:v1",
  sort: "access-nyc:station-explorer-sort:v1",
  status: "access-nyc:station-explorer-status:v1",
  system: "access-nyc:station-explorer-system:v1",
  visibleResults: "access-nyc:station-explorer-visible-results:v1",
} as const;

const WORKSPACE_VIEW_OPTIONS: Array<{
  description: string;
  icon: string;
  label: string;
  value: ExploreWorkspaceView;
}> = [
  {
    description: "Hide the map and use the station list at full width",
    icon: "accessible",
    label: "Explorer",
    value: "explorer",
  },
  {
    description: "Show the station explorer and system map together",
    icon: "split_view",
    label: "Both",
    value: "split",
  },
  {
    description: "Hide the station list and use the map at full width",
    icon: "map",
    label: "Map",
    value: "map",
  },
];

export function StationExplorer({
  mapAssets: markers,
  stationRecords: records,
}: {
  mapAssets: AssetMapMarker[];
  stationRecords: StationExplorerRecord[];
}) {
  const { mapAssets, stationRecords } = useLiveExplorer(markers, records);
  const [saved, setSaved] = usePersistentState<string[]>(
    "access-nyc:saved-stations:v1",
    [],
    (value) => Array.isArray(value) ? value.filter((id) => typeof id === "string") : [],
  );
  const savedIds = useMemo(() => new Set(saved), [saved]);
  const [savedOnly, setSavedOnly] = useState(false);
  const savedFilter = useRef<HTMLButtonElement>(null);
  const savedCount = stationRecords.filter(({ slug }) => savedIds.has(slug)).length;

  function toggleSaved(slug: string) {
    if (savedOnly) savedFilter.current?.focus({ preventScroll: true });
    setSaved((current) =>
      current.includes(slug) ? current.filter((id) => id !== slug) : [...current, slug],
    );
  }

  const [query, setQuery] = usePersistentState(
    STATION_EXPLORER_STORAGE_KEYS.query,
    "",
    normalizeStoredString,
  );
  const [system, setSystem] = usePersistentState(
    STATION_EXPLORER_STORAGE_KEYS.system,
    "All",
    normalizeStoredString,
  );
  const [route, setRoute] = usePersistentState(
    STATION_EXPLORER_STORAGE_KEYS.route,
    "All",
    normalizeStoredString,
  );
  const [status, setStatus] = usePersistentState<StatusFilter>(
    STATION_EXPLORER_STORAGE_KEYS.status,
    "all",
    normalizeStoredStationStatus,
  );
  const [sort, setSort] = usePersistentState<SortKey>(
    STATION_EXPLORER_STORAGE_KEYS.sort,
    "name",
    normalizeStoredSort,
  );
  const requested = useSearchParams().get("view");
  const workspaceView: ExploreWorkspaceView =
    requested === "map" || requested === "explorer" ? requested : "split";
  const mapTheme = useSyncExternalStore(
    subscribeToMapTheme,
    readStoredMapTheme,
    getServerMapTheme,
  );
  const [mapFocusRequest, setMapFocusRequest] =
    useState<AssetMapFocusRequest | null>(null);
  const [visibleResultCount, setVisibleResultCount] = usePersistentState(
    STATION_EXPLORER_STORAGE_KEYS.visibleResults,
    INITIAL_RESULT_COUNT,
    normalizeStoredPositiveInteger,
  );
  const focusRequestId = useRef(0);

  const systems = useMemo(
    () =>
      Array.from(
        new Set(stationRecords.flatMap(({ station }) => station.agencies)),
      ).sort(),
    [stationRecords],
  );
  const routes = useMemo(
    () =>
      Array.from(
        new Set(
          stationRecords.flatMap(({ station }) => station.services),
        ),
      ).sort((left, right) =>
        left.localeCompare(right, undefined, { numeric: true }),
      ),
    [stationRecords],
  );
  const suggestions = useMemo(
    () =>
      Array.from(
        new Set(
          stationRecords.flatMap(({ lineDisplay, locationLabel, station }) => [
            station.station,
            ...getStationSearchAliases(station),
            ...station.agencies,
            locationLabel,
            lineDisplay,
          ]),
        ),
      )
        .filter(Boolean)
        .sort(),
    [stationRecords],
  );

  const filteredStations = useMemo(() => {
    const matches = stationRecords.filter(
      ({ lineDisplay, locationLabel, slug, station, tone }) => {
      if (savedOnly && !savedIds.has(slug)) return false;
      const queryMatches = matchesNormalizedSearch(
        [
          station.station,
          ...getStationSearchAliases(station),
          station.line,
          lineDisplay,
          ...station.agencies,
          locationLabel,
          station.services.join(" "),
          station.accessibilityStatus,
          station.plannedAda ? "planned ada construction" : "",
        ],
        query,
      );
      const systemMatches =
        system === "All" || station.agencies.includes(system);
      const routeMatches = route === "All" || station.services.includes(route);
      const statusMatches = status === "all" || tone === status;

      return queryMatches && systemMatches && routeMatches && statusMatches;
      },
    );

    return matches.sort((left, right) =>
      sort === "name"
        ? left.station.station.localeCompare(right.station.station)
        : (right.station.ridership2024 ?? 0) - (left.station.ridership2024 ?? 0),
    );
  }, [query, route, savedIds, savedOnly, sort, stationRecords, status, system]);
  const visibleStations = filteredStations.slice(0, visibleResultCount);

  const hasFilters =
    savedOnly || query !== "" || system !== "All" || route !== "All" || status !== "all";

  function clearFilters() {
    setSavedOnly(false);
    setQuery("");
    setSystem("All");
    setRoute("All");
    setStatus("all");
    setVisibleResultCount(INITIAL_RESULT_COUNT);
  }

  function selectWorkspaceView(nextView: ExploreWorkspaceView) {
    const url = new URL(window.location.href);

    if (nextView === "split") {
      url.searchParams.delete("view");
    } else {
      url.searchParams.set("view", nextView);
    }

    window.history.replaceState(
      null,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }

  function showOnMap(detail: MapFocusDetail) {
    if (workspaceView === "explorer") {
      selectWorkspaceView("split");
    }

    focusRequestId.current += 1;
    setMapFocusRequest({ detail, id: focusRequestId.current });
  }

  return (
    <div className="space-y-4">
      <section
        aria-label="Explorer workspace layout"
        className="surface-card flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
      >
        <div className="min-w-0 px-1">
          <p className="text-sm font-extrabold text-[var(--ink)]">Choose what to show</p>
          <p className="mt-0.5 text-xs font-medium text-[var(--muted)]">
            The station explorer and system map now share one workspace.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div
            aria-label="Map theme"
            className="inline-flex w-fit rounded-xl bg-[var(--soft)] p-1"
            role="group"
          >
            {(["light", "dark"] as const).map((theme) => (
              <button
                aria-label={`Use ${theme} map`}
                aria-pressed={mapTheme === theme}
                className={[
                  "inline-flex h-10 w-11 items-center justify-center rounded-lg transition",
                  mapTheme === theme
                    ? "bg-[var(--panel)] text-[var(--ink)] shadow-sm"
                    : "text-[var(--muted)] hover:text-[var(--ink)]",
                ].join(" ")}
                key={theme}
                onClick={() => setStoredMapTheme(theme)}
                title={`${theme[0].toUpperCase()}${theme.slice(1)} map`}
                type="button"
              >
                <MapThemeIcon theme={theme} />
              </button>
            ))}
          </div>
          <div
            aria-label="Workspace view"
            className="grid grid-cols-3 rounded-xl bg-[var(--soft)] p-1"
            role="group"
          >
            {WORKSPACE_VIEW_OPTIONS.map((option) => (
              <button
                aria-pressed={workspaceView === option.value}
                className={[
                  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3 text-xs font-bold transition sm:min-w-28",
                  workspaceView === option.value
                    ? "bg-[var(--panel)] text-[var(--ink)] shadow-sm"
                    : "text-[var(--muted)] hover:text-[var(--ink)]",
                ].join(" ")}
                key={option.value}
                onClick={() => selectWorkspaceView(option.value)}
                title={option.description}
                type="button"
              >
                <SiteIcon className="text-[17px]" name={option.icon} />
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div
        className={[
          "grid gap-5",
          workspaceView === "split"
            ? "xl:grid-cols-[minmax(360px,0.9fr)_minmax(520px,1.55fr)]"
            : "grid-cols-1",
        ].join(" ")}
      >
      {workspaceView !== "map" ? (
        <section className="surface-card flex min-h-[620px] flex-col overflow-hidden xl:h-[calc(100vh-11rem)] xl:min-h-[680px]">
        <div className="border-b border-[var(--border)] p-4 sm:p-5">
          <div className="relative">
            <label className="sr-only" htmlFor="station-search">
              Search by station, route, transit system, or location
            </label>
            <SiteIcon className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[20px] text-[var(--muted)]" name="search" />
            <input
              autoComplete="off"
              className="h-12 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--panel)] pl-11 pr-10 text-sm font-medium text-[var(--ink)] shadow-sm outline-none transition placeholder:text-[var(--muted)] focus:border-[var(--accent-500)] focus:ring-4 focus:ring-[var(--accent-ring)]"
              id="station-search"
              list="station-search-suggestions"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Station, line, agency, or location"
              type="search"
              value={query}
            />
            {query ? (
              <button
                aria-label="Clear station search"
                className="absolute right-2.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--ink)]"
                onClick={() => setQuery("")}
                type="button"
              >
                <SiteIcon className="text-[18px]" name="close" />
              </button>
            ) : null}
            <datalist id="station-search-suggestions">
              {suggestions.map((suggestion) => (
                <option key={suggestion} value={suggestion} />
              ))}
            </datalist>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <FilterSelect
              label="System"
              onChange={setSystem}
              options={systems}
              value={system}
            />
            <FilterSelect
              label="Route"
              onChange={setRoute}
              options={routes}
              value={route}
            />
            <FilterSelect
              className="col-span-2 sm:col-span-1"
              label="Sort"
              onChange={(value) => setSort(value as SortKey)}
              options={["name", "ridership"]}
              renderLabel={(value) => (value === "ridership" ? "Most used" : "A-Z")}
              showAll={false}
              value={sort}
            />
          </div>

          <fieldset className="mt-3">
            <legend className="sr-only">Accessibility status</legend>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {(
                [
                  ["all", "All"],
                  ["accessible", "Accessible"],
                  ["partial", "Partial"],
                  ["planned", "Planned"],
                  ["not-accessible", "Not accessible"],
                ] as const
              ).map(([value, label]) => (
                <button
                  aria-pressed={status === value}
                  className={[
                    "shrink-0 rounded-full border px-3 py-2 text-xs font-bold transition",
                    status === value
                      ? "border-[var(--nav-active)] bg-[var(--nav-active)] text-white"
                      : "border-[var(--border)] bg-[var(--panel)] text-[var(--muted-strong)] hover:bg-[var(--soft)]",
                  ].join(" ")}
                  key={value}
                  onClick={() => setStatus(value)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
            <button
              ref={savedFilter}
              aria-pressed={savedOnly}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--border)] px-3 text-xs font-bold aria-pressed:bg-[var(--nav-active)] aria-pressed:text-white"
              onClick={() => setSavedOnly(!savedOnly)}
              type="button"
            >
              <Bookmark aria-hidden="true" size={15} fill={savedOnly ? "currentColor" : "none"} />
              Saved ({savedCount})
            </button>
            <p
              aria-atomic="true"
              aria-live="polite"
              className="text-xs font-semibold text-[var(--muted-strong)]"
            >
              <span className="font-mono font-bold text-[var(--ink)]">
                {filteredStations.length.toLocaleString()}
              </span>{" "}
              {filteredStations.length === 1 ? "station" : "stations"} found
            </p>
            {hasFilters ? (
              <button
                className="text-xs font-bold text-[var(--accent-600)] hover:underline"
                onClick={clearFilters}
                type="button"
              >
                Clear filters
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex-1 divide-y divide-[var(--border)] overflow-y-auto">
          {visibleStations.length > 0 ? (
            <>
            {visibleStations.map(
              ({
                equipment,
                focusDetail,
                locationLabel,
                regionalBadges,
                ridershipLabel,
                slug,
                station,
              }) => (
                 <StationResult
                   equipment={equipment}
                   focusDetail={focusDetail}
                   key={slug}
                   locationLabel={locationLabel}
                   saved={savedIds.has(slug)}
                   onToggleSaved={toggleSaved}
                   onShowOnMap={showOnMap}
                   regionalBadges={regionalBadges}
                   ridershipLabel={ridershipLabel}
                   slug={slug}
                   station={station}
                 />
              ),
            )}
            {visibleStations.length < filteredStations.length ? (
              <div className="p-4 text-center sm:p-5">
                <p className="mb-3 text-xs font-semibold text-[var(--muted)]">
                  Showing {visibleStations.length.toLocaleString()} of{" "}
                  {filteredStations.length.toLocaleString()} matching stations
                </p>
                <button
                  className="inline-flex min-h-10 items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--panel)] px-4 text-sm font-bold text-[var(--accent-700)] shadow-sm transition hover:bg-[var(--soft)]"
                  onClick={() =>
                    setVisibleResultCount((count) => count + INITIAL_RESULT_COUNT)
                  }
                  type="button"
                >
                  Show more stations
                </button>
              </div>
            ) : null}
            </>
          ) : (
            <div className="grid min-h-72 place-items-center p-8 text-center">
              <div>
                <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[var(--soft)] text-[var(--muted)]">
                  <SiteIcon className="text-[26px]" name="search_off" />
                </span>
                <h2 className="mt-4 font-extrabold text-[var(--ink)]">
                  {savedOnly && !savedCount ? "No saved stations yet" : "No matching stations"}
                </h2>
                <p className="mt-2 text-sm leading-6 text-[var(--muted-strong)]">
                  {savedOnly && !savedCount
                    ? "Choose Save on a station to keep it in this browser."
                    : "Try another station name, route, system, or accessibility status."}
                </p>
                <button
                  className="mt-4 text-sm font-bold text-[var(--accent-600)] hover:underline"
                  onClick={clearFilters}
                  type="button"
                >
                  {savedOnly ? "Show all stations" : "Reset search"}
                </button>
              </div>
            </div>
          )}
        </div>
        </section>
      ) : null}

      {workspaceView !== "explorer" ? (
        <div
          className={
            workspaceView === "split" ? "xl:sticky xl:top-6 xl:self-start" : ""
          }
        >
          <AssetMap
            assets={mapAssets}
            embedded
            focusRequest={mapFocusRequest}
            layout={workspaceView === "map" ? "full" : "split"}
            mapTheme={mapTheme}
          />
        </div>
      ) : null}
      </div>
    </div>
  );
}

function MapThemeIcon({ theme }: { theme: MapTheme }) {
  const Icon = theme === "dark" ? Moon : Sun;

  return <Icon aria-hidden="true" className="h-5 w-5" strokeWidth={2} />;
}

function readStoredMapTheme(): MapTheme {
  if (typeof window === "undefined") {
    return "light";
  }

  const storedTheme = window.localStorage.getItem(MAP_THEME_STORAGE_KEY);

  return storedTheme === "dark" || storedTheme === "light"
    ? storedTheme
    : "light";
}

function getServerMapTheme(): MapTheme {
  return "light";
}

function setStoredMapTheme(theme: MapTheme) {
  window.localStorage.setItem(MAP_THEME_STORAGE_KEY, theme);
  window.dispatchEvent(new Event(MAP_THEME_CHANGE_EVENT));
}

function subscribeToMapTheme(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(MAP_THEME_CHANGE_EVENT, onStoreChange);

  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(MAP_THEME_CHANGE_EVENT, onStoreChange);
  };
}

function StationResult({
  equipment,
  focusDetail,
  locationLabel,
  saved,
  onToggleSaved,
  onShowOnMap,
  regionalBadges,
  ridershipLabel,
  slug,
  station,
}: {
  equipment: StationExplorerRecord["equipment"];
  focusDetail: MapFocusDetail | null;
  locationLabel: string;
  saved: boolean;
  onToggleSaved: (slug: string) => void;
  onShowOnMap: (detail: MapFocusDetail) => void;
  regionalBadges: StationExplorerRecord["regionalBadges"];
  ridershipLabel: string;
  slug: string;
  station: DirectoryStation;
}) {
  return (
    <article
      className="group p-4 transition hover:bg-[var(--soft-blue)] sm:p-5"
      data-testid="station-result"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              className="text-base font-bold tracking-[-0.02em] text-[var(--ink)] hover:text-[var(--accent-700)]"
              href={"/stations/" + slug}
            >
              {station.station}
            </Link>
            <TransitRouteIcons
              agency={station.agency}
              className="mt-0"
              regionalBadges={regionalBadges}
              routes={station.services}
            />
          </div>
          <p className="mt-1 text-xs font-semibold text-[var(--muted)]">
            {locationLabel}
          </p>
        </div>
        <StationStatusBadge compact station={station} />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-[var(--soft)] p-3 text-xs">
        <div>
          <p className="font-semibold text-[var(--muted)]">
            {station.agency === "NYCTA" ? "Annual ridership" : "Ridership data"}
          </p>
          <p className="mt-1 font-mono font-bold text-[var(--ink)]">
            {ridershipLabel}
          </p>
        </div>
        <div>
          <p className="font-semibold text-[var(--muted)]">Equipment snapshot</p>
          <EquipmentFlag equipment={equipment} />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <button
          aria-label={`Save ${station.station} · ${station.services.join(", ")} · ${locationLabel}`}
          aria-pressed={saved}
          className="inline-flex min-h-11 items-center gap-1.5 text-xs font-bold text-[var(--accent-600)] hover:underline"
          onClick={() => onToggleSaved(slug)}
          type="button"
        >
          <Bookmark aria-hidden="true" size={16} fill={saved ? "currentColor" : "none"} />
          {saved ? "Saved" : "Save"}
        </button>
        {focusDetail ? (
          <button
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--muted-strong)] hover:text-[var(--accent-700)]"
            onClick={() => onShowOnMap(focusDetail)}
            type="button"
          >
            <SiteIcon className="text-[17px]" name="my_location" />
            Show on map
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)]">
            <SiteIcon className="text-[17px]" name="wrong_location" />
            Map location unavailable
          </span>
        )}
        <Link
          className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--accent-600)] hover:underline"
          href={"/stations/" + slug}
        >
          Station details
          <SiteIcon className="text-[16px]" name="arrow_forward" />
        </Link>
      </div>
    </article>
  );
}

function EquipmentFlag({
  equipment,
}: {
  equipment: StationExplorerRecord["equipment"];
}) {
  if (equipment.outage > 0) {
    return (
      <span className="mt-1 inline-flex items-center gap-1 font-bold text-red-600 dark:text-red-300">
        <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
        {equipment.outage} current {equipment.outage === 1 ? "outage" : "outages"}
      </span>
    );
  }

  if (equipment.work > 0) {
    return (
      <span className="mt-1 inline-flex items-center gap-1 font-bold text-amber-600 dark:text-amber-300">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        {equipment.work} work/repair
      </span>
    );
  }

  if (equipment.total > 0) {
    return (
      <span className="mt-1 inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-300">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
        No current outages
      </span>
    );
  }

  return <span className="mt-1 block font-bold text-[var(--muted)]">No assets matched</span>;
}

function normalizeStoredStationStatus(
  storedValue: unknown,
  fallback: StatusFilter,
): StatusFilter {
  return ["all", "accessible", "not-accessible", "partial", "planned"].includes(
    String(storedValue),
  )
    ? (storedValue as StatusFilter)
    : fallback;
}

function normalizeStoredSort(
  storedValue: unknown,
  fallback: SortKey,
): SortKey {
  return storedValue === "name" || storedValue === "ridership"
    ? storedValue
    : fallback;
}

function FilterSelect({
  className = "",
  label,
  onChange,
  options,
  renderLabel = (value) => value,
  showAll = true,
  value,
}: {
  className?: string;
  label: string;
  onChange: (value: string) => void;
  options: string[];
  renderLabel?: (value: string) => string;
  showAll?: boolean;
  value: string;
}) {
  return (
    <label className={className}>
      <span className="sr-only">{label}</span>
      <select
        aria-label={label}
        className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--panel)] px-3 text-xs font-bold text-[var(--muted-strong)] outline-none transition focus:border-[var(--accent-500)]"
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        {showAll ? <option value="All">{label}: All</option> : null}
        {options.map((option) => (
          <option key={option} value={option}>
            {showAll ? label + ": " : ""}
            {renderLabel(option)}
          </option>
        ))}
      </select>
    </label>
  );
}
