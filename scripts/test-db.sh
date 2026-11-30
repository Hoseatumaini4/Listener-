#!/bin/sh
# Optional: tests the SQL on an EMPTY throwaway PostgreSQL database (never Supabase).
# Usage: sh scripts/test-db.sh postgresql://user:pass@localhost:5432/empty_db
set -e
for f in tests/rls_stub.sql supabase/migrations/0001_init.sql supabase/migrations/0002_storage.sql supabase/migrations/0003_summaries_and_plans.sql tests/rls_test.sql; do
  psql "$1" -v ON_ERROR_STOP=1 -q -f "$f"
done
