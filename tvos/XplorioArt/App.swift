import SwiftUI
import MetalKit
import UIKit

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

    init() {
        host = d.string(forKey: "host") ?? ""
        port = (d.object(forKey: "port") as? Int) ?? 8766
        fps = (d.object(forKey: "fps") as? Int) ?? 60
        maxWidth = (d.object(forKey: "maxWidth") as? Int) ?? 3840
        fine = (d.object(forKey: "fine") as? Bool) ?? true
        stats = (d.object(forKey: "stats") as? Bool) ?? false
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

/* a button without any look of its own: the whole picture takes the click of the remote */
struct BareButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label }
}

struct ArtScreen: View {
    let model: AppModel
    @ObservedObject var engine: Engine
    @ObservedObject var settings: Settings
    @State private var showSettings = false
    @FocusState private var focused: Bool

    var body: some View {
        GeometryReader { geo in
            Button(action: { showSettings = true }) {
                ZStack {
                    MetalView(model: model)
                    LyricLayer(engine: engine, size: geo.size)
                    TitleLayer(engine: engine, size: geo.size)
                    Overlays(engine: engine, settings: settings, size: geo.size)
                }
                .frame(width: geo.size.width, height: geo.size.height)
            }
            .buttonStyle(BareButton())
            .focused($focused)
            .focusEffectDisabled()
            .onMoveCommand { d in
                switch d {
                case .left: engine.swipe(-1)
                case .right: engine.swipe(1)
                case .up: settings.stats.toggle(); model.apply()
                default: break
                }
            }
            .onPlayPauseCommand { engine.playPause() }
        }
        .ignoresSafeArea()
        .background(Color.black)
        .onAppear {
            focused = true
            if settings.server == nil { showSettings = true }
        }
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
        Color(red: c.count > 0 ? c[0] : 1, green: c.count > 1 ? c[1] : 1, blue: c.count > 2 ? c[2] : 1).opacity(o)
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
                    .foregroundColor(rgb(engine.lyricColor, 0.95))
                    .shadow(color: rgb(engine.lyricShadow, 0.75), radius: 2.2 * vw)
                    .shadow(color: Color.white.opacity(engine.lyricGlow), radius: 0.9 * vw)
                    .frame(maxWidth: max(10 * vw, (min(l.x, 1 - l.x) * 2 - 0.08) * size.width))
                    .fixedSize(horizontal: false, vertical: true)
                    .position(x: l.x * size.width, y: l.y * size.height)
                    .id(l.id)
                    .transition(.asymmetric(insertion: .opacity.combined(with: .offset(y: 1.4 * size.height / 100)),
                                            removal: .opacity.combined(with: .offset(y: -1.4 * size.height / 100))))
            }
        }
        .animation(.easeInOut(duration: 1.3), value: engine.lyric?.id)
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
                        Text("Klick auf der Fernbedienung: Einstellungen").font(.system(size: 20))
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

struct SettingsView: View {
    let model: AppModel
    @ObservedObject var settings: Settings
    @ObservedObject var engine: Engine
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section(header: Text("Rechner mit Xplorio"),
                        footer: Text("Name oder IP-Adresse des Rechners, auf dem Xplorio läuft, z. B. player.local oder 192.168.1.20. Port des Tag-Service: 8766.")) {
                    TextField("Adresse", text: $settings.host)
                        .textContentType(.URL)
                        .autocorrectionDisabled(true)
                        .textInputAutocapitalization(.never)
                    TextField("Port", value: $settings.port, format: .number.grouping(.never))
                    Text(engine.connection.isEmpty ? "Verbunden" : engine.connection).foregroundColor(.secondary)
                }
                Section(header: Text("Bild"),
                        footer: Text("Bei Ruckeln senkt die App die Auflösung selbst. „Feine Details“ rechnet eine Ebene Rauschen mehr, das sieht man vor allem in 4K.")) {
                    Picker("Bildrate", selection: $settings.fps) {
                        Text("60 fps").tag(60)
                        Text("30 fps").tag(30)
                    }
                    Picker("Höchste Auflösung", selection: $settings.maxWidth) {
                        Text("4K (3840 × 2160)").tag(3840)
                        Text("1440p (2560 × 1440)").tag(2560)
                        Text("1080p (1920 × 1080)").tag(1920)
                    }
                    Toggle("Feine Details", isOn: $settings.fine)
                    Toggle("Messwerte anzeigen", isOn: $settings.stats)
                }
                Section(header: Text("Bedienung")) {
                    Text("Links / rechts: nächste oder vorige Kunstwelt (gilt auch für Xplorio)")
                    Text("Nach oben: Messwerte ein / aus")
                    Text("Play/Pause: Wiedergabe in Xplorio")
                    Text("Klick: diese Einstellungen")
                }
                Section(header: Text("Info")) {
                    Text("Kunstwelten aus Xplorio: \(model.kit?.from ?? "–")").foregroundColor(.secondary)
                    if let r = model.renderer, !r.failed.isEmpty {
                        Text("Nicht übersetzt: " + r.failed.keys.sorted().joined(separator: ", ")).foregroundColor(.orange)
                    }
                }
                Section {
                    Button("Fertig") { dismiss() }
                }
            }
            .navigationTitle("Xplorio Art")
        }
    }
}
