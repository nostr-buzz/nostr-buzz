// Writes one signing identity (certificate and private key) from the Keychain to a .p12 file,
// protected by the password in P12_PASSWORD. Used by setup-github.sh; macOS asks to allow it.
//
//   P12_PASSWORD=… swift export-identity.swift "Developer ID Application: …" out.p12
import Foundation
import Security

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

let arguments = CommandLine.arguments
guard arguments.count == 3 else { fail("usage: swift export-identity.swift <identity name> <out.p12>") }
let (name, output) = (arguments[1], arguments[2])
guard let password = ProcessInfo.processInfo.environment["P12_PASSWORD"], !password.isEmpty else {
    fail("P12_PASSWORD is not set.")
}

let query: [String: Any] = [
    kSecClass as String: kSecClassIdentity,
    kSecMatchLimit as String: kSecMatchLimitAll,
    kSecReturnRef as String: true,
]
var found: CFTypeRef?
guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let items = found as? [Any] else {
    fail("No signing identities in the Keychain.")
}
let identity = items.map { $0 as! SecIdentity }.first { identity in
    var certificate: SecCertificate?
    guard SecIdentityCopyCertificate(identity, &certificate) == errSecSuccess, let certificate else { return false }
    return SecCertificateCopySubjectSummary(certificate) as String? == name
}
guard let identity else { fail("\(name) is not in the Keychain.") }

let passphrase = password as CFString
var parameters = SecItemImportExportKeyParameters()
parameters.version = UInt32(SEC_KEY_IMPORT_EXPORT_PARAMS_VERSION)
parameters.passphrase = Unmanaged.passUnretained(passphrase)
var exported: CFData?
let status = SecItemExport(identity, .formatPKCS12, [], &parameters, &exported)
guard status == errSecSuccess, let exported else {
    fail("Could not export it: \(SecCopyErrorMessageString(status, nil) as String? ?? "error \(status)")")
}
do {
    try (exported as Data).write(to: URL(fileURLWithPath: output), options: .withoutOverwriting)
} catch {
    fail("Could not write \(output): \(error.localizedDescription)")
}
