import XCTest
import UIKit

/// Real UI automation against the unchanged packaged application. No native bridge
/// replacement, fixture state, simulated answers or injected website content.
final class CaptureUITests: XCTestCase {
    private var app: XCUIApplication!
    private let device = UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication(bundleIdentifier: "com.bullebrowser.mobile")
        app.launch()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 30))
        let ready = button(["Open Settings", "Settings"]).waitForExistence(timeout: 30)
        if !ready {
            print("BULLE_STARTUP_HIERARCHY\n\(app.debugDescription)\nBULLE_STARTUP_HIERARCHY_END")
            let diagnostic = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            diagnostic.name = "Diagnostic_LaunchFailure"
            diagnostic.lifetime = .keepAlways
            add(diagnostic)
        }
        XCTAssertTrue(ready, "The genuine app did not expose its Settings control after launch.")
    }

    private func button(_ labels: [String]) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label IN %@", labels)).firstMatch
    }

    private func text(_ label: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func capture(_ number: String, _ title: String) {
        // Hold each real scene so the accompanying recording has usable footage.
        Thread.sleep(forTimeInterval: 4)
        let name = "BulleBrowser_\(device)_\(number)_\(title)"
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
        print("BULLE_CAPTURE \(Date().timeIntervalSince1970) \(name)")
    }

    private func scrollTo(_ element: XCUIElement, attempts: Int = 8) -> Bool {
        for _ in 0..<attempts {
            if element.exists && element.isHittable { return true }
            app.webViews.firstMatch.swipeUp()
        }
        return element.exists && element.isHittable
    }

    func testCaptureAuthenticAppScreens() throws {
        capture("01", "Assistant")

        button(["Open Settings", "Settings"]).tap()
        XCTAssertTrue(text("Task access").waitForExistence(timeout: 15))
        capture("02", "Task_Access")

        // The fresh simulator starts with every capability off. Interact with the
        // real HTML label to enable the actual persisted native browsing setting.
        let browsingLabel = app.staticTexts.matching(
            NSPredicate(format: "label BEGINSWITH %@", "Browse websites")
        ).firstMatch
        if browsingLabel.exists && browsingLabel.isHittable {
            browsingLabel.tap()
        } else {
            let permission = app.descendants(matching: .any).matching(
                NSPredicate(format: "label BEGINSWITH %@", "Browse websites")
            ).firstMatch
            XCTAssertTrue(permission.exists && permission.isHittable,
                          "The real browsing permission control was not accessible.")
            permission.tap()
        }

        let connectors = text("Connectors")
        XCTAssertTrue(scrollTo(connectors), "Could not reach the actual connector catalog.")
        // One additional short swipe puts the catalog and its explanation on screen.
        app.webViews.firstMatch.swipeUp(velocity: .slow)
        capture("03", "Connectors")

        let done = button(["Back to assistant", "Done"])
        // The current flex layout keeps the header visible; retain a real UI
        // scroll fallback for WebKit accessibility/layout differences.
        for _ in 0..<8 {
            if done.exists && done.isHittable { break }
            app.webViews.firstMatch.swipeDown()
        }
        XCTAssertTrue(done.exists && done.isHittable, "Could not return from Settings.")
        done.tap()
        let research = button(["Research a funder"])
        if !research.isHittable {
            app.webViews.firstMatch.swipeUp()
        }
        XCTAssertTrue(research.waitForExistence(timeout: 15))
        research.tap()
        XCTAssertTrue(text("Which funder should I research?").waitForExistence(timeout: 15))
        capture("04", "Funder_Research")

        // An optional fifth image uses a real publicly accessible official site.
        // Network failure does not replace its content with a local fixture.
        let address = app.textFields.matching(NSPredicate(
            format: "label == %@ OR placeholderValue == %@",
            "Website address or search", "Search or enter a website"
        )).firstMatch
        if address.exists && address.isEnabled && address.isHittable {
            address.tap()
            address.typeText("https://www.sba.gov/")
            let go = button(["Go"])
            if go.exists && go.isHittable { go.tap() }
            let deadline = Date().addingTimeInterval(40)
            var loaded = false
            while Date() < deadline {
                let agency = app.descendants(matching: .any).matching(NSPredicate(
                    format: "label CONTAINS[c] %@", "Small Business Administration"
                )).firstMatch
                if agency.exists && agency.isHittable { loaded = true; break }
                Thread.sleep(forTimeInterval: 1)
            }
            if loaded {
                capture("05", "Official_SBA_Website")
            } else {
                print("BULLE_CAPTURE_OMITTED Official website was not verified visible; no substitute screenshot created.")
            }
        } else {
            print("BULLE_CAPTURE_OMITTED Address field was not available for authentic navigation.")
        }
    }
}
