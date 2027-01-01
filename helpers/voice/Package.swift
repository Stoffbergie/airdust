// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "airdust-voice-helper",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "airdust-voice-helper", path: "Sources")
    ]
)
