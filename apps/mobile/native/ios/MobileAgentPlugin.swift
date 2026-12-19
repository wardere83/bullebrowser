import Foundation
import UIKit
import WebKit
import Security
import Capacitor
#if canImport(DeclaredAgeRange)
import DeclaredAgeRange
#endif

@objc(MobileAgentPlugin)
public class MobileAgentPlugin: CAPPlugin, CAPBridgedPlugin, WKNavigationDelegate, WKUIDelegate {
    public let identifier = "MobileAgentPlugin"
    public let jsName = "MobileAgent"
    public let pluginMethods: [CAPPluginMethod] = ["getState", "getAgeEligibility", "requestAgeEligibility", "declareAdult", "invalidateAgeEligibility", "setAccess", "setConnectors", "setKey", "requestModel", "cancelModel", "browser", "viewport", "clearBrowserData", "openExternal"].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }
    private let prefs = UserDefaults.standard
    private let prefix = "bullebrowser.mobile."
    private var tabs: [String: WKWebView] = [:]
    private var order: [String] = []
    private var active = ""
    private var frame = CGRect.zero
    private var visible = false
    private var pending: [String: CAPPluginCall] = [:]
    private var requests: [String: URLSessionDataTask] = [:]
    // Only a yes/no adult result is kept, on this device. Raw age bounds never cross the JS
    // bridge and are never stored. The check runs once; an Apple Account change resets it.
    private let ageVerifiedKey = "bullebrowser.mobile.ageVerified"
    private var ageEligible = false
    private var ageStatus = "required"
    private var ageRevision = 0
    private var ageRequestInFlight = false
    private var ageMethod: String {
        if #available(iOS 26.0, *) { return "apple" }
        return "selfDeclaration"
    }
    private func ageSnapshot() -> JSObject {
        ["status": ageEligible ? "eligible" : (ageStatus == "required" && ageMethod == "selfDeclaration" ? "selfDeclarationRequired" : ageStatus), "method": ageMethod]
    }
    // A transient .inactive state (Control Center, Face ID, Apple's own age-range sheet, an
    // incoming call banner) must not fail a check on a physical device.
    private var inForeground: Bool { UIApplication.shared.applicationState != .background }
    private func ageAuthorization() -> (revision: Int, eligible: Bool) {
        if !Thread.isMainThread { return DispatchQueue.main.sync { self.ageAuthorization() } }
        return (ageRevision, ageEligible && inForeground)
    }
    public override func load() {
        super.load()
        if prefs.bool(forKey: ageVerifiedKey) { ageEligible = true; ageStatus = "eligible" }
        // Keychain items outlive an uninstall, but app preferences do not. On the first launch of a
        // fresh install, remove keys left by an earlier install so a stale or rejected key is never
        // used silently; the app then starts on included access. An update keeps its preferences, so
        // any earlier BulleBrowser preference marks an existing install whose keys must be kept.
        if !prefs.bool(forKey: prefix + "installed") {
            let updated = prefs.dictionaryRepresentation().keys.contains { $0.hasPrefix(prefix) }
            if !updated { ["anthropic", "openai"].forEach { SecItemDelete(credentials($0) as CFDictionary) } }
            prefs.set(true, forKey: prefix + "installed")
        }
        NotificationCenter.default.addObserver(self, selector: #selector(ageSessionDidEnd(_:)), name: .NSUbiquityIdentityDidChange, object: nil)
    }
    deinit { NotificationCenter.default.removeObserver(self) }
    @objc private func ageSessionDidEnd(_ notification: Notification) {
        if Thread.isMainThread { expireAgeEligibility() }
        else { DispatchQueue.main.async { self.expireAgeEligibility() } }
    }
    static let gatewayBase = "https://ai.bullebrowser.com"
    /// A random id for this install, used only to meter the included free allowance.
    private func installId() -> String {
        let name = prefix + "installId"
        if let saved = prefs.string(forKey: name) { return saved }
        let fresh = UUID().uuidString; prefs.set(fresh, forKey: name); return fresh
    }
    private func cancelModelRequests() { requests.values.forEach { $0.cancel() }; requests.removeAll() }
    private func rememberAge(_ eligible: Bool) {
        if eligible { prefs.set(true, forKey: ageVerifiedKey) } else { prefs.removeObject(forKey: ageVerifiedKey) }
    }
    private func expireAgeEligibility() {
        rememberAge(false)
        ageEligible = false; ageStatus = "required"; ageRevision &+= 1
        requests.values.forEach { $0.cancel() }; requests.removeAll()
        pending.values.forEach { $0.reject("Confirm adult eligibility again before browsing.") }; pending.removeAll()
        tabs.values.forEach { $0.stopLoading(); $0.isHidden = true }
        visible = false
        notifyListeners("ageEligibilityChanged", data: ageSnapshot())
        notifyTabs()
    }
    @objc func getAgeEligibility(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.ageSnapshot()) }
    }
    @objc func invalidateAgeEligibility(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.expireAgeEligibility(); call.resolve(self.ageSnapshot()) }
    }
    @objc func requestAgeEligibility(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard !self.ageRequestInFlight else { call.reject("An age-range request is already open."); return }
            if self.ageEligible { call.resolve(self.ageSnapshot()); return }
            self.ageStatus = "required"
            if #available(iOS 26.0, *) {
                #if canImport(DeclaredAgeRange)
                guard let presenter = self.bridge?.viewController, self.inForeground else { call.resolve(["status": "unavailable", "method": "apple"]); return }
                self.ageRequestInFlight = true
                let revision = self.ageRevision
                Task { @MainActor in
                    defer { self.ageRequestInFlight = false }
                    do {
                        let response = try await AgeRangeService.shared.requestAgeRange(ageGates: 18, in: presenter)
                        guard revision == self.ageRevision, self.inForeground else { call.resolve(self.ageSnapshot()); return }
                        switch response {
                        case .sharing(let range):
                            self.ageEligible = (range.lowerBound ?? 0) >= 18
                            self.ageStatus = self.ageEligible ? "eligible" : "notEligible"
                            self.rememberAge(self.ageEligible)
                        case .declinedSharing:
                            self.ageStatus = "declined"
                        @unknown default:
                            self.ageStatus = "unavailable"
                        }
                    } catch {
                        // Missing account, entitlement, network, or declined onboarding is not adulthood.
                        guard revision == self.ageRevision else { call.resolve(self.ageSnapshot()); return }
                        self.ageStatus = "unavailable"
                    }
                    call.resolve(self.ageSnapshot())
                }
                #else
                // Never weaken the iOS 26 gate when built with an incompatible SDK.
                call.resolve(["status": "unavailable", "method": "apple"])
                #endif
            } else {
                call.resolve(["status": "selfDeclarationRequired", "method": "selfDeclaration"])
            }
        }
    }
    @objc func declareAdult(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if #available(iOS 26.0, *) { call.reject("Use Apple’s age-range check on this device."); return }
            guard let isAdult = call.getBool("isAdult"), self.inForeground else { call.reject("Confirm your age while the app is open."); return }
            self.ageEligible = isAdult; self.ageStatus = isAdult ? "eligible" : "notEligible"
            self.rememberAge(isAdult)
            call.resolve(self.ageSnapshot())
        }
    }
    private let redirectGuard = NoModelRedirect()
    private lazy var modelSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil; config.urlCache = nil
        config.timeoutIntervalForRequest = 120; config.timeoutIntervalForResource = 600
        return URLSession(configuration: config, delegate: redirectGuard, delegateQueue: nil)
    }()
    // Browsing is on from first launch (the age gate and per-task AI-sharing consent still apply);
    // files and external app links stay off until the user turns them on. An explicit choice is kept.
    private func allowed(_ capability: String) -> Bool { prefs.object(forKey: prefix + capability) as? Bool ?? (capability == "browsing") }
    private func credentials(_ provider: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.bullebrowser.mobile.assistant", kSecAttrAccount as String: provider]
    }
    private func key(_ provider: String) -> String? {
        var query = credentials(provider); query[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    @objc func getState(_ call: CAPPluginCall) {
        let custom = prefs.array(forKey: prefix + "custom") ?? []
        call.resolve(["browsing": allowed("browsing"), "files": allowed("files"), "externalApps": allowed("externalApps"), "enabledConnectors": prefs.stringArray(forKey: prefix + "connectors") ?? [], "customConnectors": custom, "hasKeyAnthropic": key("anthropic") != nil, "hasKeyOpenai": key("openai") != nil])
    }
    @objc func setAccess(_ call: CAPPluginCall) {
        guard let capability = call.getString("capability"), ["browsing", "files", "externalApps"].contains(capability), let enabled = call.getBool("enabled") else { call.reject("Invalid access setting."); return }
        prefs.set(enabled, forKey: prefix + capability)
        DispatchQueue.main.async {
            if capability == "browsing" && !enabled { self.visible = false; self.pending.values.forEach { $0.reject("Browsing was turned off.") }; self.pending.removeAll(); self.tabs.values.forEach { $0.stopLoading(); $0.isHidden = true } }
            call.resolve()
        }
    }
    @objc func setConnectors(_ call: CAPPluginCall) {
        guard let enabled = call.getArray("enabled", String.self), enabled.count <= 150, enabled.allSatisfy({ $0.count <= 100 }), let custom = call.getArray("custom", JSObject.self), custom.count <= 50 else { call.reject("Invalid connector catalog."); return }
        for item in custom {
            guard let address = item["url"] as? String, webURL(address) != nil, let id = item["id"] as? String, id.hasPrefix("custom-"), let name = item["name"] as? String, !name.isEmpty, name.count <= 80 else { call.reject("Invalid custom connector."); return }
        }
        prefs.set(enabled, forKey: prefix + "connectors"); prefs.set(custom, forKey: prefix + "custom"); call.resolve()
    }
    @objc func setKey(_ call: CAPPluginCall) {
        guard let provider = call.getString("provider"), ["anthropic", "openai"].contains(provider), let value = call.getString("key")?.trimmingCharacters(in: .whitespacesAndNewlines), value.count <= 512 else { call.reject("Invalid assistant credential."); return }
        let query = credentials(provider)
        // A key change stops AI requests in flight; the one-time age check is not repeated.
        if value.isEmpty {
            let deletion = SecItemDelete(query as CFDictionary)
            guard deletion == errSecSuccess || deletion == errSecItemNotFound else { call.reject("The device could not remove this key."); return }
            DispatchQueue.main.async { self.cancelModelRequests(); call.resolve() }
            return
        }
        let update: [String: Any] = [kSecValueData as String: Data(value.utf8)]
        var status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var entry = query; entry[kSecValueData as String] = Data(value.utf8)
            entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            status = SecItemAdd(entry as CFDictionary, nil)
        }
        if status == errSecSuccess { DispatchQueue.main.async { self.cancelModelRequests(); call.resolve() } } else { call.reject("The device could not protect this key.") }
    }
    @objc func requestModel(_ call: CAPPluginCall) {
        guard let provider = call.getString("provider"), ["anthropic", "openai"].contains(provider), let route = call.getString("route"), ["direct", "included"].contains(route), let body = call.getString("body"), body.utf8.count <= 2_000_000, let id = call.getString("requestId"), let data = body.data(using: .utf8), (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else { call.reject("Connect an assistant key and send a valid request."); return }
        let authorization = ageAuthorization()
        guard authorization.eligible else { call.reject("Confirm adult eligibility before using AI."); return }
        DispatchQueue.main.async {
            guard self.ageEligible, self.ageRevision == authorization.revision, self.inForeground else { call.reject("Confirm adult eligibility before using AI."); return }
            guard self.requests.isEmpty else { call.reject("An assistant request is already running."); return }
            // With the user's own key, requests go straight to the provider. Without one, they go
            // through BulleBrowser's included-access gateway, which adds Bulle's key server-side
            // and meters a free allowance per install. No key is ever stored in the app for it.
            let secret = self.key(provider)
            guard (route == "direct") == (secret != nil) else { call.reject("AI connection changed. Start the task again to review sharing."); return }
            let path = provider == "anthropic" ? "v1/messages" : "v1/chat/completions"
            let endpoint = secret != nil
                ? (provider == "anthropic" ? "https://api.anthropic.com/" : "https://api.openai.com/") + path
                : Self.gatewayBase + "/v1/" + provider + "/" + path
            var request = URLRequest(url: URL(string: endpoint)!); request.httpMethod = "POST"; request.httpBody = data
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if secret == nil {
                request.setValue(self.installId(), forHTTPHeaderField: "x-bulle-install")
                if let turn = call.getString("turn"), turn.range(of: "^[A-Za-z0-9-]{8,64}$", options: .regularExpression) != nil { request.setValue(turn, forHTTPHeaderField: "x-bulle-turn") }
            }
            if provider == "anthropic" {
                if let secret { request.setValue(secret, forHTTPHeaderField: "x-api-key") }
                request.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
                // Only the beta feature list is forwarded; every other JS header is ignored.
                if let beta = call.getString("beta"), beta.count <= 512, beta.range(of: "^[a-z0-9-]+(,[a-z0-9-]+)*$", options: .regularExpression) != nil { request.setValue(beta, forHTTPHeaderField: "anthropic-beta") }
            }
            else if let secret { request.setValue("Bearer " + secret, forHTTPHeaderField: "Authorization") }
            let task = self.modelSession.dataTask(with: request) { data, response, error in
                DispatchQueue.main.async {
                    self.requests.removeValue(forKey: id)
                    guard self.ageEligible, self.ageRevision == authorization.revision, self.inForeground else { call.reject("Adult eligibility changed. Start the task again after confirming it."); return }
                    guard error == nil, let response = response as? HTTPURLResponse, let data = data, data.count <= 16_000_000, let text = String(data: data, encoding: .utf8) else { call.reject("Assistant request failed or was stopped. Please try again."); return }
                    // Streamed replies are text/event-stream; the JS client needs the real type,
                    // and the SDK's retry logic reads the retry headers.
                    var headers = JSObject()
                    for name in ["content-type", "request-id", "retry-after", "retry-after-ms", "x-should-retry", "x-bulle-remaining"] {
                        if let value = response.value(forHTTPHeaderField: name) { headers[name] = value }
                    }
                    call.resolve(["status": response.statusCode, "body": text, "headers": headers])
                }
            }
            self.requests[id] = task; task.resume()
        }
    }
    @objc func cancelModel(_ call: CAPPluginCall) {
        // Free the slot now, so a task started right after Stop is not refused as "already running".
        DispatchQueue.main.async { if let id = call.getString("requestId") { self.requests.removeValue(forKey: id)?.cancel() }; call.resolve() }
    }
    private func restrictedHost(_ input: String) -> Bool {
        let normalized = input.folding(options: [.caseInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX")).replacingOccurrences(of: "\u{3002}", with: ".").replacingOccurrences(of: "\u{ff61}", with: ".")
        let labels = normalized.trimmingCharacters(in: CharacterSet(charactersIn: ".")).split(separator: ".")
        let blocked: Set<UInt64> = [0x2fbb5d9759a7d9c8, 0x898a63955bf7867b, 0x835d4b4de592220e]
        for index in labels.indices {
            let host = labels[index...].joined(separator: ".")
            var hash: UInt64 = 14695981039346656037
            for byte in host.utf8 { hash = (hash ^ UInt64(byte)) &* 1099511628211 }
            if blocked.contains(hash) { return true }
        }
        return false
    }
    private var destinationRules: WKContentRuleList?
    private func contentRules(_ completion: @escaping (WKContentRuleList?) -> Void) {
        if let rules = destinationRules { completion(rules); return }
        DestinationContentRules.compile { list, error in
            if let error { NSLog("BulleBrowser destination rules did not compile: %@", error.localizedDescription) }
            DispatchQueue.main.async { self.destinationRules = list; completion(list) }
        }
    }
    private func webURL(_ address: String) -> URL? {
        guard address.count <= 8192, let components = URLComponents(string: address), components.scheme == "https", components.user == nil, components.password == nil, let host = components.host, !host.isEmpty, !restrictedHost(host) else { return nil }
        return components.url
    }
    private func info(_ id: String) -> JSObject {
        let view = tabs[id]
        return ["id": id, "title": view?.title ?? "Loading…", "url": view?.url?.absoluteString ?? "about:blank", "active": id == active]
    }
    private func select(_ id: String) {
        active = id
        for (key, view) in tabs { view.frame = frame; view.isHidden = key != id || !visible || !ageEligible || !allowed("browsing") }
    }
    private func load(_ view: WKWebView, id: String, url: URL, call: CAPPluginCall) {
        if let previous = pending.removeValue(forKey: id) { previous.reject("Navigation replaced.") }
        pending[id] = call; view.load(URLRequest(url: url))
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
            if self.pending[id] === call { self.pending.removeValue(forKey: id); call.reject("Navigation timed out. Inspect the source tab before retrying.") }
        }
    }
    @objc func browser(_ call: CAPPluginCall) {
        let authorization = ageAuthorization()
        guard authorization.eligible else { call.reject("Confirm adult eligibility before browsing."); return }
        DispatchQueue.main.async {
            guard self.ageEligible, self.ageRevision == authorization.revision, self.inForeground else { call.reject("Confirm adult eligibility before browsing."); return }
            let action = call.getString("action") ?? ""
            if action == "list" { call.resolve(["tabs": self.order.map { self.info($0) }]); return }
            guard self.allowed("browsing") else { call.reject("Enable browsing in Settings first."); return }
            var id = call.getString("tabId") ?? self.active
            if action == "new" {
                guard self.tabs.count < 12, let url = self.webURL(call.getString("url") ?? "https://www.google.com/") else { call.reject("Use an HTTPS website; at most 12 mobile tabs can be open."); return }
                self.contentRules { rules in
                    guard self.ageEligible, self.ageRevision == authorization.revision, self.inForeground, self.allowed("browsing"), self.tabs.count < 12 else { call.reject("Browsing access changed. Try again."); return }
                    let newId = UUID().uuidString
                    let config = WKWebViewConfiguration(); config.websiteDataStore = .default()
                    let isPhone = UIDevice.current.userInterfaceIdiom == .phone
                    if isPhone { config.defaultWebpagePreferences.preferredContentMode = .mobile }
                    // Let the user enlarge text even when a destination disables zoom.
                    // WebKit keeps each site's viewport and fits legacy pages without one;
                    // forcing device-width would crop fixed-width desktop layouts instead.
                    config.ignoresViewportScaleLimits = true
                    // The rule list only adds sub-resource blocking. Every page and frame load
                    // is still checked in decidePolicyFor, so a compile failure must not stop
                    // the browser from working.
                    if let rules { config.userContentController.add(rules) }
                    // No Capacitor bridge or native handlers on untrusted pages.
                    let view = WKWebView(frame: self.frame, configuration: config)
                    view.navigationDelegate = self; view.uiDelegate = self; view.isOpaque = true; view.backgroundColor = .white
                    view.clipsToBounds = true
                    if isPhone {
                        view.scrollView.contentInsetAdjustmentBehavior = .never
                        view.pageZoom = 1
                    }
                    self.tabs[newId] = view; self.order.append(newId); self.bridge?.viewController?.view.addSubview(view)
                    self.select(newId); self.load(view, id: newId, url: url, call: call); self.notifyTabs()
                }
                return
            }
            guard let view = self.tabs[id] else { call.reject("Tab not found."); return }
            switch action {
            case "switch": self.select(id); call.resolve(["tab": self.info(id)])
            case "close":
                self.pending.removeValue(forKey: id)?.reject("Tab closed.")
                view.stopLoading(); view.removeFromSuperview(); self.tabs.removeValue(forKey: id); self.order.removeAll { $0 == id }
                if self.active == id { self.select(self.order.last ?? "") }; self.notifyTabs(); call.resolve()
            case "navigate":
                guard let url = self.webURL(call.getString("url") ?? "") else { call.reject("Only HTTPS websites are supported."); return }
                self.select(id); self.load(view, id: id, url: url, call: call)
            case "back", "forward", "reload":
                if self.pending[id] != nil { call.reject("Wait for the current navigation."); return }
                self.pending[id] = call
                let navigation = action == "back" ? view.goBack() : action == "forward" ? view.goForward() : view.reload()
                if navigation == nil { self.pending.removeValue(forKey: id); call.resolve(["tab": self.info(id)]) }
                else { DispatchQueue.main.asyncAfter(deadline: .now() + 30) { if self.pending[id] === call { self.pending.removeValue(forKey: id); call.reject("Navigation timed out.") } } }
            case "evaluate":
                guard let script = call.getString("script"), script.utf8.count <= 300_000, view.url?.scheme == "https" else { call.reject("The page is not ready for an action."); return }
                view.callAsyncJavaScript("return JSON.stringify(await (async () => {\(script)})());", arguments: [:], in: nil, in: .page) { result in
                    guard self.ageEligible, self.ageRevision == authorization.revision, self.inForeground else { call.reject("Adult eligibility changed. Inspect the page after confirming it again."); return }
                    switch result {
                    case .success(let raw):
                        guard let text = raw as? String, text.utf8.count <= 1_000_000, let data = text.data(using: .utf8), let value = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else { call.reject("The page returned an unsupported result."); return }
                        call.resolve(["value": value])
                    case .failure: call.reject("The page action could not complete. Inspect the source tab before retrying.")
                    }
                }
            default: call.reject("Unsupported browser action.")
            }
        }
    }
    @objc func viewport(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let parent = self.bridge?.viewController?.view, let webView = self.bridge?.webView else { call.reject("Browser view unavailable."); return }
            let rect = CGRect(x: call.getDouble("x") ?? 0, y: call.getDouble("y") ?? 0, width: max(0, call.getDouble("width") ?? 0), height: max(0, call.getDouble("height") ?? 0))
            self.frame = webView.convert(rect, to: parent).intersection(parent.bounds)
            self.visible = call.getBool("visible") == true && !self.frame.isEmpty
            self.select(self.active); call.resolve()
        }
    }
    @objc func clearBrowserData(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.pending.values.forEach { $0.reject("Browser data cleared.") }; self.pending.removeAll()
            self.tabs.values.forEach { $0.stopLoading(); $0.removeFromSuperview() }; self.tabs.removeAll(); self.order.removeAll(); self.active = ""
            self.notifyTabs()
            WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) { call.resolve() }
        }
    }
    @objc func openExternal(_ call: CAPPluginCall) {
        let authorization = ageAuthorization()
        guard authorization.eligible else { call.reject("Confirm adult eligibility before opening a website."); return }
        guard allowed("externalApps"), let url = webURL(call.getString("url") ?? "") else { call.reject("Enable external links in Settings and choose an HTTPS page."); return }
        DispatchQueue.main.async {
            guard self.ageEligible, self.ageRevision == authorization.revision, self.inForeground else { call.reject("Confirm adult eligibility before opening a website."); return }
            self.confirmExternal(url, revision: authorization.revision) { error in if let error = error { call.reject(error) } else { call.resolve() } }
        }
    }
    private func confirmExternal(_ url: URL, revision: Int, completion: @escaping (String?) -> Void) {
        guard let presenter = bridge?.viewController, presenter.presentedViewController == nil else { completion("Close the open dialog first."); return }
        let alert = UIAlertController(title: "Open in another app?", message: url.absoluteString, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completion("Opening cancelled.") })
        alert.addAction(UIAlertAction(title: "Open", style: .default) { _ in
            guard self.ageEligible, self.ageRevision == revision, self.inForeground, self.allowed("externalApps") else { completion("Permission was revoked."); return }
            UIApplication.shared.open(url, options: [:]) { success in completion(success ? nil : "No app can open this link.") }
        })
        presenter.present(alert, animated: true)
    }
    private func tabId(_ view: WKWebView) -> String? { order.first(where: { tabs[$0] === view }) }
    private func notifyTabs() { notifyListeners("tabsChanged", data: [:]) }
    private static let externalSchemes: Set<String> = ["mailto", "tel", "sms", "facetime", "facetime-audio", "maps"]
    public func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let scheme = url?.scheme?.lowercased() ?? ""
        let isMainFrame = navigationAction.targetFrame?.isMainFrame == true
        // Frames build local documents (about:blank, srcdoc, data: and blob: content) all the
        // time; refusing them breaks sign-in widgets, embeds and many ordinary pages. The top
        // level of a tab still only ever shows an HTTPS website.
        let localSubframe = navigationAction.targetFrame != nil && !isMainFrame && ["about", "data", "blob"].contains(scheme)
        let destination = localSubframe || url.flatMap({ webURL($0.absoluteString) }) != nil
        let permitted = ageEligible && inForeground && allowed("browsing") && destination
        if !permitted, isMainFrame, let id = tabId(webView) {
            pending.removeValue(forKey: id)?.reject("This navigation is blocked by browser policy or browsing permission.")
        }
        // A tapped mailto:, tel: or Maps link is offered to the system after review, as the
        // "Open links in other apps" setting describes; it never opens silently.
        if !permitted, isMainFrame,
           navigationAction.navigationType == .linkActivated,
           tabId(webView) == active, visible, !webView.isHidden, ageEligible, inForeground,
           allowed("browsing"), allowed("externalApps"),
           let url = url, Self.externalSchemes.contains(scheme) {
            confirmExternal(url, revision: ageRevision) { _ in }
        }
        decisionHandler(permitted ? .allow : .cancel)
    }
    public func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { notifyTabs() }
    // target="_blank" links and window.open() would otherwise do nothing: open them in the
    // same tab. The load still passes decidePolicyFor, so the same policy applies.
    public func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url, webURL(url.absoluteString) != nil { webView.load(navigationAction.request) }
        return nil
    }
    public func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        presentPanel(webView, frame: frame, message: message, cancellable: false) { _ in completionHandler() }
    }
    public func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        presentPanel(webView, frame: frame, message: message, cancellable: true, completion: completionHandler)
    }
    // Only the visible, active tab's top-level page may show a dialog; hidden tabs and
    // embedded frames are answered "Cancel" without any UI.
    private func presentPanel(_ webView: WKWebView, frame: WKFrameInfo, message: String, cancellable: Bool, completion: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, let id = tabId(webView), id == active, visible, !webView.isHidden,
              let presenter = bridge?.viewController, presenter.presentedViewController == nil,
              ageEligible, inForeground, allowed("browsing") else { completion(false); return }
        let revision = ageRevision
        let alert = UIAlertController(title: webView.url?.host, message: String(message.prefix(1000)), preferredStyle: .alert)
        if cancellable { alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completion(false) }) }
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self, weak webView] _ in
            guard let self, let webView else { completion(false); return }
            completion(self.ageRevision == revision && self.ageEligible && self.inForeground &&
                       self.visible && !webView.isHidden && self.active == id && self.tabs[id] === webView)
        })
        presenter.present(alert, animated: true)
    }
    // iOS reclaims a page's web content process under memory pressure, leaving a blank tab.
    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard let id = tabId(webView) else { return }
        pending.removeValue(forKey: id)?.reject("The page stopped responding and was reloaded. Inspect the source tab before retrying.")
        if ageEligible && allowed("browsing") { webView.reload() }
        notifyTabs()
    }
    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let id = tabId(webView) { pending.removeValue(forKey: id)?.resolve(["tab": info(id)]) }
        notifyTabs()
    }
    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(webView) }
    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail(webView) }
    private func fail(_ view: WKWebView) {
        if let id = tabId(view) { pending.removeValue(forKey: id)?.reject("The website could not load. Inspect the source tab before retrying.") }
        notifyTabs()
    }
}
private class NoModelRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}
