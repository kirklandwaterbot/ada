import initSqlJs from "sql.js";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import accessibilityStations from "../../data/accessibility-stations.json";
import { getAssetRoutes } from "@/lib/asset-display";
import {
  assertCompleteDataset,
  assertPersistedRowCount,
  getActualRowCountMatch,
} from "@/lib/data-integrity";
import { matchesNormalizedSearch } from "@/lib/search-normalization";
import {
  fetchMtaEquipmentStatus,
  mergeMtaEquipmentStatus,
} from "@/lib/mta-equipment-status.mjs";

export const DATASET_ID = "94fv-bak7";
export const SOCRATA_API_URL = `https://data.ny.gov/resource/${DATASET_ID}.json`;
export const CSV_DOWNLOAD_URL =
  `https://data.ny.gov/api/views/${DATASET_ID}/rows.csv?accessType=DOWNLOAD`;
export const COUNT_API_URL =
  `https://data.ny.gov/resource/${DATASET_ID}.json?$select=count(*)`;
export const DATASET_PAGE_URL = `https://data.ny.gov/d/${DATASET_ID}`;
export const SQLITE_DB_PATH = "data/mta-subway-elevator-escalator-assets.sqlite";
const POSTGRES_ASSETS_TABLE = "mta_subway_access_assets";
const POSTGRES_METADATA_TABLE = "mta_subway_access_sync_metadata";
const POSTGRES_SYNC_LOCK_ID = 947_002_117;
const POSTGRES_INSERT_BATCH_SIZE = 100;
const POSTGRES_STAGE_TABLE = "mta_subway_access_assets_stage";
const EXCLUDED_ASSET_CODES = new Set([
  "EL147",
  "EL256X",
  "EL359X",
  "EL400",
  "EL459",
  "EL790X",
]);
const PRIORITY_COLUMNS = [
  "station_description",
  "subway_line",
  "station_neighborhood",
  "borough",
  "station_accessibility_status",
  "station_planned_ada",
  "equipment_code",
  "ada_compliant",
  "elevator_or_escalator",
  "original_installation_date",
  "latest_installation_date",
  "live_equipment_status",
  "current_outage",
  "current_outage_reason",
  "current_outage_start",
  "current_outage_estimated_return",
  "future_outage",
  "future_outage_reason",
  "future_outage_start",
  "future_outage_estimated_return",
];

export type MtaAsset = {
  equipment_code: string;
  elevator_or_escalator: "Elevator" | "Escalator" | string;
  asset_class: string;
  station_mrn?: string;
  station_name?: string;
  station_description?: string;
  station_complex_mrn?: string;
  station_complex_description?: string;
  station_accessibility_status?: string;
  station_accessibility_raw?: string;
  station_line?: string;
  station_neighborhood?: string;
  station_planned_ada?: string;
  station_planned_ada_note?: string;
  station_services?: string;
  subway_line?: string;
  borough?: string;
  x_coordinate?: string;
  y_coordinate?: string;
  original_installation_date?: string;
  latest_installation_date?: string;
  service_status_code?: string;
  service_status?: string;
  live_equipment_status?: "operational" | "outage" | string;
  current_outage?: "YES" | "NO" | string;
  current_outage_count?: string;
  current_outage_reason?: string;
  current_outage_start?: string;
  current_outage_estimated_return?: string;
  current_outage_details?: string;
  future_outage?: "YES" | "NO" | string;
  future_outage_count?: string;
  future_outage_reason?: string;
  future_outage_start?: string;
  future_outage_estimated_return?: string;
  future_outage_details?: string;
  equipment_status_checked_at?: string;
  equipment_status_source_url?: string;
  service_life?: string;
  nyct_owned?: string;
  maintained_by?: string;
  installer?: string;
  revenue_machine?: string;
  ada_compliant?: string;
  street_access?: string;
  exposed_to_weather?: string;
  notes?: string;
  alternative_route?: string;
  georeference?: string;
} & Record<string, string | undefined>;

export type AssetStats = {
  total: number;
  elevators: number;
  escalators: number;
  stations: number;
  boroughs: string[];
};

export type DataSourceMode = "sql" | "live_api" | "local_snapshot";

export type DataValidation = {
  expectedRowCount: number | null;
  loadedRowCount: number;
  rowCountMatches: boolean | null;
};

