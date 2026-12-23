package com.aicommunication.assistant.core.voice

class FakeVoicePermission(var granted: Boolean = true) : VoicePermission {
    override fun granted(): Boolean = granted
}

class FakeVoicePrivacy(
    var report: VoicePrivacyReport = VoicePrivacy.evaluate(
        onDeviceRecognitionAvailable = true,
        languageModelReady = true,
        localTtsVoiceAvailable = true
    )
) : VoicePrivacyProbe {
    override fun report(): VoicePrivacyReport = report
}

class FakeVoiceCapture : VoiceCapture {
    var listener: VoiceCapture.Listener? = null
    var lastGeneration = 0
    var startCount = 0
    var cancelCount = 0
    var stopCount = 0
    var destroyed = false
    var autoReady = true
    override var capturing: Boolean = false

    override fun start(generation: Int, listener: VoiceCapture.Listener) {
        startCount += 1
        lastGeneration = generation
        this.listener = listener
        capturing = true
        if (autoReady) listener.onReady(generation)
    }

    fun emitReady() {
        listener?.onReady(lastGeneration)
    }

    fun emitRms(rmsdB: Float) {
        listener?.onRms(lastGeneration, rmsdB)
    }

    fun emitEndOfSpeech() {
        capturing = false
        listener?.onEndOfSpeech(lastGeneration)
    }

    override fun stopListening() {
        stopCount += 1
        capturing = false
    }

    override fun cancel() {
        cancelCount += 1
        capturing = false
        listener = null
    }

    override fun destroy() {
        destroyed = true
        capturing = false
        listener = null
    }

    fun emitPartial(text: String) {
        listener?.onPartial(lastGeneration, text)
    }

    fun emitFinal(text: String, generation: Int = lastGeneration) {
        capturing = false
        listener?.onFinal(generation, text)
    }

    fun emitError(message: String) {
        capturing = false
        listener?.onError(lastGeneration, message)
    }

    fun emitEnded() {
        capturing = false
        listener?.onEnded(lastGeneration)
    }
}

class FakeVoicePlayback : VoicePlayback {
    val spoken = mutableListOf<Pair<String, String>>()
    var stopCount = 0
    var shutdownCount = 0
    override var speaking: Boolean = false
    private var onDone: (() -> Unit)? = null

    override fun speak(utteranceId: String, text: String, onDone: () -> Unit, onStart: () -> Unit) {
        spoken += utteranceId to text
        speaking = true
        this.onDone = onDone
        onStart()
    }

    override fun stop() {
        stopCount += 1
        speaking = false
        val callback = onDone
        onDone = null
        callback?.invoke()
    }

    override fun shutdown() {
        shutdownCount += 1
        stop()
    }

    fun finish() {
        speaking = false
        val callback = onDone
        onDone = null
        callback?.invoke()
    }
}
