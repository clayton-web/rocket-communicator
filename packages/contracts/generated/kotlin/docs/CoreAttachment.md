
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
| **producer** | **kotlin.String** | assistant_result only. Opaque id of what produced it, such as a relay delegation reference. Never a credential. |  [optional] |


<a id="ContentType"></a>
## Enum: contentType
| Name | Value |
| ---- | ----- |
| contentType | image/jpeg, image/png, image/webp, image/heic, application/pdf |



