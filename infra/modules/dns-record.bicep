// One CNAME record in an existing DNS zone. Nothing else in the zone is declared or changed.
// Deployed by infra/setup.bicep, scoped to the zone's resource group.

@description('Name of the existing DNS zone, for example moedim.dev.')
param zoneName string

@description('Record name inside the zone, for example shoresh.')
param recordName string

@description('Host name the record points at (the site default host name).')
param target string

resource zone 'Microsoft.Network/dnsZones@2018-05-01' existing = {
  name: zoneName
}

resource record 'Microsoft.Network/dnsZones/CNAME@2018-05-01' = {
  parent: zone
  name: recordName
  properties: {
    TTL: 3600
    CNAMERecord: {
      cname: target
    }
  }
}
