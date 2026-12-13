// Azure Static Web App that hosts the Shoresh PWA (the built dist/ folder), plus its custom domain.
// This template creates only the site and, when customDomain is set, that domain. The app itself is
// uploaded by the deploy workflow in .github/workflows, not by this template.
//
// infra/setup.bicep deploys this template once without a domain and once with it (the CNAME must
// exist first). GitHub Actions re-applies it with infra/main.bicepparam:
//   az deployment group create -g rg-shoresh -f infra/main.bicep -p infra/main.bicepparam

@description('Static Web App name (becomes part of the default *.azurestaticapps.net host name).')
param name string

@description('Region for the Static Web App resource. Free plan regions: centralus, eastus2, eastasia, westeurope, westus2.')
@allowed([
  'centralus'
  'eastus2'
  'eastasia'
  'westeurope'
  'westus2'
])
param location string = 'eastus2'

@description('Free: $0/month, 100 GB bandwidth per month, 250 MB per environment. Standard is a paid plan (see the Azure pricing page).')
@allowed([
  'Free'
  'Standard'
])
param sku string = 'Free'

@description('Custom domain for the site, for example shoresh.moedim.dev. Empty (the default) means no custom domain. Its CNAME record must already point at the default host name.')
param customDomain string = ''

@description('Tags applied to the Static Web App.')
param tags object = {
  app: 'shoresh'
  purpose: 'hebrew-learning-pwa'
}

resource site 'Microsoft.Web/staticSites@2024-04-01' = {
  name: name
  location: location
  tags: tags
  sku: {
    name: sku
    tier: sku
  }
  properties: {
    // public/staticwebapp.config.json (copied into dist/ by the build) is applied on every deploy.
    allowConfigFileUpdates: true
    // No preview sites for pull requests.
    stagingEnvironmentPolicy: 'Disabled'
    enterpriseGradeCdnStatus: 'Disabled'
  }
}

// Only declared when a custom domain is set. Azure checks the CNAME and issues the certificate.
resource domain 'Microsoft.Web/staticSites/customDomains@2024-04-01' = if (!empty(customDomain)) {
  parent: site
  name: customDomain
  properties: {
    validationMethod: 'cname-delegation'
  }
}

output name string = site.name
output defaultHostname string = site.properties.defaultHostname
output url string = empty(customDomain) ? 'https://${site.properties.defaultHostname}' : 'https://${customDomain}'
// No deployment token is output here: it is a secret.
