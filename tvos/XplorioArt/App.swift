import SwiftUI
import MetalKit
import UIKit
import GameController

/* Xplorio Art for the Apple TV: the picture of web/art.html, drawn natively with Metal in up to 4K at 60 fps.
   The player (Xplorio's tag service) delivers the data: settings of the page "Art", the track, the analysis and
   the spectrum. Remote: left/right the next or previous world, click the settings, up the measurements,
   play/pause the music. Menu leaves the app (as on every Apple TV app). */

@main
struct XplorioArtApp: App {
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView(model: model, settings: model.settings)
                .onChange(of: phase) { _, p in model.phase(p) }
        }
    }
}

/* the settings of this Apple TV (UserDefaults) */
final class Settings: ObservableObject {
    static let shared = Settings()
    private let d = UserDefaults.standard
    @Published var host: String { didSet { d.set(host, forKey: "host") } }
    @Published var port: Int { didSet { d.set(port, forKey: "port") } }
    @Published var fps: Int { didSet { d.set(fps, forKey: "fps") } }
    @Published var maxWidth: Int { didSet { d.set(maxWidth, forKey: "maxWidth") } }
    @Published var fine: Bool { didSet { d.set(fine, forKey: "fine") } }
    @Published var stats: Bool { didSet { d.set(stats, forKey: "stats") } }
    @Published var fastMath: Bool { didSet { d.set(fastMath, forKey: "fastMath") } }
    @Published var adaptive: Bool { didSet { d.set(adaptive, forKey: "adaptive") } }
    @Published var realSun: Bool { didSet { d.set(realSun, forKey: "realSun") } }
    @Published var auto3D: Bool { didSet { d.set(auto3D, forKey: "auto3D") } }
    @Published var bright: Double { didSet { d.set(bright, forKey: "bright") } }

    init() {
        host = d.string(forKey: "host") ?? ""
        port = (d.object(forKey: "port") as? Int) ?? 8766
        fps = (d.object(forKey: "fps") as? Int) ?? 60
        maxWidth = (d.object(forKey: "maxWidth") as? Int) ?? 3840
        fine = (d.object(forKey: "fine") as? Bool) ?? true
        stats = (d.object(forKey: "stats") as? Bool) ?? false
        fastMath = (d.object(forKey: "fastMath") as? Bool) ?? true
        adaptive = (d.object(forKey: "adaptive") as? Bool) ?? true
        realSun = (d.object(forKey: "realSun") as? Bool) ?? true
        auto3D = (d.object(forKey: "auto3D") as? Bool) ?? true
        bright = (d.object(forKey: "bright") as? Double) ?? 1
    }

    var server: Server? {
        let h = host.trimmingCharacters(in: .whitespacesAndNewlines)
        return h.isEmpty ? nil : Server(host: h, port: port > 0 && port < 65536 ? port : 8766)
    }
}

final class AppModel: ObservableObject {
    let settings = Settings.shared
    let kit: ArtKit?
    let engine: Engine?
    private(set) var renderer: Renderer?
    @Published var problem: String?
    private var connectedTo: Server?

    init() {
        kit = ArtKit.load()
        engine = kit.flatMap { Engine(kit: $0) }
        if kit == nil { problem = "ArtKit.json fehlt oder ist beschädigt (tvos/tools/artkit.js neu ausführen)." }
        else if engine == nil { problem = "artcore.js ließ sich nicht starten." }
    }

    func attach(_ view: MTKView) {
        guard renderer == nil, let kit = kit, let engine = engine else { return }
        guard let r = Renderer(view: view, kit: kit) else {
            DispatchQueue.main.async { self.problem = "Metal ist auf diesem Gerät nicht verfügbar." }
            return
        }
        renderer = r
        r.engine = engine
        engine.renderer = r
        r.prepareAll(first: "fluid")
        DispatchQueue.main.async {                       /* not while SwiftUI builds the view */
            UIApplication.shared.isIdleTimerDisabled = true
            self.apply()
            self.connect()
        }
    }

    func apply() {
        renderer?.targetFps = settings.fps
        renderer?.maxWidth = CGFloat(settings.maxWidth)
        engine?.quality = settings.fine ? 1 : 0
        engine?.showStats = settings.stats
        renderer?.fastMath = settings.fastMath
        renderer?.adaptive = settings.adaptive
        engine?.realSun = settings.realSun
        engine?.auto3D = settings.auto3D
    }

