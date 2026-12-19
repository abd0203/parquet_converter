
import Link from "next/link";
import ParquetViewer from "./ParquetViewer";

export default function Home() {
  return (
    <main className="min-h-screen bg-slate-950 text-white">
      {/* Header */}
      <header className="border-b border-slate-800">
        <nav className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <Link
            href="/"
            className="text-2xl font-bold"
            aria-label="ParquetConvertor home"
          >
            <span className="text-blue-400">Parquet</span>Convertor
          </Link>

          <span className="text-sm text-slate-400">
            Free · Private · Browser-based
          </span>
        </nav>
      </header>

      {/* Main content */}
      <section className="mx-auto max-w-6xl px-6 py-16">
        <div className="text-center">
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            Free online Parquet viewer and converter
          </h1>

          <h2 className="mt-4 text-2xl font-semibold tracking-tight sm:text-3xl">
            View, convert, and query Parquet files in your browser.
          </h2>

          <p className="mt-4 text-lg text-slate-400">
            Your files stay on your device: explore Parquet data, export it to
            CSV or JSON, and run SQL without uploading files or creating an
            account.
          </p>
        </div>

        {/* Parquet Viewer */}
        <div className="mx-auto mt-12 max-w-5xl">
          <ParquetViewer />
        </div>

        {/* Features */}
        <section
          aria-label="ParquetConvertor features"
          className="mt-20 grid gap-6 md:grid-cols-3"
        >
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h3 className="text-lg font-semibold">Parquet Viewer</h3>
            <p className="mt-2 text-sm text-slate-400">
              Preview rows, inspect columns, and explore your Parquet data.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h3 className="text-lg font-semibold">Parquet to CSV Converter</h3>
            <p className="mt-2 text-sm text-slate-400">
              Export all rows from a Parquet file as CSV or JSON.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h3 className="text-lg font-semibold">SQL Playground</h3>
            <p className="mt-2 text-sm text-slate-400">
              Run read-only SQL queries against your local Parquet data.
            </p>
          </div>
        </section>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-800 py-8 text-center text-sm text-slate-500">
        © 2026 ParquetConvertor. Built for developers.
      </footer>
    </main>
  );
}
