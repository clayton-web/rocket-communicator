
# CoreTurnResponse

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **requestId** | **kotlin.String** |  |  |
| **status** | **kotlin.String** |  |  |
| **workflowId** | **kotlin.String** |  |  |
| **created** | **kotlin.Boolean** |  |  |
| **derivedDescription** | **kotlin.String** |  |  [optional] |
| **verificationReference** | **kotlin.String** |  |  [optional] |
| **outcomeKind** | **kotlin.String** |  |  [optional] |
| **errorClass** | **kotlin.String** |  |  [optional] |
| **isRetry** | **kotlin.Boolean** |  |  [optional] |
| **attempt** | **kotlin.Int** |  |  [optional] |
| **result** | [**kotlin.Any**](.md) | Deterministic report or verification result. No extra fields. |  [optional] |
| **history** | [**kotlin.Any**](.md) | Organization history page. |  [optional] |
| **pendingApproval** | [**CorePendingApproval**](CorePendingApproval.md) |  |  [optional] |
| **spend** | [**CoreSpend**](CoreSpend.md) |  |  [optional] |
| **visibility** | [**CoreRunVisibility**](CoreRunVisibility.md) |  |  [optional] |
| **answer** | **kotlin.String** | Worker answer text, once recorded (step6.readonly and ask turns). |  [optional] |
| **resultAttachments** | [**kotlin.collections.List&lt;CoreAttachment&gt;**](CoreAttachment.md) | Assistant-produced attachments on a settled turn, scoped to its owner. |  [optional] |
| **hasEmailDraft** | **kotlin.Boolean** | Owner may open the editable email draft card. |  [optional] |
| **parentRequestId** | **kotlin.String** | Ask turns only. The parent after cancelled turns were passed over. |  [optional] |



