package com.aicommunication.assistant.messages

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.aicommunication.assistant.network.OwnerApiResult
import java.time.Instant
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class CommunicationsAttentionViewModel(
    application: Application,
    private val repository: MessagesOwnerRepository
) : AndroidViewModel(application) {
    private val _items = MutableStateFlow<List<CommunicationsAttentionItemWire>>(emptyList())
    val items: StateFlow<List<CommunicationsAttentionItemWire>> = _items.asStateFlow()

    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error.asStateFlow()

    fun refresh() {
        viewModelScope.launch {
            when (val result = repository.listAttention()) {
                is OwnerApiResult.Success -> {
                    _items.value = result.value.items
                    _error.value = null
                }
                is OwnerApiResult.HttpError ->
                    _error.value =
                        if (result.httpStatus == 404) {
                            "Messages Intelligence is turned off."
                        } else {
                            "Attention could not be loaded."
                        }
                else -> _error.value = "Attention could not be loaded."
            }
        }
    }

    fun decide(id: String, decision: String) {
        viewModelScope.launch {
            val laterUntil =
                if (decision == "later") {
                    Instant.now().plusSeconds(
                        24 * 60 * 60
                    ).toString()
                } else {
                    null
                }
            when (repository.decideAttention(id, decision, laterUntil)) {
                is OwnerApiResult.Success -> refresh()
                else -> _error.value = "The decision could not be saved."
            }
        }
    }

    class Factory(
        private val application: Application,
        private val repository: MessagesOwnerRepository
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            if (modelClass.isAssignableFrom(CommunicationsAttentionViewModel::class.java)) {
                return CommunicationsAttentionViewModel(application, repository) as T
            }
            throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
        }
    }
}