    func connect(force: Bool = false) {
        guard let e = engine, renderer != nil else { return }
        let s = settings.server
        if !force && s == connectedTo && s != nil { return }
        connectedTo = s
        e.connect(s)
    }

    func phase(_ p: ScenePhase) {
        switch p {
        case .active:
            UIApplication.shared.isIdleTimerDisabled = true      /* no screen saver while the picture runs */
            connect(force: connectedTo == nil)
        case .background:
            UIApplication.shared.isIdleTimerDisabled = false
            engine?.disconnect()
            connectedTo = nil
        default: break
        }
    }
}

struct RootView: View {
    @ObservedObject var model: AppModel
    @ObservedObject var settings: Settings

    var body: some View {
        if let e = model.engine, model.problem == nil {
            ArtScreen(model: model, engine: e, settings: settings)
        } else {
            VStack(spacing: 24) {
                Text("Xplorio Art").font(.title)
                Text(model.problem ?? "Unbekannter Fehler").font(.headline).multilineTextAlignment(.center)
            }
            .padding(80)
        }
    }
}

/* MTKView in SwiftUI; the renderer lives in the model (MTKView only holds its delegate weakly) */
struct MetalView: UIViewRepresentable {
    let model: AppModel
    func makeUIView(context: Context) -> MTKView {
        let v = MTKView(frame: .zero)
        v.backgroundColor = .black
        model.attach(v)
        return v
    }
    func updateUIView(_ uiView: MTKView, context: Context) {}
}

/* a light tap (touch without a click) in the middle of the Siri Remote's clickpad: read over GameController, which
   reports where the finger lies. Only a short touch that barely moves counts, so a swipe (world, track) never does;
   a click in between (settings) cancels it */
final class RemoteTap {
    var onTap: (() -> Void)?                             /* one short touch in the middle */
    var onDoubleTap: (() -> Void)?                       /* two short touches in a row */
    var onLongPress: (() -> Void)?                       /* the clickpad held down */
    var onTurn: ((Int) -> Void)?                         /* circling on the ring: +1 per step clockwise, -1 the other way */
    var enabled = true                                   /* off while the settings are open */
    private(set) var touching = false
    private(set) var turned = false                      /* this touch has been a circle, so its swipes don't count */
    private var down = 0.0, start = SIMD2<Float>(0, 0), moved: Float = 0, clicked = false
    private var lastAng: Float? = nil, turn: Float = 0
    var held: (() -> Void)?                              /* a swipe or ring click during a touch: done once the finger is lifted, unless it was a circle */
    private var hold: DispatchWorkItem?
    private var longFired = false
    private var obs: NSObjectProtocol?
    private let step: Float = .pi / 6                    /* one step per twelfth of a turn */

    init() {
        obs = NotificationCenter.default.addObserver(forName: .GCControllerDidConnect, object: nil, queue: .main) { [weak self] _ in self?.attach() }
        attach()
    }
    deinit { if let o = obs { NotificationCenter.default.removeObserver(o) } }

    private func attach() {
        for c in GCController.controllers() {
            guard let g = c.microGamepad else { continue }
            g.reportsAbsoluteDpadValues = true
            g.allowsRotation = false
            g.buttonA.pressedChangedHandler = { [weak self] _, _, pressed in self?.press(pressed) }
            g.dpad.valueChangedHandler = { [weak self] _, x, y in self?.touch(SIMD2(x, y)) }
        }
    }

    private func touch(_ p: SIMD2<Float>) {
        let now = CACurrentMediaTime()
        if p.x == 0 && p.y == 0 {                          /* the finger is lifted */
            if enabled && touching && !clicked && !turned && now - down < 0.35 && moved < 0.15 && abs(start.x) < 0.4 && abs(start.y) < 0.4 { tapped() }
            touching = false; lastAng = nil
            if !turned { held?() }
            held = nil
            return
        }
        if !touching { touching = true; turned = false; down = now; start = p; moved = 0; clicked = false; turn = 0; lastAng = nil }
        moved = max(moved, simd_length(p - start))
        /* circling: only out on the ring, the angle is added up while the finger goes round */
        guard simd_length(p) > 0.55 else { lastAng = nil; return }
        let a = atan2(p.y, p.x)
        if let l = lastAng {
            var d = a - l
            if d > .pi { d -= 2 * .pi } else if d < -.pi { d += 2 * .pi }
            turn += d
        }
        lastAng = a
        if abs(turn) > 0.9 { turned = true }               /* about a sixth of a turn: this is a circle, not a swipe */
        while turned && abs(turn) >= step {
            let s: Float = turn > 0 ? 1 : -1
            turn -= s * step
            if enabled { onTurn?(s > 0 ? -1 : 1) }          /* the angle grows counter-clockwise */
        }
    }

