#!/usr/bin/env bash
# Applies the admin list to the Shoresh site: sets the one API setting ADMIN_EMAILS from the
# environment, or removes it when the list is empty. No other setting is read or changed.
# Safe to run again. Run by .github/workflows/deploy.yml and .github/workflows/admin-access.yml.
#
# Usage: ADMIN_EMAILS="a@example.com,b@example.com" infra/admin-emails.sh
#   ADMIN_EMAILS  addresses separated by commas, semicolons or white space (default: none)
#   SITE_NAME     the Static Web App (default: swa-shoresh); its resource group is rg-shoresh
# Needs: az, signed in as the deploy identity. Takes no arguments.
# No address is ever printed. On GitHub each one is first registered with ::add-mask:: so the log
# hides it, because GitHub masks only the whole secret and not the parts of it.
set -euo pipefail

[ "$#" -eq 0 ] || { echo "usage: infra/admin-emails.sh (no arguments; reads ADMIN_EMAILS)" >&2; exit 2; }

RG="rg-shoresh" # matches infra/setup.bicepparam
SITE="${SITE_NAME:-swa-shoresh}"
RAW="${ADMIN_EMAILS:-}"

# Split on commas, semicolons and white space (new lines too), lower-case, drop empty parts.
parts=()
read -r -d '' -a parts < <(printf '%s' "$RAW" | tr ',;' '  ' | tr '[:upper:]' '[:lower:]' | tr -s '[:space:]' ' ' && printf '\0') || true

if [ "${GITHUB_ACTIONS:-}" = "true" ]; then
  for part in ${parts[@]+"${parts[@]}"}; do echo "::add-mask::$part"; done
fi

# Check every address before anything changes; name only the position, never the text.
admins=()
position=0
for part in ${parts[@]+"${parts[@]}"}; do
  position=$((position + 1))
  if ! [[ "$part" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; then
    echo "Stopped: address $position in ADMIN_EMAILS is not a valid email address." >&2
    exit 1
  fi
  seen=0
  for known in ${admins[@]+"${admins[@]}"}; do [ "$known" = "$part" ] && seen=1; done
  [ "$seen" = "1" ] || admins+=("$part")
done

if [ "${#admins[@]}" -gt 0 ]; then
  list=$(IFS=,; printf '%s' "${admins[*]}")
  # The address list is in the arguments, so az's own messages are not shown.
  status=0
  az staticwebapp appsettings set --name "$SITE" --resource-group "$RG" --setting-names "ADMIN_EMAILS=$list" --output none 2>/dev/null || status=$?
  if [ "$status" -ne 0 ]; then
    echo "Stopped: az could not set ADMIN_EMAILS (exit status $status)." >&2
    exit "$status"
  fi
  echo "Admin list set: ${#admins[@]} admin(s)."
else
  # Only the names are read, never the values.
  status=0
  names=$(az staticwebapp appsettings list --name "$SITE" --resource-group "$RG" --query 'keys(properties)' --output tsv) || status=$?
  if [ "$status" -ne 0 ]; then
    echo "Stopped: az could not read the setting names (exit status $status)." >&2
    exit "$status"
  fi
  if grep -qxF "ADMIN_EMAILS" <<<"$names"; then
    az staticwebapp appsettings delete --name "$SITE" --resource-group "$RG" --setting-names ADMIN_EMAILS --output none 2>/dev/null || status=$?
    if [ "$status" -ne 0 ]; then
      echo "Stopped: az could not remove ADMIN_EMAILS (exit status $status)." >&2
      exit "$status"
    fi
  fi
  echo "No admins: ADMIN_EMAILS is not set on the site."
fi
