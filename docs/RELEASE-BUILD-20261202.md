# Release build validation — 2026-12-02

The production Railway build gate runs `npm ci --legacy-peer-deps --include=dev`, then Prisma generation, lint, typecheck, tests, dependency audit and Next.js production build.

The backup preflight creates and checks a consistent SQLite rollback snapshot on the persistent volume before applying the reporter-IP migration. A local-volume rollback point does **not** replace an independent off-volume disaster-recovery backup.

Do not declare the release live until the new Railway deployment is `SUCCESS` and `/api/health` responds. No real user reports or sensitive secrets should be copied into diagnostic output.