    /* a single tap waits a moment, in case a second one follows: then it is a double tap and the single one is dropped */
    private var single: DispatchWorkItem?
    private func tapped() {
        if let w = single {
            w.cancel(); single = nil
            onDoubleTap?()
            return
        }
        let w = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.single = nil
            if self.enabled { self.onTap?() }
        }
        single = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: w)
    }

    /* held for 0.6 s: the long press fires while still held, and the click that follows on release is swallowed */
    private func press(_ on: Bool) {
        if on {
            clicked = true; longFired = false
            hold?.cancel()
            let w = DispatchWorkItem { [weak self] in
                guard let self, self.enabled else { return }
                self.longFired = true
                self.onLongPress?()
            }
            hold = w
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: w)
        } else {
            hold?.cancel(); hold = nil
        }
    }

    /* the click of the button: false if it ended a long press */
    func takeClick() -> Bool {
        if longFired { longFired = false; return false }
        hold?.cancel(); hold = nil
        return true
    }
}

/* a button without any look of its own: the whole picture takes the click of the remote */
struct BareButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label }
}

struct ArtScreen: View {
    let model: AppModel
    @ObservedObject var engine: Engine
    @ObservedObject var settings: Settings
    @State private var showSettings = false
    @State private var tap = RemoteTap()
    @FocusState private var focused: Bool

    var body: some View {
        GeometryReader { geo in
            Button(action: { if tap.takeClick() { showSettings = true } }) {
                ZStack {
                    MetalView(model: model)
                    LyricLayer(engine: engine, size: geo.size)
                    TitleLayer(engine: engine, size: geo.size)
                    Color.black.opacity(1 - settings.bright).allowsHitTesting(false)
                    Overlays(engine: engine, settings: settings, size: geo.size)
                }
                .frame(width: geo.size.width, height: geo.size.height)
            }
            .buttonStyle(BareButton())
            .focused($focused)
            .focusEffectDisabled()
            .onMoveCommand { d in
                let act: () -> Void = { [engine] in
                    switch d {
                    case .left: engine.track(-1)
                    case .right: engine.track(1)
                    case .up: engine.swipe(-1)
                    case .down: engine.swipe(1)
                    default: break
                    }
                }
                if tap.touching { tap.held = act } else { act() }   /* while the finger is on: wait, it may be a circle */
            }
            .onPlayPauseCommand { engine.playPause() }
        }
        .ignoresSafeArea()
        .background(Color.black)
        .onAppear {
            focused = true
            tap.onTap = { [engine] in engine.reshowTitle() }
            tap.onDoubleTap = { [engine] in engine.toggleLyrics() }
            tap.onLongPress = { [settings, model, engine] in
                settings.stats.toggle(); model.apply()
                engine.flash(settings.stats ? "Messwerte an" : "Messwerte aus")
            }
            tap.onTurn = { [settings, engine] s in
                settings.bright = min(1, max(0.2, settings.bright + 0.05 * Double(s)))
                engine.flash("Helligkeit \(Int((settings.bright * 100).rounded())) %")
            }
            if settings.server == nil { showSettings = true }
        }
        .onChange(of: showSettings) { _, open in tap.enabled = !open }
        .sheet(isPresented: $showSettings, onDismiss: {
            model.apply()
            model.connect()
            focused = true
        }) {
            SettingsView(model: model, settings: settings, engine: engine)
        }
    }
}

