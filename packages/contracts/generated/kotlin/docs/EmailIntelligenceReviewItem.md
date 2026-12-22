
# EmailIntelligenceReviewItem

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **id** | **kotlin.String** |  |  |
| **fromAddress** | **kotlin.String** |  |  |
| **receivedAt** | **kotlin.String** |  |  |
| **category** | [**inline**](#Category) |  |  |
| **attentionLevel** | [**inline**](#AttentionLevel) |  |  |
| **state** | [**inline**](#State) |  |  |
| **inboxEligible** | **kotlin.Boolean** |  |  |
| **hasAttachments** | **kotlin.Boolean** |  |  |
| **threadMessageCount** | **kotlin.Int** |  |  |
| **subject** | **kotlin.String** |  |  [optional] |
| **snippet** | **kotlin.String** |  |  [optional] |
| **laterUntil** | **kotlin.String** |  |  [optional] |


<a id="Category"></a>
## Enum: category
| Name | Value |
| ---- | ----- |
| category | clients, tenants, vendors, office_industry |


<a id="AttentionLevel"></a>
## Enum: attentionLevel
| Name | Value |
| ---- | ----- |
| attentionLevel | urgent, relevant, other |


<a id="State"></a>
## Enum: state
| Name | Value |
| ---- | ----- |
| state | open, keep, later, dismiss |



