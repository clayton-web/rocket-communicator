package com.aicommunication.assistant.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreChatSubmitTest {
    @Test
    fun runObjective_isDisabledWhileSendingOrFollowing() {
        assertTrue(objectiveSubmitEnabled(busy = false, following = false, objective = "rent"))
        assertFalse(objectiveSubmitEnabled(busy = true, following = false, objective = "rent"))
        assertFalse(objectiveSubmitEnabled(busy = false, following = true, objective = "rent"))
        assertFalse(objectiveSubmitEnabled(busy = false, following = false, objective = " "))
    }

    @Test
    fun heldKey_survivesTheSameText_andIsReleasedByAnEdit() {
        assertEquals("k1" to "rent", heldObjectiveAttempt("k1", "rent", "rent"))
        assertEquals(null to null, heldObjectiveAttempt("k1", "rent", "rent?"))
        assertEquals(null to null, heldObjectiveAttempt(null, null, "rent"))
    }

    @Test
    fun repeatedTapsOnTheSameTextWhileHeld_reuseOneKey() {
        // First tap takes a fresh key; it stays held while following, so a second tap on the
        // same text (if it were possible) maps to the same server request.
        val first = step6ObjectiveAttemptKey(null, null, "rent", "k1")
        val held = heldObjectiveAttempt(first, "rent", "rent")
        val second = step6ObjectiveAttemptKey(held.first, held.second, "rent", "k2")
        assertEquals("k1", second)
        // After an edit (or after the follow settles and clears it) the text is a new question.
        val edited = heldObjectiveAttempt(first, "rent", "vacancy")
        assertEquals("k3", step6ObjectiveAttemptKey(edited.first, edited.second, "vacancy", "k3"))
    }

    @Test
    fun aReplacedFollow_doesNotApplyUpdates() {
        assertTrue(followUpdateApplies("cr_1", "cr_1"))
        assertFalse(followUpdateApplies("cr_1", null))
        assertFalse(followUpdateApplies("cr_1", "cr_2"))
    }
}
