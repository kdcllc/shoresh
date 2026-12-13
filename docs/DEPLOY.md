# Deploying Shoresh to Azure Static Web Apps

Shoresh is a static PWA: `npm run build` writes everything to `dist/`, and Azure Static Web
Apps serves it at <https://shoresh.moedim.dev>. There is no backend, database or account in
Azure.

Anyone with the link can open the site. `public/robots.txt` asks search engines not to index
it. Each learner's data stays in their own browser; nothing is sent to Azure.

Bicep creates the Azure resources and GitHub Actions deploys the app. The only manual step is
a one-time setup by the repository owner.

## What is in the repository

| Path | What it does |
|------|--------------|
| `infra/main.bicep` | The Static Web App (`swa-shoresh`) and, when `customDomain` is set, its custom domain. Outputs `name`, `defaultHostname` and `url`, never the deployment token. |
| `infra/main.bicepparam` | Literal parameters for `main.bicep`: name, region (`eastus2`), `sku` (`Free`) and `customDomain`. GitHub applies it as it is. |
| `infra/setup.bicep` | One-time owner setup at subscription scope: the resource group `rg-shoresh`, the site, the `shoresh` CNAME, the custom domain and the GitHub identities. |
| `infra/setup.bicepparam` | Parameters for `setup.bicep`. The GitHub subject prefix comes from the environment, set by `setup.sh`. |
| `infra/modules/dns-record.bicep` | One CNAME record in the existing `moedim.dev` zone. Nothing else in the zone is touched. |
| `infra/modules/github-access.bicep` | The two GitHub identities, their sign-in rules and their roles. |
| `infra/setup.sh` | Runs `setup.bicep`, then stores the four IDs as GitHub repository variables. Safe to run again. |
| `scripts/smoke-check.ts` | After a deploy, checks that the live site serves this build: `index.html` and `sw.js` match `dist/` exactly, an app route opens, the manifest has the right type and the Content Security Policy header is present. Usage: `node scripts/smoke-check.ts <base-url> <dist-dir> [--attempts N] [--delay-ms N]`. Exit 0 healthy, 1 check failed, 2 usage error. |
| `public/staticwebapp.config.json` | Hosting rules: SPA fallback to `/index.html`, no-cache for the service worker, `index.html` and the manifest, long-lived caching for `/assets/*`, security headers and a Content Security Policy. The build copies it into `dist/`. |
| `.github/workflows/ci.yml` | Lint, type-check, test and build on every pull request. `deploy.yml` also calls it, and then it uploads `dist` as an artifact. |
| `.github/workflows/infra-preview.yml` | On pull requests that touch `infra/`, compiles the Bicep files and writes a what-if preview to the run summary. |
| `.github/workflows/deploy.yml` | On every push to `main` (or a manual run): checks, applies `infra/main.bicep`, uploads `dist/` and verifies the live site. |

## What happens on a pull request

- `CI` lints, type-checks, tests and builds.
- If the pull request touches `infra/` (or `infra-preview.yml`), `Infra preview` compiles the
  Bicep files and shows what `infra/main.bicep` would change. It changes nothing.

## What happens on a merge to `main`

`Deploy` runs these jobs in order. A failure in any of them stops the later jobs and makes the
run red.

1. **Check**: the same steps as `CI`.
2. **Apply infrastructure**: deploys `infra/main.bicep` with `infra/main.bicepparam` into
   `rg-shoresh`.
3. **Publish and verify the app**: reads the site's deployment token at run time (masked,
   never stored), uploads `dist/` with `Azure/static-web-apps-deploy`, then runs the smoke
   check. The run fails if the live site does not serve that exact build.

Runs never overlap and a running deploy is not cancelled. A run waiting behind another can
show as cancelled while the newest merge still deploys.

## Which changes GitHub applies, and which need the owner

- GitHub applies changes to `infra/main.bicep` and `infra/main.bicepparam` by itself on merge.
  The name, region and domain are repeated in `infra/setup.bicepparam` and `infra/setup.sh`, so
  keep them the same. For a new domain in the `moedim.dev` zone, change all three files and re-run
  `infra/setup.sh` before you merge; without its CNAME the deploy fails. An existing site cannot
  take a new name or region: remove everything (see below), then set up again.
- The owner must re-run `infra/setup.sh` for changes to DNS, the GitHub identities, their
  sign-in rules or their roles (`infra/setup.bicep`, `infra/setup.bicepparam` and
  `infra/modules/`). The workflows never apply these files, and the deploy identity has no rights
  on DNS or roles.

## First-time setup (owner)

Prerequisites:

- Azure CLI (`az`), signed in with `az login`, with the Bicep support it installs on first use.
- GitHub CLI (`gh`), signed in with `gh auth login`, with admin rights on this repository.
- An Azure account that may create resources and role assignments (Owner) in the subscription
  that holds the `moedim.dev` DNS zone (resource group `moedim-rg`).
- A working copy of this repository, so `gh` sees which repository to use.

Preview, then apply, from the root of the working copy:

```bash
infra/setup.sh --what-if   # preview only: changes nothing in Azure or GitHub
infra/setup.sh
```

`setup.sh` uses the active `az` subscription, so do not switch it in another terminal during a
run. It stops with a message if the DNS zone is not in that subscription, or if a `shoresh`
CNAME already exists and points somewhere else.

It creates the resource group, the site, the `shoresh` CNAME, the custom domain and the two
identities, then sets the four repository variables. If the custom domain step fails, DNS
caching can delay it for up to an hour; wait and run it again. After setup, the first merge to
`main` publishes the app.

## How GitHub signs in to Azure

GitHub signs in with OpenID Connect. No Azure secret is stored in GitHub; `gh secret list`
stays empty. The four repository variables are IDs, not secrets: `AZURE_TENANT_ID`,
`AZURE_SUBSCRIPTION_ID`, `AZURE_DEPLOY_CLIENT_ID` and `AZURE_PLAN_CLIENT_ID`.

| Identity | Signs in for | Can do |
|----------|--------------|--------|
| `id-shoresh-deploy` | Runs on `refs/heads/main` only | Contributor on `rg-shoresh`: apply `infra/main.bicep`, read the deployment token and upload the app. |
| `id-shoresh-plan` | Pull request runs only | A custom role on `rg-shoresh`: read everything and run what-if and validate. It cannot change resources or read the deployment token. |

Contributor on `rg-shoresh` lets the deploy identity change any resource in that group, including
the two identities' own sign-in rules. It cannot change roles, or anything outside the group.

## If a deploy fails

- Open the failed run in the Actions tab and read the failing step. Fix the cause and merge
  again, or re-run the run.
- Re-run only the newest run; an older one would publish an older build.
- `dist` is kept for one day. After that, re-run the whole workflow, not only the failed job.
- If the smoke check failed, the upload finished but the live site did not pass, even after 30
  attempts 10 seconds apart. The end of the step's log lists each problem. If the site is still
  serving an older build, re-run the workflow; otherwise fix the listed problem and merge again.

## Roll back

Revert the merge commit on `main`. The next run redeploys the previous build.

Reverting the merge that first added this hosting removes `deploy.yml`, so nothing
redeploys. Remove the hosting instead (see below).

## What it costs

- **Free plan** (the default): $0 per month. Its limits include 100 GB of bandwidth per
  month and 250 MB of storage per environment, which is far more than Shoresh needs.
- **Standard plan**: a paid plan with a monthly charge per app; for the current price see the
  Azure pricing page for Static Web Apps. To move to it, change `sku` in
  `infra/main.bicepparam` and merge. Re-running `infra/setup.sh` afterwards resets the site to
  Free until the next deploy.

## Remove everything

Do these in this order. They need the same rights as setup. Run them from the repository, with
the subscription that holds rg-shoresh active (check with `az account show`).

1. Delete the `shoresh` CNAME:

   ```bash
   az network dns record-set cname delete --resource-group moedim-rg --zone-name moedim.dev --name shoresh --yes
   ```

2. Delete the plan identity's role assignment. Read the value of `AZURE_PLAN_CLIENT_ID` with
   `gh api "repos/{owner}/{repo}/actions/variables/AZURE_PLAN_CLIENT_ID" --jq .value`:

   ```bash
   az role assignment delete --assignee <AZURE_PLAN_CLIENT_ID> --resource-group rg-shoresh
   ```

3. Delete its custom role:

   ```bash
   az role definition delete --name "Shoresh plan (read and what-if) rg-shoresh"
   ```

4. Delete the resource group. This removes the site and both identities:

   ```bash
   az group delete --name rg-shoresh
   ```

5. Delete the four repository variables:

   ```bash
   for v in AZURE_TENANT_ID AZURE_SUBSCRIPTION_ID AZURE_DEPLOY_CLIENT_ID AZURE_PLAN_CLIENT_ID; do
     gh api --method DELETE "repos/{owner}/{repo}/actions/variables/$v"
   done
   ```

The zone has a wildcard record, so after the `shoresh` CNAME is gone it sends
`shoresh.moedim.dev` to the blog's site. That site does not answer for this name, so visitors see a
certificate error or a 404 page, not Shoresh.

Then delete or disable `deploy.yml` and `infra-preview.yml`; they fail once the hosting is
gone. Learners' words stay in their own browsers; export them from Settings first if you want
a copy.