/* artist and title on a track change, with the cover in front (bottom left, as in the web version) */
struct TitleLayer: View {
    @ObservedObject var engine: Engine
    let size: CGSize
    var body: some View {
        let vw = size.width / 100, vh = size.height / 100
        ZStack(alignment: .bottomLeading) {
            Color.clear
            if let c = engine.title {
                HStack(spacing: max(1.2 * vw, 1.2 * vh)) {
                    if let img = c.cover {
                        Image(uiImage: img).resizable().aspectRatio(contentMode: .fill)
                            .frame(width: 5.4 * vw, height: 5.4 * vw)
                            .clipShape(RoundedRectangle(cornerRadius: 0.5 * vw))
                            .shadow(color: .black.opacity(0.5), radius: 22, y: 2)
                    }
                    VStack(alignment: .leading, spacing: 0.3 * 1.6 * vw) {
                        Text(c.artist).font(.system(size: 2.2 * vw, weight: .semibold)).lineLimit(1)
                        Text(c.track).font(.system(size: 1.6 * vw, weight: .light)).lineLimit(2)
                    }
                }
                .foregroundColor(.white)
                .shadow(color: .black.opacity(0.55), radius: 18, y: 1)
                .frame(maxWidth: 60 * vw, alignment: .leading)
                .padding(.leading, 5 * vw)
                .padding(.bottom, 6 * vh)
                .opacity(engine.titleOn ? 0.88 : 0)
                .animation(.easeInOut(duration: engine.titleOn ? 1.6 : 2.2), value: engine.titleOn)
            }
        }
        .allowsHitTesting(false)
    }
}

/* one line of synchronized lyrics at a time; the look follows the world (web/art.html, #lyric) */
struct LyricLayer: View {
    @ObservedObject var engine: Engine
    let size: CGSize

    private func font(_ world: String, _ vw: CGFloat) -> (Font, CGFloat, Bool) {
        switch world {
        case "geometric": return (.system(size: 2.5 * vw, weight: .medium), 0.14 * 2.5 * vw, true)
        case "particles": return (.system(size: 3.5 * vw, weight: .ultraLight), 0.04 * 3.5 * vw, false)
        case "landscape": return (.system(size: 2.9 * vw, weight: .regular, design: .serif).italic(), 0, false)
        case "album": return (.system(size: 3.6 * vw, weight: .semibold), 0, false)
        default: return (.system(size: 3.3 * vw, weight: .light), 0.01 * 3.3 * vw, false)
        }
    }
    private func rgb(_ c: [Double], _ o: Double = 1) -> Color {
        Color(red: c.count > 0 ? c[0] : 1, green: c.count > 1 ? c[1] : 1, blue: c.count > 2 ? c[2] : 1).opacity(c.count > 3 ? c[3] * o : o)
    }

    var body: some View {
        let vw = size.width / 100
        ZStack {
            Color.clear
            if let l = engine.lyric {
                let f = font(engine.lyricWorld, vw)
                let align: TextAlignment = l.align == "left" ? .leading : l.align == "right" ? .trailing : .center
                Text(f.2 ? l.text.uppercased() : l.text)
                    .font(f.0)
                    .tracking(f.1)
                    .multilineTextAlignment(align)
                    .lineSpacing(0.25 * 3 * vw * 0.3)
                    .foregroundColor(rgb(engine.lyricColor))
                    .shadow(color: rgb(engine.lyricShadow), radius: 2.2 * vw)
                    .shadow(color: rgb(engine.lyricShadow2), radius: 0.35 * vw)   /* light picture: tighter, darker */
                    .shadow(color: rgb(engine.lyricGlow), radius: 0.9 * vw)
                    .frame(maxWidth: max(10 * vw, (min(l.x, 1 - l.x) * 2 - 0.08) * size.width))
                    .fixedSize(horizontal: false, vertical: true)
                    .position(x: l.x * size.width, y: l.y * size.height)
                    .id(l.id)
                    .transition(.asymmetric(insertion: .opacity.combined(with: .offset(y: 1.4 * size.height / 100)),
                                            removal: .opacity.combined(with: .offset(y: -1.4 * size.height / 100))))
            }
        }
        .animation(.easeInOut(duration: 1.3), value: engine.lyric?.id)
        .animation(.easeInOut(duration: 1), value: engine.lyricColor)
        .allowsHitTesting(false)
    }
}

