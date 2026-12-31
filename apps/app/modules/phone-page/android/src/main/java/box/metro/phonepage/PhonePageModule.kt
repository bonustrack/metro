package box.metro.phonepage

import android.content.ComponentCallbacks2
import android.content.res.Configuration
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

internal class Box : Record {
  @Field val x: Double = 0.0
  @Field val y: Double = 0.0
  @Field val width: Double = 0.0
  @Field val height: Double = 0.0
  @Field val ref: String = ""
}

internal class Ask : Record {
  @Field val region: Box = Box()
  @Field val masks: List<Box> = emptyList()
  @Field val marks: List<Box> = emptyList()
  @Field val maxEdge: Int = 1200
  @Field val drawn: Boolean = false
}

internal class Point : Record {
  @Field val x: Double = 0.0
  @Field val y: Double = 0.0
}

class PhonePageModule : Module() {
  private val memory = object : ComponentCallbacks2 {
    override fun onTrimMemory(level: Int) {
      if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW && level != ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) sendEvent("onTight")
    }

    override fun onConfigurationChanged(newConfig: Configuration) = Unit

    override fun onLowMemory() {
      sendEvent("onTight")
    }
  }

  override fun definition() = ModuleDefinition {
    Name("PhonePage")

    Constant("supported") { Build.VERSION.SDK_INT >= Build.VERSION_CODES.O }

    Events("onBlocked", "onTight")

    OnCreate { appContext.reactContext?.registerComponentCallbacks(memory) }

    OnDestroy { appContext.reactContext?.unregisterComponentCallbacks(memory) }

    AsyncFunction("guard") Coroutine { tag: Int, person: Boolean ->
      withContext(Dispatchers.Main) { guard(tag, person) }
    }

    AsyncFunction("capture") Coroutine { tag: Int, ask: Ask ->
      capture(tag, ask)
    }

    AsyncFunction("touch") Coroutine { tag: Int, path: List<Point>, holdMs: Int ->
      withContext(Dispatchers.Main) { pageOf(tag)?.let { touch(it, path, holdMs.toLong()) } ?: false }
    }

    AsyncFunction("clear") Coroutine { ->
      withContext(Dispatchers.Main) { clear() }
    }
  }

  private fun pageOf(tag: Int): WebView? = appContext.findView<View>(tag)?.let { webViewIn(it) }

  private fun webViewIn(view: View): WebView? = when (view) {
    is WebView -> view
    is ViewGroup -> (0 until view.childCount).firstNotNullOfOrNull { webViewIn(view.getChildAt(it)) }
    else -> null
  }

  private fun guard(tag: Int, person: Boolean): Boolean {
    val page = pageOf(tag) ?: return false
    val guard = page.webChromeClient as? PageGuard ?: PageGuard(page.webChromeClient).also { page.webChromeClient = it }
    guard.person = person
    page.setDownloadListener { _, _, _, _, _ -> sendEvent("onBlocked", mapOf("tag" to tag)) }
    (page.parent as? ViewGroup)?.descendantFocusability = if (person) ViewGroup.FOCUS_BEFORE_DESCENDANTS else ViewGroup.FOCUS_BLOCK_DESCENDANTS
    if (!person) page.clearFocus()
    return true
  }

  private suspend fun capture(tag: Int, ask: Ask): Map<String, Any>? {
    val camera = withContext(Dispatchers.Main) { pageOf(tag)?.takeIf { it.width > 0 && it.height > 0 }?.let { PageCamera(it, ask) } } ?: return null
    val picture = withContext(Dispatchers.Main) { camera.shoot(appContext.currentActivity?.window) } ?: return null
    return withContext(Dispatchers.Default) { camera.develop(picture) }
  }

  private suspend fun clear() {
    val cookies = CookieManager.getInstance()
    suspendCancellableCoroutine<Unit> { done -> cookies.removeAllCookies { done.resume(Unit) } }
    cookies.flush()
    WebStorage.getInstance().deleteAllData()
    val context = appContext.reactContext ?: return
    WebView(context).apply {
      clearCache(true)
      destroy()
    }
  }
}
