import Foundation
import LocalAuthentication

/// What the person answered. macOS puts the name of this executable in its prompt, hence "Airdust".
enum Answer: String {
    case approved
    case cancelled
    case noPassword = "no-password"
    case rejected
    case failed
}

/// Lets macOS ask for the login password in its own window. The password never reaches Airdust.
func askOwner(to reason: String) async -> Answer {
    do {
        let isOwner = try await LAContext().evaluatePolicy(
            .deviceOwnerAuthentication,
            localizedReason: reason
        )
        return isOwner ? .approved : .failed
    } catch let error as LAError {
        switch error.code {
        case .userCancel: return .cancelled
        case .passcodeNotSet: return .noPassword
        case .authenticationFailed: return .rejected
        default: return .failed
        }
    } catch {
        return .failed
    }
}

let reason = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
let answer = reason.isEmpty ? Answer.failed : await askOwner(to: reason)
print(answer.rawValue)
exit(answer == .approved ? 0 : 1)
