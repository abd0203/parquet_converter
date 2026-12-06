"use client";

import { useEffect, useRef, useState } from "react";
import type {
  AsyncDuckDB,
  AsyncDuckDBConnection,
} from "@duckdb/duckdb-wasm";

const ROW_LIMITS = [5, 10, 25, 100] as const;
const MAX_QUERY_ROWS = 100;
const SCHEMA_PAGE_SIZE = 10;
const MAX_FILE_SIZE_MB = 100;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const MAX_DUCKDB_MEMORY_MB = 512;
const QUERY_TIMEOUT_SECONDS = 30;
const QUERY_TIMEOUT_MS = QUERY_TIMEOUT_SECONDS * 1000;
const DUCKDB_ASSET_BASE_URL = `https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@${process.env.NEXT_PUBLIC_DUCKDB_WASM_VERSION}/dist`;
type RowLimit = (typeof ROW_LIMITS)[number];
type ExportFormat = "csv" | "json";

class DuckDBQueryTimeoutError extends Error {
  constructor(operation: string) {
    super(`${operation} exceeded ${QUERY_TIMEOUT_SECONDS} seconds.`);
    this.name = "DuckDBQueryTimeoutError";
  }
}

type ColumnSchema = {
  name: string;
  type: string;
  nullable: boolean;
};

function withQueryTimeout<T>(operation: Promise<T>, label: string): Promise<T> {
  let timeoutId: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(
      () => reject(new DuckDBQueryTimeoutError(label)),
      QUERY_TIMEOUT_MS
    );
  });

  return Promise.race([operation, timeout]).finally(() => {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
  });
}

type DatabaseSession = {
  db: AsyncDuckDB;
  connection: AsyncDuckDBConnection;
  worker: Worker;
  workerScriptObjectUrl: string;
};

function validateReadOnlyQuery(sql: string): string | null {
  if (sql.length > 10_000) {
    return "Queries must be 10,000 characters or fewer.";
  }

  const tokens: string[] = [];
  let index = 0;

  while (index < sql.length) {
    const character = sql[index];

    if (/\s/.test(character)) {
      index += 1;
      continue;
    }

    if (sql.startsWith("--", index)) {
      index += 2;
      while (index < sql.length && sql[index] !== "\n") index += 1;
      continue;
    }

    if (sql.startsWith("/*", index)) {
      index += 2;
      let depth = 1;
      while (index < sql.length && depth > 0) {
        if (sql.startsWith("/*", index)) {
          depth += 1;
          index += 2;
        } else if (sql.startsWith("*/", index)) {
          depth -= 1;
          index += 2;
        } else {
          index += 1;
        }
      }
      if (depth > 0) return "The SQL comment is not closed.";
      continue;
    }

    if (character === ";") {
      return "Run one SELECT query at a time; omit semicolons.";
    }

    if (character === "'") {
      index += 1;
      while (index < sql.length) {
        if (sql[index] === "'" && sql[index + 1] === "'") {
          index += 2;
        } else if (sql[index] === "'") {
          index += 1;
          break;
        } else {
          index += 1;
        }
      }
      continue;
    }

    if (character === '"') {
      index += 1;
      let identifier = "";
      while (index < sql.length) {
        if (sql[index] === '"' && sql[index + 1] === '"') {
          identifier += '"';
          index += 2;
        } else if (sql[index] === '"') {
          index += 1;
          break;
        } else {
          identifier += sql[index];
          index += 1;
        }
      }
      tokens.push(identifier.toLowerCase());
      continue;
    }

    if (/[A-Za-z_]/.test(character)) {
      const start = index;
      index += 1;
      while (index < sql.length && /[A-Za-z0-9_$]/.test(sql[index])) {
        index += 1;
      }
      tokens.push(sql.slice(start, index).toLowerCase());
      continue;
    }

    index += 1;
  }

  if (tokens[0] !== "select") {
    return "Only SELECT queries are allowed.";
  }

  const blockedTokens = new Set([
    "attach",
    "call",
    "copy",
    "create",
    "delete",
    "detach",
    "drop",
    "execute",
    "export",
    "import",
    "install",
    "load",
    "pragma",
    "prepare",
    "read_csv",
    "read_csv_auto",
    "read_json",
    "read_json_auto",
    "read_parquet",
    "read_text",
    "read_blob",
    "readfile",
    "writefile",
    "reset",
    "secret",
    "secrets",
    "set",
    "truncate",
    "update",
    "use",
    "vacuum",
    "glob",
    "nextval",
    "setseed",
    "sqlite_scan",
    "postgres_scan",
    "mysql_scan",
    "parquet_scan",
    "http_get",
    "http_post",
    "http_put",
    "http_delete",
    "http_head",
    "http_patch",
  ]);

  if (
    tokens.some(
      (token) => blockedTokens.has(token) || token.startsWith("read_")
    )
  ) {
    return "This query uses a blocked operation or file/network-reading function.";
  }

  return null;
}

