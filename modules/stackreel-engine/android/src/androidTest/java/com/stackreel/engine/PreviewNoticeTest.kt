package com.stackreel.engine

import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.platform.app.InstrumentationRegistry
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class PreviewNoticeTest {
  @Test fun slowPlaybackKeepsThePictureAndDismissesItsNoticeOnEveryExit() = runBlocking {
    withContext(Dispatchers.Main) {
      val context = InstrumentationRegistry.getInstrumentation().targetContext
      val stack = FrameLayout(context)
      val picture = View(context)
      stack.addView(picture)
      suspend fun notice() {
        withTimeout(5000) { while (stack.childCount == 1) delay(20) }
        assertSame(picture, stack.getChildAt(0))
        val label = stack.getChildAt(1) as TextView
        assertEquals("Preparing preview…", label.text.toString())
        assertEquals(View.ACCESSIBILITY_LIVE_REGION_POLITE, label.accessibilityLiveRegion)
      }

      assertEquals("cached", stack.withPreviewNotice { "cached" })
      assertEquals(1, stack.childCount)
      assertEquals("ready", stack.withPreviewNotice { notice(); "ready" })
      assertEquals(1, stack.childCount)
      val preparing = launch { stack.withPreviewNotice { awaitCancellation() } }
      notice()
      preparing.cancelAndJoin()
      assertEquals(1, stack.childCount)
      val failed = runCatching { stack.withPreviewNotice { notice(); throw IOException("Render failed") } }
      assertEquals("Render failed", failed.exceptionOrNull()?.message)
      assertEquals(1, stack.childCount)
      assertSame(picture, stack.getChildAt(0))
    }
  }
}
