// One-time owner setup for hosting Shoresh, run by infra/setup.sh at subscription scope:
//   1. the resource group
//   2. the Static Web App (main.bicep, no custom domain yet)
//   3. the CNAME record in the existing DNS zone, pointing at the site's default host name
//   4. the custom domain (main.bicep again), which needs the CNAME to exist
//   5. the GitHub identities and their roles (modules/github-access.bicep)
//   6. the sender address shoresh@<emailDomain> on the existing email domain (modules/email-sender.bicep)
//   7. the storage account and the site's application settings (modules/account-service.bicep)
// Only the one CNAME record in the zone and the one sender username are added; nothing else there is touched.
targetScope = 'subscription'

@description('Region for the resource group and the site.')
param location string = 'eastus2'

param resourceGroupName string = 'rg-shoresh'

@description('Static Web App name.')
param siteName string = 'swa-shoresh'

@description('Full custom domain, a name inside the DNS zone, for example shoresh.moedim.dev.')
param customDomain string

@description('Existing DNS zone, for example moedim.dev.')
param dnsZoneName string

@description('Resource group of the existing DNS zone.')
param dnsZoneResourceGroup string

@description('Subject prefix GitHub puts in its tokens (repository sub_claim_prefix).')
param githubSubjectPrefix string

@description('Resource group of the existing email service and Communication Services resource.')
param emailResourceGroup string

@description('Name of the existing email service.')
param emailServiceName string

@description('Name of the existing Communication Services resource.')
param communicationServiceName string

@description('Existing, verified email domain the sign-in codes are sent from, for example moedim.dev.')
param emailDomain string

// shoresh.moedim.dev in zone moedim.dev -> shoresh
var recordName = substring(customDomain, 0, length(customDomain) - length(dnsZoneName) - 1)

resource rg 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: resourceGroupName
  location: location
}

module site 'main.bicep' = {
  scope: rg
  name: 'shoresh-site'
  params: {
    name: siteName
    location: location
  }
}

module cname 'modules/dns-record.bicep' = {
  scope: resourceGroup(dnsZoneResourceGroup)
  name: 'shoresh-cname'
  params: {
    zoneName: dnsZoneName
    recordName: recordName
    target: site.outputs.defaultHostname
  }
}

module siteDomain 'main.bicep' = {
  scope: rg
  name: 'shoresh-site-domain'
  params: {
    name: siteName
    location: location
    customDomain: customDomain
  }
  dependsOn: [
    cname
  ]
}

module githubAccess 'modules/github-access.bicep' = {
  scope: rg
  name: 'shoresh-github-access'
  params: {
    location: location
    githubSubjectPrefix: githubSubjectPrefix
  }
}

module emailSender 'modules/email-sender.bicep' = {
  scope: resourceGroup(emailResourceGroup)
  name: 'shoresh-email-sender'
  params: {
    emailServiceName: emailServiceName
    emailDomain: emailDomain
  }
}

module accountService 'modules/account-service.bicep' = {
  scope: rg
  name: 'shoresh-account-service'
  params: {
    location: location
    siteName: siteName
    customDomain: customDomain
    emailResourceGroup: emailResourceGroup
    communicationServiceName: communicationServiceName
    senderAddress: 'shoresh@${emailDomain}'
  }
  dependsOn: [
    siteDomain
    emailSender
  ]
}

output deployClientId string = githubAccess.outputs.deployClientId
output planClientId string = githubAccess.outputs.planClientId
output url string = siteDomain.outputs.url
