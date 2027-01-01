# Postgres backups

One-page operator runbook for the prod Showbook database. Keep
backups simple: nightly logical dump on the host, off-box copy to a
durable object store, monthly restore test.

## Targets

- **RPO (Recovery Point Objective):** ≤ 24 h. Logical nightly dumps —
  worst case the user loses a day of mutations. Worth it for the
  simplicity vs. WAL streaming.
- **RTO (Recovery Time Objective):** ≤ 1 h. The prod DB is small
  (low single-digit GB), so a fresh container + `pg_restore` finishes
  in minutes. Most of the hour is operator overhead (env restore,
  tunnel restart, smoke check).
- **Retention:** no copy outlives 30 days, see [Retention](#retention).

## Schedule

Prod runs its own host script, with the same steps as
`scripts/backup-postgres.mjs` and `gcloud storage cp` for the copy. The rest of
this page describes the repo's script.

Host-side cron, not pg-boss. `pg-boss` runs inside the same Postgres
we're backing up, so if the DB is unreachable the backup job can't
fire either — defeating the point. Use the host's `cron` (or
systemd-timer) instead.

```cron
# /etc/cron.d/showbook-backup
# Nightly Postgres dump at 02:30 local time.
30 2 * * * showbook-ops bash -c 'node /home/showbook-ops/showbook/scripts/backup-postgres.mjs >> /var/log/showbook-backup.log 2>&1'
```

The host script also logs its result to Axiom with the `AXIOM_TOKEN` from
`.env.prod`, in `apps-prod` with `app` "showbook", `service` "showbook-backup"
and `env` "production": `backup.ok` (info, `duration_ms`, `bytes`) once the dump
is made, checked and copied to the bucket, or `backup.failed` (error, `exit`).
The morning health check's `backup` check fails unless the newest result in the
last 24 hours is `backup.ok`, so a failed backup, one that never ran and one
whose line didn't arrive all show. Run by hand, the script counts too, so a
missing run can go unnoticed for the night after. The repo's script logs nothing to Axiom: a new host needs the
same lines, or that check fails every day.

## What the script does

`scripts/backup-postgres.mjs`:

1. Runs `pg_dump --format=custom --no-owner --no-acl` against the
   prod database via `DATABASE_URL` from the operator's `.env.prod`.
2. Writes to `/var/backups/showbook/showbook-prod-<UTC date>.dump`.
3. Compresses with `gzip` (custom format is already compressed, so
   this is belt-and-suspenders).
4. Optionally calls `rclone copyto <local> <remote>:showbook-backups/<name>` if `RCLONE_REMOTE` is set.
5. Prunes local + remote dumps older than `BACKUP_RETENTION_DAYS` (14).
6. Exits non-zero on any failure so cron mails the operator.

## Restore (drill quarterly)

```bash
# 1. Spin up a fresh staging DB (or reuse $STAGING_DATABASE_URL).
docker run --rm -d --name showbook-restore-staging \
  -e POSTGRES_PASSWORD=staging -e POSTGRES_DB=showbook_restore \
  -p 5435:5432 postgres:16-alpine

# 2. Wait for it.
until pg_isready -h 127.0.0.1 -p 5435 -U postgres; do sleep 1; done

# 3. Restore the latest dump.
LATEST=$(ls -t /var/backups/showbook/*.dump.gz | head -1)
gunzip -c "$LATEST" | pg_restore --no-owner --no-acl \
  -h 127.0.0.1 -p 5435 -U postgres -d showbook_restore

# 4. Sanity-check row counts vs. prod.
psql -h 127.0.0.1 -p 5435 -U postgres -d showbook_restore \
  -c 'SELECT count(*) FROM users; SELECT count(*) FROM shows;'

# 5. Tear down.
docker rm -f showbook-restore-staging
```

If row counts diverge by more than expected diff-since-dump, treat
the dump as compromised and re-run from the most recent durable copy.

## Retention

`/privacy`, `/account-deletion` and the Spotify notice promise that every
backup is gone within 30 days. The two pages also say where backups are:
Google Cloud, on the server and separately from it. A daily disk snapshot
holds every dump that is on the disk that day, so a dump on the server has to
go early enough for the last snapshot of it to expire too, with a few days to
spare for missed runs.

| Copy | Deleted by | Oldest | With snapshots |
|---|---|---|---|
| Nightly dump on the server | the host's own nightly script | 15 days | 23 days |
| Nightly dump in Cloud Storage | the bucket's lifecycle rule, at 25 days; Google may run it late | 26 days or a little more | not on the disk |
| `backups/pre-migrate-<sha>.dump`, one per deploy | `prune-backups.yml`, daily, at 15 days | 16 days | 24 days |
| Disk snapshot | the snapshot schedule, 7 days | 8 days | |

Keep object versioning and soft delete off on the bucket: either one keeps
deleted files longer. Manual snapshots and disk images never expire, so delete
them by hand. Change where backups go, or any number here, only together with
those pages.

Two things nothing cleans up: a dump made by hand under another name, and old
nightly dumps when the nightly script fails, because it deletes only after a
good dump and upload. Delete hand-made dumps yourself, and fix a failing
nightly run within a week.

## Monthly checklist

1. Verify cron last ran successfully: the `backup` line in the health email, or
   the script's log on the host.
2. Confirm a dump landed in `/var/backups/showbook/` and the remote
   target last night.
3. Run the restore drill above against the most recent dump.
4. Record completion in `docs/specs/operations/backup-log.md` (one line:
   date + tester + outcome).

## What's intentionally not done

- **WAL streaming / point-in-time recovery.** Adds operational
  complexity (archive command, base backup hygiene, restore-window
  testing) for a 24 h → < 1 h RPO improvement we don't yet need.
  Revisit when the DB has paying users.
- **In-Postgres backup jobs.** See the cron rationale above.
- **Encrypted at-rest dumps.** The remote target is responsible for
  at-rest encryption (Cloud Storage encrypts by default). The local `/var/backups`
  directory should be mode 0700 owned by the backup user.
