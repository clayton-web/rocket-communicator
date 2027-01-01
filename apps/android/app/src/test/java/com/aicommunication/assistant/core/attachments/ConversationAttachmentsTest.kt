package com.aicommunication.assistant.core.attachments

import com.aicommunication.assistant.core.CoreAttachmentSummary
import com.aicommunication.assistant.core.CoreConversationItem
import com.aicommunication.assistant.core.CoreTurnBodies
import com.aicommunication.assistant.core.CoreTurnPayload
import com.aicommunication.assistant.core.conversation.ConversationBackend
import com.aicommunication.assistant.core.conversation.ConversationViewModel
import com.aicommunication.assistant.core.conversation.FakeConversationBackend
import com.aicommunication.assistant.core.conversation.InMemoryConversationThreadStore
import com.aicommunication.assistant.core.conversation.PendingAttachment
import com.aicommunication.assistant.core.conversation.toTurn
import com.aicommunication.assistant.network.OwnerApiResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Attachment upload and send wiring. Synthetic data only. */
@OptIn(ExperimentalCoroutinesApi::class)
class ConversationAttachmentsTest {
    private val dispatcher = StandardTestDispatcher()

    private class RecordingBackend(
        val fake: FakeConversationBackend
    ) : ConversationBackend by fake {
        val sentAttachments = mutableListOf<List<String>>()

        override suspend fun askWithAttachments(
            idempotencyKey: String,
            message: String,
            parentRequestId: String?,
            attachmentIds: List<String>
        ): OwnerApiResult<CoreTurnPayload> {
            sentAttachments += attachmentIds
            return fake.ask(idempotencyKey, message, parentRequestId)
        }
    }

    private class FakeTransport : AttachmentTransport {
        val uploads = mutableListOf<String>()
        var failNext = false
        private var counter = 0

        override suspend fun upload(upload: PreparedUpload): OwnerApiResult<CoreAttachmentDto> {
            if (failNext) {
                failNext = false
                return OwnerApiResult.Connectivity
            }
            uploads += upload.fileName
            counter += 1
            return OwnerApiResult.Success(
                CoreAttachmentDto(attachmentId = "att_" + counter.toString(16).padStart(32, '0'))
            )
        }

        override suspend fun detail(attachmentId: String) =
            OwnerApiResult.Success(CoreAttachmentDto(attachmentId = attachmentId))

        override suspend fun delete(attachmentId: String) =
            OwnerApiResult.Success(CoreAttachmentDto(attachmentId = attachmentId))
    }

    private val preparer = AttachmentPreparer { item ->
        if (item.displayName == "broken.jpg") {
            null
        } else {
            PreparedUpload(byteArrayOf(1, 2, 3), item.displayName, "image/jpeg")
        }
    }

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun viewModel(
        backend: ConversationBackend,
        transport: AttachmentTransport?,
        enabled: Boolean = true
    ) = ConversationViewModel(
        backend,
        InMemoryConversationThreadStore(),
        {},
        enabled,
        transport,
        preparer
    )

    private val photo =
        PendingAttachment("content://synthetic/1", "kitchen.jpg", "image/jpeg", true)
    private val doc =
        PendingAttachment("content://synthetic/2", "notes.pdf", "application/pdf", false)

    @Test
    fun uploadsPickedFilesThenSendsTheirIdsWithTheAsk() = runTest(dispatcher) {
        val fake = FakeConversationBackend()
        fake.askResults += OwnerApiResult.Success(
            FakeConversationBackend.payload("cr_att_1", "queued")
        )
        fake.stateSequence(
            "cr_att_1",
            OwnerApiResult.Success(FakeConversationBackend.payload("cr_att_1", "completed"))
        )
        val backend = RecordingBackend(fake)
        val transport = FakeTransport()
        val vm = viewModel(backend, transport)
        vm.addAttachments(listOf(photo, doc))
        vm.onDraftChanged("Here are the photos")
        vm.send()
        advanceUntilIdle()

        assertEquals(listOf("kitchen.jpg", "notes.pdf"), transport.uploads)
        assertEquals(1, backend.sentAttachments.size)
        assertEquals(2, backend.sentAttachments[0].size)
        val turn = vm.state.value.turns.single()
        assertEquals("cr_att_1", turn.requestId)
        assertEquals(listOf("kitchen.jpg", "notes.pdf"), turn.attachments.map { it.fileName })
        assertTrue(vm.state.value.attachments.isEmpty())
    }

    @Test
    fun aFailedUploadSendsNothingAndKeepsTheFilesAndTextForRetry() = runTest(dispatcher) {
        val fake = FakeConversationBackend()
        fake.askResults += OwnerApiResult.Success(
            FakeConversationBackend.payload("cr_att_2", "queued")
        )
        fake.stateSequence(
            "cr_att_2",
            OwnerApiResult.Success(FakeConversationBackend.payload("cr_att_2", "completed"))
        )
        val backend = RecordingBackend(fake)
        val transport = FakeTransport().apply { failNext = true }
        val vm = viewModel(backend, transport)
        vm.addAttachments(listOf(photo))
        vm.onDraftChanged("Photo")
        vm.send()
        advanceUntilIdle()

        assertTrue(fake.asks.isEmpty())
        assertTrue(backend.sentAttachments.isEmpty())
        assertEquals(listOf(photo), vm.state.value.attachments)
        assertEquals("Photo", vm.state.value.draft)
        assertTrue(vm.state.value.turns.isEmpty())

        vm.send()
        advanceUntilIdle()
        assertEquals(listOf("kitchen.jpg"), transport.uploads)
        assertEquals(1, backend.sentAttachments.size)
    }