export type DataMetadata = {
  countApiUrl: string;
  csvDownloadUrl: string;
  datasetId: string;
  datasetPageUrl: string;
  jsonApiUrl: string;
  lastSyncedAt: string | null;
  localSnapshotWrittenAt: string | null;
  equipmentStatusSourceUrl: string | null;
  equipmentStatusCheckedAt: string | null;
  currentOutageCount: number | null;
  futureOutageCount: number | null;
  pageSourceMode: DataSourceMode;
  sqlitePath: string;
  upstreamSource: "live_api" | "local_snapshot" | "unknown";
  validation: DataValidation;
};

export type MtaAssetDataset = {
  assets: MtaAsset[];
  columns: string[];
  metadata: DataMetadata;
  stats: AssetStats;
};

type RawMetadata = Record<string, string | null>;
type AccessibleStation = (typeof accessibilityStations.stations)[number];

let postgresClient: NeonQueryFunction<false, false> | null = null;

// Reuse one inventory across the station pages rendered by each build worker.
let buildInventory: Promise<MtaAssetDataset> | undefined;

export async function getMtaAssetDataset(): Promise<MtaAssetDataset> {
  if (process.env.ADA_EXPORT === "1") return (buildInventory ??= loadInventory());
  return loadInventory();
}

async function loadInventory(): Promise<MtaAssetDataset> {
  const postgresDataset = await readPostgresDataset();

  if (postgresDataset) {
    return refreshEquipmentStatus(postgresDataset);
  }

  const sqlDataset = await readSqliteDataset();

  if (sqlDataset) {
    return refreshEquipmentStatus(sqlDataset);
  }

  const fallback = await readFallbackDataset();
  const stats = getAssetStats(fallback.assets);

  return refreshEquipmentStatus({
    ...fallback,
    stats,
  });
}

export async function getMtaAssets(): Promise<MtaAsset[]> {
  const dataset = await getMtaAssetDataset();
  return dataset.assets;
}

export function getAccessibilityStationSummary() {
  return accessibilityStations.summary;
}

export async function syncMtaAssetsToPostgres() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const [inventoryAssets, expectedRowCount, equipmentStatus] = await Promise.all([
    fetchLiveAssets(),
    fetchExpectedRowCount(),
    fetchMtaEquipmentStatus(),
  ]);
  const assets = mergeMtaEquipmentStatus(inventoryAssets, equipmentStatus) as MtaAsset[];
  const syncedAt = new Date().toISOString();
  const loadedRowCount = assets.length;
  assertCompleteDataset(expectedRowCount, loadedRowCount, "live MTA dataset");
  const rowCountMatches = getActualRowCountMatch(
    expectedRowCount,
    loadedRowCount,
  );
  const metadata: RawMetadata = {
    count_api_url: COUNT_API_URL,
    csv_download_url: CSV_DOWNLOAD_URL,
    dataset_id: DATASET_ID,
    dataset_page_url: DATASET_PAGE_URL,
    json_api_url: SOCRATA_API_URL,
    local_snapshot_written_at: syncedAt,
    row_count_expected:
      typeof expectedRowCount === "number" ? String(expectedRowCount) : null,
    row_count_loaded: String(loadedRowCount),
    row_count_matches:
      typeof rowCountMatches === "boolean" ? String(rowCountMatches) : null,
    synced_at: syncedAt,
    upstream_source: "live_api",
    equipment_status_source_url: equipmentStatus.metadata.sourceUrl,
    equipment_status_checked_at: equipmentStatus.metadata.generatedAt,
    current_outage_count: String(equipmentStatus.metadata.currentOutageCount),
    future_outage_count: String(equipmentStatus.metadata.futureOutageCount),
  };

  const persistedRowCount = await writePostgresDataset(assets, metadata);
  assertPersistedRowCount(loadedRowCount, persistedRowCount);

  return {
    loadedRowCount,
    metadata: normalizeMetadata(metadata, "sql", loadedRowCount),
    rowCountMatches,
  };
}

async function readPostgresDataset(): Promise<MtaAssetDataset | null> {
  if (!process.env.DATABASE_URL) {
    return null;
  }

  try {
    const sql = getPostgresClient();
    const metadataRows = (await sql.query(
      `SELECT key, value FROM ${quoteIdentifier(POSTGRES_METADATA_TABLE)} ORDER BY key`,
    )) as Array<{ key: string; value: string | null }>;
    const assetRows = (await sql.query(
      `SELECT * FROM ${quoteIdentifier(POSTGRES_ASSETS_TABLE)} ORDER BY equipment_code`,
    )) as Array<Record<string, string | null>>;
    const assets = enrichAssetsWithAccessibility(assetRows.map((row) => rowToAsset(row)));
    const columns = getColumns(assets);
    const metadata = normalizeMetadata(
      Object.fromEntries(
        metadataRows.map((row) => [row.key, row.value]),
      ) as RawMetadata,
      "sql",
      assets.length,
    );

    if (metadata.validation.rowCountMatches === false) {
      return null;
    }

    return {
      assets,
      columns,
      metadata,
      stats: getAssetStats(assets),
    };
  } catch {
    return null;
  }
}

