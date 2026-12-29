#if canImport(MapKit)
import AppKit
import MapKit

private let drawSeconds: TimeInterval = 10
private let mapSize = NSSize(width: 440, height: 152)
private let pixelsPerPoint = 2
private let mapHeightMeters: CLLocationDistance = 350

struct PlaceMapRequest: Decodable {
    let words: String?
    let latitude: Double?
    let longitude: Double?
    let isDark: Bool
}

struct PlaceMapResponse: Encodable {
    let ok: Bool
    let picture: String?
}

private func finishMap(_ picture: Data?) {
    printJson(PlaceMapResponse(ok: picture != nil, picture: picture?.base64EncodedString()))
    exit(0)
}

/// Draws a map with twice the pixels, so that it is sharp on every screen.
private func toPicture(_ map: NSImage) -> Data? {
    let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: Int(mapSize.width) * pixelsPerPoint,
        pixelsHigh: Int(mapSize.height) * pixelsPerPoint,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )
    guard let bitmap else { return nil }
    bitmap.size = mapSize
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    map.draw(in: NSRect(origin: .zero, size: mapSize))
    NSGraphicsContext.restoreGraphicsState()
    return bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.85])
}

@MainActor
private func drawMap(around center: CLLocationCoordinate2D, isDark: Bool) {
    let options = MKMapSnapshotter.Options()
    options.region = MKCoordinateRegion(
        center: center,
        latitudinalMeters: mapHeightMeters,
        longitudinalMeters: mapHeightMeters * mapSize.width / mapSize.height
    )
    options.size = mapSize
    options.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
    MKMapSnapshotter(options: options).start { snapshot, _ in
        finishMap(snapshot.flatMap { toPicture($0.image) })
    }
}

/// Prints a small map with the place in its middle, found by its position or else by its words.
@MainActor
func runPlaceMapCommand() {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let request = try? JSONDecoder().decode(PlaceMapRequest.self, from: input) else {
        return finishMap(nil)
    }
    if let latitude = request.latitude, let longitude = request.longitude {
        let center = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        guard CLLocationCoordinate2DIsValid(center) else { return finishMap(nil) }
        drawMap(around: center, isDark: request.isDark)
    } else {
        let search = MKLocalSearch.Request()
        search.naturalLanguageQuery = request.words
        MKLocalSearch(request: search).start { response, _ in
            guard let place = response?.mapItems.first else { return finishMap(nil) }
            drawMap(around: place.placemark.coordinate, isDark: request.isDark)
        }
    }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: drawSeconds))
    finishMap(nil)
}
#endif
