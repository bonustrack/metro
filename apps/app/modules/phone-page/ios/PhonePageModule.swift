import ExpoModulesCore
import WebKit

internal struct Box: Record {
  @Field
  var x: Double = 0.0

  @Field
  var y: Double = 0.0

  @Field
  var width: Double = 0.0

  @Field
  var height: Double = 0.0

  @Field
  var ref: String = ""
}

internal struct Ask: Record {
  @Field
  var region: Box = Box()

  @Field
  var masks: [Box] = []

  @Field
  var marks: [Box] = []

  @Field
  var maxEdge: Int = 1200
}

internal struct Point: Record {
  @Field
  var x: Double = 0.0

  @Field
  var y: Double = 0.0
}

public final class PhonePageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PhonePage")

    Constant("supported") { true }

    Events("onBlocked", "onTight")

    AsyncFunction("guard") { (tag: Int, _: Bool) -> Bool in
      return self.page(tag) != nil
    }.runOnQueue(.main)

    AsyncFunction("capture") { (tag: Int, ask: Ask, promise: Promise) in
      guard let page = self.page(tag), page.bounds.width > 0, page.bounds.height > 0 else {
        promise.resolve(nil)
        return
      }
      let camera = PageCamera(size: page.bounds.size, screen: page.traitCollection.displayScale, ask: ask)
      let setup = WKSnapshotConfiguration()
      setup.rect = camera.part
      page.takeSnapshot(with: setup) { image, _ in
        promise.resolve(image.flatMap { camera.develop($0) })
      }
    }.runOnQueue(.main)

    AsyncFunction("touch") { (_: Int, _: [Point], _: Int) -> Bool in
      return false
    }

    AsyncFunction("clear") { (promise: Promise) in
      WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {
        promise.resolve(nil)
      }
    }.runOnQueue(.main)
  }

  private func page(_ tag: Int) -> WKWebView? {
    return appContext?.findView(withTag: tag, ofType: UIView.self).flatMap { webView(in: $0) }
  }

  private func webView(in view: UIView) -> WKWebView? {
    if let page = view as? WKWebView {
      return page
    }
    return view.subviews.lazy.compactMap { self.webView(in: $0) }.first
  }
}
