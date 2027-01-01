# Schema migrations

Tracked migrations are applied by [`scripts/migrate.js`](../scripts/migrate.js)
through `yarn migrate ...`. The operator runbook is
[`docs/OPERATIONS.md`](../docs/OPERATIONS.md#schema-migrations).

## Adding a migration

1. Create `migrations/<YYYYMMDDHHMMSS>-<kebab-case-description>.js`.
2. Export `up(context)` and `down(context)` async functions. The context
   contains `mongoose`, the registered `models`, and `logger`.
3. Make `up` idempotent. A migration is recorded only after `up()` resolves, so
   a crash between the data change and the record leaves it pending and it may
   run again.
4. Never edit an applied migration file. Its SHA-256 checksum is stored in
   `schemamigrations`; the runner refuses to start when a recorded file changes
   or disappears. Add a new migration instead.
5. Keep each migration focused, and prefer reversible operations. A `down`
   function may be a documented no-op for irreversible changes, but restore
   from backup/PITR planning is then required.

## Commands

```bash
yarn migrate status
yarn migrate up --dry-run
yarn migrate up
yarn migrate up --to 20270101000000-ensure-model-indexes
yarn migrate down --dry-run
yarn migrate down
```

Migrations run in filename order under the `schema-migrations` job lock, so
two operators or tasks cannot apply them concurrently. `down` only rolls back
the latest applied migration; pass `--name` explicitly when it is the latest.

Legacy one-off scripts (`migrate:indexes`, `migrate:refunds`, `migrate:fin4`)
remain available for databases that predate the tracked framework.
