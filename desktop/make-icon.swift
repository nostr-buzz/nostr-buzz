// Makes the desktop app's icon sources from the app icon (the bee on its yellow square), at
// 1024 pixels:
//   mac.png    on Apple's icon grid: an 824 of 1024 rounded square with a soft shadow
//   other.png  the whole square with rounded corners, for Windows and Linux
// Usage: swift make-icon.swift <icon.png> <out folder>
// Then: npx tauri icon <out>/other.png, and icon.icns from npx tauri icon <out>/mac.png.

import AppKit

let args = CommandLine.arguments
guard args.count == 3, let source = NSImage(contentsOfFile: args[1]) else {
    FileHandle.standardError.write("usage: swift make-icon.swift <icon.png> <out folder>\n".data(using: .utf8)!)
    exit(1)
}
let out = URL(fileURLWithPath: args[2])
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

func draw(_ name: String, inset: CGFloat, radius: CGFloat, shadow: Bool) throws {
    guard let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024, bitsPerSample: 8, samplesPerPixel: 4,
        hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    ) else { exit(1) }
    let shape = NSRect(x: inset, y: inset, width: 1024 - 2 * inset, height: 1024 - 2 * inset)
    let path = NSBezierPath(roundedRect: shape, xRadius: radius, yRadius: radius)

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    NSGraphicsContext.current?.imageInterpolation = .high

    NSGraphicsContext.saveGraphicsState()
    if shadow {
        let soft = NSShadow()
        soft.shadowColor = NSColor.black.withAlphaComponent(0.3)
        soft.shadowBlurRadius = 20
        soft.shadowOffset = NSSize(width: 0, height: -8)
        soft.set()
    }
    NSColor(red: 1, green: 0.8, blue: 0.2, alpha: 1).setFill()
    path.fill()
    NSGraphicsContext.restoreGraphicsState()

    path.addClip()
    source.draw(in: shape, from: .zero, operation: .sourceOver, fraction: 1)
    NSGraphicsContext.restoreGraphicsState()

    guard let png = bitmap.representation(using: .png, properties: [:]) else { exit(1) }
    try png.write(to: out.appendingPathComponent(name))
}

try draw("mac.png", inset: 100, radius: 185, shadow: true)
try draw("other.png", inset: 0, radius: 180, shadow: false)
