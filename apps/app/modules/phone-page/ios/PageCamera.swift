import UIKit

private let quality: CGFloat = 0.7
private let line: CGFloat = 3
private let badge: CGFloat = 18
private let pad: CGFloat = 4
private let cover = UIColor(red: 68 / 255, green: 68 / 255, blue: 68 / 255, alpha: 1)
private let mark = UIColor(red: 230 / 255, green: 0, blue: 122 / 255, alpha: 1)

internal struct PageCamera {
  let size: CGSize
  let ask: Ask
  let part: CGRect
  let scale: CGFloat

  init(size: CGSize, screen: CGFloat, ask: Ask) {
    self.size = size
    self.ask = ask
    let region = CGRect(x: ask.region.x * size.width, y: ask.region.y * size.height, width: ask.region.width * size.width, height: ask.region.height * size.height)
    let inside = region.intersection(CGRect(origin: .zero, size: size))
    part = inside.isEmpty ? CGRect(origin: .zero, size: size) : inside
    scale = min(screen, CGFloat(ask.maxEdge) / max(part.width, part.height))
  }

  func develop(_ image: UIImage) -> [String: Any]? {
    let area = CGRect(x: 0, y: 0, width: max(1, (part.width * scale).rounded()), height: max(1, (part.height * scale).rounded()))
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: area.size, format: format)
    let plain = renderer.image { context in
      UIColor.white.setFill()
      context.fill(area)
      image.draw(in: area)
    }
    let marked = renderer.jpegData(withCompressionQuality: quality) { context in
      plain.draw(in: area)
      cover.setFill()
      for mask in ask.masks {
        context.fill(placed(mask))
      }
      for one in ask.marks {
        label(placed(one), one.ref, in: area, context)
      }
    }
    guard let pixels = plain.cgImage else {
      return nil
    }
    return ["image": marked.base64EncodedString(), "width": Int(area.width), "height": Int(area.height), "blank": blank(pixels)]
  }

  private func placed(_ box: Box) -> CGRect {
    return CGRect(
      x: (box.x * size.width - part.minX) * scale,
      y: (box.y * size.height - part.minY) * scale,
      width: box.width * size.width * scale,
      height: box.height * size.height * scale
    )
  }

  private func label(_ box: CGRect, _ ref: String, in area: CGRect, _ context: UIGraphicsImageRendererContext) {
    mark.setStroke()
    context.cgContext.setLineWidth(line)
    context.cgContext.stroke(box)
    let words = NSAttributedString(string: ref, attributes: [.font: UIFont.boldSystemFont(ofSize: badge), .foregroundColor: UIColor.white])
    let tall = badge + pad
    let wide = words.size().width + 2 * pad
    let left = min(max(0, box.minX), max(0, area.width - wide))
    let top = min(max(0, box.minY), max(0, area.height - tall))
    mark.setFill()
    context.fill(CGRect(x: left, y: top, width: wide, height: tall))
    words.draw(at: CGPoint(x: left + pad, y: top))
  }
}

private func blank(_ image: CGImage) -> Bool {
  let (width, height) = (image.width, image.height)
  var pixels = [UInt8](repeating: 0, count: width * height * 4)
  let drawn = pixels.withUnsafeMutableBytes { bytes -> Bool in
    guard let context = CGContext(data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
      return false
    }
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return true
  }
  guard drawn else {
    return false
  }
  for at in stride(from: 0, to: pixels.count, by: 12) {
    for channel in 0..<3 where abs(Int(pixels[at + channel]) - Int(pixels[channel])) > 2 {
      return false
    }
  }
  return true
}
