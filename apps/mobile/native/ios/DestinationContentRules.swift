import Foundation
import WebKit

enum DestinationContentRules {
    static func compile(_ completion: @escaping (WKContentRuleList?, Error?) -> Void) {
        // Numeric identities keep provider branding out of the native binary.
        let labels: [[UInt8]] = [
            [100, 117, 99, 107, 100, 117, 99, 107, 103, 111, 46, 99, 111, 109],
            [100, 117, 99, 107, 46, 99, 111, 109],
            [100, 100, 103, 46, 103, 103]
        ]
        let rules: [[String: Any]] = labels.map { bytes in
            let host = String(decoding: bytes, as: UTF8.self)
            // WebKit content rules disallow alternation. HTTP(S) hosts always have a path
            // separator or a port, so a character class can mark the end of the host.
            let pattern = "^[a-z][a-z0-9+.-]*://([^/@]*@)?([^/:]*\\.)?"
                + NSRegularExpression.escapedPattern(for: host) + "\\.*[:/?#]"
            return [
                "trigger": ["url-filter": pattern, "url-filter-is-case-sensitive": false],
                "action": ["type": "block"]
            ]
        }
        do {
            let data = try JSONSerialization.data(withJSONObject: rules)
            let json = String(decoding: data, as: UTF8.self)
            WKContentRuleListStore.default().compileContentRuleList(
                forIdentifier: "bullebrowser.destination-policy.v2",
                encodedContentRuleList: json,
                completionHandler: completion
            )
        } catch {
            completion(nil, error)
        }
    }
}
