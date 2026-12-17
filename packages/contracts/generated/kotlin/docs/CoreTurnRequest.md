
# CoreTurnRequest

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **idempotencyKey** | **kotlin.String** |  |  |
| **kind** | [**CoreTurnKind**](CoreTurnKind.md) |  |  |
| **targetUrl** | **kotlin.String** | Loopback HTTP fixture URL. Required for kind run. Not stored as raw text. |  [optional] |
| **parentRequestId** | **kotlin.String** |  |  [optional] |
| **from** | **kotlin.String** | Inclusive report window start, as an ISO-8601 instant. |  [optional] |
| **to** | **kotlin.String** | Exclusive report window end, as an ISO-8601 instant. |  [optional] |
| **capabilityId** | **kotlin.String** | Optional registered capability id. Deterministic selection uses this before any model call. |  [optional] |
| **objective** | **kotlin.String** | Derived objective text. Not stored raw; the server keeps a digest. |  [optional] |
| **message** | **kotlin.String** | Owner&#39;s free-form message. Required for kind ask. Queued once for the read-only worker; Core rows keep only a digest. parentRequestId is the conversation reference: a cancelled turn or a cancel turn is passed over to its own parent. |  [optional] |
| **attachmentIds** | **kotlin.collections.Set&lt;kotlin.String&gt;** | Ask turns only. Unsent attachments of the same actor to send with this turn. A replay with the same idempotencyKey may repeat ids already sent with that request. |  [optional] |



