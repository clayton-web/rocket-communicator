
# CommunicationsAttentionItem

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **id** | **kotlin.String** |  |  |
| **source** | [**inline**](#Source) |  |  |
| **sender** | **kotlin.String** |  |  |
| **receivedAt** | **kotlin.String** |  |  |
| **category** | [**inline**](#Category) |  |  |
| **attentionLevel** | [**inline**](#AttentionLevel) |  |  |
| **state** | [**inline**](#State) |  |  |
| **preview** | **kotlin.String** |  |  [optional] |
| **laterUntil** | **kotlin.String** |  |  [optional] |


<a id="Source"></a>
## Enum: source
| Name | Value |
| ---- | ----- |
| source | gmail, google_messages |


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



