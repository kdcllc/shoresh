using 'main.bicep'

// Literals only: GitHub Actions applies this file as it is. infra/setup.bicepparam repeats the name, location and domain.
param name = 'swa-shoresh'
param location = 'eastus2'
param sku = 'Free'
param customDomain = 'shoresh.moedim.dev'