/* name of the world after a swipe, the measurements, and a note while there is no connection */
struct Overlays: View {
    @ObservedObject var engine: Engine
    @ObservedObject var settings: Settings
    let size: CGSize
    var body: some View {
        let vw = size.width / 100
        ZStack {
            Color.clear
            VStack {
                if let t = engine.toast {
                    Text(t)
                        .font(.system(size: max(1.3 * vw, 24), weight: .semibold))
                        .foregroundColor(.white)
                        .padding(.horizontal, 28).padding(.vertical, 14)
                        .background(Capsule().fill(Color.black.opacity(0.45)))
                        .padding(.top, 40)
                        .transition(.opacity)
                }
                Spacer()
                if !engine.connection.isEmpty {
                    VStack(spacing: 8) {
                        Text(engine.connection).font(.system(size: 26, weight: .semibold))
                        Text("Klick: Einstellungen · Antippen der Mitte: Liedtext · Lang drücken: Messwerte · Kreisen: Helligkeit").font(.system(size: 20))
                    }
                    .foregroundColor(.white.opacity(0.85))
                    .padding(.horizontal, 30).padding(.vertical, 16)
                    .background(RoundedRectangle(cornerRadius: 16).fill(Color.black.opacity(0.5)))
                    .padding(.bottom, 60)
                }
            }
            .animation(.easeInOut(duration: 0.5), value: engine.toast)
            if engine.showStats && !engine.stats.isEmpty {
                VStack {
                    HStack {
                        Text(engine.stats)
                            .font(.system(size: 20, design: .monospaced))
                            .foregroundColor(.white)
                            .padding(12)
                            .background(RoundedRectangle(cornerRadius: 8).fill(Color.black.opacity(0.45)))
                        Spacer()
                    }
                    Spacer()
                }
                .padding(.top, 30).padding(.leading, 40)
            }
        }
        .allowsHitTesting(false)
    }
}

/* the settings: an own view with fixed colors (tvOS' Form showed white on white and empty pickers here).
   Left what to know (connection, remote, info), right what to set; every row is one click of the remote. */
struct SettingsView: View {
    let model: AppModel
    @ObservedObject var settings: Settings
    @ObservedObject var engine: Engine
    @Environment(\.dismiss) private var dismiss
    @FocusState private var field: Field?
    enum Field { case host, port }

    private static let widths = [3840, 2560, 1920]
    private func widthName(_ w: Int) -> String { w >= 3840 ? "4K (3840 × 2160)" : w >= 2560 ? "1440p (2560 × 1440)" : "1080p (1920 × 1080)" }

