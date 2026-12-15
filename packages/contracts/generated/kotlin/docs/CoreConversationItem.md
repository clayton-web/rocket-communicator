
# CoreConversationItem

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **requestId** | **kotlin.String** |  |  |
| **createdAt** | **kotlin.String** |  |  |
| **status** | **kotlin.String** |  |  |
| **kind** | [**inline**](#Kind) |  |  |
| **workflowId** | **kotlin.String** |  |  |
| **parentRequestId** | **kotlin.String** |  |  [optional] |
| **message** | **kotlin.String** | The owner&#39;s message while its queued turn is retained, checked against the stored digest. |  [optional] |
| **answer** | **kotlin.String** |  |  [optional] |
| **outcomeKind** | **kotlin.String** |  |  [optional] |
| **errorClass** | **kotlin.String** |  |  [optional] |


<a id="Kind"></a>
## Enum: kind
| Name | Value |
| ---- | ----- |
| kind | ask, objective, cancel, other |



