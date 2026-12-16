package com.stackreel.engine

private val noSpace = Regex("""\b(ENOSPC|no space left on device)\b""", RegexOption.IGNORE_CASE)

// Media3 can wrap a failed disk write in several encoder or muxer exceptions.
// The bridge only delivers the selected message to the shared recovery UI.
internal fun renderErrorMessage(error: Throwable): String? {
  if (generateSequence(error) { it.cause }.any { noSpace.containsMatchIn(it.message.orEmpty()) }) {
    return "No space left on device."
  }
  return error.cause?.message ?: error.message
}
