using 'main.bicep'

// The site name is not committed: set SWA_NAME before deploying (infra/deploy.sh requires it).
param name = readEnvironmentVariable('SWA_NAME')
// infra/deploy.sh sets SWA_LOCATION from its optional [location] argument.
param location = readEnvironmentVariable('SWA_LOCATION', 'eastus2')
param sku = 'Free'