    @Test
    fun aFileThatCannotBePreparedIsNamedAndNothingIsSent() = runTest(dispatcher) {
        val fake = FakeConversationBackend()
        val backend = RecordingBackend(fake)
        val vm = viewModel(backend, FakeTransport())
        vm.addAttachments(
            listOf(PendingAttachment("content://synthetic/3", "broken.jpg", "image/jpeg", true))
        )
        vm.onDraftChanged("Broken")
        vm.send()
        advanceUntilIdle()
        assertEquals("broken.jpg", vm.state.value.attachmentError)
        assertTrue(fake.asks.isEmpty())
    }

    @Test
    fun plainAsksAreUnchangedWhenNothingIsAttached() = runTest(dispatcher) {
        val fake = FakeConversationBackend()
        fake.askResults += OwnerApiResult.Success(
            FakeConversationBackend.payload("cr_plain", "queued")
        )
        fake.stateSequence(
            "cr_plain",
            OwnerApiResult.Success(FakeConversationBackend.payload("cr_plain", "completed"))
        )
        val backend = RecordingBackend(fake)
        val vm = viewModel(backend, null, enabled = false)
        vm.onDraftChanged("Hello")
        vm.send()
        advanceUntilIdle()
        assertEquals(1, fake.asks.size)
        assertTrue(backend.sentAttachments.isEmpty())
    }

    @Test
    fun terminalPollAddsScreenshotToExistingTurn() = runTest(dispatcher) {
        val fake = FakeConversationBackend()
        fake.askResults.add(
            OwnerApiResult.Success(
                FakeConversationBackend.payload("cr_shot", "running")
            )
        )
        val screenshot = CoreAttachmentSummary(
            attachmentId = "att_shot",
            kind = "image",
            fileName = "browser-screenshot.jpg",
            origin = "assistant_result",
            producer = "browser-screenshot",
            available = true
        )
        fake.stateSequence(
            "cr_shot",
            OwnerApiResult.Success(
                FakeConversationBackend.payload(
                    "cr_shot",
                    "completed",
                    "Here is the browser."
                ).copy(
                    resultAttachments = listOf(screenshot)
                )
            )
        )
        val vm = viewModel(fake, FakeTransport())
        vm.onDraftChanged("Show the browser")
        vm.send()
        advanceUntilIdle()
        val turn = vm.state.value.turns.single()
        assertEquals("Here is the browser.", turn.answer)
        assertEquals("browser-screenshot", turn.attachments.single().producer)
        assertTrue(turn.attachments.single().fromAssistant)
    }

    @Test
    fun historyShowsAttachmentsAndMarksTheAssistantResults() {
        val turn = CoreConversationItem(
            requestId = "cr_h1",
            kind = "ask",
            status = "completed",
            attachments = listOf(
                CoreAttachmentSummary(
                    attachmentId = "att_a",
                    kind = "image",
                    fileName = "a.jpg",
                    origin = "owner_upload"
                ),
                CoreAttachmentSummary(
                    attachmentId = "att_b",
                    kind = "image",
                    fileName = "a-edited.jpg",
                    origin = "assistant_result",
                    available = false
                )
            )
        ).toTurn()!!
        assertEquals(2, turn.attachments.size)
        assertTrue(turn.attachments[1].fromAssistant)
        assertFalse(turn.attachments[1].available)
    }

    @Test
    fun askBodyCarriesAttachmentIdsOnlyWhenThereAreSome() {
        assertEquals(
            """{"idempotencyKey":"k-12345678","kind":"ask","message":"hi"}""",
            CoreTurnBodies.ask("k-12345678", "hi", null)
        )
        assertEquals(
            """{"idempotencyKey":"k-12345678","kind":"ask","message":"hi",""" +
                """"attachmentIds":["att_1","att_2"]}""",
            CoreTurnBodies.askWithAttachments("k-12345678", "hi", null, listOf("att_1", "att_2"))
        )
    }

    @Test
    fun multipartBodyHasOneFilePartWithASafeName() {
        val body = CoreAttachmentTransport.multipartBody(
            "b0",
            PreparedUpload(
                byteArrayOf(0xFF.toByte(), 0xD8.toByte()),
                "a\"b\r\n.jpg",
                "image/jpeg"
            )
        ).toString(Charsets.ISO_8859_1)
        val head = "--b0\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a_b__.jpg\""
        assertTrue(body, body.startsWith(head))
        assertTrue(body.contains("Content-Type: image/jpeg"))
        assertTrue(body.endsWith("\r\n--b0--\r\n"))
    }
}
