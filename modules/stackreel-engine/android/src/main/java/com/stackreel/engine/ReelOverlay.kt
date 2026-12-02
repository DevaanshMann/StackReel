package com.stackreel.engine

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.Typeface
import android.icu.text.BreakIterator
import android.text.Layout
import android.text.SpannableString
import android.text.Spanned
import android.text.StaticLayout
import android.text.style.CharacterStyle
import android.text.TextPaint
import androidx.media3.effect.CanvasOverlay
import org.json.JSONObject
import kotlin.math.ceil
import kotlin.math.roundToInt

/** The render plan stores RGBA colors. Android's integer format stores alpha first. */
internal fun reelColor(value: String): Int {
  return if (value.length == 9 && value.startsWith("#")) Color.parseColor("#" + value.substring(7) + value.substring(1, 7))
  else Color.parseColor(value)
}

internal class ReelOverlay(context: Context, private val reel: ReelComposition) : CanvasOverlay(true) {
  private val captions = reel.layers.filter { it.getString("kind") == "text" }.sortedBy { it.getInt("z") }
    .map { Caption(context, it, reel.width) }

  private var previousCanvas: Canvas? = null
  private var previousCaptions: List<Caption>? = null

  override fun onDraw(canvas: Canvas, presentationTimeUs: Long) {
    val visible = captions.filter { it.visibleAt(presentationTimeUs) }
    val steady = visible.none { it.animatingAt(presentationTimeUs) }
    // BitmapOverlay reuses its GPU texture when the generation ID is unchanged.
    if (steady && canvas === previousCanvas && visible == previousCaptions) return
    previousCanvas = canvas
    previousCaptions = if (steady) visible else null
    canvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
    canvas.save()
    drawCaptions(canvas, presentationTimeUs)
    canvas.restore()
  }

  fun drawCaptions(canvas: Canvas, timeUs: Long) {
    val save = canvas.save()
    canvas.scale(canvas.width.toFloat() / reel.width, canvas.height.toFloat() / reel.height)
    for (caption in captions) if (caption.visibleAt(timeUs)) caption.draw(canvas, timeUs)
    canvas.restoreToCount(save)
  }
}

private fun progress(elapsed: Long, duration: Long) = if (duration <= 0) 1f
  else (elapsed.toFloat() / duration).coerceIn(0f, 1f)

