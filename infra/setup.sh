#!/usr/bin/env bash
# One-time owner setup for hosting Shoresh at https://shoresh.moedim.dev.
# Creates the resource group, the Static Web App, the DNS record, the custom domain and the
# GitHub sign-in identities from infra/setup.bicep, then stores their IDs as GitHub
# repository variables. Safe to run again.
#
# Usage: infra/setup.sh [--what-if]
#   --what-if  preview only: changes nothing in Azure or GitHub.
# Needs: az (az login) and gh (gh auth login), run from a working copy of this repository,
# by someone who may create resources and role assignments (Owner).
# The site's deployment token is never read or printed.
set -euo pipefail

usage="usage: infra/setup.sh [--what-if]"
WHAT_IF=0
case "$#:${1:-}" in
  0:) ;;
  1:--what-if) WHAT_IF=1 ;;
  *) echo "$usage" >&2; exit 2 ;;
esac

# These match infra/setup.bicepparam.
LOCATION="eastus2"
RG="rg-shoresh"
SITE="swa-shoresh"
ZONE="moedim.dev"
ZONE_RG="moedim-rg"
RECORD="shoresh"
HERE="$(cd "$(dirname "$0")" && pwd)"

stop() { echo "Stopped: $*" >&2; exit 1; }
cd "$HERE" # gh reads {owner}/{repo} from the current folder

command -v az >/dev/null 2>&1 || stop "the Azure CLI (az) is not installed."
command -v gh >/dev/null 2>&1 || stop "the GitHub CLI (gh) is not installed."
az account show >/dev/null 2>&1 || stop "az is not signed in. Run: az login"
gh auth status >/dev/null 2>&1 || stop "gh is not signed in. Run: gh auth login"

sub_name=$(az account show --query name --output tsv)
sub_id=$(az account show --query id --output tsv)
tenant_id=$(az account show --query tenantId --output tsv)
echo "Active Azure subscription: $sub_name"

az network dns zone show --resource-group "$ZONE_RG" --name "$ZONE" --output none >/dev/null 2>&1 \
  || stop "DNS zone $ZONE (resource group $ZONE_RG) is not in this subscription. Switch with: az account set --subscription <name>"

prefix=$(gh api "repos/{owner}/{repo}/actions/oidc/customization/sub" --jq .sub_claim_prefix 2>/dev/null || true)
if [ -z "$prefix" ] || [ "$prefix" = "null" ]; then
  stop "GitHub returned no sub_claim_prefix for this repository. Check that gh is signed in with admin rights on it."
fi

# An existing record is fine only when it already points at this site.
# Listing succeeds with no output when there is no such record, so a failed lookup stops the script.
existing=$(az network dns record-set cname list --resource-group "$ZONE_RG" --zone-name "$ZONE" \
  --query "[?name=='$RECORD'].[CNAMERecord.cname || cnameRecord.cname || 'an unknown target'] | []" --output tsv) \
  || stop "could not read the DNS records of $ZONE, so an existing $RECORD record cannot be ruled out."
if [ -n "$existing" ]; then
  host=$(az staticwebapp show --name "$SITE" --resource-group "$RG" --query defaultHostname --output tsv 2>/dev/null || true)
  if [ -z "$host" ] || [ "${existing%.}" != "${host%.}" ]; then
    stop "a CNAME $RECORD.$ZONE already exists and points to ${existing%.}, not to the $SITE default host. Remove or fix it first."
  fi
fi

export GITHUB_SUBJECT_PREFIX="$prefix"

if [ "$WHAT_IF" = "1" ]; then
  echo "Preview only (--what-if): nothing is changed in Azure or GitHub."
  az deployment sub what-if \
    --location "$LOCATION" \
    --name "shoresh-setup-preview" \
    --template-file "$HERE/setup.bicep" \
    --parameters "$HERE/setup.bicepparam"
  exit 0
fi

echo "Deploying infra/setup.bicep ..."
if ! ids=$(az deployment sub create \
  --location "$LOCATION" \
  --name "shoresh-setup-$(date +%Y%m%d%H%M%S)" \
  --template-file "$HERE/setup.bicep" \
  --parameters "$HERE/setup.bicepparam" \
  --query "[properties.outputs.deployClientId.value, properties.outputs.planClientId.value]" \
  --output tsv); then
  echo "The deployment failed; no GitHub variables were written." >&2
  echo "If the custom domain step failed, DNS caching can delay it for up to an hour." >&2
  echo "Wait, then run infra/setup.sh again: it is safe to re-run." >&2
  exit 1
fi
deploy_id=$(printf '%s\n' "$ids" | sed -n 1p)
plan_id=$(printf '%s\n' "$ids" | sed -n 2p)
[ -n "$deploy_id" ] && [ -n "$plan_id" ] || stop "the deployment returned no client IDs; no GitHub variables were written."

# Client IDs are not secrets. The installed gh has no `variable` command, so use the API.
set_variable() {
  local var_name="$1" var_value="$2"
  if gh api "repos/{owner}/{repo}/actions/variables/$var_name" >/dev/null 2>&1; then
    gh api --method PATCH "repos/{owner}/{repo}/actions/variables/$var_name" -f name="$var_name" -f value="$var_value" >/dev/null
  else
    gh api --method POST "repos/{owner}/{repo}/actions/variables" -f name="$var_name" -f value="$var_value" >/dev/null
  fi
  echo "GitHub variable set: $var_name"
}
set_variable AZURE_TENANT_ID "$tenant_id"
set_variable AZURE_SUBSCRIPTION_ID "$sub_id"
set_variable AZURE_DEPLOY_CLIENT_ID "$deploy_id"
set_variable AZURE_PLAN_CLIENT_ID "$plan_id"

echo "Done. Site: https://$RECORD.$ZONE"
