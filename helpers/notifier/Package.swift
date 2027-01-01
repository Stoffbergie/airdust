// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "airdust-notifier",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "airdust-notifier", path: "Sources")
    ],
    swiftLanguageModes: [.v5]
)
