package com.aicommunication.assistant.messages

/** Canada/US NANP first, then a conservative E.164 fallback. Fail closed on ambiguity. */
object MessagesPhone {
    fun normalize(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val trimmed = raw.trim()
        val digits = trimmed.filter { it.isDigit() }
        if (digits.length == 10) return "+1$digits"
        if (digits.length == 11 && digits.startsWith("1")) return "+$digits"
        if (trimmed.startsWith("+") && digits.length in 10..15) return "+$digits"
        return null
    }

    fun looksLikePhone(raw: String?): Boolean = normalize(raw) != null
}
