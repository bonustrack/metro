# Moving the database to PlanetScale Frankfurt (runbook, 2026-12-15)

**Done on 2026-12-15 at 17:54 UTC.** The database is `metro` (PlanetScale, `eu-central-1`, PS-10);
the old one was renamed `metro-us`, left read-only, and deleted on 2026-12-16 at 06:07 UTC (see step 6).
What differed from the plan below:

- The replication role was made in PlanetScale's console (a user-defined role with `postgres` and
  `REPLICATION`), since a role made by Connect cannot create roles. The subscription made its own
  slot (`failover = true`), and the publication lists the 54 tables by name.
- The subscription connects with `sslmode=verify-full sslrootcert=system`. postgres.js (`db:migrate`
  and the apps) refuses `sslrootcert` in a URL (`42704 unrecognized configuration parameter`), so
  the apps' address carries `sslmode=verify-full` only.
- The first copy filled the new database's 10 GB disk and Postgres restarted; storage autoscaling
  grew it to 150 GB. Pausing (`DISABLE`, end the table sync worker, `VACUUM`) and resuming worked.
- The switch made the old database read-only with `ALTER ROLE <table owner> SET
  default_transaction_read_only = on` (the replication role, through `SET ROLE`), ended the apps'
  sessions, waited for the last change, compared the row counts of 52 tables (the two largest
  skipped), set the sequences 1,000 past the old values, dropped the subscription and gave the
  three apps the new address: about one minute without saves. mcp and gateway then moved to `fra`
  with `fly scale count 2 --region fra` and `fly scale count 0 --region iad`.

Metro's Postgres is on PlanetScale in AWS us-east-1, and since 2026-12-14 api.metro.box runs in
Frankfurt, so every query crosses the Atlantic (about 90 ms; Emma's session saves went from about
1 s to 7 to 9 s). Less decided on 2026-12-15 to move the database to PlanetScale's Frankfurt
region (AWS `eu-central-1`) now, with mcp.metro.box and gateway.metro.box moving to Fly `fra` at
the same time, without waiting for Infomaniak (`docs/INFOMANIAK.md`). Geneva is about 21 ms
from Frankfurt, so the database stays there after the move to Infomaniak.

PlanetScale has no region move: a database's region is fixed. The way is a new database in
Frankfurt fed by logical replication from the current one while everything runs, then a switch
of a few minutes. **Less runs every step that touches PlanetScale or Fly.** Connection strings
stay in his terminal as `$OLD_URL` and `$NEW_URL` (admin role), never in a chat or a file.

## What the schema needs (checked 2026-12-15 on the migrations at `main`)

- 54 tables in `public`. **One has no primary key, `memory_reads`**: with a publication on it,
  an UPDATE or DELETE there fails unless it has `REPLICA IDENTITY FULL` (step 2).
- **Two sequences** are not copied by replication and are set by hand at the switch:
  `connector_events_seq_seq` (`connector_events.seq`) and `memory_notes_seq`.
- The `drizzle` schema (the migration journal) is not replicated: the new database gets its own
  by running the same migrations (step 3).
- **The migrations insert one row themselves**, `agent_nonce_guard` (`requests`, `0007`): the new
  database empties that table before subscribing, or its copy fails on a duplicate key every few
  seconds and never finishes (seen in the test below).
- **No pull request with a migration is merged from step 3 until the switch is done**: both
  databases must keep the same schema.

## 1. Settings of the current database (one restart)

In PlanetScale, the current database, Clusters, Parameters (all need a restart, applied once):

| Parameter | Value |
| --- | --- |
| `wal_level` | `logical` |
| `max_replication_slots` | `10` |
| `max_wal_senders` | `10` |
| `max_slot_wal_keep_size` | `50GB`, or what the disk can spare: the slot keeps every change written during the copy, and session saves write a lot |
| `sync_replication_slots` | `on` |
| `hot_standby_feedback` | `on` |

Check: `psql "$OLD_URL" -c 'SHOW wal_level;'` answers `logical`. Note the database's Postgres
major version and size on its overview: the new one gets the same version, and a disk at least
1.5 times the size.

## 2. Publication, slot and role on the current database

```sql
ALTER TABLE memory_reads REPLICA IDENTITY FULL;
CREATE PUBLICATION metro_frankfurt FOR TABLES IN SCHEMA public;
SELECT pg_create_logical_replication_slot('metro_frankfurt', 'pgoutput', false, false, true);
CREATE ROLE metro_replicator WITH LOGIN REPLICATION PASSWORD '<a new password from the password manager>';
GRANT USAGE ON SCHEMA public TO metro_replicator;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO metro_replicator;
```

The publication comes before the slot (a slot only decodes publications that existed when it was
made); the last `true` makes the slot survive a PlanetScale failover. If the `CREATE ROLE` is
refused, make the role in PlanetScale's console with replication rights instead.

## 3. The new database in Frankfurt

1. PlanetScale, New database: Postgres, AWS `eu-central-1` (Frankfurt), the same major version
   and cluster size as the current one.
2. Its schema, from a checkout of the commit production runs, then the one row the migrations
   insert removed (the copy brings the live one):
   `DATABASE_URL="$NEW_URL" bun --filter @metro-labs/api db:migrate`, then
   `psql "$NEW_URL" -c 'TRUNCATE agent_nonce_guard;'`
3. The subscription, on the new database (host and database name from `$OLD_URL`; if the user
   in `$OLD_URL` carries a suffix such as `.<branch id>`, write `metro_replicator` the same way):

