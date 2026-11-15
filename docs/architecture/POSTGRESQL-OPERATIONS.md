# PostgreSQL Operations — Tencent Cloud V4

Production target: a dedicated TencentDB for PostgreSQL instance in a mainland China region, preferably the same VPC and region as the V4 application server. Application connections must use the private endpoint. Do not enable public database access for normal application traffic.

The V4 database is separate from all V3 databases. Never point DATABASE_URL at a V3 database. Use a dedicated database user with only the permissions required by the V4 API and migration process; keep migration credentials separate from the runtime role where practical.

## Current implementation

- `apps/api/migrations/0001_initial.sql` defines the initial account, session, conversation, asset, job, and output schema.
- `apps/api/src/database.ts` creates the PostgreSQL pool and readiness check.
- `apps/api/src/migrate.ts` runs ordered SQL migrations under a PostgreSQL advisory lock.
- No live database is currently configured and no production migration has been applied. A successful local build does not prove a database connection or migration.

## Environment

```env
DATABASE_URL=postgresql://<v4-user>:<password>@<private-host>:5432/<v4-database>
DATABASE_SSL=true
```

Set the actual secret only in the V4 server's protected environment or secret manager. Never commit `.env`, expose credentials to the browser, or send secrets in chat. Keep the DB endpoint private and restrict the Tencent Cloud security group to the V4 server/worker.

## First connection and migration

1. Create a dedicated TencentDB PostgreSQL instance in a mainland region and VPC selected for V4.
2. Create a V4 database and least-privilege roles.
3. Configure the private endpoint and security group.
4. Set DATABASE_URL and DATABASE_SSL=true on the V4 environment.
5. Run `npm run migrate --workspace @jansee/api` from the release artifact or controlled migration runner.
6. Verify `schema_migrations`, then run integration tests and `/health/ready`.
7. Confirm automated backups and perform a restore rehearsal before production traffic.

## Operational safeguards

- Do not use public database endpoints for application traffic.
- Do not share V3 credentials, schemas, backups, or databases.
- Keep connection pool size bounded and account for API plus worker replicas.
- Monitor connection saturation, slow queries, storage, backup age, replication/availability, and migration outcomes.
- Test backup restoration into an isolated V4 environment.
- Rotate secrets and redact them from logs.
