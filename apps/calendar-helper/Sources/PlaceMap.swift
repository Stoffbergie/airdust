#if canImport(MapKit)
import AppKit
import MapKit

private let drawSeconds: TimeInterval = 10
private let mapSize = NSSize(width: 440, height: 152)
private let pixelsPerPoint = 2
private let mapHeightMeters: CLLocationDistance = 350
private let nearMeters: CLLocationDistance = 30_000

struct PlaceMapRequest: Decodable {
    let words: String?
    let latitude: Double?
    let longitude: Double?
    let isNear: Bool?
    let isDark: Bool
}

struct PlaceMapResponse: Encodable {
    let ok: Bool
    let picture: String?
}

/// MapKit prints notes of its own while it draws, so those go to the error output instead.
private let answerOutput = dup(STDOUT_FILENO)

private func keepNotesOutOfAnswer() {
    _ = answerOutput
    dup2(STDERR_FILENO, STDOUT_FILENO)
}

private func finishMap(_ picture: Data?) {
    fflush(stdout)
    dup2(answerOutput, STDOUT_FILENO)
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

/// Finds a place by its words. With a position it has to be around there, or else that is shown.
/// Without an answer there is no map, so that it is looked up again later.
@MainActor
private func findPlace(_ words: String?, near: CLLocationCoordinate2D?, isDark: Bool) {
    let search = MKLocalSearch.Request()
    search.naturalLanguageQuery = words
    if let near {
        search.region = MKCoordinateRegion(
            center: near, latitudinalMeters: nearMeters, longitudinalMeters: nearMeters
        )
    }
    MKLocalSearch(request: search).start { response, error in
        let isUnanswered = error != nil && (error as? MKError)?.code != .placemarkNotFound
        if isUnanswered { return finishMap(nil) }
        let places = (response?.mapItems ?? []).map(\.placemark.coordinate)
        let found = places.first { place in
            guard let near else { return true }
            return MKMapPoint(place).distance(to: MKMapPoint(near)) < nearMeters
        }
        guard let center = found ?? near else { return finishMap(nil) }
        drawMap(around: center, isDark: isDark)
    }
}

/// Prints a small map with the place in its middle, found by its position or else by its words.
@MainActor
func runPlaceMapCommand() {
    keepNotesOutOfAnswer()
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let request = try? JSONDecoder().decode(PlaceMapRequest.self, from: input) else {
        return finishMap(nil)
    }
    var position: CLLocationCoordinate2D?
    if let latitude = request.latitude, let longitude = request.longitude {
        let center = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        guard CLLocationCoordinate2DIsValid(center) else { return finishMap(nil) }
        position = center
    }
    if let position, request.isNear != true {
        drawMap(around: position, isDark: request.isDark)
    } else {
        findPlace(request.words, near: position, isDark: request.isDark)
    }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: drawSeconds))
    finishMap(nil)
}
#endif
