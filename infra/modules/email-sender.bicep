// One sender username on the existing email domain. Nothing else in the email service is declared
// or changed (the other senders there are not touched). Deployed by infra/setup.bicep, scoped to the
// email service's resource group.

@description('Name of the existing email service.')
param emailServiceName string

@description('Name of the existing email domain, for example moedim.dev.')
param emailDomain string

@description('Sender username, the part before the @.')
param senderUsername string = 'shoresh'

@description('Name shown to the reader.')
param senderDisplayName string = 'Shoresh'

resource emailService 'Microsoft.Communication/emailServices@2023-04-01' existing = {
  name: emailServiceName
}

resource domain 'Microsoft.Communication/emailServices/domains@2023-04-01' existing = {
  parent: emailService
  name: emailDomain
}

resource sender 'Microsoft.Communication/emailServices/domains/senderUsernames@2023-04-01' = {
  parent: domain
  name: senderUsername
  properties: {
    username: senderUsername
    displayName: senderDisplayName
  }
}