async function writePostgresDataset(
  assets: MtaAsset[],
  metadata: RawMetadata,
) {
  const sql = getPostgresClient();
  const columns = getColumns(assets);

  await sql.query(
    `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(POSTGRES_METADATA_TABLE)} (
      key TEXT PRIMARY KEY,
      value TEXT
    )`,
  );
  await sql.query(
    `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(POSTGRES_ASSETS_TABLE)} (
      equipment_code TEXT PRIMARY KEY
    )`,
  );

  for (const column of columns) {
    await sql.query(
      `ALTER TABLE ${quoteIdentifier(POSTGRES_ASSETS_TABLE)}
       ADD COLUMN IF NOT EXISTS ${quoteIdentifier(column)} TEXT`,
    );
  }

  await sql.query(
    `CREATE INDEX IF NOT EXISTS idx_mta_access_assets_borough
     ON ${quoteIdentifier(POSTGRES_ASSETS_TABLE)} (borough)`,
  );
  await sql.query(
    `CREATE INDEX IF NOT EXISTS idx_mta_access_assets_type
     ON ${quoteIdentifier(POSTGRES_ASSETS_TABLE)} (elevator_or_escalator)`,
  );
  const columnList = columns.map(quoteIdentifier).join(", ");
  const assetBatches = chunk(assets, POSTGRES_INSERT_BATCH_SIZE).map((batch) =>
    buildAssetInsert(batch, columns),
  );
  const metadataEntries = Object.entries(metadata);
  const metadataValues = metadataEntries.flatMap(([key, value]) => [
    key,
    normalizeValue(value),
  ]);
  const metadataPlaceholders = metadataEntries
    .map((_, index) => `($${index * 2 + 1}, $${index * 2 + 2})`)
    .join(", ");
  const stageTable = quoteIdentifier(POSTGRES_STAGE_TABLE);
  const assetsTable = quoteIdentifier(POSTGRES_ASSETS_TABLE);
  const metadataTable = quoteIdentifier(POSTGRES_METADATA_TABLE);

  await sql.transaction((transactionSql) => [
    transactionSql.query(`SELECT pg_advisory_xact_lock(${POSTGRES_SYNC_LOCK_ID})`),
    transactionSql.query(
      `CREATE TEMP TABLE ${stageTable}
       (LIKE ${assetsTable} INCLUDING ALL)
       ON COMMIT DROP`,
    ),
    ...assetBatches.map(({ params, query }) =>
      transactionSql.query(query, params),
    ),
    transactionSql.query(
      `DO $mta_sync$
       BEGIN
         IF (SELECT COUNT(*) FROM ${stageTable}) <> ${assets.length} THEN
           RAISE EXCEPTION 'Staged MTA asset count does not match the intended row count.';
         END IF;
       END
       $mta_sync$`,
    ),
    transactionSql.query(`TRUNCATE TABLE ${assetsTable}`),
    transactionSql.query(
      `INSERT INTO ${assetsTable} (${columnList})
       SELECT ${columnList} FROM ${stageTable}`,
    ),
    transactionSql.query(`TRUNCATE TABLE ${metadataTable}`),
    transactionSql.query(
      `INSERT INTO ${metadataTable} (key, value)
       VALUES ${metadataPlaceholders}`,
      metadataValues,
    ),
  ]);

  const countRows = (await sql.query(
    `SELECT COUNT(*)::int AS count FROM ${assetsTable}`,
  )) as Array<{ count: number }>;

  return Number(countRows[0]?.count ?? 0);
}

function buildAssetInsert(assets: MtaAsset[], columns: string[]) {
  const params: Array<string | null> = [];
  const rows = assets.map((asset) => {
    const placeholders = columns.map((column) => {
      params.push(normalizeValue(asset[column]));
      return `$${params.length}`;
    });

    return `(${placeholders.join(", ")})`;
  });

  return {
    params,
    query: `INSERT INTO ${quoteIdentifier(POSTGRES_STAGE_TABLE)}
      (${columns.map(quoteIdentifier).join(", ")})
      VALUES ${rows.join(", ")}`,
  };
}

function chunk<T>(values: T[], size: number) {
  const batches: T[][] = [];

  for (let index = 0; index < values.length; index += size) {
    batches.push(values.slice(index, index + size));
  }

  return batches;
}

