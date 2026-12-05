
import ParquetViewer from "./ParquetViewer";

export default function Home() {
  return (
    <main className="min-h-screen bg-slate-950 text-white">
      {/* Header */}
      <header className="border-b border-slate-800">
        <nav className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <h1 className="text-2xl font-bold">
            <span className="text-blue-400">Parquet</span>Convertor
          </h1>

          <span className="text-sm text-slate-400">
            Free · Private · Browser-based
          </span>
        </nav>
      </header>

      {/* Main content */}
      <section className="mx-auto max-w-6xl px-6 py-16">
        <div className="text-center">
          <h2 className="text-4xl font-bold tracking-tight sm:text-5xl">
            Work with Parquet files.
          </h2>

          <p className="mt-4 text-lg text-slate-400">
            View and explore your data directly in your browser.
            No uploads. No accounts.
          </p>
        </div>

        {/* Parquet Viewer */}
        <div className="mx-auto mt-12 max-w-5xl">
          <ParquetViewer />
        </div>

        {/* Features */}
        <div className="mt-20 grid gap-6 md:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h3 className="text-lg font-semibold">Parquet Viewer</h3>
            <p className="mt-2 text-sm text-slate-400">
              Explore rows and columns in your Parquet files.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h3 className="text-lg font-semibold">File Converter</h3>
            <p className="mt-2 text-sm text-slate-400">
              Convert Parquet files into CSV and vice versa.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h3 className="text-lg font-semibold">SQL Playground</h3>
            <p className="mt-2 text-sm text-slate-400">
              Query your local data using SQL.
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-800 py-8 text-center text-sm text-slate-500">
        © 2026 ParquetConvertor. Built for developers.
      </footer>
    </main>
  );
}
