export default function Loading() {
  return (
    <div
      className="min-h-screen bg-zinc-50 px-4 py-6 dark:bg-[#09090b] sm:px-6"
      aria-busy="true"
      aria-label="Cargando CajaLedger POS"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex items-center justify-between border-b border-zinc-200 pb-4 dark:border-zinc-800">
          <div className="shimmer-block h-7 w-44 rounded-lg" />
          <div className="flex items-center gap-2">
            <div className="shimmer-block h-8 w-20 rounded-lg" />
            <div className="shimmer-block h-8 w-24 rounded-lg" />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="shimmer-block h-24 rounded-xl" />
          <div className="shimmer-block h-24 rounded-xl" />
          <div className="shimmer-block h-24 rounded-xl" />
        </div>
        <div className="shimmer-block h-80 rounded-2xl" />
      </div>
    </div>
  );
}
