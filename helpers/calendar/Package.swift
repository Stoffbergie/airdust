// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "airdust-calendar-helper",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "airdust-calendar-helper")
    ]
)
