// Azure Static Web App that hosts the Shoresh PWA (the built dist/ folder).
// This template creates only the Static Web App resource. The site itself is published by
// .github/workflows/azure-static-web-apps.yml with the deployment token, not by this template.
//
// Deploy with infra/deploy.sh, or directly:
//   SWA_NAME=<your-static-web-app-name> az deployment group create -g <your-resource-group> -f infra/main.bicep -p infra/main.bicepparam
// The name has no default: infra/main.bicepparam reads it from the environment variable SWA_NAME.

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
    stagingEnvironmentPolicy: 'Enabled'
    enterpriseGradeCdnStatus: 'Disabled'
  }
}

output name string = site.name
output defaultHostname string = site.properties.defaultHostname
output url string = 'https://${site.properties.defaultHostname}'
// No deployment token is output here: it is a secret. infra/deploy.sh reads it with the
// Azure CLI and stores it directly as a GitHub secret.
