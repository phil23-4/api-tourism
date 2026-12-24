#!/usr/bin/env bash
#
# Restore drill: dump the source database, restore it into a disposable
# database whose name ends with _restore_drill, compare collection counts, then
# drop the disposable database.
#
# Requires mongodump, mongorestore, and mongosh from MongoDB Database Tools.
set -euo pipefail

: "${SOURCE_MONGODB_URL:?Set SOURCE_MONGODB_URL to the database to back up}"
: "${RESTORE_DRILL_URL:?Set RESTORE_DRILL_URL to a disposable *_restore_drill database}"

SOURCE_DB=$(node -e 'const u=new URL(process.argv[1]); const db=u.pathname.replace(/^\//,""); if(!db) process.exit(2); console.log(db)' "$SOURCE_MONGODB_URL")
RESTORE_DB=$(node -e 'const u=new URL(process.argv[1]); const db=u.pathname.replace(/^\//,""); if(!db) process.exit(2); console.log(db)' "$RESTORE_DRILL_URL")

case "$RESTORE_DB" in
  *_restore_drill) ;;
  *)
    echo "Refusing to restore into '$RESTORE_DB': the database name must end with _restore_drill" >&2
    exit 1
    ;;
esac

if [ "$SOURCE_DB" = "$RESTORE_DB" ]; then
  echo "SOURCE_MONGODB_URL and RESTORE_DRILL_URL must point at different databases" >&2
  exit 1
fi

for tool in mongodump mongorestore mongosh; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Missing '$tool'. Install MongoDB Database Tools first." >&2
    exit 1
  fi
done

TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT
ARCHIVE="$TMP_DIR/source.archive"
DRILL_START=$(date +%s)

echo "Dumping $SOURCE_DB..."
mongodump --uri="$SOURCE_MONGODB_URL" --archive="$ARCHIVE" --gzip --quiet

echo "Restoring into $RESTORE_DB..."
mongorestore \
  --uri="$RESTORE_DRILL_URL" \
  --archive="$ARCHIVE" \
  --gzip \
  --drop \
  --nsInclude="$SOURCE_DB.*" \
  --nsFrom="$SOURCE_DB.*" \
  --nsTo="$RESTORE_DB.*" \
  --quiet

collection_counts() {
  mongosh "$1" --quiet --eval '
    const names = db.getCollectionNames().filter((name) => !name.startsWith("system."));
    console.log(JSON.stringify(Object.fromEntries(names.sort().map((name) => [name, db.getCollection(name).countDocuments({})]))));
  ' 2>/dev/null | tail -n 1
}

SOURCE_COUNTS=$(collection_counts "$SOURCE_MONGODB_URL")
RESTORE_COUNTS=$(collection_counts "$RESTORE_DRILL_URL")

echo "Source counts:  $SOURCE_COUNTS"
echo "Restored counts: $RESTORE_COUNTS"

if [ "$SOURCE_COUNTS" != "$RESTORE_COUNTS" ]; then
  echo "Restore drill FAILED: collection counts differ" >&2
  exit 1
fi

if [ "${RESTORE_DRILL_SKIP_VERIFY:-0}" != "1" ]; then
  echo "Verifying restored app: indexes rebuild, /ready, representative read/write..."
  RESTORE_VERIFY_URL="$RESTORE_DRILL_URL" REHEARSAL_ENVIRONMENT="${REHEARSAL_ENVIRONMENT:-local}" \
    node scripts/restore-verify.js
fi

if [ "${RESTORE_DRILL_KEEP:-0}" = "1" ]; then
  echo "Keeping restored database $RESTORE_DB for inspection."
else
  mongosh "$RESTORE_DRILL_URL" --quiet --eval 'db.dropDatabase()' >/dev/null
  echo "Dropped $RESTORE_DB."
fi

DRILL_SECONDS=$(($(date +%s) - DRILL_START))
echo "Restore drill passed in ${DRILL_SECONDS}s (verification skipped only when RESTORE_DRILL_SKIP_VERIFY=1)."
