// Xplorio for the Mac: a window with Xplorio in it (web view), like a web app with its own icon.
// Opening starts MPD, the tag service and the web server (Resources/xplorio/mac/xplorio-services.sh start),
// closing the window or quitting stops all three again (… stop). Built on the Mac by tools/mac/make-app.sh with swiftc.
import Cocoa
import WebKit
import IOKit.pwr_mgt

let resources = Bundle.main.resourcePath ?? "."
let servicesScript = resources + "/xplorio/mac/xplorio-services.sh"
let pageURL = URL(string: "http://localhost:4040/")!
let tagsURL = URL(string: "http://localhost:8766/")!                          // tag service (xplorio-services.sh TAGS_PORT)
let artURL = URL(string: "http://localhost:4040/web/art.html?target=mac")!    // Xplorio Art, shown only while Art is on

/// borderless window over the whole TV for Xplorio Art; Esc switches Art off
class ArtWindow: NSWindow {
    var onEscape: (() -> Void)?
    override var canBecomeKey: Bool { return true }
    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 { onEscape?() } else { super.keyDown(with: event) }
    }
}

/// runs the services script; returns (exit code, printed text)
func services(_ command: String) -> (Int32, String) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/bin/bash")
    p.arguments = [servicesScript, command]
    let pipe = Pipe()
    p.standardOutput = pipe
    p.standardError = FileHandle.nullDevice
    do { try p.run() } catch { return (1, "Das Startskript fehlt: \(servicesScript)") }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    return (p.terminationStatus, String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "")
}

