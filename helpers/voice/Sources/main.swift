import AVFoundation
import Foundation
import Speech

/// What one language made of a voice message.
struct Writing: Encodable {
    var ok = true
    let text: String
    /// How sure macOS is of the words, from 0 to 1.
    let confidence: Double
}

struct Problem: Encodable {
    let ok = false
    let error: String
}

struct Request: Decodable {
    let path: String
}

func answer(_ value: some Encodable) {
    guard let data = try? JSONEncoder().encode(value) else { return }
    FileHandle.standardOutput.write(data)
}

/// Above this the words are right, so no other language has to be tried.
let clearlySure = 0.8

enum Failure: Error {
    /// The model of a language is not on this Mac yet and could not be fetched.
    case noModel
}

@available(macOS 26, *)
func fetchModel(for transcriber: SpeechTranscriber) async throws {
    do {
        let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber])
        try await request?.downloadAndInstall()
    } catch {
        throw Failure.noModel
    }
}

@available(macOS 26, *)
func write(_ file: AVAudioFile, in locale: Locale) async throws -> Writing {
    let transcriber = SpeechTranscriber(
        locale: locale,
        transcriptionOptions: [],
        reportingOptions: [],
        attributeOptions: [.transcriptionConfidence]
    )
    try await fetchModel(for: transcriber)
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    async let results = transcriber.results.reduce(into: AttributedString()) { $0 += $1.text }
    if let last = try await analyzer.analyzeSequence(from: file) {
        try await analyzer.finalizeAndFinish(through: last)
    } else {
        await analyzer.cancelAndFinishNow()
    }
    let words = try await results
    var sure = 0.0
    var letters = 0
    for run in words.runs {
        guard let confidence = run.transcriptionConfidence else { continue }
        let count = words[run.range].characters.count
        sure += confidence * Double(count)
        letters += count
    }
    return Writing(
        text: String(words.characters).trimmingCharacters(in: .whitespacesAndNewlines),
        confidence: letters == 0 ? 0 : sure / Double(letters)
    )
}

/// The languages of this Mac that macOS can write, in the order the person put them.
@available(macOS 26, *)
func listLanguages() async -> [Locale] {
    var found: [Locale] = []
    for name in Locale.preferredLanguages {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: name)),
              !found.contains(where: { $0.identifier(.bcp47) == locale.identifier(.bcp47) })
        else { continue }
        found.append(locale)
    }
    return found
}

/// Goes on without a model that cannot be fetched, as another language may fit.
@available(macOS 26, *)
func writeIfPossible(_ url: URL, in locale: Locale) async throws -> Writing? {
    do {
        return try await write(AVAudioFile(forReading: url), in: locale)
    } catch Failure.noModel {
        return nil
    }
}

/// Writes a voice message in the language of this Mac that fits it best.
@available(macOS 26, *)
func writeOut(_ url: URL, in languages: [Locale]) async throws -> Writing {
    var best = Writing(text: "", confidence: 0)
    var lacksModel = false
    for locale in languages {
        guard let writing = try await writeIfPossible(url, in: locale) else {
            lacksModel = true
            continue
        }
        if writing.confidence > best.confidence { best = writing }
        if writing.confidence >= clearlySure { return writing }
    }
    if lacksModel { throw Failure.noModel }
    return best
}

@available(macOS 26, *)
func run() async {
    guard SpeechTranscriber.isAvailable else { return answer(Problem(error: "not_supported")) }
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let request = try? JSONDecoder().decode(Request.self, from: input) else {
        return answer(Problem(error: "bad_request"))
    }
    let languages = await listLanguages()
    guard !languages.isEmpty else { return answer(Problem(error: "not_supported")) }
    do {
        answer(try await writeOut(URL(fileURLWithPath: request.path), in: languages))
    } catch Failure.noModel {
        answer(Problem(error: "no_model"))
    } catch {
        answer(Problem(error: "not_written"))
    }
}

if #available(macOS 26, *) {
    await run()
} else {
    answer(Problem(error: "not_supported"))
}