async function readSqliteDataset(): Promise<MtaAssetDataset | null> {
  try {
    const [{ readFile }, { resolve }] = await Promise.all([
      import("node:fs/promises"),
      import("node:path"),
    ]);
    const dbFile = await readFile(resolve(SQLITE_DB_PATH));
    const SQL = await initSqlJs({
      locateFile: (file) => resolve("node_modules/sql.js/dist", file),
    });
    const db = new SQL.Database(dbFile);

    try {
      const metadata = mapMetadata(
        db.exec("SELECT key, value FROM sync_metadata ORDER BY key"),
      );
      const result = db.exec("SELECT * FROM assets ORDER BY equipment_code");
      const first = result[0];
      const assets = enrichAssetsWithAccessibility(
        first ? rowsToObjects(first.columns, first.values) : [],
      );

      return {
        assets,
        columns: getColumns(assets),
        metadata: normalizeMetadata(metadata, "local_snapshot", assets.length),
        stats: getAssetStats(assets),
      };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

async function readFallbackDataset(): Promise<
  Omit<MtaAssetDataset, "stats">
> {
  try {
    const assets = enrichAssetsWithAccessibility(await fetchLiveAssets());
    const expectedRowCount = await fetchExpectedRowCount();

    return {
      assets,
      columns: getColumns(assets),
      metadata: {
        countApiUrl: COUNT_API_URL,
        csvDownloadUrl: CSV_DOWNLOAD_URL,
        datasetId: DATASET_ID,
        datasetPageUrl: DATASET_PAGE_URL,
        jsonApiUrl: SOCRATA_API_URL,
        lastSyncedAt: null,
        localSnapshotWrittenAt: null,
        equipmentStatusSourceUrl: null,
        equipmentStatusCheckedAt: null,
        currentOutageCount: null,
        futureOutageCount: null,
        pageSourceMode: "live_api",
        sqlitePath: SQLITE_DB_PATH,
        upstreamSource: "live_api",
        validation: {
          expectedRowCount,
          loadedRowCount: assets.length,
          rowCountMatches:
            typeof expectedRowCount === "number"
              ? expectedRowCount === assets.length
              : null,
        },
      },
    };
  } catch {
    const assets = enrichAssetsWithAccessibility(await readLocalAssetSnapshot());

    return {
      assets,
      columns: getColumns(assets),
      metadata: {
        countApiUrl: COUNT_API_URL,
        csvDownloadUrl: CSV_DOWNLOAD_URL,
        datasetId: DATASET_ID,
        datasetPageUrl: DATASET_PAGE_URL,
        jsonApiUrl: SOCRATA_API_URL,
        lastSyncedAt: null,
        localSnapshotWrittenAt: null,
        equipmentStatusSourceUrl: null,
        equipmentStatusCheckedAt: null,
        currentOutageCount: null,
        futureOutageCount: null,
        pageSourceMode: "local_snapshot",
        sqlitePath: SQLITE_DB_PATH,
        upstreamSource: "local_snapshot",
        validation: {
          expectedRowCount: null,
          loadedRowCount: assets.length,
          rowCountMatches: null,
        },
      },
    };
  }
}

async function refreshEquipmentStatus(
  dataset: MtaAssetDataset,
): Promise<MtaAssetDataset> {
  try {
    const status = await fetchMtaEquipmentStatus();
    const assets = mergeMtaEquipmentStatus(
      dataset.assets,
      status,
    ) as MtaAsset[];

    return {
      ...dataset,
      assets,
      columns: getColumns(assets),
      metadata: {
        ...dataset.metadata,
        equipmentStatusSourceUrl: status.metadata.sourceUrl,
        equipmentStatusCheckedAt: status.metadata.generatedAt,
        currentOutageCount: status.metadata.currentOutageCount,
        futureOutageCount: status.metadata.futureOutageCount,
      },
      stats: getAssetStats(assets),
    };
  } catch (error) {
    console.warn(
      "Unable to refresh live MTA equipment status; using saved status",
      error,
    );
    return dataset;
  }
}

async function fetchLiveAssets(): Promise<MtaAsset[]> {
  const url = new URL(SOCRATA_API_URL);
  url.searchParams.set("$limit", "50000");
  url.searchParams.set("$order", "equipment_code");

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    next: { revalidate: 60 * 60 },
  });

  if (!response.ok) {
    throw new Error(`data.ny.gov returned ${response.status}`);
  }

  return response.json();
}

async function fetchExpectedRowCount(): Promise<number | null> {
  try {
    const response = await fetch(COUNT_API_URL, {
      headers: { Accept: "application/json" },
      next: { revalidate: 60 * 60 },
    });

    if (!response.ok) return null;

    const payload = (await response.json()) as Array<{ count?: string }>;
    const count = payload[0]?.count;

    return typeof count === "string" ? Number(count) : null;
  } catch {
    return null;
  }
}

async function readLocalAssetSnapshot(): Promise<MtaAsset[]> {
  const [{ readFile }, { resolve }] = await Promise.all([
    import("node:fs/promises"),
    import("node:path"),
  ]);
  const file = await readFile(
    resolve("data/mta-subway-elevator-escalator-assets.json"),
    "utf8",
  );

  return JSON.parse(file) as MtaAsset[];
}

function rowsToObjects(columns: string[], values: unknown[][]): MtaAsset[] {
  return values.map((row) =>
    Object.fromEntries(
      columns.map((column, index) => [
        column,
        typeof row[index] === "string" ? row[index] : undefined,
      ]),
    ),
  ) as MtaAsset[];
}

function rowToAsset(row: Record<string, string | null>): MtaAsset {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, value ?? undefined]),
  ) as MtaAsset;
}

