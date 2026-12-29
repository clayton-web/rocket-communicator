
# CoreEmailDraftState

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **draft** | [**CoreEmailDraft**](CoreEmailDraft.md) |  |  |
| **from** | **kotlin.String** |  |  |
| **status** | [**inline**](#Status) |  |  |
| **updatedAt** | **kotlin.String** |  |  |
| **signatureAvailable** | **kotlin.Boolean** |  |  |
| **sendEnabled** | **kotlin.Boolean** |  |  |
| **learningProposal** | [**CoreEmailDraftStateLearningProposal**](CoreEmailDraftStateLearningProposal.md) |  |  [optional] |


<a id="Status"></a>
## Enum: status
| Name | Value |
| ---- | ----- |
| status | draft, pending, accepted, ambiguous, failed, discarded |



