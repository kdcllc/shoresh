// Storage and application settings for the Shoresh accounts API. Deployed by infra/setup.bicep into
// the site's resource group; GitHub never applies it, so a deploy from GitHub leaves the settings alone.
//   - one storage account (Tables) for the learners' synced data
//   - the site's appsettings: the four settings the API needs (see api/src/functions/health.ts)
// No outputs: nested-deployment outputs are stored in ARM deployment history, and the settings hold keys.

@description('Region for the storage account.')
param location string = resourceGroup().location

@description('Name of the existing Static Web App.')
param siteName string

@description('Custom domain of the site, for example shoresh.moedim.dev. The API only accepts requests from this origin.')
param customDomain string

@description('Resource group of the existing Communication Services resource.')
param emailResourceGroup string

@description('Name of the existing Communication Services resource.')
param communicationServiceName string

@description('Address the API sends sign-in codes from, for example shoresh@moedim.dev.')
param senderAddress string

// stshoresh + 13 characters = 22, inside the 24-character limit for storage account names.
var storageName = 'stshoresh${uniqueString(resourceGroup().id)}'

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  kind: 'StorageV2'
  sku: {
    name: 'Standard_LRS'
  }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
  }
}

resource site 'Microsoft.Web/staticSites@2024-04-01' existing = {
  name: siteName
}

resource acs 'Microsoft.Communication/communicationServices@2023-04-01' existing = {
  name: communicationServiceName
  scope: resourceGroup(emailResourceGroup)
}

// Writing these settings replaces all of the site's settings, so it drops ADMIN_EMAILS (the admin
// list). It is not declared here on purpose: the "Admin access" workflow sets it from a GitHub
// secret, and infra/setup.sh starts that workflow after this template is applied.
resource appSettings 'Microsoft.Web/staticSites/config@2024-04-01' = {
  parent: site
  name: 'appsettings'
  properties: {
    TABLES_CONNECTION_STRING: 'DefaultEndpointsProtocol=https;AccountName=${storage.name};AccountKey=${storage.listKeys().keys[0].value};EndpointSuffix=${environment().suffixes.storage}'
    ACS_CONNECTION_STRING: acs.listKeys().primaryConnectionString
    ACS_SENDER_ADDRESS: senderAddress
    APP_BASE_URL: 'https://${customDomain}'
  }
}
