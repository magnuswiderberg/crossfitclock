// Deploys the Static Web App (app + managed functions) and the Application
// Insights resource its usage events go to into the target resource group,
// and the Cosmos database/container into the resource group that holds the
// existing Cosmos account.
//
//   az deployment group create -g rg-static-sites -f infra/main.bicep
//
// See infra/deploy.ps1 for the full deploy (infra + app content).

param swaName string = 'swa-crossfitclock'
// Static Web Apps only run in a handful of regions. West Europe would be
// closest to the Sweden Central Cosmos account, but it is currently closed to
// new customers ("RequestDisallowedByAzure"), so this uses East US 2 — the
// resource group's own region. Sync is one round trip on app load, so the
// extra hop to Cosmos is not felt during a workout.
param location string = 'eastus2'
param cosmosAccountName string = 'mwse-cosmos'
param cosmosResourceGroup string = 'rg-common'
param cosmosDatabaseName string = 'crossfitclock'
// Shared Azure AI Speech account, created by hand and used by several apps —
// Azure allows one free (F0) account per kind per subscription, so this repo
// references it rather than creating one. Must be kind 'SpeechServices'; the
// multi-service 'AIServices' resource has no free tier.
param speechAccountName string = 'mwse-speech'
param speechResourceGroup string = 'rg-common'
// Usage events go to an Application Insights resource of this app's own, which
// writes to the workspace every app shares. How long that keeps them, and the
// workbook that charts them, live in the common-infra repo.
param logAnalyticsWorkspaceName string = 'default-laws'
param logAnalyticsResourceGroup string = 'rg-common'
// The workspace's region, not the Static Web App's.
param insightsLocation string = 'swedencentral'

module cosmos 'cosmos.bicep' = {
  name: 'crossfitclock-cosmos'
  scope: resourceGroup(cosmosResourceGroup)
  params: {
    accountName: cosmosAccountName
    databaseName: cosmosDatabaseName
  }
}

resource speech 'Microsoft.CognitiveServices/accounts@2023-05-01' existing = {
  name: speechAccountName
  scope: resourceGroup(speechResourceGroup)
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = {
  name: logAnalyticsWorkspaceName
  scope: resourceGroup(logAnalyticsResourceGroup)
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'crossfitclock-insights'
  location: insightsLocation
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logs.id
  }
}

// /api/usage is public, so anyone can post events to it. They can only be
// real event names with allowed values, but they can be many: this stops
// taking data in for the rest of the day at 0.1 GB, which is far more than
// the app sends and keeps a flood inside the free monthly allowance. The cap
// is this app's alone; the other apps in the workspace are not affected.
resource insightsCap 'Microsoft.Insights/components/pricingPlans@2017-10-01' = {
  parent: insights
  name: 'current'
  properties: {
    planType: 'Basic'
    cap: json('0.1')
    stopSendNotificationWhenHitCap: true
  }
}

resource swa 'Microsoft.Web/staticSites@2023-12-01' = {
  name: swaName
  location: location
  sku: {
    name: 'Free'
    tier: 'Free'
  }
  properties: {}
}

// The managed functions read Cosmos and Speech config from app settings. Both
// keys are resolved at deployment time; neither lands in source or outputs.
resource swaSettings 'Microsoft.Web/staticSites/config@2023-12-01' = {
  parent: swa
  name: 'appsettings'
  properties: {
    COSMOS_ENDPOINT: cosmos.outputs.endpoint
    COSMOS_KEY: listKeys(
      resourceId(subscription().subscriptionId, cosmosResourceGroup, 'Microsoft.DocumentDB/databaseAccounts', cosmosAccountName),
      '2024-05-15'
    ).primaryMasterKey
    COSMOS_DATABASE: cosmosDatabaseName
    // Without these, /api/speech reports every clip failed and the client
    // falls back to the Web Speech voice.
    SPEECH_KEY: speech.listKeys().key1
    SPEECH_REGION: speech.location
    // Where the API sends usage events (api/src/shared/events.ts). Not named
    // APPLICATIONINSIGHTS_CONNECTION_STRING: that would also turn on the
    // Functions host's own telemetry, a log of every request.
    USAGE_CONNECTION_STRING: insights.properties.ConnectionString
  }
}

output swaHostname string = swa.properties.defaultHostname
