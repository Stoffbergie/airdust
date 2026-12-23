// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "airdust-password-prompt",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "Airdust")
    ]
)
