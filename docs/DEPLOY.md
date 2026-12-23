# Deploying Shoresh to Azure Static Web Apps

Shoresh is a static PWA: `npm run build` writes everything to `dist/`, and Azure Static Web
Apps serves it at <https://shoresh.moedim.dev>. The same site runs a small API (`api/`) for
sign-in, sync and the Pealim lookup. Azure Table storage holds the accounts and the synced
words, and Azure Communication Services sends the sign-in codes by email.

Anyone with the link can open the site. `public/robots.txt` asks search engines not to index
it. Each learner's words live in their own browser. When a learner signs in, the words, reviews,
stories and learners sync to the account's Table storage.

Bicep creates the Azure resources and GitHub Actions deploys the app. The only manual step is
a one-time setup by the repository owner. Naming an admin is optional: see
[Admin access](#admin-access).

## What is in the repository

| Path | What it does |
|------|--------------|
| `infra/main.bicep` | The Static Web App (`swa-shoresh`) and, when `customDomain` is set, its custom domain. Outputs `name`, `defaultHostname` and `url`, never the deployment token. |
| `infra/main.bicepparam` | Literal parameters for `main.bicep`: name, region (`eastus2`), `sku` (`Free`) and `customDomain`. GitHub applies it as it is. |
| `infra/setup.bicep` | One-time owner setup at subscription scope: the resource group `rg-shoresh`, the site, the `shoresh` CNAME, the custom domain, the GitHub identities, the sender `shoresh@moedim.dev` (in `rg-trip-planner`), and the storage account with the site's four API settings. Writing them replaces all of the site's settings, so `ADMIN_EMAILS` is dropped until the "Admin access" workflow puts it back. |
| `infra/setup.bicepparam` | Parameters for `setup.bicep`. The GitHub subject prefix comes from the environment, set by `setup.sh`. |
| `infra/modules/dns-record.bicep` | One CNAME record in the existing `moedim.dev` zone. Nothing else in the zone is touched. |
| `infra/modules/github-access.bicep` | The two GitHub identities, their sign-in rules and their roles. |
| `infra/modules/account-service.bicep` | The storage account (Table service) and the site's four API settings. Only the owner applies it; GitHub never does. It replaces all of the site's settings, so `ADMIN_EMAILS` is dropped until the workflow puts it back. |
| `infra/modules/email-sender.bicep` | One sender username (`shoresh`) on the existing `moedim.dev` email domain. Nothing else in the email service is touched. |
| `api/` | The API: sign-in, account, sync, Pealim lookup and `GET /api/health`. The build writes the deployable copy to `api/deploy`. |
| `infra/setup.sh` | Checks the email domain, runs `setup.bicep`, then stores the four IDs as GitHub repository variables and starts the "Admin access" workflow. Safe to run again. |
| `infra/admin-emails.sh` | Sets the one API setting `ADMIN_EMAILS` from the environment, or removes it when the list is empty. It changes no other setting and prints no address. Run by `deploy.yml` and `admin-access.yml`. |
| `scripts/smoke-check.ts` | After a deploy, checks that the live site serves this build: `index.html` and `sw.js` match `dist/` exactly, an app route opens, the manifest has the right type, the Content Security Policy header is present and `GET /api/health` answers `ok: true` for this build. Usage: `node scripts/smoke-check.ts <base-url> <dist-dir> [--attempts N] [--delay-ms N]`. Exit 0 healthy, 1 check failed, 2 usage error. |
| `public/staticwebapp.config.json` | Hosting rules: SPA fallback to `/index.html`, no-cache for the service worker, `index.html` and the manifest, long-lived caching for `/assets/*`, security headers and a Content Security Policy, which also allows the hosts Microsoft Clarity needs, `https://*.clarity.ms` and `https://c.bing.com`. The build copies it into `dist/`. |
| `.github/workflows/ci.yml` | Lint, type-check, test and build the app and the API on every pull request. `deploy.yml` also calls it, and then it uploads `dist` and the built API (`api/deploy`) as artifacts. |
| `.github/workflows/infra-preview.yml` | On pull requests that touch `infra/`, compiles the Bicep files and writes a what-if preview to the run summary. |
| `.github/workflows/deploy.yml` | On every push to `main` (or a manual run): checks, applies `infra/main.bicep`, applies the admin list, uploads `dist/` and the API, and verifies the live site. |
| `.github/workflows/admin-access.yml` | "Admin access": run by hand on `main`, applies the admin list from the secret `ADMIN_EMAILS` without a deploy. It never runs at the same time as a deploy. |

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
3. **Publish and verify the app**: checks that the site has the four API settings (it reads
   only their names), runs **Apply the admin list** (`infra/admin-emails.sh`, see
   [Admin access](#admin-access)), reads the site's deployment token at run time (masked, never
   stored), uploads `dist/` and the built API (`api_location` is `api/deploy`) with
   `Azure/static-web-apps-deploy`, then runs the smoke check. The run stops before publishing
   if a setting is missing; the owner must run `infra/setup.sh`, then re-run the workflow. It
   also stops before publishing if the admin list cannot be applied. The run fails if the live
   site does not serve that exact build or its API does not answer.

Runs never overlap and a running deploy is not cancelled. A run waiting behind another can
show as cancelled when a newer merge takes its place; the newest merge still deploys. "Admin
access" waits in the same queue, also when `infra/setup.sh` starts it. If it starts while a deploy
is waiting, that deploy is cancelled: run **Deploy** on `main` from the Actions tab afterwards.

## Which changes GitHub applies, and which need the owner

- GitHub applies changes to `infra/main.bicep` and `infra/main.bicepparam` by itself on merge.
  The name, region and domain are repeated in `infra/setup.bicepparam` and `infra/setup.sh`, so
  keep them the same. For a new domain in the `moedim.dev` zone, change all three files and re-run
  `infra/setup.sh` before you merge; without its CNAME the deploy fails. An existing site cannot
  take a new name or region: remove everything (see below), then set up again.
- GitHub applies the API setting `ADMIN_EMAILS` by itself, from the repository secret of the same
  name (see [Admin access](#admin-access)).
- The owner must re-run `infra/setup.sh` for changes to DNS, the GitHub identities, their
  sign-in rules or their roles, the storage account, the four API settings or the email sender (`infra/setup.bicep`, `infra/setup.bicepparam` and
  `infra/modules/`, which includes `infra/modules/account-service.bicep` and
  `infra/modules/email-sender.bicep`). The workflows never apply these files, and the deploy
  identity has no rights on DNS or roles.

## First-time setup (owner)

Prerequisites:

- Azure CLI (`az`), signed in with `az login`, with the Bicep support it installs on first use.
- GitHub CLI (`gh`), signed in with `gh auth login`, with admin rights on this repository.
- An Azure account that may create resources and role assignments (Owner) in the subscription
  that holds the `moedim.dev` DNS zone (resource group `moedim-rg`).
- A working copy of this repository, so `gh` sees which repository to use.
- The Azure CLI extension `communication`: `az extension add -n communication`.
- The email domain `moedim.dev` must already be verified and linked to the Communication
  Services resource in the active subscription (resource group `rg-trip-planner`). `setup.sh`
  checks this first and stops if it is not.

Preview, then apply, from the root of the working copy:

```bash
infra/setup.sh --what-if   # preview only: changes nothing in Azure or GitHub
infra/setup.sh
```

`setup.sh` uses the active `az` subscription, so do not switch it in another terminal during a
run. It stops with a message if the DNS zone is not in that subscription, if the email domain is
missing, not verified or not linked, or if a `shoresh` CNAME already exists and points somewhere
else.

Do not share the `--what-if` output: it may show the API settings.

It creates the resource group, the site, the `shoresh` CNAME, the custom domain, the two
identities, a storage account with the Table service and the sender `shoresh@moedim.dev`
(in `rg-trip-planner`). It writes exactly four API settings on the site: `TABLES_CONNECTION_STRING`,
`ACS_CONNECTION_STRING`, `ACS_SENDER_ADDRESS` and `APP_BASE_URL`. Running it again writes them
again, so a value you changed by hand is replaced. Writing them replaces all of the site's
settings, so `ADMIN_EMAILS` is dropped. It then sets the four repository variables. If
the custom domain step fails, DNS caching can delay it for up to an hour; wait and run it again.
After setup, the first merge to `main` publishes the app.

The last step of `setup.sh` starts the "Admin access" workflow on `main`, which puts the admin
list back. If it cannot start it, for example on a first setup when the workflow is not on `main`
yet, it prints `Could not start the "Admin access" workflow. The next deploy, or running "Admin
access" by hand, applies the admin list.` and still finishes.

### After the first deploy

- Sign in at <https://shoresh.moedim.dev>. Sign-in works only at the custom domain, not at the
  `azurestaticapps.net` address, because the API refuses sign-in and other changes sent from any
  origin but the custom domain (`APP_BASE_URL`).
- Check that the limit on codes per network address sees each visitor's own address. The API
  reads it from the last address in the `x-forwarded-for` header.
- Look up a word in the app and check that Pealim answers from Azure.

## Admin access

An admin can open the admin page and see who has an account and how much they use Shoresh. An
admin is a signed-in account whose email address is in the API setting `ADMIN_EMAILS`. The
setting comes from the GitHub repository secret of the same name. It is a secret and not a
variable because this repository is public.

Set it from the root of the working copy:

```bash
gh secret set ADMIN_EMAILS
```

`gh` asks for the value, so the addresses stay out of your shell history. Separate several
addresses with commas, semicolons or white space. Capitals do not matter.

Every deploy applies the list. To apply it without a deploy, run **Admin access** on `main`
from the Actions tab. An empty or missing secret means nobody is an admin. To remove someone,
change the secret and run the workflow. An address that is not a valid email address stops the
run before the setting changes; the message gives its position in the list, not its text.

To check that it worked, read the last line of the **Apply the admin list** step: `Admin list
set: N admin(s).`, or `No admins: ADMIN_EMAILS is not set on the site.` Then sign in as an
admin: **Settings** shows the **Admin** card.

After the first real run, check that the four other settings are still there. This prints only
the names, no values:

```bash
az staticwebapp appsettings list --name swa-shoresh --resource-group rg-shoresh --query 'keys(properties)'
```

GitHub applies only this one setting, not all of `setup.sh`. Setup creates role assignments and
federated identities, so running it in CI would need an identity with Owner rights, and anyone
able to push to `main` could use that identity.

## Microsoft Clarity

The app records how it is used with [Microsoft Clarity](https://clarity.microsoft.com/). The
project id is `CLARITY_PROJECT_ID` in `src/state/clarity.ts`. Clarity starts only in a production
build whose host is not `localhost`, `127.0.0.1` or `[::1]`, so tests and runs on those hosts
never send anything. A production build opened under any other address does record, except when
the page is loaded at `/admin` or below: then Clarity does not start, and it stays off in that
browser tab until the tab is closed, so going back to an admin page is not recorded either. The
**Admin** link in Settings is a full page load for the same reason. This needs the browser's
session storage; if that is blocked or cleared, a reload on another screen followed by Back can
show an admin page while Clarity runs, with its text masked but not its address.

- `index.html` sets `data-clarity-mask="true"`, so all text on the page is masked. Microsoft
  says this attribute overrides the masking settings in the Clarity dashboard
  ([Mask content](https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-masking)).
  Do not unmask anything under **Settings → Masking → Mask by element** in the dashboard. The
  dashboard's masking mode (**Settings → Masking → Masking mode**; Strict masks all page content)
  is not what keeps the text hidden here.
- Visitors are not asked, and the app sends no consent signal. Microsoft says that since
  October 31, 2025 a valid consent signal is required for full functionality of Clarity features
  for visits from the EEA, the UK and Switzerland, and that Clarity sets cookies there only after
  it receives one
  ([Consent Mode](https://learn.microsoft.com/en-us/clarity/setup-and-installation/consent-mode)).
  The app's notice says Clarity can set cookies.
- Clarity records the position and target of taps through listeners on `document`. The on-screen
  Hebrew keyboard stops the ones aimed at its keys and panel on `window` while it is open
  (`src/components/HebrewKeyboard.tsx`), because on a fixed key layout taps would spell out what
  is typed. This was checked against clarity-js 0.8.78; the published script can be another
  version. Code around the keyboard that needs these events listens on `window` in the capture
  phase.
- The tests never reach Microsoft's real servers. On the first day after the deploy, open the
  Clarity dashboard and check that recordings arrive and that no text is readable in them.
  Also type a word with the on-screen keyboard and check that the recording shows no taps on
  keys.

To remove it, delete the `startClarity` call in `src/main.tsx`, `src/state/clarity.ts`, the
`@microsoft/clarity` package, the two hosts from the policy in `public/staticwebapp.config.json`,
`data-clarity-mask` in `index.html`, the usage notice (`src/features/welcome/UsageRecording.tsx`
and where it is shown) and their tests.

## How GitHub signs in to Azure

GitHub signs in with OpenID Connect. No Azure secret is stored in GitHub; `gh secret list`
shows only `ADMIN_EMAILS`, once you have set it. The four repository variables are IDs, not secrets: `AZURE_TENANT_ID`,
`AZURE_SUBSCRIPTION_ID`, `AZURE_DEPLOY_CLIENT_ID` and `AZURE_PLAN_CLIENT_ID`.

| Identity | Signs in for | Can do |
|----------|--------------|--------|
| `id-shoresh-deploy` | Runs on `refs/heads/main` only | Contributor on `rg-shoresh`: apply `infra/main.bicep`, read the deployment token, read the API settings' names, set or remove `ADMIN_EMAILS` and upload the app. |
| `id-shoresh-plan` | Pull request runs only | A custom role on `rg-shoresh`: read everything and run what-if and validate. It cannot change resources or read the deployment token. |

Contributor on `rg-shoresh` lets the deploy identity change any resource in that group, including
the two identities' own sign-in rules. It can also read the storage account's key and the API
settings, which hold the storage and email keys and the admin addresses. It cannot change roles, or anything outside the
group.

## If a deploy fails

- Open the failed run in the Actions tab and read the failing step. Fix the cause and merge
  again, or re-run the run.
- Re-run only the newest run; an older one would publish an older build.
- The `dist` and `api` artifacts are kept for one day. After that, re-run the whole workflow, not only the failed job.
- If the smoke check failed, the upload finished but the live site did not pass, even after 30
  attempts 10 seconds apart. The end of the step's log lists each problem. If the site is still
  serving an older build, re-run the workflow; otherwise fix the listed problem and merge again.
  A `/api/health` problem means the API did not answer `ok: true`: it answers 503 when an API
  setting is missing, so check the four settings first.

## Roll back

Revert the merge commit on `main`. The next run redeploys the previous build, the app and the API
together. Words already synced to Table storage are not rolled back.

Reverting the merge that first added this hosting removes `deploy.yml`, so nothing
redeploys. Remove the hosting instead (see below).

## What it costs

The site costs what its plan says. The account service adds two usage-based items; this
repository states no prices for them.

- **Static Web Apps, Free plan** (the default): $0 per month. Its limits include 100 GB of
  bandwidth per month and 250 MB of storage per environment, which is far more than Shoresh
  needs.
- **Standard plan**: a paid plan with a monthly charge per app; for the current price see the
  Azure pricing page for Static Web Apps. To move to it, change `sku` in
  `infra/main.bicepparam` and merge. Re-running `infra/setup.sh` afterwards resets the site to
  Free until the next deploy.
- **Table storage**: the storage account is billed by what it stores and how often it is used.
- **Email**: Azure Communication Services bills each sign-in email sent. The email service is
  announced to retire on 2028-09-30.

## Rotating keys

The API settings hold the storage account key and the Communication Services key. To rotate one,
renew the storage account's `key1` or the Communication Services primary key in the portal or
the Azure CLI, then re-run `infra/setup.sh`. The settings read `keys[0]` and the primary
connection string, so sign-in and sync fail between renewing the key and re-running `setup.sh`.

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

4. Delete the resource group. This removes the site, both identities and the storage account, so
   every account and every synced word is deleted too:

   ```bash
   az group delete --name rg-shoresh
   ```

5. Remove the `shoresh` sender username from the `moedim.dev` email domain in `rg-trip-planner`.
   The sender lives there, not in `rg-shoresh`, so deleting the resource group does not remove
   it. Remove it as its own step, in the portal or with the Azure CLI.

6. Delete the four repository variables:

   ```bash
   for v in AZURE_TENANT_ID AZURE_SUBSCRIPTION_ID AZURE_DEPLOY_CLIENT_ID AZURE_PLAN_CLIENT_ID; do
     gh api --method DELETE "repos/{owner}/{repo}/actions/variables/$v"
   done
   ```

7. Delete the admin list secret:

   ```bash
   gh secret remove ADMIN_EMAILS
   ```

The zone has a wildcard record, so after the `shoresh` CNAME is gone it sends
`shoresh.moedim.dev` to the blog's site. That site does not answer for this name, so visitors see a
certificate error or a 404 page, not Shoresh.

Then delete or disable `deploy.yml`, `infra-preview.yml` and `admin-access.yml`; they fail once
the hosting is gone. Learners' words also stay in their own browsers; export them from Settings first if you
want a copy.
