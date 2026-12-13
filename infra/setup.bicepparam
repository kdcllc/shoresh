using 'setup.bicep'

param location = 'eastus2'
param resourceGroupName = 'rg-shoresh'
param siteName = 'swa-shoresh'
param customDomain = 'shoresh.moedim.dev'
param dnsZoneName = 'moedim.dev'
param dnsZoneResourceGroup = 'moedim-rg'
// infra/setup.sh reads this from GitHub and sets it. There is no default on purpose.
param githubSubjectPrefix = readEnvironmentVariable('GITHUB_SUBJECT_PREFIX')
