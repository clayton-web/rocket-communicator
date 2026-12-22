package com.aicommunication.assistant.core.voice

/** Spoken rendering of a written answer. The conversation record stays unchanged. */
object SpokenText {
    private val fence = Regex("```[\\s\\S]*?```")
    private val image = Regex("!\\[([^\\]]*)]\\([^)]*\\)")
    private val link = Regex("\\[([^\\]]+)]\\([^)]*\\)")
    private val url = Regex("https?://\\S+")
    private val heading = Regex("(?m)^#{1,6}\\s*")
    private val tableRule = Regex("(?m)^\\|?\\s*:?-{3,}:?\\s*(\\|\\s*:?-{3,}:?\\s*)+\\|?\\s*$")
    private val markup = Regex("[*_`>#]+")
    private val pipes = Regex("\\|")
    private val spaces = Regex("\\s+")

    fun forPlayback(answer: String): String {
        var text = answer
        text = fence.replace(text, " ")
        text = image.replace(text, "$1")
        text = link.replace(text, "$1")
        text = url.replace(text, " ")
        text = heading.replace(text, "")
        text = tableRule.replace(text, " ")
        text = markup.replace(text, "")
        text = pipes.replace(text, " ")
        return spaces.replace(text, " ").trim()
    }
}
