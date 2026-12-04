/**
 * Next.js 15 official instrumentation hook (OpenTelemetry-ready bootstrap).
 * Runs once per Node.js server process startup.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  const payload = {
    level: "info",
    event: "runtime.bootstrap",
    service: "cajaledger-pos",
    nodeVersion: process.version,
    otelConfigured: Boolean(otlpEndpoint),
    timestamp: new Date().toISOString(),
  };
  if (process.env.NODE_ENV !== "test") {
    console.info(JSON.stringify(payload));
  }
}
