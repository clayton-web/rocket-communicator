
# CoreConversationItem

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **requestId** | **kotlin.String** |  |  |
| **createdAt** | **kotlin.String** |  |  |
| **status** | **kotlin.String** |  |  |
| **kind** | [**inline**](#Kind) |  |  |
| **workflowId** | **kotlin.String** |  |  |
| **textRetained** | **kotlin.Boolean** | False once the turn is past the provisional 90-day retention period and not on a legal or professional hold. message and answer are then null. Active requests keep their text. |  |
| **parentRequestId** | **kotlin.String** |  |  [optional] |
| **message** | **kotlin.String** | The owner&#39;s message while its queued turn is retained, checked against the stored digest. |  [optional] |
| **answer** | **kotlin.String** |  |  [optional] |
| **hasEmailDraft** | **kotlin.Boolean** |  |  [optional] |
| **outcomeKind** | **kotlin.String** |  |  [optional] |
| **errorClass** | **kotlin.String** |  |  [optional] |
| **attachments** | [**kotlin.collections.List&lt;CoreAttachment&gt;**](CoreAttachment.md) | Attachments sent with this turn. Omitted when there are none. |  [optional] |
| **resultAttachments** | [**kotlin.collections.List&lt;CoreAttachment&gt;**](CoreAttachment.md) | Files the shared assistant produced for this turn (edited photos, drafts), also listed in attachments with origin assistant_result. Omitted when there are none. |  [optional] |


<a id="Kind"></a>
## Enum: kind
| Name | Value |
| ---- | ----- |
| kind | ask, objective, cancel, other |



