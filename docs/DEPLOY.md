# Deploying Shoresh to Azure Static Web Apps

Shoresh is a static PWA: `npm run build` writes everything to `dist/`, and Azure Static Web
Apps serves it. There is no backend, database or account in Azure; each learner's data stays
in their own browser.

Nothing in this repository creates Azure resources on its own. You run the steps below when
you decide to host the app.

## What is in the repository

| Path | What it does |
|------|--------------|
| `infra/main.bicep` | Creates one `Microsoft.Web/staticSites` resource (Free plan by default). It outputs `name`, `defaultHostname` and `url`, never the deployment token. |
| `infra/main.bicepparam` | Parameters for the template. The site name comes from the `SWA_NAME` environment variable, so no name is committed. |
| `infra/deploy.sh` | Creates the resource group, deploys the template, then stores the site's deployment token as the GitHub secret `AZURE_STATIC_WEB_APPS_API_TOKEN` (piped straight from `az` into `gh`, never printed). |
| `public/staticwebapp.config.json` | Hosting rules: SPA fallback to `/index.html`, no-cache for the service worker, `index.html` and the manifest, long-lived caching for `/assets/*`, security headers and a Content Security Policy. The build copies it into `dist/`; the service worker does not precache it. |
| `.github/workflows/ci.yml` | Lint, type-check, test and build on every pull request and every push to `main`. |
| `.github/workflows/azure-static-web-apps.yml` | On every push to `main` (or a manual run), tests and builds, then uploads `dist/` with `Azure/static-web-apps-deploy` (pinned to a fixed commit of v1). The upload is skipped until the secret exists, so the workflow passes before Azure is set up. |

## Prerequisites

- An Azure subscription.
- The Azure CLI (`az`), with the Bicep support it installs on first use.
- The GitHub CLI (`gh`), signed in to the account that owns this repository.
- This repository pushed to GitHub (the secret is set on the repository that `gh` sees from
  your working copy).

## Deploy

Run these from the repository root. Pick a resource group name and a site name; the site
name becomes part of the default `*.azurestaticapps.net` address.

```bash
az login
gh auth login
SWA_NAME=<your-site-name> infra/deploy.sh <your-resource-group>
```

Optional:

- A second argument picks the region, one of the Free-plan regions `centralus`, `eastus2`
  (default), `eastasia`, `westeurope`, `westus2`:
  `SWA_NAME=<your-site-name> infra/deploy.sh <your-resource-group> westeurope`
- `SET_SECRET=0` creates the site but leaves the GitHub secret alone.

The script prints the site's address. Then push to `main`, or run the
"Publish to Azure Static Web Apps" workflow by hand from the Actions tab, to publish the
app. Open the address on a phone and add it to the home screen to install it.

To run the template without the script:

```bash
SWA_NAME=<your-site-name> az deployment group create -g <your-resource-group> -f infra/main.bicep -p infra/main.bicepparam
```

## What it costs

- **Free plan** (the default): $0 per month. Its limits include 100 GB of bandwidth per
  month and 250 MB of storage per environment, which is far more than Shoresh needs.
- **Standard plan**: a paid plan with a monthly charge per app; for the current price see the
  Azure pricing page for Static Web Apps. Choose it only by deploying with `sku` set to
  `Standard` (edit `infra/main.bicepparam`).

## Add a custom domain later

1. At your DNS provider, add a CNAME record from your domain (for example
   `hebrew.example.com`) to the site's default host name (the address the script printed,
   without `https://`).
2. Attach it to the site:

   ```bash
   az staticwebapp hostname set -n <your-site-name> -g <your-resource-group> --hostname hebrew.example.com
   ```

3. Azure validates the CNAME and issues a free TLS certificate. This can take a few minutes.

## Remove everything

Deleting the resource group deletes the Static Web App and everything in it:

```bash
az group delete --name <your-resource-group>
gh secret delete AZURE_STATIC_WEB_APPS_API_TOKEN
```

After that the publish workflow skips its upload again. Learners' words stay in their own
browsers; export them from Settings first if you want a copy.
