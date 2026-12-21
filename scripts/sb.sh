#!/bin/bash
# Runs the Supabase tool against Raveena's account, using the token saved by connect-supabase.sh.
# Usage: bash scripts/sb.sh <supabase command…>
set -euo pipefail
export SUPABASE_ACCESS_TOKEN="$(security find-generic-password -a "$USER" -s atom-accounts-supabase -w)"
exec "$HOME/.local/tools/supabase-cli/supabase" "$@"
