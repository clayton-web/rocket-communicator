
# ListEmailIntelligenceReview200Response

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **items** | [**kotlin.collections.List&lt;EmailIntelligenceReviewItem&gt;**](EmailIntelligenceReviewItem.md) |  |  |
| **nextCursor** | **kotlin.String** | Opaque cursor for the next page, or null when exhausted. For task lists, encodes composite order &#x60;updatedAt&#x60; DESC, &#x60;id&#x60; DESC.  |  [optional] |
| **sendingEnabled** | **kotlin.Boolean** | True only when ENABLE_EMAIL_INTELLIGENCE_SEND is exactly \&quot;true\&quot;. Review, history, attachments, decisions, and drafts stay available when this is false.  |  [optional] |



