#!/usr/bin/env bash
# Create (or update) the Shoresh Azure Static Web App from infra/main.bicep, then store its
# deployment secret as the GitHub repository secret that the publish workflow reads.
#
# Usage: SWA_NAME=<name> infra/deploy.sh <resource-group> [location]
#   location: a Free-plan region (centralus, eastus2, eastasia, westeurope, westus2); default eastus2.
#   SET_SECRET=0 skips the GitHub step (default 1).
# Needs: az (signed in with `az login`); gh (signed in with `gh auth login`, run inside this repo) when SET_SECRET=1.
# Nothing in this script prints the deployment secret; it goes from az straight into gh through a pipe.
set -euo pipefail

usage="usage: SWA_NAME=<name> infra/deploy.sh <resource-group> [location]"
RG="${1:?$usage}"
: "${SWA_NAME:?set SWA_NAME to the Static Web App name. $usage}"
LOCATION="${2:-eastus2}"
SET_SECRET="${SET_SECRET:-1}"
HERE="$(cd "$(dirname "$0")" && pwd)"

# main.bicepparam reads both values from the environment.
export SWA_NAME
export SWA_LOCATION="$LOCATION"

az group create --name "$RG" --location "$LOCATION" --output none

url=$(az deployment group create \
  --resource-group "$RG" \
  --name "shoresh-swa-$(date +%Y%m%d%H%M%S)" \
  --template-file "$HERE/main.bicep" \
  --parameters "$HERE/main.bicepparam" \
  --query properties.outputs.url.value --output tsv)

echo "Static Web App $SWA_NAME is ready at $url"

if [ "$SET_SECRET" = "1" ]; then
  # Make sure the site exists before reading its secret, so gh never receives an empty value.
  az staticwebapp show --name "$SWA_NAME" --resource-group "$RG" --output none
  az staticwebapp secrets list --name "$SWA_NAME" --resource-group "$RG" --query properties.apiKey --output tsv | gh secret set AZURE_STATIC_WEB_APPS_API_TOKEN
  echo "GitHub repository secret stored for the publish workflow. Push to main, or run the workflow by hand, to publish."
else
  echo "SET_SECRET=0: GitHub secret not changed."
fi