class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var web: WKWebView!
    var stopped = false
    // Xplorio Art on the TV (page "Art" in Xplorio, tags/art.js): every 2 s this program tells the tag service it is
    // there (POST /art/seen) and gets the wished state back; on -> a borderless window over the TV, off -> closed.
    // Only a state is read, nothing is carried out. While the window is open the display does not go to sleep.
    var artWindow: ArtWindow?
    var artBusy = false
    var artStatus = "idle", artDetail = ""
    var artSleep: IOPMAssertionID = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()          // settings of the page stay (localStorage)
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "xplorioChoose")  // folder/file dialog for the settings page
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1200, height: 800), configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        #if compiler(>=5.8)                                              // older Xcode (old Macs) does not know the property
        if #available(macOS 13.3, *) { web.isInspectable = true }       // right click -> Inspect Element (Safari's tools), for finding errors
        #endif
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Xplorio"
        window.backgroundColor = NSColor(calibratedWhite: 0.08, alpha: 1)
        window.contentView = web
        window.delegate = self
        window.setFrameAutosaveName("XplorioWindow")                     // size and place stay
        if !window.setFrameUsingName("XplorioWindow") { window.center() }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        web.loadHTMLString(waitPage("Xplorio startet …"), baseURL: nil)

        DispatchQueue.global(qos: .userInitiated).async {
            let (code, text) = services("start")
            DispatchQueue.main.async {
                if code == 0 {
                    self.web.load(URLRequest(url: pageURL))
                    self.artStart()
                } else {
                    self.web.loadHTMLString(self.waitPage(text.isEmpty ? "Xplorio startet nicht." : text), baseURL: nil)
                }
            }
        }
    }

    func waitPage(_ text: String) -> String {
        let t = text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        return "<html><body style=\"background:#141414;color:#ddd;font:15px -apple-system,sans-serif;display:flex;" +
               "align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:0 40px\">" +
               "<div>" + t + "</div></body></html>"
    }

    func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Xplorio ausblenden", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Xplorio beenden", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)
        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Bearbeiten")
        edit.addItem(withTitle: "Ausschneiden", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Kopieren", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Einsetzen", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Alles auswählen", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        main.addItem(editItem)
        let viewItem = NSMenuItem()
        let view = NSMenu(title: "Darstellung")
        view.addItem(withTitle: "Neu laden", action: #selector(reloadPage), keyEquivalent: "r")
        let full = NSMenuItem(title: "Vollbild", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        full.keyEquivalentModifierMask = [.command, .control]
        view.addItem(full)
        let artOff = NSMenuItem(title: "Art ausschalten", action: #selector(artSwitchOff), keyEquivalent: "a")
        artOff.keyEquivalentModifierMask = [.command, .shift]
        view.addItem(artOff)
        viewItem.submenu = view
        main.addItem(viewItem)
        NSApp.mainMenu = main
    }

    @objc func reloadPage() { web.load(URLRequest(url: pageURL)) }

    // other sites (Wikipedia, Last.fm login, …) open in the normal browser: links, and the page itself going there
    // (e.g. location.href = the Last.fm login), so Xplorio stays in its window; frames inside the page stay
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if let url = navigationAction.request.url, let host = url.host, url.scheme == "http" || url.scheme == "https",
           navigationAction.navigationType == .linkActivated || mainFrame, host != "localhost", host != "127.0.0.1" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
    // target="_blank" and window.open: also in the normal browser
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme == "http" || url.scheme == "https" { NSWorkspace.shared.open(url) }
        return nil      // window.open('about:blank') gets null: the page then goes there itself (see above)
    }

    // alert, confirm and prompt of the page (e.g. "Update library?"): without these WebKit answers "no" on its own
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        a.runModal()
        completionHandler()
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Abbrechen")
        completionHandler(a.runModal() == .alertFirstButtonReturn)
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = NSAlert()
        a.messageText = prompt
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Abbrechen")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        field.stringValue = defaultText ?? ""
        a.accessoryView = field
        a.window.initialFirstResponder = field
        completionHandler(a.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
    }
    // choosing files (e.g. a cover image in the tag editor)
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        completionHandler(panel.runModal() == .OK ? panel.urls : nil)
    }

    // settings page (web/js/macsettings.js): postMessage("folder" | "file") -> window.xplorioChosen(path)
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "xplorioChoose" else { return }
        let folder = (message.body as? String) != "file"
        let panel = NSOpenPanel()
        panel.canChooseDirectories = folder
        panel.canChooseFiles = !folder
        panel.allowsMultipleSelection = false
        panel.message = folder ? "Musikordner wählen" : "essentia.jsonl wählen"
        guard panel.runModal() == .OK, let path = panel.url?.path,
              let data = try? JSONSerialization.data(withJSONObject: [path]),
              let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.xplorioChosen && window.xplorioChosen(\(json)[0])", completionHandler: nil)
    }

    // ---------- Xplorio Art ----------
    func artStart() {
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.artTick() }
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil,
                                               queue: .main) { [weak self] _ in self?.artFit() }
        artTick()
    }
    func artPost(_ path: String, _ body: [String: Any], _ done: (([String: Any]?) -> Void)? = nil) {
        var req = URLRequest(url: tagsURL.appendingPathComponent(path))
        req.httpMethod = "POST"
        req.timeoutInterval = 4
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("1", forHTTPHeaderField: "X-Xplorio")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req) { data, _, _ in
            let j = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
            DispatchQueue.main.async { done?(j) }
        }.resume()
    }
    func artTick() {
        if artBusy { return }
        artBusy = true
        artPost("art/seen", ["renderer": "mac", "status": artStatus, "detail": artDetail]) { [weak self] j in
            guard let self = self else { return }
            self.artBusy = false
            guard let st = j?["state"] as? [String: Any], let on = st["on"] as? Bool else { return }
            if on && self.artWindow == nil && self.artStatus != "nodisplay" { self.artOpen() }
            if on && self.artStatus == "nodisplay" && self.artScreen() != nil { self.artOpen() }
            if !on && (self.artWindow != nil || self.artStatus == "nodisplay") { self.artClose() }
        }
    }
    // the TV: an external screen when there is one besides a built-in display (MacBook), else the only one
    func artScreen() -> NSScreen? {
        let screens = NSScreen.screens
        func builtIn(_ s: NSScreen) -> Bool {
            guard let n = s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return false }
            return CGDisplayIsBuiltin(CGDirectDisplayID(n.uint32Value)) != 0
        }
        if screens.count > 1, let ext = screens.first(where: { !builtIn($0) }) { return ext }
        return screens.first
    }
    func artOpen() {
        guard let screen = artScreen() else { artStatus = "nodisplay"; artDetail = ""; return }
        if artWindow == nil {
            let w = ArtWindow(contentRect: screen.frame, styleMask: [.borderless], backing: .buffered, defer: false, screen: screen)
            w.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 1)     // over menu bar and Dock
            w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            w.backgroundColor = .black
            w.isReleasedWhenClosed = false
            let config = WKWebViewConfiguration()
            config.websiteDataStore = WKWebsiteDataStore.default()
            let v = WKWebView(frame: NSRect(origin: .zero, size: screen.frame.size), configuration: config)
            v.setValue(false, forKey: "drawsBackground")
            w.contentView = v
            v.load(URLRequest(url: artURL))
            w.onEscape = { [weak self] in self?.artSwitchOff() }
            artWindow = w
            IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString,
                                        IOPMAssertionLevel(kIOPMAssertionLevelOn), "Xplorio Art" as CFString, &artSleep)
        }
        artWindow?.setFrame(screen.frame, display: true)
        artWindow?.makeKeyAndOrderFront(nil)
        NSCursor.setHiddenUntilMouseMoves(true)
        artStatus = "running"
        artDetail = screen.localizedName
    }
    func artClose() {
        if let w = artWindow {
            w.orderOut(nil)
            (w.contentView as? WKWebView)?.loadHTMLString("", baseURL: nil)     // stops drawing at once
            w.close()
            artWindow = nil
        }
        if artSleep != 0 { IOPMAssertionRelease(artSleep); artSleep = 0 }
        artStatus = "idle"
        artDetail = ""
    }
    // screens changed (TV unplugged, resolution changed): fit the window or report that there is no screen
    func artFit() {
        guard artWindow != nil else { return }
        if let screen = artScreen() { artWindow?.setFrame(screen.frame, display: true); artDetail = screen.localizedName }
        else { artClose(); artStatus = "nodisplay" }
    }
    // Esc in the window or the menu: Art off in Xplorio too, so all pages show it
    @objc func artSwitchOff() {
        artClose()
        artPost("art", ["on": false])
    }
    func windowWillClose(_ notification: Notification) {
        if (notification.object as? NSWindow) === window { artClose() }    // the main window closes: the program ends
    }

    // closing the window ends the program, and with it MPD, tag service and web server
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { return true }
    func applicationWillTerminate(_ notification: Notification) {
        if stopped { return }
        stopped = true
        _ = services("stop")
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
