
# CoreAttachment

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **attachmentId** | **kotlin.String** |  |  |
| **kind** | [**CoreAttachmentKind**](CoreAttachmentKind.md) |  |  |
| **contentType** | [**inline**](#ContentType) | Detected from the file&#39;s leading bytes, never trusted from the client. |  |
| **byteSize** | **kotlin.Int** |  |  |
| **sha256** | **kotlin.String** |  |  |
| **fileName** | **kotlin.String** | Sanitized display name. Not used in any storage path. |  |
| **createdAt** | **kotlin.String** |  |  |
| **requestId** | **kotlin.String** | The Core request this attachment belongs to: the turn it was sent with, or the turn whose result produced it. Null until an owner upload is sent. |  |
| **origin** | [**CoreAttachmentOrigin**](CoreAttachmentOrigin.md) |  |  |
| **available** | **kotlin.Boolean** | False once the attachment was deleted or its retention period ended. |  |
| **derivedFromAttachmentId** | **kotlin.String** | For an edited or corrected file, the attachment it was made from. |  [optional] |
| **producer** | **kotlin.String** | assistant_result only. What produced the file: a Core capability name (for example photo-edit or ad-draft), optionally followed by &#39;:&#39; and the id of the bot or run that produced it (for example photo-edit:run-7f3a). Never a credential. |  [optional] |
| **downloadUrl** | **kotlin.String** | Present on the single-attachment read only, when available: a short-lived signed link to the bytes, for preview, download, or the worker. Null otherwise. |  [optional] |
| **downloadUrlExpiresAt** | **kotlin.String** | When downloadUrl stops working. |  [optional] |


<a id="ContentType"></a>
## Enum: contentType
| Name | Value |
| ---- | ----- |
| contentType | image/jpeg, image/png, image/webp, image/heic, application/pdf |