```sql
CREATE SUBSCRIPTION metro_frankfurt
  CONNECTION 'host=<old host> port=5432 dbname=<old database> user=metro_replicator password=<that password> sslmode=verify-full'
  PUBLICATION metro_frankfurt
  WITH (copy_data = true, create_slot = false, slot_name = 'metro_frankfurt');
```

Postgres then copies every table while Metro keeps running, and follows the changes. The session
chunks are most of the data, so the first copy can take hours.

## 4. Watching it

```sql
-- new database: every table is copied when this returns no row
SELECT srrelid::regclass AS table_name, srsubstate FROM pg_subscription_rel WHERE srsubstate <> 'r';
SELECT subname, received_lsn, latest_end_lsn, latest_end_time FROM pg_stat_subscription;

-- current database: how far behind the new one is
SELECT active, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)) AS behind
FROM pg_replication_slots WHERE slot_name = 'metro_frankfurt';
```

Ready for the switch when every table is `r` and `behind` stays under a few MB. Compare
`SELECT count(*)` on a few small tables (`agents`, `organizations`, `connectors`) on both sides.

## 5. The switch (a few minutes; pick a quiet hour)

The old database turns read-only for the apps, so nothing is ever written to both: for those
minutes metro.box reads but cannot save, and the servers retry their session saves.

1. On the current database, make the apps' role read-only and close its sessions (`<app role>`
   is the user in `$OLD_URL`; replication runs as `metro_replicator` and goes on):

```sql
ALTER ROLE <app role> SET default_transaction_read_only = on;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity
WHERE usename = '<app role>' AND backend_type = 'client backend' AND pid <> pg_backend_pid();
```

2. On the current database, wait until it returns `t`:
   `SELECT confirmed_flush_lsn >= pg_current_wal_lsn() FROM pg_replication_slots WHERE slot_name = 'metro_frankfurt';`
3. Read the two sequences on the current database:
   `SELECT (SELECT last_value FROM connector_events_seq_seq) AS events, (SELECT last_value FROM memory_notes_seq) AS notes;`
   and set them on the new one, with room to spare:
   `SELECT setval('connector_events_seq_seq', <events> + 1000), setval('memory_notes_seq', <notes> + 1000);`
4. On the new database: `DROP SUBSCRIPTION metro_frankfurt;` (this also drops the slot on the
   current one).
5. The new address for the three apps (each restarts its machines one by one):
   `fly secrets set DATABASE_URL="$NEW_URL" -a metro`, then the same for `-a metro-mcp` and
   `-a metro-gateway`.
6. Check: `https://api.metro.box/health`, `https://mcp.metro.box/health` and
   `https://gateway.metro.box/health`; metro.box loads an agent; an agent answers a chat message;
   `fly logs -a metro` shows `sessions: session files saved` again.
7. mcp and gateway to Frankfurt, as api.metro.box moved on 2026-12-14: for each app, `fly machine
   list -a <app>`, `fly machine clone <id> --region fra -a <app>` for each of its two machines,
   then `fly machine destroy <old iad id> -a <app> --force` once the clones answer `/health`.
   Then merge the pull request that sets `primary_region = "fra"` in `apps/mcp/fly.toml` and
   `apps/gateway/fly.toml`, so the next deploys keep them there.

**Going back** before step 5, on the old database: `SET default_transaction_read_only = off;`
then `ALTER ROLE <app role> SET default_transaction_read_only = off;` in the same session (a new
session of that role is read-only too, and refuses the `ALTER ROLE` alone). After step 5, writes
land in Frankfurt only, and going back would lose them.

## 6. A week later

**Done early, on 2026-12-16 at 06:07 UTC**, the day after the switch: two full backups of `metro`
had finished (the manual `after-frankfurt-switch`, kept 7 days, and the daily automatic one),
`verify.sh` showed every one of metro-us's 54 tables with the row counts it had just after the
switch (no write in 12 hours) and nothing of Metro's connected to it, so metro-us was deleted
whole, with its own backups, instead of the cleanup below; its replication slot was already gone
(0 slots in `verify.sh`).

On the old database, in one session: `SET default_transaction_read_only = off;` (its role stays
read-only there), `DROP PUBLICATION metro_frankfurt;`, `DROP ROLE metro_replicator;`, check
that `pg_replication_slots` has no `metro_frankfurt` left (a forgotten slot keeps WAL until the
disk fills), then delete the old database in PlanetScale.

## Tested on 2026-12-15

On two local Postgres 17.12 databases with every migration of `main` and rows in the sessions,
memory, connector and organization tables: steps 2 to 5 as written above, with writes going on
during the copy and a simulated app writing during the freeze. Every one of the 54 tables matched
row for row after the switch, the new database took writes with its sequences past the old
values, and `DROP SUBSCRIPTION` removed the slot on the old one. The same test found the
`agent_nonce_guard` row and the read-only session in "Going back", both fixed above, and showed
that without `REPLICA IDENTITY FULL` an update of `memory_reads` fails on the live database
(`cannot update table "memory_reads" because it does not have a replica identity`). Not tested
here: PlanetScale's own parameters page, its user names, a restart, and a copy of the real size.

## Sources

- PlanetScale, Postgres imports: https://planetscale.com/docs/postgres/imports/postgres-imports
- WAL streaming import: https://planetscale.com/docs/postgres/imports/postgres-migrate-walstream
- Logical replication and CDC: https://planetscale.com/docs/postgres/integrations/logical-cdc
- Cluster parameters: https://planetscale.com/docs/postgres/cluster-configuration/parameters
- Replication slots and failover: https://planetscale.com/blog/how-to-make-a-replication-slot-survive-a-cutover