private class Caption(context: Context, private val layer: JSONObject, maxWidth: Int) {
  private val textStyle = layer.getJSONObject("style")
  private val placement = layer.getJSONObject("placement")
  private val animation = layer.getJSONObject("animation")
  private val background = textStyle.optJSONObject("background")
  private val stroke = textStyle.optJSONObject("stroke")
  private val shadow = textStyle.optJSONObject("shadow")
  private val padding = background?.f("paddingPx") ?: 0f
  private val paint = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
    color = reelColor(textStyle.getString("color"))
    textSize = textStyle.f("sizePx")
    val font = textStyle.getString("font")
    typeface = try { Typeface.createFromAsset(context.assets, "$font.ttf") }
    catch (_: RuntimeException) { Typeface.create("sans-serif", Typeface.BOLD) }
  }
  private val text = SpannableString(layer.getString("text"))
  private val hidden = object : CharacterStyle() {
    override fun updateDrawState(paint: TextPaint) {
      paint.color = Color.TRANSPARENT
      paint.clearShadowLayer()
    }
  }
  private val graphemeEnds = buildList {
    val breaks = BreakIterator.getCharacterInstance()
    breaks.setText(text.toString())
    var boundary = breaks.next()
    while (boundary != BreakIterator.DONE) {
      add(boundary)
      boundary = breaks.next()
    }
  }
  private val contentWidth = ceil(Layout.getDesiredWidth(text, paint).toDouble()).toInt()
    .coerceIn(1, (maxWidth - 2 * padding).toInt().coerceAtLeast(1))
  private val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, contentWidth)
    .setIncludePad(false).setAlignment(when (textStyle.getString("align")) {
      "center" -> Layout.Alignment.ALIGN_CENTER
      "right" -> Layout.Alignment.ALIGN_OPPOSITE
      else -> Layout.Alignment.ALIGN_NORMAL
    }).build()
  private val width = contentWidth + 2 * padding
  private val height = layout.height + 2 * padding
  private val anchor = placement.getString("anchor")
  private val anchorX = when { anchor.contains("left") -> 0f; anchor.contains("right") -> width; else -> width / 2 }
  private val anchorY = when { anchor.contains("top") -> 0f; anchor.contains("bottom") -> height; else -> height / 2 }

  fun visibleAt(time: Long) = time in layer.start until layer.end && text.isNotEmpty()
  fun animatingAt(time: Long) =
    (animation.getString("in") != "none" && time < layer.start + animation.getLong("inDurationUs")) ||
      (animation.getString("out") != "none" && time >= layer.end - animation.getLong("outDurationUs"))

  fun draw(canvas: Canvas, time: Long) {
    if (time !in layer.start until layer.end || text.isEmpty()) return
    val enter = animation.getLong("inDurationUs")
    val exit = animation.getLong("outDurationUs")
    val entering = time - layer.start < enter
    val leaving = !entering && layer.end - time < exit
    val mode = if (entering) animation.getString("in") else if (leaving) animation.getString("out") else "none"
    val fraction = if (entering) progress(time - layer.start, enter) else if (leaving) progress(layer.end - time, exit) else 1f
    val alpha = layer.getDouble("opacity") * if (mode == "fade") fraction else 1f
    val travel = (if (entering) -1 else 1) * (1 - fraction)
    val moveX = when (mode) { "slide-left" -> -width * travel; "slide-right" -> width * travel; else -> 0f }
    val moveY = when (mode) { "slide-up" -> -height * travel; "slide-down" -> height * travel; else -> 0f }
    val scale = when (mode) {
      "pop" -> { val t = fraction - 1; 1 + 2.7f * t * t * t + 1.7f * t * t }
      "bounce" -> { val t = fraction * 2.75f; when {
        t < 1 -> t * t
        t < 2 -> (t - 1.5f) * (t - 1.5f) + .75f
        t < 2.5 -> (t - 2.25f) * (t - 2.25f) + .9375f
        else -> (t - 2.625f) * (t - 2.625f) + .984375f
      } }
      "scale" -> fraction
      else -> 1f
    }
    if (alpha <= 0 || scale <= 0) return
    val save = canvas.save()
    canvas.translate(placement.f("xPx") + moveX, placement.f("yPx") + moveY)
    canvas.rotate(placement.f("rotationDeg"))
    canvas.scale(scale, scale)
    canvas.translate(-anchorX, -anchorY)
    if (alpha < 1) canvas.saveLayerAlpha(null, (alpha * 255).roundToInt())
    if (background != null) {
      val r = background.f("cornerRadiusPx")
      canvas.drawRoundRect(0f, 0f, width, height, r, r, Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = reelColor(background.getString("color"))
      })
    }
    canvas.translate(padding, padding)
    text.removeSpan(hidden)
    if (mode == "typewriter" && fraction < 1f) {
      val count = (fraction * graphemeEnds.size).toInt()
      val end = graphemeEnds.getOrNull(count - 1) ?: 0
      text.setSpan(hidden, end, text.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    if (stroke != null) {
      paint.style = Paint.Style.STROKE
      paint.strokeJoin = Paint.Join.ROUND
      paint.strokeWidth = 2 * stroke.f("widthPx")
      paint.color = reelColor(stroke.getString("color"))
      layout.draw(canvas)
    }
    paint.style = Paint.Style.FILL
    paint.color = reelColor(textStyle.getString("color"))
    if (shadow != null) paint.setShadowLayer(shadow.f("blurPx"), shadow.f("offsetXPx"), shadow.f("offsetYPx"), reelColor(shadow.getString("color")))
    layout.draw(canvas)
    paint.clearShadowLayer()
    canvas.restoreToCount(save)
  }
}
