# Offline private-field migration

`scripts/backfill-private-fields.mjs` encrypts legacy string fields listed in
`src/lib/private-fields.json`. It preserves their IDs, references, lookup hashes
and plaintext values as returned through the application's protected Prisma
client. It does not replace deployment keys or migrate legacy evidence-file
blobs; those have their own evidence encryption procedure.

## Before applying

1. Stop the application and every worker, scheduled job and maintenance process
   that accesses this SQLite database. Keep them stopped until the command
   succeeds. The script also takes an exclusive database lock; an active reader
   or writer can make it fail instead of proceeding on a changing database.
2. Load the existing production `DATABASE_URL`, `EVIDENCE_ENCRYPTION_KEY` and
   `EVIDENCE_ENCRYPTION_KEY_VERSION` through the normal secret mechanism. Keep
   any previous evidence keys configured for the application. Do not generate
   replacement keys for this migration or print them in logs.
3. Choose a persistent, private, absolute backup directory, for example
   `/data/private-backups`. A new directory is created with mode `0700`; an
   existing directory with group/world access is rejected. Encrypted backups
   use mode `0600`.
4. Check volume capacity and the dry-run counts before starting. Let `D` be the
   current database size and `D′` its size after field encryption. Allow roughly
   `D + 3 × D′` total capacity for the retained encrypted backup, live database,
   compaction copy and journal, plus existing files/backups and operating
   margin. During backup creation, a temporary database copy and its encrypted
   output briefly coexist. Small fields have proportionally more envelope
   overhead, so `D′` cannot be inferred from row count alone.

The field rewrite has a 120-second transaction timeout. This is a failure bound,
not a guarantee that an unknown production dataset fits. Backup, compaction and
verification have their own runtime. Check the number of legacy fields and
available disk space; do not schedule unbounded automatic retries.

## Commands

With the existing environment loaded, the default command only counts legacy
fields:

```bash
node scripts/backfill-private-fields.mjs
```

After stopping database users and checking the counts/capacity:

```bash
node scripts/backfill-private-fields.mjs --apply --offline --backup-dir=/data/private-backups
```

The `--offline` flag acknowledges the maintenance window. It does not stop the
application for you. The script keeps one SQLite connection for all pragmas,
locks, the rewrite and cleanup.

## What success means

The script completes these steps in order:

1. Reserve the database exclusively and use durable SQLite synchronization.
2. Make a consistent temporary backup, encrypt it with an independently derived
   backup key, sync it to storage, decrypt/hash it to verify the bytes, and
   remove the temporary plaintext copy. No field rewrite begins before this
   verification succeeds.
3. Enable `secure_delete=ON`, limit retained journals to zero bytes, and complete
   a truncating WAL checkpoint. Keep the database's journal mode unchanged.
4. Encrypt all legacy fields in one transaction. Existing encrypted envelopes
   remain unchanged.
5. Checkpoint, run `VACUUM`, checkpoint again, verify SQLite integrity, and require
   the `-wal` and `-journal` files to be absent or empty.

A successful apply returns JSON containing `applied: true`, `sanitized: true`,
per-model **field** counts, and the verified encrypted backup path. Counts do
not contain user content. A dry run returns `applied: false`, `sanitized: false`
and no backup. Backups are named
`deraak-before-fields-<timestamp>-<random>.enc`.

Updating a SQLite row alone does not erase its earlier text from unused pages.
SQLite documents `secure_delete` for subsequent updates/deletions and `VACUUM`
for removing previously deleted content. A successful `wal_checkpoint(TRUNCATE)`
also truncates the WAL, and its busy result must be checked. See the official
[secure-delete documentation](https://www.sqlite.org/pragma.html#pragma_secure_delete),
[VACUUM documentation](https://www.sqlite.org/lang_vacuum.html), and
[checkpoint documentation](https://www.sqlite.org/pragma.html#pragma_wal_checkpoint).

## Failure and retry

The CLI exits with status `1` on failure and prints a content-free maintenance
error. Programmatic callers receive `PrivateDataMigrationError` with `phase`,
`fieldsCommitted` and `backup`. Do not log its underlying `cause`, which may be a
database or filesystem error.

If `fieldsCommitted` is false, the field rewrite did not commit. Resolve the
lock, disk, key or other failure before retrying. If it is true, the fields were
encrypted but cleanup or verification did not finish: keep the application
stopped and rerun with the same original keys. The next run skips the encrypted
fields and still performs compaction and verification, even when the legacy
field count is zero. A zero-count dry run alone does not prove cleanup finished.

The verified pre-migration encrypted backup is retained on failures after it was
created. Each apply attempt makes another backup; retries must be controlled so
they cannot fill the volume. Do not manually delete SQLite WAL/journal files to
bypass a cleanup failure, and do not automatically restore over the live file.

## Restore to a separate file

Load the key and version used to create the selected backup, then choose a new
destination that does not already exist:

```bash
node scripts/backfill-private-fields.mjs --restore=/data/private-backups/CHOSEN-BACKUP.enc --to=/data/recovered-private.db
```

Restoration authenticates the encrypted backup, creates a mode-`0600` database
and refuses to overwrite any existing file. A failed restore removes its new
partial output. Inspect the restored copy before any deliberate database
replacement. The restored pre-migration database contains legacy plaintext and
must stay private until migrated again.

## Scope of cleanup

The success condition covers the current SQLite database and its journals.
It cannot erase historical snapshots, separate old backups, filesystem or disk
remnants outside those files, or copies held by other systems. Handle those
under the deployment's storage and backup retention procedure. The migration
also does not prevent an older application version from writing new plaintext;
restart only a version that uses the protected Prisma client.

Regression tests use temporary SQLite databases in DELETE and WAL modes, with
both live and already-deleted marker text. They inspect raw database/journal
bytes after migration, verify authorized decryption, exercise failed compaction
and a blocked checkpoint, and verify that a retry safely finishes cleanup.
