#!/usr/bin/env bash
# Migration guard. Usage: scripts/check-migrations.sh <base-ref>   (CI passes origin/<base branch>)
# Fails when a PR edits or deletes an existing migration, adds more than one
# migration folder, or adds forbidden SQL. Warns on DROP statements.
set -euo pipefail

BASE="${1:?usage: check-migrations.sh <base-ref>}"
DIR="apps/api/prisma/migrations"
fail=0

# A release PR (develop -> main, from this repository, not a fork) carries many migrations by design:
# only the "one migration per PR" count is skipped. Every other check still runs.
# GITHUB_BASE_REF, GITHUB_REPOSITORY, HEAD_REF and HEAD_REPO are only read here, never put into a command.
release=0
if [[ "${GITHUB_BASE_REF:-}" == "main" && "${HEAD_REF:-}" == "develop" \
      && -n "${HEAD_REPO:-}" && "${HEAD_REPO:-}" == "${GITHUB_REPOSITORY:-}" ]]; then
  release=1
fi
err() { echo "::error::$1"; fail=1; }

# 1) Existing migrations must never change (applied history is immutable).
changed="$(git diff --name-status --no-renames "$BASE"...HEAD -- "$DIR" | grep -v '^A' || true)"
if [[ -n "$changed" ]]; then
  err "Existing migration files were modified or deleted. Never edit an applied migration; add a new one instead."
  echo "$changed"
fi

# 2) At most one new migration folder per PR (not for release PRs, see above).
new_dirs="$(git diff --name-only --diff-filter=A "$BASE"...HEAD -- "$DIR" | grep 'migration\.sql$' | xargs -r -n1 dirname | sort -u || true)"
count=0; [[ -n "$new_dirs" ]] && count="$(echo "$new_dirs" | wc -l | tr -d ' ')"
if [[ "$count" -gt 1 && "$release" -eq 1 ]]; then
  echo "Release PR (develop -> main): skipping the one-migration-per-PR count ($count new migrations)."
elif [[ "$count" -gt 1 ]]; then
  err "This PR adds $count migrations. Keep one migration per PR."
  echo "$new_dirs"
fi

# 3) Forbidden / risky SQL in the new migration(s).
for d in $new_dirs; do
  f="$d/migration.sql"
  if grep -qi 'ON DELETE CASCADE' "$f"; then err "$f: ON DELETE CASCADE is not allowed (see docs/architecture.md §5.2 / schema README)."; fi
  if grep -q 'CREATE TABLE "_' "$f"; then err "$f: hidden implicit many-to-many table (CREATE TABLE \"_...\"). Use an explicit join model."; fi
  if grep -Eqi '^[[:space:]]*(DROP TABLE|DROP COLUMN|ALTER TABLE .* DROP COLUMN)' "$f"; then
    echo "::warning::$f contains DROP. Make sure data loss is intended and a maintainer has reviewed it."
  fi
done

if [[ "$fail" -ne 0 ]]; then exit 1; fi
echo "Migration guard passed ($count new migration)."