function enrichAssetsWithAccessibility(assets: MtaAsset[]): MtaAsset[] {
  return assets.filter(isPublicAsset).map((asset) => {
    const assetWithFallbacks = enrichAssetWithFallbackContext(
      normalizeAssetAccessibility(asset),
    );
    const matches = findAccessibleStationMatches(assetWithFallbacks);
    const station = pickAccessibleStation(assetWithFallbacks, matches);

    if (!station) {
      return enrichAssetWithAdaFallback(assetWithFallbacks);
    }

    const profileStations = getStationProfileMatches(
      assetWithFallbacks,
      station,
      matches,
    );

    return {
      ...assetWithFallbacks,
      borough: assetWithFallbacks.borough || station.borough,
      station_accessibility_raw: station.accessibilityRaw,
      station_accessibility_status: station.accessibilityStatus,
      station_line: uniqueValues(profileStations.map((item) => item.line)).join(","),
      station_neighborhood: station.neighborhood,
      station_planned_ada: station.plannedAda ? "✅" : "",
      station_planned_ada_note: station.plannedAdaNote,
      station_services: sortStationServices(
        uniqueValues(profileStations.flatMap((item) => item.services)),
      ).join(","),
    };
  });
}

function normalizeAssetAccessibility(asset: MtaAsset): MtaAsset {
  if (asset.elevator_or_escalator === "Escalator") {
    return {
      ...asset,
      ada_compliant: "NO",
    };
  }

  return asset;
}

function enrichAssetWithAdaFallback(asset: MtaAsset): MtaAsset {
  if (asset.ada_compliant !== "YES" || asset.revenue_machine !== "YES") {
    return asset;
  }

  return {
    ...asset,
    station_accessibility_raw: "♿",
    station_accessibility_status: "Accessible",
    station_neighborhood:
      asset.station_neighborhood || getKnownAssetNeighborhood(asset),
  };
}

function getKnownAssetNeighborhood(asset: MtaAsset) {
  const stationName = asset.station_name?.toUpperCase() ?? "";
  const stationKey = normalizeStationKey(asset.station_description);

  if (stationKey === "lexington av 53 st") return "Midtown";
  if (stationKey === "south ferry") return "Battery Park";
  if (stationKey === "new utrecht av") return "Borough Park";
  if (stationKey === "8th av" || stationKey === "8th ave") return "Sunset Park";
  if (stationKey === "metropolitan av") return "Williamsburg";
  if (stationName.includes("NEWDORP")) return "New Dorp";

  return asset.station_neighborhood;
}

function isPublicAsset(asset: MtaAsset) {
  return (
    asset.revenue_machine !== "NO" &&
    !EXCLUDED_ASSET_CODES.has(asset.equipment_code?.toUpperCase() ?? "")
  );
}

function enrichAssetWithFallbackContext(asset: MtaAsset): MtaAsset {
  if (asset.station_description || asset.station_name) {
    return asset;
  }

  const knownStation = getKnownMissingStation(asset);

  if (knownStation) {
    return {
      ...asset,
      borough: asset.borough || knownStation.borough,
      station_description: knownStation.station,
      station_line: knownStation.line,
      station_services: knownStation.services.join(","),
      subway_line: asset.subway_line || knownStation.line,
    };
  }

  return asset;
}

