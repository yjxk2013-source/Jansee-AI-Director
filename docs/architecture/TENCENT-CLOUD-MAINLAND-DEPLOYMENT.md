# JANSEE V4 — Tencent Cloud Mainland China Deployment Baseline

## Decision

V4 targets users in mainland China. The production default is Tencent Cloud resources in a mainland China region. Do not use Supabase or another overseas database/object-storage service as the production data plane.

V3 is production and must remain untouched. V4 has its own database, bucket, credentials, application namespace, deployment directory, and release process. Reuse of the existing CVM is conditional on a read-only capacity and isolation review; do not assume spare CPU, memory, disk, bandwidth, or process capacity.

## Target topology

- Existing Tencent Cloud CVM: may host V4 API and worker only after capacity review; V4 runs under a separate OS user, directory, service unit/container, ports, log paths, and resource limits. No V3 database, uploads, secrets, or runtime paths are shared.
- TencentDB for PostgreSQL: a dedicated V4 instance/database in the same region and VPC as the V4 CVM where practical. CVM-to-database traffic uses private networking; do not enable a public database endpoint for application traffic.
- Tencent Cloud COS: a dedicated private V4 bucket in the same mainland region. Source media and rendered outputs are stored as private objects. Browser uploads/downloads use short-lived, object-scoped signed URLs. No permanent COS credentials are sent to clients.
- CDN: optional later, only after private-origin authorization, custom domain, HTTPS, cache policy, and media access controls are validated. Never expose the private bucket by making it public.
- AI providers: choose mainland-reachable providers with an appropriate mainland endpoint and data-processing terms. All model keys remain server-side. Do not assume an overseas OpenAI-compatible endpoint is reachable or compliant.

## Data and network boundaries

1. V4 data is never written to V3 databases or V3 object buckets.
2. V4 API derives owner IDs from the authenticated session; it never trusts client-supplied user IDs.
3. Upload authorization binds user, asset ID, object key, MIME type, expected size, and expiry. After upload, the API verifies object existence/size and the worker inspects file signatures before marking the asset ready.
4. All COS buckets are private. Signed URLs are short-lived and scoped to one object and one HTTP method.
5. Database connections use the private VPC endpoint and TLS where supported. Security groups allow only the V4 application/worker security group and approved admin paths.
6. Credentials are held in server environment/secret management, never in Git, frontend bundles, browser storage, logs, or chat.
7. Backups, point-in-time recovery, restore drills, object lifecycle cleanup, and deletion verification are release gates.

## Cost and isolation policy

- Do not create paid Tencent Cloud resources or change V3 security groups, DNS, firewall, or services without explicit user approval.
- Before provisioning, inspect the existing CVM's region, VPC, OS, CPU, memory, disk, bandwidth, and utilization read-only.
- Prefer managed TencentDB PostgreSQL for production durability; a PostgreSQL process on the V3 CVM is not the default because it creates a shared failure and resource domain.
- Start with a dedicated V4 COS bucket and least-privilege sub-account/CAM policy.
- If the current CVM cannot safely host both products, V4 requires a separate CVM rather than weakening V3 isolation.

## Current implementation status

The repository contains the initial PostgreSQL schema, connection pool, readiness check, and migration runner. No live TencentDB instance is connected, no migration has been applied to a real database, and no COS bucket or credentials have been configured. The COS adapter and authenticated upload lifecycle remain implementation work. The system must not report production-ready until integration tests run against the actual Tencent Cloud resources and restore/security checks pass.

## Provisioning checklist (user-operated console steps)

1. Confirm the V3 CVM region and VPC; do not change it.
2. Review whether an existing V4-capable CVM is available. If not, compare a small separate CVM before buying.
3. Create a dedicated V4 TencentDB for PostgreSQL instance in the selected mainland region/VPC, with private access only.
4. Create a dedicated private COS bucket in the same region; enable versioning or an appropriate recovery policy if supported/needed, lifecycle rules, and server-side encryption.
5. Create a least-privilege CAM sub-account/role for V4 COS access. Prefer temporary credentials via CAM role/STS when the runtime supports it; otherwise restrict the secret to the one V4 bucket and required object actions and rotate it.
6. Store secrets on the V4 server only. Never paste secret values into chat.
7. Provide non-secret metadata (region, bucket name, database host/port, VPC/subnet/security-group IDs) so deployment wiring can be completed.

## References

- TencentDB PostgreSQL same-VPC private connectivity: https://cloud.tencent.com/document/product/409/40429
- TencentDB PostgreSQL regions and availability zones: https://cloud.tencent.com/document/product/409/113656
- COS Node.js signed URL guidance: https://cloud.tencent.com/document/product/436/36121
- COS private pre-signed upload: https://cloud.tencent.com/document/product/436/14114

## COS adapter implementation

`apps/api/src/storage-cos.ts` now provides a server-side Tencent COS adapter for short-lived HTTPS signed PUT/GET URLs, object HEAD metadata, and deletion. It rejects unsafe object keys and limits supported image/video MIME types. The adapter uses the official `cos-nodejs-sdk-v5` package. This is an infrastructure adapter only: authenticated upload-intent routes, asset ownership persistence, post-upload size/signature inspection, and the worker quarantine lifecycle are not yet wired. Do not expose it as a completed user upload feature until those layers are implemented and tested against a real private bucket.

The signed PUT URL binds the content-type header, but the API must still verify the uploaded object's actual size and content signature after upload. The browser must use the exact signed HTTP method and content-type header. Keep signed URL TTL short. Tencent's official Node.js guidance recommends short-lived, least-privilege signatures and notes that COS signed URLs operate on one object at a time: https://cloud.tencent.com/document/product/436/36121
