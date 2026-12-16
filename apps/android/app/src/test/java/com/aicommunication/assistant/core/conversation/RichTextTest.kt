package com.aicommunication.assistant.core.conversation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RichTextTest {
    @Test
    fun plainTextStaysOneParagraph() {
        assertEquals(
            listOf(RichBlock.Paragraph("Hello there.\nSecond line.")),
            RichText.parse("Hello there.\nSecond line.")
        )
    }

    @Test
    fun readsHeadingsListsAndParagraphs() {
        val blocks = RichText.parse(
            "# Summary\n\nIntro line\n\n- one\n- two\n\n1. first\n2) second"
        )
        assertEquals(RichBlock.Heading(1, "Summary"), blocks[0])
        assertEquals(RichBlock.Paragraph("Intro line"), blocks[1])
        assertEquals(RichBlock.ListBlock(listOf("one", "two"), ordered = false), blocks[2])
        assertEquals(RichBlock.ListBlock(listOf("first", "second"), ordered = true), blocks[3])
    }

    @Test
    fun readsATableAndPadsShortRows() {
        val blocks = RichText.parse("| Unit | Rent |\n|---|---:|\n| 2 bed | 2,450 |\n| 1 bed |")
        val table = blocks.single() as RichBlock.Table
        assertEquals(listOf("Unit", "Rent"), table.header)
        assertEquals(listOf(listOf("2 bed", "2,450"), listOf("1 bed", "")), table.rows)
    }

    @Test
    fun pipesWithoutASeparatorAreJustText() {
        assertTrue(RichText.parse("| not a table |").single() is RichBlock.Paragraph)
    }

    @Test
    fun readsImagesDocumentsAndCode() {
        val blocks = RichText.parse(
            "![Kitchen](https://example.com/k.jpg)\n" +
                "[Strata minutes](https://example.com/m.pdf?x=1)\n```\ncode\n```"
        )
        assertEquals(RichBlock.Image("Kitchen", "https://example.com/k.jpg"), blocks[0])
        assertEquals(
            RichBlock.Document("Strata minutes", "https://example.com/m.pdf?x=1"),
            blocks[1]
        )
        assertEquals(RichBlock.Code("code"), blocks[2])
    }

    @Test
    fun aLinkToAPageIsNotADocument() {
        assertFalse(RichText.isDocument("https://example.com/listing"))
        assertTrue(
            RichText.parse("[Listing](https://example.com/listing)").single() is RichBlock.Paragraph
        )
    }

    @Test
    fun inlineReadsBoldLinksAndBareUrlsButNotOtherSchemes() {
        val spans = RichText.inline(
            "See **this** and [the page](https://a.example/p), or https://b.example/x. " +
                "Not javascript:alert(1)"
        )
        assertEquals(InlineSpan.Text("See "), spans[0])
        assertEquals(InlineSpan.Text("this", bold = true), spans[1])
        assertEquals(InlineSpan.Link("the page", "https://a.example/p"), spans[3])
        assertEquals(InlineSpan.Link("https://b.example/x", "https://b.example/x"), spans[5])
        assertTrue(spans.none { it is InlineSpan.Link && it.url.startsWith("javascript") })
    }
}