function getKnownMissingStation(asset: MtaAsset) {
  const equipmentCode = asset.equipment_code?.toUpperCase();

  if (equipmentCode === "EL787" || equipmentCode === "EL788") {
    return accessibilityStations.stations.find(
      (station) => station.stationKey === "new dorp",
    );
  }

  return null;
}

function findAccessibleStationMatches(asset: MtaAsset) {
  const stationKeys = getAssetStationKeys(asset);

  if (stationKeys.length === 0) {
    return [];
  }

  return accessibilityStations.stations.filter(
    (station) => stationKeys.includes(station.stationKey),
  );
}

function pickAccessibleStation(
  asset: MtaAsset,
  matches: AccessibleStation[],
): AccessibleStation | null {
  if (matches.length === 0) {
    return null;
  }

  if (matches.length === 1) {
    return matches[0] ?? null;
  }

  const assetRoutes = new Set(getAssetRoutes(asset));
  const routeMatch = matches.find((station) =>
    station.services.some((service) => assetRoutes.has(service)),
  );

  const assetLine = asset.subway_line?.toLowerCase() ?? "";
  const lineMatch = matches.find((station) =>
    assetLine.includes(station.line.toLowerCase().replaceAll(" ", "")),
  );

  if (routeMatch && lineMatch) {
    return routeMatch === lineMatch ? routeMatch : lineMatch;
  }

  if (routeMatch) {
    return routeMatch;
  }

  return lineMatch ?? matches[0] ?? null;
}

function getStationProfileMatches(
  asset: MtaAsset,
  station: AccessibleStation,
  matches: AccessibleStation[],
) {
  const stationName = asset.station_name?.toUpperCase() ?? "";

  if (stationName.includes("42ST-BRYANTPK")) {
    const bryantParkMatches = accessibilityStations.stations.filter((match) =>
      match.stationKey === "42 st bryant park 5 av" ||
      match.stationKey === "42 st bryant park fifth av",
    );

    return bryantParkMatches.length > 0 ? bryantParkMatches : [station];
  }

  if (
    stationName.includes("FULTONST") &&
    asset.station_complex_mrn === "628"
  ) {
    const manhattanFultonMatches = matches.filter(
      (match) =>
        match.borough === "Manhattan" &&
        !match.services.includes("G") &&
        match.line !== "Crosstown Line",
    );

    return manhattanFultonMatches.length > 0
      ? manhattanFultonMatches
      : [station];
  }

  if (!usesComplexStationProfile(asset)) {
    return [station];
  }

  const complexMatches = matches.filter(
    (match) => match.stationKey === station.stationKey,
  );

  return complexMatches.length > 0 ? complexMatches : [station];
}

function usesComplexStationProfile(asset: MtaAsset) {
  const stationName = asset.station_name?.toUpperCase() ?? "";

  if (
    stationName.includes("BWAY-LAFAYETTEST") ||
    stationName.includes("BLEECKERST") ||
    stationName.includes("WORLDTRADECENTER")
  ) {
    return false;
  }

  return Boolean(asset.station_complex_description) ||
    stationName.includes("34ST-PENNSTATION");
}

function uniqueValues(values: string[]) {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const value of values) {
    const cleanValue = value.trim();

    if (!cleanValue || seen.has(cleanValue)) {
      continue;
    }

    seen.add(cleanValue);
    unique.push(cleanValue);
  }

  return unique;
}

const STATION_SERVICE_ORDER = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "6X",
  "7",
  "7X",
  "S",
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "FX",
  "G",
  "J",
  "L",
  "M",
  "N",
  "Q",
  "SF",
  "R",
  "W",
  "SR",
  "SIR",
  "SIRX",
  "Z",
];
const STATION_SERVICE_SORT_INDEX = new Map(
  STATION_SERVICE_ORDER.map((service, index) => [service, index]),
);