    var body: some View {
        ZStack {
            Color(white: 0.07).ignoresSafeArea()
            HStack(alignment: .top, spacing: 90) {
                /* left: nothing to focus, so all of it stays in view */
                VStack(alignment: .leading, spacing: 18) {
                    Text("Xplorio Art").font(.system(size: 64, weight: .bold)).foregroundColor(.white)
                    Text(engine.connection.isEmpty ? "Verbunden" : engine.connection)
                        .font(.system(size: 28)).foregroundColor(engine.connection.isEmpty ? .green : .orange)
                    SettingsHeading("Bedienung")
                    Hint("Links / rechts", "voriger oder nächster Titel")
                    Hint("Hoch / runter", "vorige oder nächste Kunstwelt (gilt auch für Xplorio)")
                    Hint("Play/Pause", "Wiedergabe in Xplorio")
                    Hint("Klick", "diese Einstellungen")
                    Hint("Menü", "Einstellungen schließen")
                    SettingsHeading("Info")
                    Text("Kunstwelten aus Xplorio: \(model.kit?.from ?? "–")").font(.system(size: 24)).foregroundColor(.gray)
                    if let r = model.renderer, !r.failed.isEmpty {
                        Text("Nicht übersetzt: " + r.failed.keys.sorted().joined(separator: ", ")).font(.system(size: 24)).foregroundColor(.orange)
                    }
                }
                .frame(width: 620, alignment: .leading)

                /* right: the rows */
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        SettingsHeading("Rechner mit Xplorio")
                        TextField("Adresse, z. B. player.local oder 192.168.1.20", text: $settings.host)
                            .textContentType(.URL)
                            .autocorrectionDisabled(true)
                            .textInputAutocapitalization(.never)
                            .focused($field, equals: .host)
                            .modifier(FieldLook(focused: field == .host, label: "Adresse"))
                        TextField("8766", value: $settings.port, format: .number.grouping(.never))
                            .keyboardType(.numberPad)
                            .focused($field, equals: .port)
                            .modifier(FieldLook(focused: field == .port, label: "Port"))

                        SettingsHeading("Bild")
                        Button { settings.fps = settings.fps == 60 ? 30 : 60 } label: {
                            RowLabel("Bildrate", "\(settings.fps) fps")
                        }
                        Button {
                            let w = SettingsView.widths
                            settings.maxWidth = w[((w.firstIndex(of: settings.maxWidth) ?? 0) + 1) % w.count]
                        } label: {
                            RowLabel("Höchste Auflösung", widthName(settings.maxWidth))
                        }
                        Button { settings.adaptive.toggle() } label: { RowLabel("Auflösung automatisch", settings.adaptive ? "Ein" : "Aus (fest)") }
                        Button { settings.fine.toggle() } label: { RowLabel("Feine Details", settings.fine ? "Ein" : "Aus") }
                        Button { settings.stats.toggle() } label: { RowLabel("Messwerte anzeigen", settings.stats ? "Ein" : "Aus") }
                        Button { settings.fastMath.toggle() } label: { RowLabel("Schnelle Mathematik", settings.fastMath ? "Ein" : "Aus") }
                        Button { settings.realSun.toggle() } label: { RowLabel("Echter Sonnenstand", settings.realSun ? "Ein" : "Aus (mit dem Song)") }
                        Button { settings.auto3D.toggle() } label: { RowLabel("3D in Auto", settings.auto3D ? "Ein" : "Aus") }
                        Text("Klick wechselt den Wert. Bei Ruckeln senkt die App die Auflösung selbst, unter 70 % schaltet sie stattdessen auf 30 fps in voller Auflösung. „Feine Details“ rechnet eine Ebene Rauschen mehr, das sieht man vor allem in 4K. „Schnelle Mathematik“ rechnet etwas ungenauer als der Browser, aber deutlich schneller. „Echter Sonnenstand“: Weite 3D und Gebirge 3D zeigen das Licht der Tageszeit (Ort aus der Zeitzone), nachts mit Mond und Sternen. „3D in Auto“: wählt Auto Weite, Gebirge, Nachtstadt, Strand oder Nordlicht, zeigt der Fernseher die 3D-Fassung, bei Kamerafahrt die 3D-Fassung, sobald das Motiv des Covers freigestellt ist.")
                            .font(.system(size: 22)).foregroundColor(.gray).padding(.horizontal, 8)

                        Button { dismiss() } label: { RowLabel("Fertig", "") }
                            .padding(.top, 20)
                    }
                    .padding(.vertical, 30).padding(.horizontal, 24)
                }
                .buttonStyle(RowStyle())
            }
            .padding(.horizontal, 110).padding(.vertical, 70)
        }
        .onExitCommand { dismiss() }
    }
}

private struct SettingsHeading: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text.uppercased()).font(.system(size: 22, weight: .semibold)).foregroundColor(.gray).padding(.top, 22).padding(.horizontal, 8)
    }
}

private struct Hint: View {
    let key: String, what: String
    init(_ key: String, _ what: String) { self.key = key; self.what = what }
    var body: some View {
        (Text(key + ": ").bold() + Text(what)).font(.system(size: 26)).foregroundColor(.white.opacity(0.85))
    }
}

private struct RowLabel: View {
    let title: String, value: String
    init(_ title: String, _ value: String) { self.title = title; self.value = value }
    var body: some View {
        HStack { Text(title); Spacer(); Text(value).opacity(0.7) }
    }
}

/* one row: light when the remote is on it, dark otherwise; the text always contrasts */
private struct RowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { RowBody(configuration: configuration) }
    struct RowBody: View {
        let configuration: ButtonStyle.Configuration
        @Environment(\.isFocused) private var focused
        var body: some View {
            configuration.label
                .modifier(RowLook(focused: focused))
                .opacity(configuration.isPressed ? 0.8 : 1)
        }
    }
}

private struct RowLook: ViewModifier {
    let focused: Bool
    func body(content: Content) -> some View {
        content
            .font(.system(size: 30, weight: .medium))
            .foregroundColor(focused ? .black : .white)
            .padding(.horizontal, 30).padding(.vertical, 18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 14).fill(focused ? Color.white : Color.white.opacity(0.08)))
            .scaleEffect(focused ? 1.02 : 1)
            .animation(.easeOut(duration: 0.15), value: focused)
    }
}

private struct FieldLook: ViewModifier {
    let focused: Bool, label: String
    func body(content: Content) -> some View {
        HStack(spacing: 24) {
            Text(label).frame(width: 160, alignment: .leading)
            content.textFieldStyle(.plain)
        }
        .modifier(RowLook(focused: focused))
    }
}
