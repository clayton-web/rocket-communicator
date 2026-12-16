package com.aicommunication.assistant.core.conversation

/**
 * Small, dependency-free reading of assistant answers into blocks the chat can render:
 * paragraphs, headings, lists, tables, code, image previews and document links. Anything
 * it does not recognise stays plain text, so an answer is never lost.
 */
sealed interface RichBlock {
    data class Paragraph(val text: String) : RichBlock

    data class Heading(val level: Int, val text: String) : RichBlock

    data class ListBlock(val items: List<String>, val ordered: Boolean) : RichBlock

    data class Table(val header: List<String>, val rows: List<List<String>>) : RichBlock

    data class Code(val text: String) : RichBlock

    /** An image the answer points to. Rendered as a preview card. */
    data class Image(val alt: String, val url: String) : RichBlock

    /** A document link on its own line (PDF, Word, spreadsheet, CSV, text). */
    data class Document(val name: String, val url: String) : RichBlock
}

sealed interface InlineSpan {
    data class Text(val text: String, val bold: Boolean = false) : InlineSpan

    data class Link(val label: String, val url: String) : InlineSpan
}

object RichText {
    private val heading = Regex("""^(#{1,3})\s+(.+)$""")
    private val bullet = Regex("""^\s*[-*•]\s+(.+)$""")
    private val ordered = Regex("""^\s*\d{1,3}[.)]\s+(.+)$""")
    private val image = Regex("""^!\[([^\]]*)]\((https?://[^\s)]+)\)$""")
    private val docLink = Regex("""^\[([^\]]+)]\((https?://[^\s)]+)\)$""")
    private val tableSeparator = Regex("""^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$""")
    private val documentExtensions = setOf("pdf", "doc", "docx", "xls", "xlsx", "csv", "txt", "rtf")

    fun parse(text: String): List<RichBlock> {
        val lines = text.replace("\r\n", "\n").split('\n')
        val blocks = mutableListOf<RichBlock>()
        val paragraph = mutableListOf<String>()
        fun flush() {
            if (paragraph.isNotEmpty()) {
                blocks += RichBlock.Paragraph(paragraph.joinToString("\n"))
                paragraph.clear()
            }
        }
        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            val trimmed = line.trim()
            when {
                trimmed.startsWith("```") -> {
                    flush()
                    val code = mutableListOf<String>()
                    i++
                    while (i < lines.size && !lines[i].trim().startsWith("```")) {
                        code += lines[i]
                        i++
                    }
                    blocks += RichBlock.Code(code.joinToString("\n"))
                }
                trimmed.isEmpty() -> flush()
                heading.matches(trimmed) -> {
                    flush()
                    val m = heading.find(trimmed)!!
                    blocks += RichBlock.Heading(m.groupValues[1].length, m.groupValues[2].trim())
                }
                image.matches(trimmed) -> {
                    flush()
                    val m = image.find(trimmed)!!
                    blocks += RichBlock.Image(m.groupValues[1].trim(), m.groupValues[2])
                }
                docLink.matches(trimmed) && isDocument(docLink.find(trimmed)!!.groupValues[2]) -> {
                    flush()
                    val m = docLink.find(trimmed)!!
                    blocks += RichBlock.Document(m.groupValues[1].trim(), m.groupValues[2])
                }
                startsTable(lines, i) -> {
                    flush()
                    val header = cells(trimmed)
                    val rows = mutableListOf<List<String>>()
                    i += 2
                    while (i < lines.size && isTableRow(lines[i].trim())) {
                        rows += normalise(cells(lines[i].trim()), header.size)
                        i++
                    }
                    blocks += RichBlock.Table(header, rows)
                    continue
                }
                bullet.matches(line) || ordered.matches(line) -> {
                    flush()
                    val isOrdered = ordered.matches(line)
                    val pattern = if (isOrdered) ordered else bullet
                    val items = mutableListOf<String>()
                    while (i < lines.size && pattern.matches(lines[i])) {
                        items += pattern.find(lines[i])!!.groupValues[1].trim()
                        i++
                    }
                    blocks += RichBlock.ListBlock(items, isOrdered)
                    continue
                }
                else -> paragraph += line.trimEnd()
            }
            i++
        }
        flush()
        return blocks
    }

    private val inlinePattern =
        Regex(
            """\*\*(.+?)\*\*|\[([^\]]+)]\((https?://[^\s)]+)\)|""" +
                """(https?://[^\s<>()]+[^\s<>().,;:!?'"])"""
        )

    /** Bold, markdown links and bare http(s) links. Other schemes stay plain text. */
    fun inline(text: String): List<InlineSpan> {
        val spans = mutableListOf<InlineSpan>()
        var last = 0
        for (m in inlinePattern.findAll(text)) {
            if (m.range.first > last) spans += InlineSpan.Text(text.substring(last, m.range.first))
            when {
                m.groups[1] != null -> spans += InlineSpan.Text(m.groupValues[1], bold = true)
                m.groups[2] != null -> spans += InlineSpan.Link(m.groupValues[2], m.groupValues[3])
                else -> spans += InlineSpan.Link(m.groupValues[4], m.groupValues[4])
            }
            last = m.range.last + 1
        }
        if (last < text.length) spans += InlineSpan.Text(text.substring(last))
        return spans
    }

    fun isDocument(url: String): Boolean {
        val path = url.substringBefore('?').substringBefore('#')
        val ext = path.substringAfterLast('/', "").substringAfterLast('.', "").lowercase()
        return ext in documentExtensions
    }

    private fun isTableRow(line: String): Boolean = line.startsWith("|") && line.count {
        it == '|'
    } >= 2

    private fun startsTable(lines: List<String>, i: Int): Boolean = isTableRow(lines[i].trim()) &&
        i + 1 < lines.size &&
        tableSeparator.matches(lines[i + 1].trim())

    private fun cells(line: String): List<String> =
        line.trim().removePrefix("|").removeSuffix("|").split('|').map { it.trim() }

    private fun normalise(row: List<String>, size: Int): List<String> = when {
        row.size == size -> row
        row.size > size -> row.take(size)
        else -> row + List(size - row.size) { "" }
    }
}
