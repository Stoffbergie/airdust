#if canImport(MapKit)
import Foundation
import MapKit

private let answerSeconds: TimeInterval = 6
private let nearbyMeters: CLLocationDistance = 300_000
private let timeZonePlaces = "/usr/share/zoneinfo/zone.tab"

struct PlacesRequest: Decodable {
    let words: String
}

struct FoundPlace: Encodable {
    let name: String
    let address: String?
}

struct PlacesResponse: Encodable {
    let ok: Bool
    let places: [FoundPlace]
}

/// Reads an ISO 6709 number such as `+2102` or `-0133052`, with two or three digits of degrees.
private func degrees(_ text: Substring, degreeDigits: Int) -> Double? {
    let digits = text.dropFirst()
    let parts = [digits.prefix(degreeDigits), digits.dropFirst(degreeDigits).prefix(2),
                 digits.dropFirst(degreeDigits + 2).prefix(2)]
    guard let whole = Double(parts[0]), let minutes = Double(parts[1]) else { return nil }
    let size = whole + minutes / 60 + (Double(parts[2]) ?? 0) / 3600
    return text.hasPrefix("-") ? -size : size
}

/// The part of the world this Mac's clock is set to, so that nobody is asked for their location.
private func regionOfTimeZone() -> MKCoordinateRegion? {
    guard let table = try? String(contentsOfFile: timeZonePlaces, encoding: .utf8) else { return nil }
    let zone = TimeZone.current.identifier
    for line in table.split(separator: "\n") {
        let fields = line.split(separator: "\t")
        guard fields.count >= 3, fields[2] == zone else { continue }
        let position = fields[1]
        guard
            let split = position.dropFirst().firstIndex(where: { $0 == "+" || $0 == "-" }),
            let latitude = degrees(position[..<split], degreeDigits: 2),
            let longitude = degrees(position[split...], degreeDigits: 3)
        else { return nil }
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: latitude, longitude: longitude),
            latitudinalMeters: nearbyMeters,
            longitudinalMeters: nearbyMeters
        )
    }
    return nil
}

/// Asks Apple Maps which places fit words that are still being typed, then prints them.
@MainActor
final class PlaceFinder: NSObject, @preconcurrency MKLocalSearchCompleterDelegate {
    private let completer = MKLocalSearchCompleter()
    private let words: String
    private let region = regionOfTimeZone()

    init(words: String) {
        self.words = words
        super.init()
        completer.delegate = self
        completer.resultTypes = [.address, .pointOfInterest]
        if let region { completer.region = region }
    }

    func start() {
        completer.queryFragment = words
    }

    func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
        let places = completer.results.map { FoundPlace(name: $0.title, address: $0.subtitle.isEmpty ? nil : $0.subtitle) }
        if places.isEmpty {
            searchWholeWords()
        } else {
            finish(places)
        }
    }

    func completer(_ completer: MKLocalSearchCompleter, didFailWithError error: Error) {
        searchWholeWords()
    }

    /// Finds what the suggestions leave out, like a business by a part of its name.
    private func searchWholeWords() {
        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = words
        if let region { request.region = region }
        MKLocalSearch(request: request).start { response, error in
            let isNothingThere = (error as? MKError)?.code == .placemarkNotFound
            guard response != nil || isNothingThere else { return finish(nil) }
            finish((response?.mapItems ?? []).compactMap { item in
                item.name.map { FoundPlace(name: $0, address: item.placemark.title) }
            })
        }
    }
}

private func finish(_ places: [FoundPlace]?) {
    printJson(PlacesResponse(ok: places != nil, places: places ?? []))
    exit(0)
}

@MainActor
func runPlacesCommand() {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let request = try? JSONDecoder().decode(PlacesRequest.self, from: input) else {
        return finish(nil)
    }
    let finder = PlaceFinder(words: request.words)
    finder.start()
    RunLoop.main.run(until: Date(timeIntervalSinceNow: answerSeconds))
    withExtendedLifetime(finder) { finish(nil) }
}
#endif
