package box.metro.phonepage

import android.net.Uri
import android.os.Message
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView

internal class PageGuard(private val inner: WebChromeClient?) : WebChromeClient() {
  var person = false

  override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean =
    inner?.onCreateWindow(view, isDialog, isUserGesture, resultMsg) ?: false

  override fun onProgressChanged(view: WebView?, newProgress: Int) {
    inner?.onProgressChanged(view, newProgress)
  }

  override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean = true

  override fun onShowFileChooser(webView: WebView?, filePathCallback: ValueCallback<Array<Uri>>?, fileChooserParams: FileChooserParams?): Boolean {
    if (person) return inner?.onShowFileChooser(webView, filePathCallback, fileChooserParams) ?: false
    filePathCallback?.onReceiveValue(null)
    return true
  }

  override fun onJsBeforeUnload(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
    if (person) return false
    result?.confirm()
    return true
  }

  override fun onPermissionRequest(request: PermissionRequest?) {
    request?.deny()
  }

  override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) {
    callback?.invoke(origin, false, false)
  }
}
