# Authentic App Store capture

This isolated workflow builds the mobile app at the recorded source commit, creates a fresh native
iOS Simulator, and navigates its actual UI with XCTest. It does not replace the
Capacitor bridge, generate assistant responses, modify web pages, or use the
repository's browser-based fixture screenshots.

The capture branch includes a functional startup correction: Capacitor 8.5's
programmatic scene must instantiate `BrowserViewController` so it registers the
real `MobileAgent` plugin. Captures therefore describe that corrected source
commit, not the original failing main-branch build. No capture-only app behavior
or UI is substituted.

The workflow runs only on `codex/app-store-assets-20261203` or manual dispatch.
It has read-only repository permissions, uses no signing credentials, and does
not publish the app or deploy any website.

Artifacts contain native PNG screenshots, the original XCTest result/export,
build and test logs, a provenance manifest, and a raw simulator recording. The
recording includes test startup/navigation and is **not an upload-ready preview**;
select a continuous 15–30 second segment of real app usage after inspection.
Capture event timestamps are printed as `BULLE_CAPTURE <epoch> <name>` in test
logs. The recording start timestamp is stored separately.

iPhone targets the actual iPhone 16 Pro Simulator at 1206 × 2622 pixels. iPad
targets iPad Pro 13-inch M4 or M5 at 2064 × 2752. Missing exact devices/runtimes or
incorrect screenshot dimensions fail explicitly; no resized fixture is used.

The existing native icon files are solid black. This capture leaves them
unchanged and records the issue; it must be corrected separately before release.

Simulator screenshots document UI appearance. They do not prove physical-device
QA, working paid provider credentials, all connector logins, signing, or approval.
