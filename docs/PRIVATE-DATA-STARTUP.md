# Private field maintenance during Railway startup

This optional maintenance hook runs **after Prisma migrations succeed and before the application server is imported**. It uses the existing `/data/deraak.db` and the original persistent encryption key loaded by `scripts/start-railway.mjs`. It does not generate or replace keys, provision a backup service, or contact an external service.

The offline rewrite and encrypted backup are implemented by `scripts/backfill-private-fields.mjs`. See [PRIVATE-DATA-MIGRATION.md](PRIVATE-DATA-MIGRATION.md) for its encryption, SQLite cleanup, and recovery details.

## Modes

Set the Railway service variable `PRIVATE_FIELDS_MAINTENANCE`:

| Value | Startup behavior |
| --- | --- |
| Unset, empty, or `off` | Default. No field scan, rewrite, or backup. An existing incomplete maintenance marker still blocks startup. |
| `report` | Read-only legacy field counts and filesystem capacity report. Creates no marker or backup and changes no field values. Startup continues after reporting, even when the apply limits would refuse maintenance. |
| `apply` | Runs the read-only preflight, claims a one-time marker, creates a verified encrypted backup, and performs the offline rewrite and SQLite cleanup. The server starts only after success. |

An invalid value fails startup. A missing marker is normal on the first startup and does not block `off` mode.

## Required rollout order

1. Deploy the code with `PRIVATE_FIELDS_MAINTENANCE=report`.
2. Inspect the `[deraak-private-data]` JSON log entry. Confirm the actual database size, field count, available bytes, required free bytes, and `eligible` result. Counts describe **individual legacy string fields**, not rows or people. Byte values are decimal strings to preserve exact integers.
3. Schedule the apply restart with one application process and the original database and keys. No other process should use the database during maintenance. The offline implementation obtains an exclusive SQLite lock and refuses a blocked operation.
4. Set `PRIVATE_FIELDS_MAINTENANCE=apply` and restart/deploy. The application is unavailable while the guarded offline operation runs.
5. Require the `event: "succeeded"`, `sanitized: true` log and successful application startup. Then remove the variable or set it to `off`.

Do not switch on apply just because a deployment built successfully. The report must establish sufficient capacity on the actual persistent volume first. The report and apply stages do not request paid Railway backup features.

## Conservative apply limits

The limits are fixed in `scripts/private-data-startup.mjs`; environment variables cannot weaken them:

| Gate | Limit |
| --- | --- |
| Legacy string fields | At most 10,000 |
| Database footprint | At most 128 MiB, including the main database and existing `-wal`, `-journal`, and `-shm` files |
| Available filesystem space | At least `6 × footprint + 1,024 × legacy field count + 64 MiB` |

Available bytes use the filesystem's space available to the running user. The generous multiplier covers the consistent temporary snapshot, encrypted backup, rewrite growth, journals, and compaction. The fixed reserve leaves additional headroom. These are conservative admission limits, not a promise that arbitrary large datasets finish within a particular duration.

The report includes `fields`, `totalFields`, `databaseBytes`, `journalBytes`, `footprintBytes`, `availableBytes`, `requiredFreeBytes`, `maxFields`, `maxFootprintBytes`, `eligible`, `blocks`, and `previousState`. Logs contain aggregate counts, byte sizes, and status only. They do not contain record text, identifiers, keys, or underlying database exception details.

A preflight refusal creates neither a run marker nor a backup. Resolve the reported capacity or configuration issue before enabling apply again. Do not raise the fixed limits without reviewing the actual data and maintenance window.

## Backup and one-time state

Encrypted backups are stored in `/data/private-backups`, a private directory with mode `0700`. Each retained backup is a private `0600` `.enc` file. The startup wrapper verifies that the offline operation returned both a sanitized database and a private backup before recording success.

The durable marker is `/data/private-fields-maintenance-v1.json`, mode `0600`. Its initial claim uses an exclusive atomic filesystem operation. State updates are written to a private temporary file, synced, and atomically replaced.

| Recorded state | Later startup behavior |
| --- | --- |
| `running` | Treat as interrupted. Refuse automatic retry and server startup. |
| `failed` | Retain the existing backup and refuse automatic retry and server startup. |
| `succeeded` | Further apply startups skip the operation and create no additional backup. |
| Invalid or unreadable marker | Refuse startup for review. |

A failure after the field transaction may mean encryption committed but SQLite cleanup or verification did not finish. The marker records the safe phase, whether fields committed, and the encrypted backup basename. If saving the failure state itself fails, the previously synced `running` marker still blocks retries.

Removing the mode variable does **not** bypass an interrupted or failed marker. This prevents restart loops from repeatedly creating backups or reopening a database whose cleanup is unverified. Recovery requires an explicit maintenance procedure with the original keys and review of the retained backup; do not delete the marker merely to make the application start. Restore backups to a new file as described in the offline maintenance guide. If restoring an older database or deliberately rerunning maintenance, review its marker together with the database rather than copying one independently.

The retained backup shares the persistent volume with the database. It protects this maintenance operation; it is not an independent copy against loss of that volume. Keep the original encryption keys with the deployment's existing recovery arrangements.

## Local verification

Run:

```sh
node --test tests/private-data-startup.test.mjs tests/railway-persistence.test.mjs tests/start-server.test.mjs
```

Tests use disposable directories and a synthetic SQLite database. They cover read-only reporting with unchanged database bytes, real encryption and backup creation, marker permissions, duplicate-start exclusion, actual process interruption, failed cleanup, capacity refusal, unchanged original keys, default-off startup, and migration → maintenance → server ordering. They do not access production.
