import Foundation
import WebKit

DestinationContentRules.compile { list, error in
    DispatchQueue.main.async {
        guard let list, error == nil else {
            FileHandle.standardError.write(
                Data("iOS browser rules failed to compile: \(error?.localizedDescription ?? "no compiled list")\n".utf8)
            )
            exit(EXIT_FAILURE)
        }
        let controller = WKUserContentController()
        controller.add(list)
        print("WebKit compiled and attached the iOS destination rules.")
        exit(EXIT_SUCCESS)
    }
}
RunLoop.main.run()
exit(EXIT_FAILURE)
