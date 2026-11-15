# JANSEE V4

**简兮 JANSEE — AI Director System**

V4 is a clean, independent product and engineering repository. It is not a branch or patch layer over V3.

## Product contract

PC and APP have the same creation capabilities and business workflows:

1. **图片成片** — turn product or scene photos into a complete short video.
2. **视频配音** — turn one source video into a polished video with director-led voiceover, subtitles, music, and finishing.
3. **多视频分镜合成** — understand and arrange multiple clips into one coherent short video.

The clients share the same capability catalog, API contracts, identity, assets, projects, job states, and delivery model. Responsive presentation is allowed; capability divergence is not.

## Engineering principles

- Independent V4 monorepo and release lifecycle.
- Domain-driven boundaries; contracts shared by every client.
- API-first design, typed boundaries, schema validation, and explicit job state transitions.
- PostgreSQL as the intended durable system of record; object storage for media. Database, queue, and object-storage adapters must be selected and threat-modelled before production integration.
- Jobs must be idempotent, bounded, observable, cancellable, and tenant-isolated.
- Production secrets are injected through environment/secret management and never committed.
- No V3 source is copied without source/dependency/security/license review.

## Repository layout

```
apps/
  web/          Responsive PC + APP client
  api/          HTTP boundary and application composition
packages/
  contracts/    Shared runtime schemas and API contracts
  domain/       Framework-independent business rules
docs/
  architecture/ Architecture decisions and system design
  product/      Product behavior and interaction rules
```

## Local development

Requires Node.js 22+ and npm 10+.

```powershell
Copy-Item .env.example .env
npm install
npm run dev:web
npm run dev:api
```

Web: http://localhost:5173

API liveness: http://127.0.0.1:4100/health/live

The responsive Web client is also the shared installable PWA experience. PC and APP use the same UI code, creation modes and API contracts; only layout adapts to screen size. The service worker caches the static shell and frontend assets only, and excludes API, authentication, upload and media routes.

The current foundation intentionally does not submit real rendering jobs. The creation UI is an interaction shell until authentication, persistence, storage, task orchestration, and audited media adapters are implemented.

## Current milestone

**Foundation / alpha.1** — independent repository, shared contracts/domain packages, secure API bootstrap, and responsive experience shell. Not production-ready and not connected to production services.
