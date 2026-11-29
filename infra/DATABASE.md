# Database and recovery

## Current deployment

- Intended primary: Supabase project `niedmgyyougvgiiuwcvw` (Vedoy).
- Supabase was **paused** when this release was prepared. It could not be read,
  initialized, or used to issue API keys. A normal restore was attempted but
  refused by the provider. No restore or subscription change completed.
- Active reserve: isolated Neon project `dark-paper-90714864`, database
  `nav_gjengen`, branch `br-noisy-mountain-bg7dy505` (`production`).
- Region: Frankfurt (`aws-eu-central-1`). Compute is 0.25 CU, suspending after
  300 seconds. Point-in-time recovery retention is 24 hours.
- Runtime uses the limited `nav_gjengen_app` role. It cannot create databases or
  roles, is not a superuser, and cannot bypass row-level security.
- `NAV_GJENGEN_ACTIVE_STORE=neon` deliberately pins reads and writes to one
  authoritative store. A recovering Supabase instance must not replace newer
  Neon content with an old snapshot. A failed store returns an error; a write
  is never falsely acknowledged as saved in memory.

## State and permissions

`db/schema.sql` adds only `public.nav_gjengen_state` and two invoker-security
functions, `nav_gjengen_read_state` and `nav_gjengen_commit_state`. It does not
change the old forum tables. Client database roles have no access. The server
validates authorization before applying a transaction. A single atomic revision
check prevents lost updates, replayed mutations, and concurrent rate-limit
counter races.

The v1 state document has a database limit of 16 MiB and an application limit of
15 MiB. This is a bounded initial community architecture. Split collections into
indexed tables before growth reaches that limit or contention becomes material.
PostgreSQL is the authoritative persistence layer, not browser storage.

Production secrets are sealed with the Shield Secrets v1 module before upload.
`VEDOY_SHIELD_SECRETS` holds the authenticated ciphertext; `VEDOY_SHIELD_KEYS`
holds its independent keyring. Both are production-only Secret variables.
The app refuses raw-secret fallback on Vercel. See `infra/seal-config.cjs` and
the README for private packaging and rotation. The database state itself is
not application-encrypted by this configuration feature. Never put
`NEON_DATABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or
`NAV_GJENGEN_SESSION_SECRET` in a client bundle or commit.

## Restoring Supabase as primary

1. After the owner restores the paused project, apply `db/schema.sql` to that
   project with its administrative SQL tool. Preserve and review any legacy
   forum data separately; the new schema does not delete it.
2. Set the server-only `SUPABASE_URL` and add `SUPABASE_SECRET_KEY` (or legacy
   `SUPABASE_SERVICE_ROLE_KEY`) to the encrypted configuration. Repackage the
   existing session secret without rotating it. Keep
   `NAV_GJENGEN_ACTIVE_STORE=neon` during setup. Do not set a `NEXT_PUBLIC_`
   variable for secrets.
3. From a trusted operations environment with both sets of credentials, run:

   ```sh
   node infra/sync-store.cjs inspect
   ```

   This prints revisions, hashes, byte counts, and lock states, never records or
   credentials. Confirm the exact target project before the next command.
4. Use the **observed** Supabase revision from inspection:

   ```sh
   node infra/sync-store.cjs cutover --from neon --to supabase --expected-target-version OBSERVED_REVISION
   ```

   The command atomically locks the source, copies state to a locked target,
   verifies hashes and the source revision, and unlocks only the target. There
   is a short period when forum writes are unavailable. Readers continue.
5. Set `NAV_GJENGEN_ACTIVE_STORE=supabase` and deploy. Test health, login, post,
   moderation, and logout. Old deployments pointing to Neon cannot write because
   the Neon state stays locked.
6. Refresh Neon as a standby from the active Supabase state:

   ```sh
   node infra/sync-store.cjs inspect
   node infra/sync-store.cjs backup --from supabase --to neon --expected-target-version OBSERVED_REVISION
   ```

   Run the command with `NAV_GJENGEN_ACTIVE_STORE=supabase`. A backup is a verified
   **point-in-time** copy. It is not continuous replication and must be refreshed
   to include later posts. Neon point-in-time recovery protects its own history,
   not new writes made only to Supabase.

## Failure and recovery behavior

There is no blind per-request failover and no automatic failback. Switching to a
stale standby would risk lost updates or duplicate accounts. Inspect revisions
and snapshot timestamps first. A cutover stops if the target revision changed.
If a transfer fails after freezing the source, it stays read-only. Verify both
states and choose one authoritative writer before unlocking anything; do not
turn both stores writable.

The command deliberately does not change Vercel settings or print database
records. It reports the exact deployment-setting change after verification.
Backups contain private account and moderation state and need the same access
protection and retention controls as the live database.

## Verification performed

- Schema installed on the dedicated Neon database.
- Limited application role successfully read state through the RPC function.
- A compare-and-swap commit with revision 0 succeeded; a second commit using
  stale revision 0 was rejected and revision stayed 1.
- Table RLS enabled; app role superuser, bypass-RLS, create-database, and
  create-role flags all false.
- Sync tests cover stale targets, source locking, content hash verification,
  and safe failure after copying.

References: [Supabase functions](https://supabase.com/docs/guides/database/functions),
[row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security).

## Importing the old Supabase forum

The owner requested the existing Supabase data be moved into Neon. An actual
read-only `information_schema.tables` query was attempted against
`niedmgyyougvgiiuwcvw`. Supabase returned **"Database is possibly not accessible
at the moment"**. API-key retrieval separately returned **"Project is paused.
Restore it and try again."** The connected tools expose no backup-download or
offline-export operation. **No old rows were retrieved or imported.** This is a
blocked source, not a successful import of an empty database.

A read-only dashboard fallback was also checked. The connected local browser
was unavailable, and the cloud browser redirected the exact project URL to
Supabase sign-in. No signed-in session was available, so no dashboard backup
could be inspected or downloaded. A later connector restore attempt was
refused by Supabase. No project was restored or upgraded, and the source
remains unavailable. Resolve access or provide an exported backup before import.

`infra/legacy-import.cjs` is ready for the source to become available. It reads
only the known NAV-gjengen tables and referenced profiles, not `auth.users` or
unrelated account data. It rejects a `posts` table with categories outside the
known NAV-gjengen schema. It preserves private author mappings, source IDs,
anonymous flags, moderation status, timestamps, comments, votes, and KI labels.
Stable UUIDs make repeated imports idempotent. Existing Neon records are never
replaced. Legacy profiles have no passwords or recovery credentials, remain
suspended until identity linking is verified, and receive no automatic admin
privilege; prior NAV-gjengen roles are kept as private metadata for review.

After restoring access, configure the same server-only Supabase credentials and
the Neon connection in a trusted environment, and run a dry run:

```sh
node infra/legacy-import.cjs
```

It prints **counts and target revision only**. It never prints source records or
credentials and does not write without `--apply`. Stop writes on the old source
for a consistent paginated export, set
`NAV_GJENGEN_LEGACY_SOURCE_FROZEN=true`, then use the observed Neon revision:

```sh
node infra/legacy-import.cjs --apply --expected-target-version OBSERVED_REVISION
```

Concurrent changes to Neon cause the atomic merge to stop and require a new dry
run. Source data is never deleted. If all source rows cannot be read, no partial
import is applied. The current forum can operate on Neon while this source
access block remains.
