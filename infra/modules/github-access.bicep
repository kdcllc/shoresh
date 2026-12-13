// Identities that let GitHub Actions sign in to Azure without a stored secret (OIDC), and their
// rights. Deployed by infra/setup.bicep into the site's resource group; every role assignment
// is scoped to that resource group only.
//   id-shoresh-deploy: Contributor, only for runs on refs/heads/main.
//   id-shoresh-plan:   read and what-if only, for pull request runs.

@description('Region for the identities.')
param location string = resourceGroup().location

@description('Subject prefix GitHub puts in its tokens, from the repository sub_claim_prefix setting, for example repo:owner@123/name@456.')
param githubSubjectPrefix string

var issuer = 'https://token.actions.githubusercontent.com'
var audiences = [
  'api://AzureADTokenExchange'
]
// Built-in Contributor role.
var contributorRoleId = 'b24988ac-6180-42a0-ab88-20f7382dd24c'

resource deployIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-shoresh-deploy'
  location: location
}

resource deployCredential 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: deployIdentity
  name: 'github-main'
  properties: {
    issuer: issuer
    audiences: audiences
    subject: '${githubSubjectPrefix}:ref:refs/heads/main'
  }
}

resource planIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-shoresh-plan'
  location: location
}

resource planCredential 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: planIdentity
  name: 'github-pull-request'
  properties: {
    issuer: issuer
    audiences: audiences
    subject: '${githubSubjectPrefix}:pull_request'
  }
}

// Custom role: read everything, preview (what-if) and validate deployments, change nothing.
resource planRole 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: guid(resourceGroup().id, 'shoresh-plan-role')
  properties: {
    roleName: 'Shoresh plan (read and what-if) ${resourceGroup().name}'
    description: 'Read resources and preview deployments in this resource group. Cannot change anything.'
    type: 'CustomRole'
    permissions: [
      {
        actions: [
          '*/read'
          'Microsoft.Resources/deployments/whatIf/action'
          'Microsoft.Resources/deployments/validate/action'
        ]
        notActions: []
      }
    ]
    assignableScopes: [
      resourceGroup().id
    ]
  }
}

resource deployAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, deployIdentity.id, contributorRoleId)
  properties: {
    principalId: deployIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', contributorRoleId)
  }
}

resource planAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, planIdentity.id, planRole.id)
  properties: {
    principalId: planIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: planRole.id
  }
}

// Client IDs are not secrets; infra/setup.sh stores them as GitHub repository variables.
output deployClientId string = deployIdentity.properties.clientId
output planClientId string = planIdentity.properties.clientId