function sortStationServices(services: string[]) {
  return [...services].sort((a, b) => {
    const routeA = STATION_SERVICE_SORT_INDEX.get(a);
    const routeB = STATION_SERVICE_SORT_INDEX.get(b);

    if (typeof routeA === "number" || typeof routeB === "number") {
      if (typeof routeA !== "number") return 1;
      if (typeof routeB !== "number") return -1;
      return routeA - routeB;
    }

    return a.localeCompare(b, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
}

function getAssetStationKeys(asset: MtaAsset) {
  const keys = new Set<string>();
  const stationDescriptionKey = normalizeStationKey(
    asset.station_description || asset.station_name,
  );
  const stationNameKey = normalizeStationKey(asset.station_name);
  const stationAlias = getAssetStationAlias(asset);

  if (stationDescriptionKey) keys.add(stationDescriptionKey);
  if (stationNameKey) keys.add(stationNameKey);
  if (stationAlias) keys.add(stationAlias);

  for (const key of Array.from(keys)) {
    const alias = STATION_KEY_ALIASES[key];

    if (alias) {
      keys.add(alias);
    }
  }

  return Array.from(keys);
}

const STATION_KEY_ALIASES: Record<string, string> = {
  "42st port authority bus terminal": "42 st port authority bus terminal",
  "42 st bryant pk": "42 st bryant park 5 av",
  "14 st 6 av": "14 st",
  "14 st sixth av": "14 st",
  "74 st broadway": "jackson heights roosevelt av 74 st",
  "atlantic av barclays ctr": "atlantic av barclays center",
  "av h": "avenue h",
  "bleecker st": "broadway lafayette st bleecker st",
  "borough hall": "borough hall court st",
  "brooklyn bridge city hall": "brooklyn bridge city hall chambers st",
  "court st": "borough hall court st",
  "e 149 st": "east 149 st",
  "e 180 st": "east 180 st",
  "jay st metro tech": "jay st metrotech",
  "lexington av 51 st": "51 st",
  "sheepshead bay": "sheepshead bay rd",
  "smith 9 sts": "smith ninth sts",
  "w 4 st wash sq": "west 4 st washington sq",
  "whitehall st south ferry": "south ferry whitehall st",
  "world trade center": "chambers st world trade center park place cortlandt st",
};

function getAssetStationAlias(asset: MtaAsset) {
  const stationName = asset.station_name?.toUpperCase() ?? "";
  const subwayLine = asset.subway_line?.toUpperCase() ?? "";

  if (stationName.includes("14ST-8AV") || stationName.includes("8AV-CNR-L")) {
    return "14 st eighth av";
  }

  if (stationName.includes("14ST-6AV")) {
    return "14 st 6 av";
  }

  if (stationName.includes("14ST-7AV") || stationName.includes("6AV-CNR-L")) {
    return "14 st sixth av";
  }

  if (stationName.includes("CORTLANDTST-7AV")) {
    return "wtc cortlandt";
  }

  if (stationName.includes("CORTLANDTST-BWY")) {
    return "chambers st world trade center park place cortlandt st";
  }

  if (
    stationName.includes("51ST-LEX") ||
    (asset.station_description === "51 St - Station" &&
      subwayLine.includes("LEXINGTON"))
  ) {
    return "lexington av 51 st";
  }

  if (
    stationName.includes("BWAY-LAFAYETTEST") ||
    stationName.includes("BLEECKERST")
  ) {
    return "broadway lafayette st bleecker st";
  }

  if (
    stationName.includes("COURTSQ-23ST") ||
    asset.station_description === "Court Sq-23 St - Station"
  ) {
    return "court sq 23 st";
  }

  if (
    stationName.includes("COURTSQ") ||
    asset.station_description === "Court Sq - Station"
  ) {
    return "court sq";
  }

  if (
    stationName.includes("COURTST") ||
    asset.station_description === "Court St - Station"
  ) {
    return "borough hall court st";
  }

  if (
    stationName.includes("JACKSONHTS-ROOSEVELTAV") ||
    stationName.includes("74ST-BROADWAY")
  ) {
    return "jackson heights roosevelt av 74 st";
  }

  if (
    stationName.includes("SOUTHFERRY") ||
    stationName.includes("WHITEHALLST-SOUTHFERRY")
  ) {
    return "south ferry whitehall st";
  }

  return null;
}

function normalizeStationKey(value?: string) {
  return (value ?? "")
    .trim()
    .replace(/\s+-\s+Station$/i, "")
    .toLowerCase()
    .replace(/\b42st\b/g, "42 st")
    .replaceAll("&", "and")
    .replaceAll("/", " ")
    .replaceAll("-", " ")
    .replace(/\bb'?way\b/g, "broadway")
    .replace(/\bavenue\b/g, "av")
    .replace(/\bstreet\b/g, "st")
    .replace(/\bctr\b/g, "center")
    .replace(/\bhts\b/g, "heights")
    .replace(/\bpk\b/g, "park")
    .replace(/\bsq\b/g, "sq")
    .replace(/\btpke\b/g, "turnpike")
    .replace(/\bmetro tech\b/g, "metrotech")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getPostgresClient() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured.");
  }

  postgresClient ??= neon(databaseUrl);

  return postgresClient;
}

function normalizeValue(value: unknown) {
  if (value === null || typeof value === "undefined") return null;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function quoteIdentifier(identifier: string) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function mapMetadata(result: Array<{ columns: string[]; values: unknown[][] }>) {
  const metadata: RawMetadata = {};
  const rows = result[0]?.values ?? [];

  for (const row of rows) {
    const key = typeof row[0] === "string" ? row[0] : null;
    const value = typeof row[1] === "string" ? row[1] : null;

    if (key) {
      metadata[key] = value;
    }
  }

  return metadata;
}

function normalizeMetadata(
  metadata: RawMetadata,
  pageSourceMode: DataSourceMode,
  loadedRowCount: number,
): DataMetadata {
  const expectedRowCount = parseNullableNumber(metadata.row_count_expected);
  const validatedLoadedRowCount =
    parseNullableNumber(metadata.row_count_loaded) ?? loadedRowCount;
  const rowCountMatches = getActualRowCountMatch(
    expectedRowCount,
    validatedLoadedRowCount,
  );

  return {
    countApiUrl: metadata.count_api_url ?? COUNT_API_URL,
    csvDownloadUrl: metadata.csv_download_url ?? CSV_DOWNLOAD_URL,
    datasetId: metadata.dataset_id ?? DATASET_ID,
    datasetPageUrl: metadata.dataset_page_url ?? DATASET_PAGE_URL,
    jsonApiUrl: metadata.json_api_url ?? SOCRATA_API_URL,
    lastSyncedAt: metadata.synced_at ?? null,
    localSnapshotWrittenAt: metadata.local_snapshot_written_at ?? null,
    equipmentStatusSourceUrl: metadata.equipment_status_source_url ?? null,
    equipmentStatusCheckedAt: metadata.equipment_status_checked_at ?? null,
    currentOutageCount: parseNullableNumber(metadata.current_outage_count),
    futureOutageCount: parseNullableNumber(metadata.future_outage_count),
    pageSourceMode,
    sqlitePath: SQLITE_DB_PATH,
    upstreamSource:
      metadata.upstream_source === "live_api" ||
      metadata.upstream_source === "local_snapshot"
        ? metadata.upstream_source
        : "unknown",
    validation: {
      expectedRowCount,
      loadedRowCount: validatedLoadedRowCount,
      rowCountMatches,
    },
  };
}

function parseNullableNumber(value: string | null | undefined) {
  if (!value || value === "null") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getColumns(assets: MtaAsset[]) {
  const columns = new Set<string>();

  for (const asset of assets) {
    Object.keys(asset).forEach((column) => columns.add(column));
  }

  return Array.from(columns).filter(isVisibleColumn).sort((a, b) => {
    const priorityA = PRIORITY_COLUMNS.indexOf(a);
    const priorityB = PRIORITY_COLUMNS.indexOf(b);

    if (priorityA !== -1 || priorityB !== -1) {
      if (priorityA === -1) return 1;
      if (priorityB === -1) return -1;
      return priorityA - priorityB;
    }

    return a.localeCompare(b);
  });
}

function isVisibleColumn(column: string) {
  return (
    column !== "station_services" &&
    column !== "station_planned_ada" &&
    column !== "station_planned_ada_note" &&
    column !== "current_outage_details" &&
    column !== "future_outage_details"
  );
}

export function getAssetStats(assets: MtaAsset[]): AssetStats {
  const stations = new Set(
    assets.map((asset) => asset.station_description).filter(Boolean),
  );
  const boroughs = Array.from(
    new Set(assets.map((asset) => asset.borough).filter(Boolean) as string[]),
  ).sort();

  return {
    total: assets.length,
    elevators: assets.filter((asset) => asset.elevator_or_escalator === "Elevator")
      .length,
    escalators: assets.filter((asset) => asset.elevator_or_escalator === "Escalator")
      .length,
    stations: stations.size,
    boroughs,
  };
}

export function filterAssets(
  assets: MtaAsset[],
  filters: { query?: string; borough?: string; type?: string },
) {
  const query = filters.query?.trim() ?? "";

  return assets.filter((asset) => {
    const matchesQuery = matchesNormalizedSearch(Object.values(asset), query);

    const matchesBorough =
      !filters.borough || filters.borough === "All"
        ? true
        : asset.borough === filters.borough;

    const matchesType =
      !filters.type || filters.type === "All"
        ? true
        : asset.elevator_or_escalator === filters.type;

    return matchesQuery && matchesBorough && matchesType;
  });
}

export function formatDatasetDate(value?: string) {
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

export function formatTimestamp(value: string | null) {
  if (!value) return "Unavailable";

  const date = new Date(value);

  if (Number.isNaN(date.valueOf())) {
    return value;
  }

  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}