function rowsFromResult(
  result: Awaited<ReturnType<AsyncDuckDBConnection["query"]>>
) {
  return result
    .toArray()
    .slice(0, MAX_QUERY_ROWS)
    .map((row) => row.toJSON() as Record<string, unknown>);
}

async function closeDatabaseResources(
  connection?: AsyncDuckDBConnection,
  db?: AsyncDuckDB,
  worker?: Worker,
  workerScriptObjectUrl?: string
) {
  const errors: string[] = [];

  try {
    await connection?.close();
  } catch (error) {
    errors.push(
      error instanceof Error ? error.message : "Failed to close the connection."
    );
  }

  try {
    await db?.terminate();
  } catch (error) {
    errors.push(
      error instanceof Error ? error.message : "Failed to terminate DuckDB."
    );
  }

  terminateDuckDBWorker(worker, workerScriptObjectUrl);

  if (errors.length > 0) {
    throw new Error(errors.join(" "));
  }
}

function terminateDuckDBWorker(
  worker?: Worker,
  workerScriptObjectUrl?: string
) {
  worker?.terminate();
  if (workerScriptObjectUrl) URL.revokeObjectURL(workerScriptObjectUrl);
}

function quoteSqlIdentifier(identifier: string) {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function buildCsvExportQuery(columns: ColumnSchema[]) {
  if (columns.length === 0) return "SELECT * FROM parquet_data";

  const selections = columns.map((column) => {
    const columnReference = quoteSqlIdentifier(column.name);
    const safeHeader = /^[\s\uFEFF]*[=+\-@]/.test(column.name)
      ? `'${column.name}`
      : column.name;
    const alias = quoteSqlIdentifier(safeHeader);

    if (!/Utf8/i.test(column.type)) {
      return `${columnReference} AS ${alias}`;
    }

    return `CASE WHEN regexp_matches(${columnReference}, '^[[:space:]]*[=+@-]') OR regexp_matches(${columnReference}, '^' || chr(65279) || '[[:space:]]*[=+@-]') THEN '''' || ${columnReference} ELSE ${columnReference} END AS ${alias}`;
  });

  return `SELECT ${selections.join(", ")} FROM parquet_data`;
}

export default function ParquetViewer() {
  const [loading, setLoading] = useState(false);
  const [runningQuery, setRunningQuery] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [sessionAvailable, setSessionAvailable] = useState(false);
  const [rowLimit, setRowLimit] = useState<RowLimit>(5);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("csv");
  const [columns, setColumns] = useState<string[]>([]);
  const [schema, setSchema] = useState<ColumnSchema[]>([]);
  const [schemaSearch, setSchemaSearch] = useState("");
  const [schemaPage, setSchemaPage] = useState(0);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [totalRecordCount, setTotalRecordCount] = useState<bigint | null>(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [sql, setSql] = useState("SELECT * FROM parquet_data");
  const [queryColumns, setQueryColumns] = useState<string[]>([]);
  const [queryRows, setQueryRows] = useState<Record<string, unknown>[]>([]);
  const [queryError, setQueryError] = useState("");
  const databaseRef = useRef<DatabaseSession | null>(null);

  useEffect(() => {
    return () => {
      const session = databaseRef.current;
      databaseRef.current = null;
      if (session) {
        void closeDatabaseResources(
          session.connection,
          session.db,
          session.worker,
          session.workerScriptObjectUrl
        ).catch((closeError: unknown) => {
          console.error("Failed to clean up DuckDB.", closeError);
        });
      }
    };
  }, []);

  async function handleFile(file?: File) {
    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".parquet")) {
      setError("Please select a Parquet file.");
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      setError(`File is too large. Maximum size is ${MAX_FILE_SIZE_MB} MB.`);
      return;
    }

    setLoading(true);
    setSessionAvailable(false);
    setError("");
    setExportError("");
    setQueryError("");
    setRows([]);
    setColumns([]);
    setSchema([]);
    setSchemaSearch("");
    setSchemaPage(0);
    setTotalRecordCount(null);
    setQueryRows([]);
    setQueryColumns([]);
    setFileName("");

    let db: AsyncDuckDB | undefined;
    let connection: AsyncDuckDBConnection | undefined;
    let worker: Worker | undefined;
    let workerScriptObjectUrl: string | undefined;
    let keepSession = false;

    try {
      const existingSession = databaseRef.current;
      databaseRef.current = null;
      if (existingSession) {
        await closeDatabaseResources(
          existingSession.connection,
          existingSession.db,
          existingSession.worker,
          existingSession.workerScriptObjectUrl
        );
      }

      const duckdb = await import("@duckdb/duckdb-wasm");
      const workerAssetUrl = `${DUCKDB_ASSET_BASE_URL}/duckdb-browser-eh.worker.js`;
      const wasmUrl = `${DUCKDB_ASSET_BASE_URL}/duckdb-eh.wasm`;
      const workerResponse = await fetch(workerAssetUrl);
      if (!workerResponse.ok) {
        throw new Error(
          `Unable to load the DuckDB worker (${workerResponse.status}).`
        );
      }

      const workerSource = await workerResponse.text();
      workerScriptObjectUrl = URL.createObjectURL(
        new Blob([workerSource], { type: "text/javascript" })
      );
      worker = new Worker(workerScriptObjectUrl);
      const logger = new duckdb.ConsoleLogger();
      db = new duckdb.AsyncDuckDB(logger, worker);

      await db.instantiate(wasmUrl);
      connection = await db.connect();
      await connection.query(
        `SET memory_limit = '${MAX_DUCKDB_MEMORY_MB}MB'`
      );

      const buffer = new Uint8Array(await file.arrayBuffer());
      await db.registerFileBuffer("uploaded.parquet", buffer);
      await connection.query(
        "CREATE VIEW parquet_data AS SELECT * FROM read_parquet('uploaded.parquet')"
      );

      const result = await withQueryTimeout(
        connection.query(
          `SELECT * FROM parquet_data LIMIT ${MAX_QUERY_ROWS}`
        ),
        "Loading the Parquet preview"
      );
      const countResult = await withQueryTimeout(
        connection.query("SELECT COUNT(*) AS total FROM parquet_data"),
        "Counting Parquet records"
      );
      const countValue = countResult.toArray()[0]?.toJSON().total;
      if (typeof countValue !== "bigint" && typeof countValue !== "number") {
        throw new Error("Unable to determine the total record count.");
      }

      setFileName(file.name);
      setTotalRecordCount(BigInt(countValue));
      setColumns(result.schema.fields.map((field) => field.name));
      setSchema(
        result.schema.fields.map((field) => ({
          name: field.name,
          type: field.type.toString(),
          nullable: field.nullable,
        }))
      );
      setRows(rowsFromResult(result));
      databaseRef.current = { db, connection, worker, workerScriptObjectUrl };
      setSessionAvailable(true);
      keepSession = true;
    } catch (err) {
      console.error(err);
      if (err instanceof DuckDBQueryTimeoutError) {
        terminateDuckDBWorker(worker, workerScriptObjectUrl);
        worker = undefined;
        workerScriptObjectUrl = undefined;
        db = undefined;
        connection = undefined;
      }
      setError(
        err instanceof DuckDBQueryTimeoutError
          ? `${err.message} The DuckDB worker was stopped. Try a smaller file.`
          : err instanceof Error
            ? err.message
            : "Unable to read this file."
      );
    } finally {
      if (!keepSession) {
        try {
          await closeDatabaseResources(
            connection,
            db,
            worker,
            workerScriptObjectUrl
          );
        } catch (closeError) {
          console.error("Failed to clean up DuckDB.", closeError);
          setError((current) =>
            current ||
            (closeError instanceof Error
              ? closeError.message
              : "Failed to clean up DuckDB.")
          );
        }
      }
      setLoading(false);
    }
  }

  async function runQuery() {
    const session = databaseRef.current;
    if (!session) return;

    setRunningQuery(true);
    setQueryError("");
    setQueryRows([]);
    setQueryColumns([]);

    try {
      const result = await withQueryTimeout(
        (async () => {
          const validationError = validateReadOnlyQuery(sql);
          if (validationError) throw new Error(validationError);

          const tableNames = await session.connection.getTableNames(sql);
          if (
            tableNames.some((name) => name.toLowerCase() !== "parquet_data")
          ) {
            throw new Error(
              "Queries may only read from the uploaded Parquet file."
            );
          }

          return session.connection.query(
            `SELECT * FROM (\n${sql}\n) AS playground_result LIMIT ${MAX_QUERY_ROWS}`
          );
        })(),
        "SQL query"
      );
      setQueryColumns(result.schema.fields.map((field) => field.name));
      setQueryRows(rowsFromResult(result));
    } catch (err) {
      console.error(err);
      if (err instanceof DuckDBQueryTimeoutError) {
        databaseRef.current = null;
        terminateDuckDBWorker(
          session.worker,
          session.workerScriptObjectUrl
        );
        setSessionAvailable(false);
      }
      setQueryError(
        err instanceof DuckDBQueryTimeoutError
          ? `${err.message} The DuckDB worker was stopped. Reselect the file to continue.`
          : err instanceof Error
            ? err.message
            : "Unable to run this query."
      );
    } finally {
      setRunningQuery(false);
    }
  }

  async function downloadConvertedFile() {
    const session = databaseRef.current;
    if (!session) return;

    setExporting(true);
    setExportError("");
    const outputPath = `export-${crypto.randomUUID()}.${exportFormat}`;
    let sessionTerminated = false;

    try {
      const copyQuery =
        exportFormat === "csv"
          ? `COPY (${buildCsvExportQuery(schema)}) TO '${outputPath}' (HEADER, DELIMITER ',')`
          : `COPY (SELECT * FROM parquet_data) TO '${outputPath}' (FORMAT JSON, ARRAY TRUE)`;
      const contents = await withQueryTimeout(
        (async () => {
          await session.connection.query(copyQuery);
          return session.db.copyFileToBuffer(outputPath);
        })(),
        "File export"
      );
      const text = new TextDecoder().decode(contents);
      const mimeType =
        exportFormat === "csv"
          ? "text/csv;charset=utf-8"
          : "application/json;charset=utf-8";
      const blob = new Blob([text], { type: mimeType });
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeBaseName =
        fileName
          .replace(/\.parquet$/i, "")
          .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
          .trim() || "parquet-data";

      link.href = objectUrl;
      link.download = `${safeBaseName}.${exportFormat}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      console.error(err);
      if (err instanceof DuckDBQueryTimeoutError) {
        databaseRef.current = null;
        terminateDuckDBWorker(
          session.worker,
          session.workerScriptObjectUrl
        );
        setSessionAvailable(false);
        sessionTerminated = true;
      }
      setExportError(
        err instanceof DuckDBQueryTimeoutError
          ? `${err.message} The DuckDB worker was stopped. Reselect the file to continue.`
          : err instanceof Error
            ? err.message
            : "Unable to export this file."
      );
    } finally {
      if (!sessionTerminated) {
        try {
          await session.db.dropFile(outputPath);
        } catch (cleanupError) {
          console.error(
            "Failed to clean up the exported DuckDB file.",
            cleanupError
          );
          setExportError((current) =>
            current ||
            (cleanupError instanceof Error
              ? cleanupError.message
              : "Failed to clean up the exported file.")
          );
        }
      }
      setExporting(false);
    }
  }

  const normalizedSchemaSearch = schemaSearch.trim().toLowerCase();
  const filteredSchema = schema.filter(
    (column) =>
      column.name.toLowerCase().includes(normalizedSchemaSearch) ||
      column.type.toLowerCase().includes(normalizedSchemaSearch)
  );
  const schemaPageCount = Math.ceil(filteredSchema.length / SCHEMA_PAGE_SIZE);
  const schemaStart = schemaPage * SCHEMA_PAGE_SIZE;
  const visibleSchema = filteredSchema.slice(
    schemaStart,
    schemaStart + SCHEMA_PAGE_SIZE
  );

  return (
    <section className="mt-8 w-full">
      <label className="flex min-h-64 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-600 bg-slate-900 p-8 text-center hover:border-blue-400">
        <input
          type="file"
          accept=".parquet"
          className="hidden"
          disabled={loading || runningQuery || exporting}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void handleFile(file);
          }}
        />

        <span className="text-4xl">📂</span>
        <h2 className="mt-4 text-xl font-semibold">
          {loading ? "Reading your file..." : "Select a Parquet file"}
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Choose a .parquet file from your device (maximum {MAX_FILE_SIZE_MB} MB)
        </p>
      </label>

      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-red-500/10 p-4 text-red-400">
          {error}
        </p>
      )}

      {fileName && (
        <>
          <div className="mt-6">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold">{fileName}</h3>
                <p className="mt-1 text-sm text-slate-400">
                  Showing up to {rowLimit} rows out of{" "}
                  {totalRecordCount?.toLocaleString() ?? "..."} ·{" "}
                  {columns.length} columns
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-300">
                Rows
                <select
                  value={rowLimit}
                  onChange={(event) => {
                    const selectedLimit = ROW_LIMITS.find(
                      (limit) => limit === Number(event.target.value)
                    );
                    if (selectedLimit !== undefined) {
                      setRowLimit(selectedLimit);
                    }
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                >
                  {ROW_LIMITS.map((limit) => (
                    <option key={limit} value={limit}>
                      {limit}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="overflow-auto rounded-xl border border-slate-700">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-800">
                  <tr>
                    {columns.map((column) => (
                      <th key={column} className="whitespace-nowrap px-4 py-3">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, rowLimit).map((row, index) => (
                    <tr key={index} className="border-t border-slate-800">
                      {columns.map((column) => (
                        <td key={column} className="whitespace-nowrap px-4 py-3">
                          {String(row[column] ?? "NULL")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <section className="mt-8 flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-lg font-semibold">Download converted file</h3>
              <p className="mt-1 text-sm text-slate-400">
                Export all rows from the uploaded Parquet file.
                CSV formula-like text is prefixed with an apostrophe.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <label className="sr-only" htmlFor="export-format">
                Export format
              </label>
              <select
                id="export-format"
                value={exportFormat}
                onChange={(event) =>
                  setExportFormat(
                    event.target.value === "json" ? "json" : "csv"
                  )
                }
                disabled={exporting}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              >
                <option value="csv">CSV</option>
                <option value="json">JSON</option>
              </select>
              <button
                type="button"
                onClick={downloadConvertedFile}
                disabled={
                  !sessionAvailable || loading || runningQuery || exporting
                }
                className="rounded-lg bg-blue-500 px-4 py-2 font-semibold text-white hover:bg-blue-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exporting ? "Preparing download..." : "Download"}
              </button>
            </div>
            {exportError && (
              <p role="alert" className="w-full text-sm text-red-400">
                {exportError}
              </p>
            )}
          </section>

          <section className="mt-8 rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h3 className="text-xl font-semibold">Column schema</h3>
                <p className="mt-1 text-sm text-slate-400">
                  {schema.length} columns · Search all columns by name or type
                </p>
              </div>
              <label className="w-full sm:max-w-xs">
                <span className="sr-only">Search columns</span>
                <input
                  type="search"
                  value={schemaSearch}
                  onChange={(event) => {
                    setSchemaSearch(event.target.value);
                    setSchemaPage(0);
                  }}
                  placeholder="Search columns..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2 text-sm text-white outline-none placeholder:text-slate-500 focus:border-blue-400"
                />
              </label>
            </div>

            <div className="mt-4 max-h-96 overflow-auto rounded-xl border border-slate-700">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-800">
                  <tr>
                    <th className="px-4 py-3">Column</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Nullable</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSchema.map((column) => (
                    <tr key={column.name} className="border-t border-slate-800">
                      <td className="whitespace-nowrap px-4 py-3 font-medium">
                        {column.name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                        {column.type}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                        {column.nullable ? "Yes" : "No"}
                      </td>
                    </tr>
                  ))}
                  {filteredSchema.length === 0 && (
                    <tr>
                      <td
                        colSpan={3}
                        className="px-4 py-6 text-center text-slate-400"
                      >
                        No columns match: {schemaSearch}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex items-center justify-between gap-3">
              <p className="text-sm text-slate-400">
                {filteredSchema.length === 0
                  ? "Showing 0 columns"
                  : `Showing ${schemaStart + 1}-${Math.min(
                      schemaStart + SCHEMA_PAGE_SIZE,
                      filteredSchema.length
                    )} of ${filteredSchema.length} columns`}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  aria-label="Previous 10 columns"
                  onClick={() => setSchemaPage((page) => Math.max(0, page - 1))}
                  disabled={schemaPage === 0}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  &larr; Previous
                </button>
                <button
                  type="button"
                  aria-label="Next 10 columns"
                  onClick={() =>
                    setSchemaPage((page) =>
                      Math.min(schemaPageCount - 1, page + 1)
                    )
                  }
                  disabled={schemaPage >= schemaPageCount - 1}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next &rarr;
                </button>
              </div>
            </div>
          </section>

          <section className="mt-10 rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h3 className="text-xl font-semibold">SQL Playground</h3>
                <p className="mt-1 text-sm text-slate-400">
                  Query this file locally. Only single SELECT queries against
                  <code className="mx-1 rounded bg-slate-800 px-1.5 py-0.5">
                    parquet_data
                  </code>
                  are allowed; results show up to {rowLimit} rows. DuckDB uses
                  up to {MAX_DUCKDB_MEMORY_MB} MB and queries and exports time
                  out after {QUERY_TIMEOUT_SECONDS} seconds.
                </p>
              </div>
              <button
                type="button"
                onClick={runQuery}
                disabled={
                  !sessionAvailable || runningQuery || loading || exporting
                }
                className="rounded-lg bg-blue-500 px-4 py-2 font-semibold text-white hover:bg-blue-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {runningQuery ? "Running..." : "Run query"}
              </button>
            </div>

            <label htmlFor="sql-query" className="sr-only">
              SQL query
            </label>
            <textarea
              id="sql-query"
              value={sql}
              onChange={(event) => setSql(event.target.value)}
              spellCheck={false}
              rows={5}
              className="mt-4 w-full resize-y rounded-lg border border-slate-700 bg-slate-950 p-4 font-mono text-sm text-slate-100 outline-none focus:border-blue-400"
            />

            {queryError && (
              <p role="alert" className="mt-3 rounded-lg bg-red-500/10 p-4 text-red-400">
                {queryError}
              </p>
            )}

            {queryColumns.length > 0 && (
              <div className="mt-5">
                <p className="mb-3 text-sm text-slate-400">
                  Showing up to {rowLimit} rows
                </p>
                <div className="overflow-auto rounded-xl border border-slate-700">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-800">
                      <tr>
                        {queryColumns.map((column) => (
                          <th
                            key={column}
                            className="whitespace-nowrap px-4 py-3"
                          >
                            {column}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {queryRows.slice(0, rowLimit).map((row, index) => (
                        <tr key={index} className="border-t border-slate-800">
                          {queryColumns.map((column) => (
                            <td
                              key={column}
                              className="whitespace-nowrap px-4 py-3"
                            >
                              {String(row[column] ?? "NULL")}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
