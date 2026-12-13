package com.stackreel.engine

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.TextView
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** Called on the preview's main scope. Keep the still visible while the first playback movie renders. */
internal suspend fun <T> FrameLayout.withPreviewNotice(prepare: suspend () -> T): T = coroutineScope {
  val notice = launch {
    delay(600)
    val unit = (4 * resources.displayMetrics.density).roundToInt()
    val label = TextView(context).apply {
      text = "Preparing preview…"
      textSize = 14f
      gravity = Gravity.CENTER
      setTextColor(Color.WHITE)
      setPadding(3 * unit, 2 * unit, 3 * unit, 2 * unit)
      background = GradientDrawable().apply {
        cornerRadius = 2f * unit
        setColor(0xE60C0D0F.toInt())
      }
      accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    addView(label, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
    try {
      awaitCancellation()
    } finally {
      removeView(label)
    }
  }
  try {
    prepare()
  } finally {
    notice.cancel()
  }
}
