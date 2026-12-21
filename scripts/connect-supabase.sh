#!/bin/bash
# Saves the Supabase access token for this project in this Mac's Keychain (never in a file or in chat).
# Run in Terminal:  bash scripts/connect-supabase.sh
set -euo pipefail
echo "Paste the Supabase access token (it won't show as you paste), then press Return:"
read -rs TOKEN
[[ "$TOKEN" == sbp_* ]] || { echo "That doesn't look like a Supabase token (it starts with sbp_). Nothing saved."; exit 1; }
security add-generic-password -U -a "$USER" -s atom-accounts-supabase -w "$TOKEN"
echo "Saved in the Keychain as 'atom-accounts-supabase'. You can close this window."
