# CajaLedger POS

[![CI](https://github.com/vejjeto/cajaledger-pos/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml)

![Vista previa de CajaLedger POS en modo oscuro](./docs/preview.png)

**POS transaccional ACID en centavos enteros, control atómico de inventario, libro contable inmutable (append-only con contra-asientos) y cola offline-first con Dexie.js.**

## Qué hace este proyecto

**CajaLedger POS** es un sistema de punto de venta y contabilidad para comercios. Permite registrar ventas rápidas descontando stock de forma atómica (sin errores de redondeo ni sobreventa), seguir cobrando sin internet guardando las ventas en IndexedDB para sincronizarlas al reconectar, anular ventas generando contra-asientos contables inmutables y exportar recibos/reportes en PDF y CSV.

- Demo interactiva: [`/demo`](http://localhost:3009/demo) (15 productos + 14 días de historial contable)
- Documentación OpenAPI 3.1: [`/api/docs`](http://localhost:3009/api/docs)
- Observabilidad y Salud: `/api/health` (liveness), `/api/ready` (readiness BD) y `/api/metrics` (Prometheus)

## Autenticación HTTP-only, RBAC y Observabilidad

- **Sesiones firmadas (`src/core/auth.ts` + `/api/auth/session`):** cookie `HttpOnly; SameSite=Lax` firmada con HMAC-SHA256 (`timingSafeEqual`) y switch de rol `Admin` / `Cajero` en el header para evaluar permisos en 1 clic.
- **Autorización RBAC en servidor:** `POST /api/sales/[id]/void` y `POST /api/products/[id]/restock` exigen rol `admin` (responden `403` RFC 7807 para `cashier` y `401` ante cookies alteradas/expiradas). Con `NODE_ENV=production` y `AUTH_REQUIRE_SESSION=true`, exige `SESSION_SECRET` (mín. 16 caracteres) *fail-fast*.
- **Telemetría:** `src/instrumentation.ts` (hook OpenTelemetry), `/api/ready` y `/api/metrics` (formato Prometheus con contadores y gauges reales de BD y proceso).

## Arquitectura

```mermaid
flowchart LR
  UI["Next.js 15 App Router + React 19"] -->|"Online: POST /api/sales"| API["API Routes + RFC 7807"]
  UI -->|"Offline: IndexedDB"| Dexie["Dexie.js FIFO Outbox"]
  Dexie -->|"Sync FIFO al reconectar"| API
  API -->|"BEGIN IMMEDIATE"| DB["SQLite WAL (node:sqlite)"]
  DB -->|"sales + sale_items + ledger_entries"| PDF["@react-pdf/renderer & CSV"]
```

## Decisiones de Arquitectura (ADRs)

1. **ADR-001 — Centavos enteros (`integer-cents`) y tasa en puntos base (`taxBps`)**: Todos los montos monetarios se almacenan y calculan como enteros (`subtotalCents`, `taxCents`, `totalCents`, `profitCents`) para eliminar deriva de punto flotante IEEE-754.
2. **ADR-002 — Transacciones ACID con bloqueo de escritura (`BEGIN IMMEDIATE TRANSACTION`)**: Las ventas (`createSale`) y anulaciones (`voidSale`) validan stock y mutan inventario dentro de una transacción atómica SQLite con `idempotency_key` `UNIQUE` en BD, garantizando cero sobreventa bajo concurrencia.
3. **ADR-003 — Libro contable inmutable (`append-only`) con contra-asientos**: `DELETE /api/sales/{id}` responde `405 Method Not Allowed` (RFC 7807). Las devoluciones usan `POST /api/sales/{id}/void`, que marca la venta `voided`, restaura stock (`reason: "return"`) e inserta un asiento compensatorio (`category: "devolucion"`).

## Setup Rápido (3 pasos)

```bash
pnpm install
pnpm db:migrate && pnpm db:seed
pnpm dev
```

### Despliegue y Persistencia

Persiste en **`node:sqlite` (modo WAL)** con `Dockerfile` multi-stage y `docker-compose.yml` con volumen persistente `/app/data` (`docker compose up --build`). Despliega en **Fly.io, Railway o Render** con disco persistente (no en serverless efímero como Vercel).

## Trade-offs Honestos (100 → 100k registros)

1. **SQLite WAL single-node vs. PostgreSQL multi-nodo**: SQLite `node:sqlite` en modo WAL con `BEGIN IMMEDIATE` soporta miles de ventas locales/de sucursal con latencia sub-milisegundo y cero infraestructura; al escalar a múltiples cajas concurrentes entre réplicas habría que migrar el adaptador a PostgreSQL con `SELECT ... FOR UPDATE`.
2. **Analítica agregada en memoria vs. vistas materializadas**: `getAnalytics` agrega sobre filas recientes en TypeScript; a partir de ~100k ventas conviene mover las sumas diarias a consultas SQL agregadas o tablas resumen incrementales.
3. **Cola offline en IndexedDB (Dexie.js) vs. CRDTs**: La sincronización FIFO con detección de conflictos `409` es simple y determinista para caja única; múltiples terminales offline editando el mismo SKU requerirían reservas de stock por terminal.
