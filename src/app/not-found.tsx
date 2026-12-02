import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 dark:bg-[#09090b]">
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
        <p className="font-mono text-xs font-semibold uppercase tracking-widest text-indigo-500">
          404 · CajaLedger POS
        </p>
        <h1 className="mt-2 text-xl font-semibold text-zinc-900 dark:text-zinc-100">
          Página no encontrada
        </h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          La ruta solicitada no existe o fue movida. Puedes volver al inicio o
          abrir la demo interactiva.
        </p>
        <div className="mt-5 flex items-center justify-center gap-2.5">
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-500"
          >
            Ir al inicio
          </Link>
          <Link
            href="/demo"
            className="inline-flex items-center justify-center rounded-lg border border-zinc-300 px-4 py-2 text-xs font-medium text-zinc-800 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-900"
          >
            Abrir Demo
          </Link>
        </div>
      </div>
    </div>
  );
}
