# V4 PostgreSQL operations

## Provisioning policy

- Create a dedicated managed PostgreSQL project for JANSEE V4. Never point V4 at the V3 production database.
- Keep the database project private. Do not expose the connection string to browser code, public build variables, logs, screenshots, or Git.
- Use the provider's TLS connection string and set `DATABASE_SSL=true`. Production startup and migrations refuse a database connection without this flag.
- Use a dedicated least-privilege application role for runtime access. Use a separate migration/admin role for schema changes where the provider supports it.
- Enable managed backups / point-in-time recovery where available, define a retention window, and test restoring into a separate project before launch.
- Restrict dashboard and database access to named operators with MFA. Rotate credentials if exposed.

## Local configuration

Copy `.env.example` to `.env` and set `DATABASE_URL` to the V4 project's direct or pooled PostgreSQL connection string. Keep `.env` untracked. Set `DATABASE_SSL=true` when the endpoint requires TLS (required in production).

## Apply migrations

From the repository root:

```powershell
npm run migrate --workspace @jansee/api
```

The runner acquires a PostgreSQL advisory lock, applies ordered `NNNN_name.sql` files, and skips versions already recorded in `schema_migrations`. Review every migration before applying it to production and take/verify a backup first.

## Runtime readiness

`GET /health/ready` checks database connectivity and worker readiness separately. A reachable database alone does not make the service ready; until a real worker adapter is configured, readiness correctly remains HTTP 503.

## Current implementation boundary

The `pg` driver, connection pool, SSL enforcement, readiness check, and migration runner are implemented. No V4 database has been provisioned or connected yet, and no migration has been applied to a live database. The current SQL migration is a schema artifact only. Account, conversation, asset, and job repositories plus authentication and private object-storage adapters are still required before user data is durably stored in the cloud.
