package com.aicommunication.assistant.messages

/**
 * One MessagingStyle message copied from a Google Messages notification.
 *
 * Text stays on-device unless automatic intake later decides the message is eligible.
 * [ordinal] disambiguates identical timestamp-and-text pairs in the same snapshot.
 */
data class MessagesStyleMessage(
    val text: String?,
    val timestampMs: Long,
    val senderName: String?,
    val dataMimeType: String?,
    val ordinal: Int = 0,
    val senderUri: String? = null
)
