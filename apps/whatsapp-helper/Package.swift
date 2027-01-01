// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "airdust-whatsapp-helper",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "airdust-whatsapp-helper", path: "Sources")
    ]
)
