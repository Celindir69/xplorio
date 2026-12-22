import Foundation
import QuartzCore
import UIKit

/* Xplorio Art on the Apple TV: the same logic as web/js/art.js (state, track changes, spectrum, fades, the steps of
   the single worlds), drawn by Renderer.swift with Metal. Everything runs on the main thread: the network answers
   (Net.swift), the frame (MTKView) and JavaScriptCore (artcore.js). Times in ms: `now` like performance.now(),
   `wall` like Date.now(). */

struct Frame {
    var key: String
    var u: Uniforms
    var covFrom: Int
    var hist: [UInt8]?            /* new spectrum history (32 x 48) to upload, or nil */
}

final class Engine: ObservableObject {
    /* ---------- what the overlays show (SwiftUI) ---------- */
    struct TitleCard: Equatable {
        var id: Int
        var artist: String
        var track: String
        var cover: UIImage?
        static func == (a: TitleCard, b: TitleCard) -> Bool { a.id == b.id && a.cover === b.cover }
    }
    struct Lyric: Equatable {
        var id: Int
        var text: String
        var x: Double
        var y: Double
        var align: String
    }
    @Published var title: TitleCard?
    @Published var titleOn = false
    @Published var lyric: Lyric?
    @Published var lyricColor: [Double] = [0.9, 0.9, 0.9, 0.95]   /* r, g, b, a (artcore.js artLyricLook) */
    @Published var lyricShadow: [Double] = [0, 0, 0, 0.75]
    @Published var lyricShadow2: [Double] = [0, 0, 0, 0]
    @Published var lyricGlow: [Double] = [1, 1, 1, 0.3]
    @Published var lyricWorld = "fluid"
    @Published var toast: String?
    @Published var stats = ""
    @Published var showStats = false
    @Published var connection = ""          /* empty: connected */

    let kit: ArtKit
    let core: Core
    weak var renderer: Renderer?
    private(set) var server: Server?

    /* ---------- settings from Xplorio (page "Art", GET /art/events) ---------- */
    var style = "fluid", sceneOpt = "auto", mode = "live", dyn = "calm"
    /* a world of the Apple TV only: the web page does not know it, so it stays here (until a world is chosen on the page) */
    private var tvStyle = UserDefaults.standard.string(forKey: "tvWorld") ?? "" {
        didSet { UserDefaults.standard.set(tvStyle, forKey: "tvWorld") }
    }
    var showTitle = true, lyricsOn = false, lyrMove = "line"
    var autoSkip: [String] = [], autoPer = "album"
    var artKnown = false

    /* ---------- state (art.js S) ---------- */
    private let calm: [[[Double]]]
    private let auroraLooks: [[[Double]]]
    private let mixHold: Double
    private let alb: (plain: Double, ramp: Double, hold: Double, cross: Double)
    private var calmAt: Int
    private var calmSince = 0.0
    var status = "stop"
    private var key = ""
    private var albumKey = ""
    var info: [String: Any]?
    private var coverPal: [[Double]]?
    var pal: [[Double]]
    private var palTo: [[Double]]
    private var palTau = 4000.0
    var chr = Chr()
    private var chrTo = Chr()
    private var seed: [Double] = [0, 0]
    private var seedTo: [Double]?
    private var startAt = 0.0, trackAt = 0.0
    private var ready = false, infoKnown = false
    var a: [Double] = [0, 0, 0, 0]
    private var aTo: [Double] = [0, 0, 0, 0]
    private var slow = 0.0, t = 0.0
    private var form = ArtForm(), formTo = ArtForm()
    private var coverUrl = ""
    private var cov = 0.0, covTo = 0.0, covMix = 1.0
    private(set) var covFrom = 0
    var cur: (style: String, scene: String) = ("fluid", "plain")
    private var autoScene = "plain", autoWorld = "fluid"
    private var wind = 0.0, gust = 0.0, flowS = 0.0, flow3 = 0.0   /* the pace of uT, smoothed: flowS over 4 s, flow3 over 1 s */
    private var recent: [String] = []
    private var geoLay = 0
    var fade = 0.0
    private var moodMix: (id: Int, at: Double, n: Int, seed: [Double]) = (0, 0, 0, [0, 0])
    private var au: [[Double]]
    private var auTo: [[Double]]
    private var vinyl = false
    private var dur = 0.0, seekMs = 0.0, seekAt = 0.0
    private var prog: Double?
    private var progDip = 0.0, progSet = false
    var vu = "off"                          /* off | wait | live | none (no VU output in MPD) | error */
    private var bands: [Double] = Array(repeating: 0, count: 32)

    private var artEvents: EventStream?, mpdEvents: EventStream?, vuStream: EventStream?
    private var vuQueue: [(at: Double, rms: [Double], bands: [Double])] = []
    private var vuChecked = false
    private var vuOffWork: DispatchWorkItem?
    private var lastState: [String: Any]?
    private var vinylNow: [String: Any]?
    private var timers: [Timer] = []
    private var titleWork: DispatchWorkItem?, toastWork: DispatchWorkItem?
    private var titleSeq = 0

    let vuDelay = 400.0                      /* MPD fills the fifo ahead of the sound (config VU_DELAY_MS) */

    init?(kit: ArtKit) {
        guard let c = Core(source: kit.artcore) else { return nil }
        self.kit = kit
        core = c
        let cl = c.list3("ART_CALM"), looks = c.list3("ART_AURORA")
        calm = cl
        auroraLooks = looks
        mixHold = c.number("ART_MIX_HOLD", 20 * 60 * 1000)
        alb = (c.numberIn("ART_ALB", "plain", 20), c.numberIn("ART_ALB", "ramp", 18), c.numberIn("ART_ALB", "hold", 30), c.numberIn("ART_ALB", "cross", 12))
        let ca = Calendar.current.component(.hour, from: Date()) % max(1, cl.count)
        calmAt = ca
        let p0 = cl.isEmpty ? [[0.03, 0.05, 0.1], [0.1, 0.25, 0.42], [0.36, 0.22, 0.48], [0.85, 0.62, 0.45]] : cl[ca]
        pal = p0; palTo = p0
        let a0 = looks.first ?? [[0.2, 1, 0.5], [0.6, 0.3, 1], [0.8, 0.35, 0.45]]
        au = a0; auTo = a0
        chr = c.character(nil, dyn); chrTo = chr
        form = c.form(nil); formTo = form
        startAt = Engine.ms()
    }

    var startedAt: Double { startAt }
    static func ms() -> Double { CACurrentMediaTime() * 1000 }
    static func wall() -> Double { Date().timeIntervalSince1970 * 1000 }

    private func live() -> Bool { mode == "live" && !vinyl && status == "play" }
    private func wanted() -> (style: String, scene: String) {
        if !tvStyle.isEmpty && (kit.tvWorlds ?? []).contains(tvStyle) { return (tvStyle, "") }
        var st = style == "auto" ? autoWorld : style
        if !kit.worlds.contains(st) { st = kit.worlds.contains("fluid") ? "fluid" : (kit.worlds.first ?? "fluid") }
        let sc = st != "landscape" ? "" : (sceneOpt == "auto" ? autoScene : sceneOpt)
        if auto3D && style == "auto", let w3 = auto3DWorld(st, sc), (kit.tvWorlds ?? []).contains(w3) { return (w3, "") }
        return (st, kit.scenes.contains(sc) || sc.isEmpty ? sc : "plain")
    }
    /* the 3D version of a world chosen by Auto (Kamerafahrt only once the cover's subject is cut out) */
    private func auto3DWorld(_ st: String, _ sc: String) -> String? {
        switch st {
        case "landscape": return ["plain": "weite", "mountains": "gebirge", "city": "nachtstadt", "beach": "strand", "road": "landstrasse"][sc]
        case "aurora": return "nordlicht"
        case "depth":
            guard let r = renderer else { return nil }
            return r.subject[covMix > 0.5 ? 1 - covFrom : covFrom].w > 0.5 ? "kamera3d" : nil
        default: return nil
        }
    }
    func programKey(_ c: (style: String, scene: String)) -> String { c.style == "landscape" ? "landscape." + c.scene : c.style }

    /* ---------- connection ---------- */
    func connect(_ s: Server?) {
        disconnect()
        server = s
        guard let s = s else { connection = "Keine Adresse eingestellt"; return }
        connection = "Verbinde mit \(s.host) …"
        ready = false; startAt = Engine.ms(); key = ""; artKnown = false; vuChecked = false; vu = "off"
        if let u = s.url("/art/events") {
            artEvents = EventStream(url: u, onOpen: { [weak self] ok in self?.linkChanged(ok) }) { [weak self] ev, data in
                guard ev == "state", let j = Engine.parse(data) else { return }
                self?.onArt(j)
            }
            artEvents?.start()
        }
        if let u = s.url("/mpd/events") {
            mpdEvents = EventStream(url: u, onOpen: { [weak self] ok in if ok { self?.askState() } }) { [weak self] ev, data in
                guard ev == "state", let j = Engine.parse(data) else { return }
                self?.onState(j)
            }
            mpdEvents?.start()
        }
        askState()
        /* lyrics: the position fresh every 5 s and the offset every 4 s, as Xplorio itself does; the record on the
           turntable every 5 s; this screen as a renderer of Xplorio Art every 4 s (shown on the page "Art") */
        timers = [
            Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
                guard let self = self, self.lyricsOn, !self.L.lines.isEmpty, self.status == "play" else { return }
                self.askState()
            },
            Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in self?.lyrOffset() },
            Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.vinylCheck() },
            Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in self?.reportSeen() },
            Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in self?.keepAwake() }
        ]
        quietSince = Engine.wall()
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.vinylCheck() }
    }

    func disconnect() {
        artEvents?.stop(); mpdEvents?.stop(); vuClose()
        artEvents = nil; mpdEvents = nil
        timers.forEach { $0.invalidate() }
        timers = []
    }

    private func linkChanged(_ ok: Bool) {
        guard let s = server else { return }
        connection = ok ? "" : "Keine Verbindung zu \(s.host):\(s.port)"
        if ok { reportSeen() }
    }

    static func parse(_ s: String) -> [String: Any]? {
        guard let d = s.data(using: .utf8) else { return nil }
        return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
    }

    private func askState() {
        Net.json(server?.url("/mpd/state")) { [weak self] j in
            if let st = j as? [String: Any] { self?.onState(st) }
        }
    }

    var rendererDetail = ""
    /* The real position of the sun for Weite 3D and Gebirge 3D: direction in the scene (the camera looks south, x to the
       west), w = 1. Place from the time zone: longitude from its standard offset, latitude 51° in Europe (Germany),
       else 40°; good enough for the light of the hour. Formulas: the low-precision solar position of the Astronomical
       Almanac (about 0.01° here, far more than needed). Computed at most every 10 s. */
    var realSun = true
    var auto3D = true                                       /* Auto: on the TV the 3D version of a world where there is one */
    private var sunAt = 0.0, sunVec = SIMD4<Float>(0, 1, 0, 1)
    private func sunNow() -> SIMD4<Float> {
        let nowS = Date().timeIntervalSince1970
        if nowS - sunAt < 10 { return sunVec }
        sunAt = nowS
        let tz = TimeZone.current
        let lon = Double(tz.secondsFromGMT() - Int(tz.daylightSavingTimeOffset())) / 240
        let lat = tz.identifier.hasPrefix("Europe/") ? 51.0 : 40.0
        let r = Double.pi / 180
        let d = nowS / 86400 - 10957.5                                   /* days since J2000.0 */
        let g = (357.529 + 0.98560028 * d) * r
        let q = 280.459 + 0.98564736 * d
        let l = (q + 1.915 * sin(g) + 0.020 * sin(2 * g)) * r
        let e = (23.439 - 0.00000036 * d) * r
        let ra = atan2(cos(e) * sin(l), cos(l))
        let dec = asin(sin(e) * sin(l))
        let gmst = (18.697374558 + 24.06570982441908 * d).truncatingRemainder(dividingBy: 24)
        let h = (gmst * 15 + lon) * r - ra                              /* hour angle */
        let la = lat * r
        let alt = asin(sin(la) * sin(dec) + cos(la) * cos(dec) * cos(h))
        let az = atan2(-sin(h), tan(dec) * cos(la) - sin(la) * cos(h))   /* from north, clockwise */
        // Mondphase: 0 Neumond, 0.5 Vollmond (mittlerer synodischer Monat ab dem Neumond am 6. 1. 2000, 18:14 UTC)
        let phase = ((nowS - 947_182_440) / 86400 / 29.530588853).truncatingRemainder(dividingBy: 1)
        sunVec = SIMD4(Float(-sin(az) * cos(alt)), Float(sin(alt)), Float(-cos(az) * cos(alt)), 1 + Float(min(phase, 0.999)))
        return sunVec
    }

    /* The Apple TV may only stay awake while music plays: with the idle timer off for good, it never goes to sleep
       again once something has woken it (the TV comes back on with it over HDMI-CEC). After 10 minutes without
       music (or a record) the Apple TV's own sleep timer counts again. */
    private var quietSince = 0.0
    private func keepAwake() {
        let now = Engine.wall()
        if status == "play" || vinylNow != nil { quietSince = now }
        let awake = now - quietSince < 600_000
        if UIApplication.shared.isIdleTimerDisabled != awake { UIApplication.shared.isIdleTimerDisabled = awake }
    }

    private func reportSeen() {
        guard server != nil, connection.isEmpty else { return }
        Net.post(server?.url("/art/seen"), ["renderer": "appletv", "status": "running", "detail": String(rendererDetail.prefix(80))])
    }

    /* ---------- settings from Xplorio (page "Art") ---------- */
    private func onArt(_ j: [String: Any]) {
        guard let a = j["state"] as? [String: Any] else { return }
        let ns = str(a["world"]).isEmpty ? style : str(a["world"]), nsc = str(a["scene"]).isEmpty ? sceneOpt : str(a["scene"])
        if artKnown && (ns != style || nsc != sceneOpt) { tvStyle = "" }   /* chosen on the page: that wins */
        style = ns; sceneOpt = nsc
        showTitle = (a["title"] as? Bool) ?? true
        lyrMove = str(a["lyrMove"]) == "verse" ? "verse" : "line"
        autoSkip = (a["autoSkip"] as? [String]) ?? []
        autoPer = str(a["autoPer"]) == "track" ? "track" : "album"
        if autoSkip.contains(autoWorld) {                  /* just left out: choose again */
            autoWorld = pickWorld(info, readable: !coverUrl.isEmpty, seed: core.hash(albumKey))
        }
        let ly = (a["lyrics"] as? Bool) ?? false
        if ly != lyricsOn { lyricsOn = ly; lyrLoad() }
        let d = str(a["dyn"])
        if !d.isEmpty && d != dyn { dyn = d; chrTo = core.character(info, dyn) }
        let m = str(a["mode"]) == "independent" ? "independent" : "live"
        if m != mode { mode = m; setPalette() }
        artKnown = true
        vuWanted()
    }

    /* ---------- player state ---------- */
    /* a record on the turntable (chosen in Xplorio): while the player itself does not play, Art shows the record and runs
       without music (the record does not pass the computer, so there is no spectrum) */
    private func vinylState(_ st: [String: Any]) -> [String: Any]? {
        guard let n = vinylNow, let it = n["item"] as? [String: Any] else { return nil }
        if str(st["status"]) == "play" && str(st["trackType"]) != "input" { return nil }
        let al = str(it["al"])
        return ["status": "play", "artist": str(it["ar"]), "album": al, "title": al,
                "albumart": "/vinyl/cover?id=" + String(describing: it["id"] ?? ""), "vinyl": true]
    }
    private func vinylCheck() {
        Net.json(server?.url("/vinyl?now=1")) { [weak self] j in
            guard let self = self else { return }
            let d = j as? [String: Any]
            let n = (d?["ok"] as? Bool) == true ? d?["now"] as? [String: Any] : nil
            func id(_ x: [String: Any]?) -> String {
                guard let x = x, let it = x["item"] as? [String: Any] else { return "" }
                return String(describing: it["id"] ?? "") + "|" + String(describing: x["at"] ?? "")
            }
            let was = id(self.vinylNow)
            self.vinylNow = n
            if id(n) != was, let last = self.lastState { self.onState(last) }
        }
    }

    private func onState(_ raw: [String: Any]) {
        lastState = raw
        let st = vinylState(raw) ?? raw
        vinyl = (st["vinyl"] as? Bool) ?? false
        status = str(st["status"]).isEmpty ? "stop" : str(st["status"])
        dur = num(st["duration"])
        /* st.at: when the tag service asked MPD (Mac clock); a message that arrives late would hold the lyrics back */
        let at = num(st["at"])
        let late = at > 0 && status == "play" ? Engine.wall() - at : 0
        seekMs = num(st["seek"]) + (late > 0 && late < 15000 ? late : 0)
        seekAt = Engine.ms()
        let k = [str(st["artist"]), str(st["album"]), str(st["title"])].joined(separator: "\u{1}")
        if k != key { newTrack(k, st); lyrTrack(st) }
        vuWanted()
    }

    private func newTrack(_ k: String, _ st: [String: Any]) {
        key = k
        let artist = str(st["artist"]), title = str(st["title"]), albumName = str(st["album"])
        let album = artist + "|" + albumName, perTrack = autoPer == "track"
        let h = core.hash(perTrack ? k : album)
        let sd = [Double(h & 1023) / 64, Double((h >> 10) & 1023) / 64]
        let now = Engine.wall()
        albumKey = album
        let mt: (mix: Bool, due: Bool) = perTrack ? (false, true) : core.mixTrack(album, now)
        if mt.due {
            if seedTo == nil { seed = sd }                 /* first track: in place at once */
            seedTo = sd
            core.mixChosen(album, nil, now)
        }
        info = nil; coverPal = nil
        chrTo = core.character(nil, dyn); formTo = core.form(nil)
        setPalette()
        infoKnown = false; trackAt = Engine.ms()
        if title.isEmpty && artist.isEmpty { infoKnown = true; return }
        var art = str(st["albumart"])
        if art.hasPrefix("/mpd/") || art.hasPrefix("/vinyl/") { art = (server?.base ?? "") + art }
        else if art.hasPrefix("/") { art = "" }            /* Volumio paths: not served by the tag service */
        let cands = candidates(st, art)
        /* the app can read every picture it can load (no browser rules): Tidal covers count as well */
        let readable = !cands.isEmpty
        showTitleCard(st, cands)
        let first = cands.first ?? ""
        if first != coverUrl { covTo = 0 } else if !first.isEmpty { covTo = 1 }
        tryCover(cands, 0, k)
        if !artist.isEmpty && !title.isEmpty {
            let q = "artist=" + Net.q(artist) + "&title=" + Net.q(title)
            var mixAns: Any?, moodAns: Any?, left = 2
            let both = { [weak self] in
                guard let self = self, self.key == k else { return }
                self.infoKnown = true
                let res = (moodAns as? [String: Any])?["result"] as? [String: Any]
                if let m = (mixAns as? [String: Any])?["mix"] as? [String: Any] {
                    if let r = res { self.info = r; self.chrTo = self.core.character(r, self.dyn); self.formTo = self.core.form(r) }
                    self.moodMixTrack(m, readable)
                    return
                }
                self.moodMix.id = 0
                if let r = res { self.info = r; self.chrTo = self.core.character(r, self.dyn); self.formTo = self.core.form(r) }
                let jump = !mt.due && mt.mix && self.core.mixJump(res)
                if jump { self.seedTo = sd; self.core.mixChosen(album, res, Engine.wall()) }
                else if mt.due, let r = res { self.core.setMixEnergy(r["energy"]) }
                if mt.due || jump {
                    self.autoScene = self.core.scene(res)
                    self.autoWorld = self.pickWorld(res, readable: readable, seed: self.core.hash(perTrack ? k : album))
                    self.auTo = self.aurora(self.core.auroraTint(res, seed: self.core.hash(album)))
                }
            }
            Net.json(server?.url("/art/mix?" + q)) { j in mixAns = j; left -= 1; if left == 0 { both() } }
            Net.json(server?.url("/moodtags?" + q + "&album=" + Net.q(albumName))) { j in moodAns = j; left -= 1; if left == 0 { both() } }
        } else { infoKnown = true }
    }

    private func aurora(_ i: Int) -> [[Double]] { i >= 0 && i < auroraLooks.count ? auroraLooks[i] : au }

    /* auto: the world for an album (or track or mix); the last three chosen get a penalty, for variety */
    private func pickWorld(_ info: [String: Any]?, readable: Bool, seed s: UInt32) -> String {
        var w = core.world(info, cover: readable, recent: recent, seed: s, skip: autoSkip)
        if !kit.worlds.contains(w) { w = "fluid" }        /* a world this app does not know yet */
        geoLay = core.geoLayout(core.form(info), seed: s)
        recent = [w] + recent.filter { $0 != w }
        if recent.count > 3 { recent = Array(recent.prefix(3)) }
        return w
    }

    /* a mood mix plays: one world from its criteria for the whole mix, after ART_MIX_HOLD the next best one */
    private func moodMixTrack(_ m: [String: Any], _ readable: Bool) {
        let now = Engine.wall(), id = Int(num(m["id"]))
        let same = moodMix.id == id, due = !same || now - moodMix.at >= mixHold
        if !due { seedTo = moodMix.seed; return }
        moodMix.n = same ? moodMix.n + 1 : 0; moodMix.id = id; moodMix.at = now
        let h = core.hash("mix\(id):\(moodMix.n)"), inf = core.mixInfo(m)
        moodMix.seed = [Double(h & 1023) / 64, Double((h >> 10) & 1023) / 64]
        seedTo = moodMix.seed
        autoScene = core.scene(inf)
        autoWorld = pickWorld(inf, readable: readable, seed: h)
        auTo = aurora(core.auroraTint(inf, seed: h))
    }

    private func setPalette() {
        let music = mode == "live" && !key.isEmpty && status != "stop"
        if music, let p = coverPal { palTo = p; palTau = 2500 }
        else if music && !calm.isEmpty { palTo = calm[Int(core.hash(key)) % calm.count]; palTau = 2500 }
        else if !calm.isEmpty { palTo = calm[calmAt]; palTau = 12000 }
    }

    /* pictures for a track, best first. Web radio ("Artist - Title" in the stream): the song's cover the tag service
       finds, then the station's logo from the state, then the logo the tag service keeps for the station's name */
    private func candidates(_ st: [String: Any], _ art: String) -> [String] {
        let radio = str(st["service"]) == "webradio" || str(st["trackType"]) == "webradio"
        if !radio { return art.isEmpty ? [] : [art] }
        var out: [String] = []
        let t = str(st["title"])
        if let r = t.range(of: " - ") {
            let ar = t[..<r.lowerBound].trimmingCharacters(in: .whitespaces), ti = t[r.upperBound...].trimmingCharacters(in: .whitespaces)
            if !ar.isEmpty && !ti.isEmpty, let b = server?.base { out.append(b + "/radiocover?artist=" + Net.q(ar) + "&title=" + Net.q(ti)) }
        }
        if !art.isEmpty { out.append(art) }
        let name = str(st["name"]).isEmpty ? str(st["album"]) : str(st["name"])
        if !name.isEmpty && name != t, let b = server?.base { out.append(b + "/stationlogo?name=" + Net.q(name)) }
        return out
    }

    /* the first picture that loads: palette (32 x 32) and texture (Album Art, camera flight, glass) */
    private func tryCover(_ cands: [String], _ i: Int, _ k: String) {
        guard i < cands.count else { return }
        let u = cands[i]
        let full = u + (u.contains("?") ? "&" : "?") + "aw=art"
        Net.data(URL(string: full)) { [weak self] data in
            guard let self = self, self.key == k else { return }
            guard let data = data else { self.tryCover(cands, i + 1, k); return }
            DispatchQueue.global(qos: .userInitiated).async {
                let img = UIImage(data: data)
                let px = img.flatMap { Engine.pixels($0, 32) }
                DispatchQueue.main.async {
                    guard self.key == k else { return }
                    let p = px.flatMap { self.core.palette($0) }
                    if p == nil && i + 1 < cands.count { self.tryCover(cands, i + 1, k); return }
                    self.coverPal = p
                    self.setPalette()
                    if let img = img, let cg = img.cgImage, u != self.coverUrl {
                        self.coverUrl = u
                        if self.title?.cover == nil, var c = self.title, c.id == self.titleSeq { c.cover = img; self.title = c }
                        self.coverTexture(cg)
                    } else if let img = img, self.title?.cover == nil, var c = self.title, c.id == self.titleSeq {
                        c.cover = img; self.title = c
                    }
                }
            }
        }
    }

    /* RGBA pixels of a picture scaled to n x n (like drawImage on a small canvas) */
    static func pixels(_ img: UIImage, _ n: Int) -> [UInt8]? {
        guard let cg = img.cgImage else { return nil }
        var buf = [UInt8](repeating: 0, count: n * n * 4)
        let ok = buf.withUnsafeMutableBytes { p -> Bool in
            guard let ctx = CGContext(data: p.baseAddress, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            ctx.interpolationQuality = .medium
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: n, height: n))
            return true
        }
        return ok ? buf : nil
    }

    /* Album Art: two textures, the new cover fades in over the old one (covFrom: the texture shown before) */
    private func coverTexture(_ cg: CGImage) {
        guard let r = renderer else { return }
        if covMix > 0.5 { covFrom = 1 - covFrom }         /* the cover on screen becomes the starting point */
        let slot = 1 - covFrom
        r.loadCover(cg, slot: slot) { [weak self] ok in
            guard let self = self else { return }
            if ok { self.covMix = self.cov < 0.05 ? 1 : 0; self.covTo = 1 } else { self.covTo = 0 }
        }
    }

    /* ---------- spectrum (only while music plays in live mode) ---------- */
    private func vuWanted() {
        if live() {
            vuOffWork?.cancel(); vuOffWork = nil
            if vuStream == nil { vuOpen() }
        } else if vuStream != nil && vuOffWork == nil {
            let w = DispatchWorkItem { [weak self] in self?.vuClose() }   /* short pauses and track changes keep the line */
            vuOffWork = w
            DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: w)
        }
    }
    private func vuOpen() {
        guard vuStream == nil, vu != "none", let s = server else { return }
        if !vuChecked {                                    /* without a VU output in MPD the line would only fail */
            vuChecked = true
            Net.json(s.url("/vustatus")) { [weak self] j in
                guard let self = self else { return }
                if let d = j as? [String: Any], (d["available"] as? Bool) == false { self.vu = "none"; return }
                if self.live() { self.vuOpen() }
            }
            return
        }
        guard let u = s.url("/vu?spec=1") else { return }
        vu = "wait"
        vuStream = EventStream(url: u, onOpen: { [weak self] ok in
            guard let self = self, !ok, self.vu == "live" || self.vu == "wait" else { return }
            self.vu = "error"
        }) { [weak self] _, data in
            guard let self = self else { return }
            let v = data.split(separator: ",").map { Double($0.trimmingCharacters(in: .whitespaces)) ?? .nan }
            guard v.count > 4, !v.contains(where: { $0.isNaN }) else { return }
            self.vu = "live"
            self.vuQueue.append((Engine.ms() + self.vuDelay, [v[0], v[2]], Array(v[4...])))
            if self.vuQueue.count > 200 { self.vuQueue.removeFirst(self.vuQueue.count - 200) }
        }
        vuStream?.start()
    }
    private func vuClose() {
        vuOffWork = nil
        vuStream?.stop(); vuStream = nil
        vuQueue = []
        if vu != "none" { vu = "off" }
    }
    private func vuTake(_ now: Double, _ dt: Double) {
        var last: (at: Double, rms: [Double], bands: [Double])?
        while let f = vuQueue.first, f.at <= now { last = vuQueue.removeFirst() }
        if !live() { aTo = [0, 0, 0, 0]; return }
        guard let l = last else { return }
        let lv = core.levels(l.bands)
        guard lv.count == 3 else { return }
        let rms = 10 * log10(max(1e-10, (pow(10, l.rms[0] / 10) + pow(10, l.rms[1] / 10)) / 2))
        aTo = [core.gain(0, lv[0], dt), core.gain(1, lv[1], dt), core.gain(2, lv[2], dt), core.gain(3, rms, dt)]
        if cur.style == "topo" {                           /* per band against its group's level, with a short hold */
            for b in 0..<min(32, l.bands.count) {
                let g = b < core.groups.count ? core.groups[b] : 0
                let v = clamp((l.bands[b] - core.gainRef(g) + 34) / 34, 0, 1)
                bands[b] = max(v, bands[b] * 0.88)
            }
        }
    }

    /* ---------- title on a track change ---------- */
    private func showTitleCard(_ st: [String: Any], _ cands: [String]) {
        guard mode == "live" else { return }
        var ar = str(st["artist"]), ti = str(st["title"])
        if str(st["service"]) == "webradio" || str(st["trackType"]) == "webradio", let r = ti.range(of: " - "), r.lowerBound > ti.startIndex {
            ar = ti[..<r.lowerBound].trimmingCharacters(in: .whitespaces)
            ti = ti[r.upperBound...].trimmingCharacters(in: .whitespaces)
        }
        titleSeq += 1
        title = TitleCard(id: titleSeq, artist: ar, track: ti, cover: nil)
        if showTitle { titleShow() } else { titleWork?.cancel(); titleOn = false }   /* aus: nur für das Antippen vorgehalten */
    }
    private func titleShow() {
        titleOn = true
        titleWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.titleOn = false }
        titleWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 7, execute: w)
    }
    /* Antippen der Fernbedienung: Titel, Künstler und Cover noch einmal so lange wie beim Titelwechsel */
    func reshowTitle() {
        guard mode == "live", title != nil else { return }
        titleShow()
    }

    /* ---------- lyrics (LRCLIB, offset per track from the tag service) ---------- */
    private struct LyrState { var track: (artist: String, title: String)?; var key = ""; var lines: [LyricLine] = []; var offset = 0.0; var at = -2; var tick = 0.0; var seq = 0
        var lum: Double?; var dark = false; var lumSeq = -1; var probeSeq = -1; var probeAt = 0.0 }
    private var L = LyrState()
    private func lyrTrack(_ st: [String: Any]) {
        let ar = str(st["artist"]), ti = str(st["title"])
        if str(st["service"]) == "webradio" || ar.isEmpty || ti.isEmpty { L.track = nil } else { L.track = (artist: ar, title: ti) }
        L.key = ""; L.lines = []; L.offset = 0
        lyrShow(-1)
        lyrLoad()
    }
    private func lyrLoad() {
        guard lyricsOn else { lyrShow(-1); return }
        guard let tr = L.track else { return }
        let k = core.lyrKey(tr.artist, tr.title)
        if k == L.key { return }
        L.key = k
        Net.json(URL(string: "https://lrclib.net/api/get?artist_name=" + Net.q(tr.artist) + "&track_name=" + Net.q(tr.title))) { [weak self] j in
            guard let self = self, self.L.key == k else { return }
            let s = (j as? [String: Any])?["syncedLyrics"] as? String
            self.L.lines = s.map { self.core.lrc($0) } ?? []
        }
        lyrOffset(force: true)
    }
    private func lyrOffset(force: Bool = false) {
        guard lyricsOn, !L.key.isEmpty, force || !L.lines.isEmpty else { return }
        let k = L.key
        Net.json(server?.url("/lyricsoffset?key=" + Net.q(k))) { [weak self] j in
            guard let self = self, self.L.key == k, let d = j as? [String: Any], (d["ok"] as? Bool) == true else { return }
            self.L.offset = num(d["ms"])
        }
    }
    private func lyrPos(_ now: Double) -> Double { seekMs + (status == "play" ? now - seekAt : 0) - L.offset }
    private func lyricAt(_ pos: Double) -> Int {           /* artcore.js artLyricAt */
        var i = -1
        for (k, l) in L.lines.enumerated() { if l.t <= pos { i = k } else { break } }
        if i < 0 || L.lines[i].text.isEmpty || pos - L.lines[i].t > 9000 { return -1 }
        return i
    }
    private func lyrShow(_ i: Int) {
        if i == L.at { return }
        L.at = i
        guard i >= 0, i < L.lines.count else { if lyric != nil { lyric = nil }; return }
        let line = L.lines[i]
        let p = core.lyricSpot(lyrMove == "verse" ? line.b : i, L.key)
        L.seq += 1
        lyric = Lyric(id: L.seq, text: line.text, x: p.x, y: p.y, align: p.align)
    }
    private func lyrStep(_ now: Double) {
        let on = lyricsOn && mode == "live" && !vinyl && ready && status != "stop" && !L.lines.isEmpty
        lyrShow(on ? lyricAt(lyrPos(now)) : -1)
        guard lyric != nil, now - L.tick >= 250 else { return }   /* colors and the soft glow: 4 times a second */
        L.tick = now
        /* light line on a dark picture, a dark line with a light halo on a light one (brightness: lyricMeasured) */
        if let look = core.lyricLook(L.lum, L.dark, pal[3], pal[0], a[0]) {
            L.dark = look.dark
            if lyricColor != look.color { lyricColor = look.color }
            if lyricShadow != look.sh { lyricShadow = look.sh }
            if lyricShadow2 != look.sh2 { lyricShadow2 = look.sh2 }
            if lyricGlow != look.glow { lyricGlow = look.glow }
        }
        if lyricWorld != cur.style { lyricWorld = cur.style }
    }
    /* how bright the picture is behind the line: the renderer asks every frame; at most twice a second (and at once for
       a new line) it gets the piece of the picture under the line (x0, y0, x1, y1 from the top left, 0...1) and draws
       the world once more, small, to measure it (Renderer.probe). The size of the text is estimated as LyricLayer sets it. */
    func lyricProbe(_ now: Double) -> (rect: SIMD4<Double>, seq: Int)? {
        guard let l = lyric, l.id != L.probeSeq || now - L.probeAt >= 500 else { return nil }
        L.probeSeq = l.id; L.probeAt = now
        let fs: Double, chr: Double                        /* font size in % of the width, width of a letter in font sizes */
        switch lyricWorld {
        case "geometric": fs = 2.5; chr = 0.78
        case "particles": fs = 3.5; chr = 0.5
        case "landscape": fs = 2.9; chr = 0.45
        case "album": fs = 3.6; chr = 0.55
        default: fs = 3.3; chr = 0.5
        }
        let f = fs / 100, maxW = max(0.1, min(l.x, 1 - l.x) * 2 - 0.08)
        let textW = Double(l.text.count) * chr * f, lines = max(1, (textW / maxW).rounded(.up))
        let w = min(textW, maxW) + 0.02, h = (lines * 1.25 * f + 0.02) * aspect
        return (SIMD4(max(0, l.x - w / 2), max(0, l.y - h / 2), min(1, l.x + w / 2), min(1, l.y + h / 2)), l.id)
    }
    func lyricMeasured(_ px: [UInt8], seq: Int) {
        guard seq == lyric?.id, let v = core.lyricLum(px) else { return }
        if seq != L.lumSeq { L.lumSeq = seq; L.dark = false; L.tick = 0 }   /* a new line at a new place: decided anew, at once */
        L.lum = v
    }

    /* ---------- steps of single worlds ---------- */
    private var hist = [UInt8](repeating: 0, count: 32 * 48), histAt = 0.0, histDirty = true
    private func histStep(_ now: Double) {                 /* a new row every 110 ms (about 5 s on screen) */
        guard now - histAt >= 110 else { return }
        histAt = now
        for i in stride(from: 32 * 48 - 1, through: 32, by: -1) { hist[i] = hist[i - 32] }
        for b in 0..<32 {
            let fb = Double(b)
            let v = live() ? bands[b] : 0.25 + 0.2 * sin(t * 0.7 + fb * 0.31) * sin(t * 0.23 + fb * 0.11) + 0.12 * sin(t * 1.9 + fb * 0.9)
            hist[b] = UInt8((clamp(v, 0, 1) * 255).rounded())
        }
        histDirty = true
    }
    private struct Drop { var x: Double; var y: Double; var born: Double; var col: Double }
    private var drops: [Drop] = [], inkLast = 0.0, inkHigh = false
    private var aspect = 16.0 / 9.0
    private func inkDrop(_ now: Double, _ age: Double = 0) {
        drops.append(Drop(x: (Double.random(in: 0..<1) - 0.5) * aspect * 0.8, y: 0.32 + Double.random(in: 0..<1) * 0.12,
                          born: now - age * 1000, col: Double.random(in: 0..<1)))
        if drops.count > 6 { drops.removeFirst() }
        inkLast = now
    }
    private func inkStep(_ now: Double) {
        if drops.isEmpty { inkDrop(now, 12); inkDrop(now, 6); inkDrop(now, 2) }   /* not an empty picture at the start */
        let bass = a[0], gap = 2600 - 1400 * chr.density
        if live() && bass > 0.62 && !inkHigh && now - inkLast > gap { inkDrop(now) }
        else if now - inkLast > 9000 { inkDrop(now) }
        if bass > 0.62 { inkHigh = true } else if bass < 0.45 { inkHigh = false }
    }
    private var geoBeatAt = -1e9, geoHigh = false
    private func geoStep(_ now: Double) {                  /* a ring runs out from the centre with each bass beat */
        let bass = a[0]
        if live() && bass > 0.62 && !geoHigh && now - geoBeatAt > 450 { geoBeatAt = now }
        if bass > 0.62 { geoHigh = true } else if bass < 0.45 { geoHigh = false }
    }
    /* Album Art: which painting styles and how far (all ten styles are in one Metal program) */
    private struct Alb { var key = ""; var start = 0.0; var cycle = 0; var seq: [Int]?; var a = 0.0; var b = 0.0; var mix = 0.0; var amt = 0.0
        var t = 0.0; var slow = 0.0; var quick = 0.0; var jumpAt = 0.0 }
    private var album = Alb()
    private func albumStep(_ now: Double) {
        if albumKey != album.key { album.key = albumKey; album.start = now; album.cycle = 0; album.seq = nil }
        var sec = (now - album.start) / 1000
        if album.seq == nil && sec > alb.plain - 1 { album.seq = core.albumStyles(info, albumKey, album.cycle) }   /* the analysis is known by now */
        let n = album.seq?.count ?? 3
        if album.seq != nil && sec >= core.albumCycle(n) { album.start = now; album.cycle += 1; album.seq = nil; sec = 0 }
        var r = core.albumPhase(sec, n)
        let seq = album.seq ?? [0, 0, 0]
        /* with the music: when it clearly takes off while a style is held, the next style starts now */
        let lvl = a[3], fd = min(250, now - (album.t == 0 ? now : album.t))
        album.t = now
        album.slow = follow(album.slow, lvl, fd, 8000, 8000); album.quick = follow(album.quick, lvl, fd, 500, 500)
        let held = sec - alb.plain - alb.ramp - Double(r.i) * (alb.hold + alb.cross)
        if live() && album.seq != nil && r.amt == 1 && r.mix == 0 && held > 6 && now - album.jumpAt > 25000 &&
            album.quick > 0.45 && album.quick > album.slow * 1.3 + 0.08 {
            album.jumpAt = now
            album.start = now - (alb.plain + alb.ramp + Double(r.i) * (alb.hold + alb.cross) + alb.hold) * 1000
            r = core.albumPhase((now - album.start) / 1000, n)
        }
        /* a change of style passes through the cover */
        let i = min(max(0, r.i), seq.count - 1), j = min(max(0, r.j), seq.count - 1)
        album.a = Double(seq[i]); album.b = Double(seq[j]); album.mix = r.mix
        album.amt = r.amt * (1 - 0.65 * sin(Double.pi * r.mix))
    }

    /* the sun of the beach follows the track (0..1); without a known length it stays up (0.3) */
    private func trackProg(_ now: Double) -> Double {
        if !(dur > 0) || vinyl || mode != "live" { return 0.3 }
        return clamp((seekMs + (status == "play" ? now - seekAt : 0)) / 1000 / dur, 0, 1)
    }

    /* ---------- the frame ---------- */
    private var lastFrame = 0.0
    var quality: Float = 1

    func step(now: Double, size: CGSize) -> Frame? {
        let dt = lastFrame > 0 ? min(100, now - lastFrame) : 16
        let fdt = lastFrame > 0 ? min(400, now - lastFrame) : 16   /* fades in real time */
        lastFrame = now
        if size.height > 0 { aspect = Double(size.width / size.height) }

        if !(mode == "live" && !key.isEmpty && status != "stop") {   /* without music: a new calm palette every 3 minutes */
            calmSince += dt
            if calmSince > 180000 && !calm.isEmpty { calmSince = 0; calmAt = (calmAt + 1) % calm.count; setPalette() }
        } else { calmSince = 0 }

        vuTake(now, dt)
        a[0] = follow(a[0], aTo[0], dt, 60, 260)            /* bass */
        a[1] = follow(a[1], aTo[1], dt, 120, 400)           /* mids */
        a[2] = follow(a[2], aTo[2], dt, 50, 180)            /* highs */
        a[3] = follow(a[3], aTo[3], dt, 80, 500)            /* level */
        slow = follow(slow, aTo[3], dt, 8000, 15000)        /* the last half minute or so: composition */

        let kp = 1 - exp(-dt / palTau), kc = 1 - exp(-dt / 3000)
        for i in 0..<4 { for j in 0..<3 { pal[i][j] += (palTo[i][j] - pal[i][j]) * kp } }
        for i in 0..<3 { for j in 0..<3 { au[i][j] += (auTo[i][j] - au[i][j]) * kp } }
        chr.approach(chrTo, kc)
        form.approach(formTo, kc * 0.6)
        /* start: stay dark until the settings, the track and its analysis are known (at most 2.5 s) */
        if !ready && ((artKnown && infoKnown) || now - startAt > 2500) { ready = true }
        lyrStep(now)
        if cur.style == "ink" { inkStep(now) }
        if cur.style == "album" { albumStep(now) }
        if cur.style == "topo" { histStep(now) }
        if cur.style == "geometric" { geoStep(now) }
        let w = wanted()
        var seedNew = seedTo != nil && seed != seedTo!
        let other = w.style != cur.style || (w.style == "landscape" && w.scene != cur.scene)
        let wait = ready && !infoKnown && now - trackAt < 2500
        /* Album Art stays on: the cover itself falls apart into tiles and builds up anew, so no fade */
        if seedNew && !other && cur.style == "album" && ready {
            seed = seedTo!; pal = palTo; chr = chrTo
            seedNew = false
        }
        let curReady = renderer?.isReady(programKey(cur)) ?? false
        if (!wait && (other || seedNew)) || !ready || !curReady {
            fade = follow(fade, 0, fdt, 700, 700)
            if fade < 0.02 {                               /* dark now: switch, then fade in again */
                if other { cur = (w.style, w.scene.isEmpty ? "plain" : w.scene); renderer?.prepare(programKey(cur)) }
                if seedNew { seed = seedTo! }
                if seedNew || !ready { pal = palTo; chr = chrTo }
            }
        } else { fade = follow(fade, 1, fdt, 1500, 1500) }
        covMix = follow(covMix, 1, dt, 2500, 2500)
        cov = follow(cov, covTo, dt, 2000, 2000)

        var flow = live() ? chr.speed * (1 + 0.6 * a[1] * chr.react) : 0.35
        /* 2D beach and road, and the drive in Landstraße 3D: the music changes the pace only gently (4 s), else the
           drive and the surf jerk with every beat (also Strand 3D). The other 3D worlds follow the mids within about a second, so
           the pace still breathes with the music as in 2D. */
        flowS = follow(flowS == 0 ? flow : flowS, flow, dt, 4000, 4000)
        flow3 = follow(flow3 == 0 ? flow : flow3, flow, dt, 1000, 1000)
        if cur.style == "landstrasse" || cur.style == "strand" || (cur.style == "landscape" && (cur.scene == "beach" || cur.scene == "road")) { flow = flowS }
        else if (kit.tvWorlds ?? []).contains(cur.style) { flow = flow3 }
        if (cur.style == "landscape" && cur.scene == "road") || cur.style == "landstrasse" { flow = core.roadFlow(info, flow, chr.speed) }
        t += dt / 1000 * flow
        /* Particles: a light wind, gusts that grow with the mids turn them for a while */
        let g = (0.5 + 0.5 * sin(t * 0.07 + 1.3)) * (0.25 + 0.75 * (live() ? a[1] : 0.3))
        gust = follow(gust, g, dt, 3000, 3000)
        wind += dt / 1000 * flow * (1 - 1.7 * gust)
        if wind > 10000 || wind < -10000 { wind = 0 }
        if t > 10000 { t -= 10000 }

        return Frame(key: programKey(cur), u: uniforms(now, size), covFrom: covFrom, hist: takeHist())
    }

    private func takeHist() -> [UInt8]? {
        guard cur.style == "topo", histDirty else { return nil }
        histDirty = false
        return hist
    }

    private func f3(_ c: [Double], _ w: Double) -> SIMD4<Float> { SIMD4(Float(c[0]), Float(c[1]), Float(c[2]), Float(w)) }

    private func uniforms(_ now: Double, _ size: CGSize) -> Uniforms {
        var u = Uniforms()
        var dip = 1.0
        if cur.style == "landscape" || cur.style == "fractal" || (kit.tvWorlds ?? []).contains(cur.style) {
            /* the sun follows the track; a jump (new track, seek) dims the picture for a moment instead of racing */
            let want = trackProg(now)
            if prog == nil { prog = want }
            if progDip == 0 && abs(want - (prog ?? want)) > 0.02 { progDip = now }
            if progDip != 0 {
                let k = (now - progDip) / 700
                if k >= 1 && !progSet { prog = want; progSet = true }
                if k >= 2 { progDip = 0; progSet = false }
                dip = k < 1 ? 1 - k : min(1, k - 1)
                dip = dip * dip * (3 - 2 * dip)
            } else { prog = want }
        }
        u.uA = SIMD4(Float(a[0] * chr.react), Float(a[1]), Float(a[2] * chr.react), Float(a[3]))
        u.uK = SIMD4(Float(chr.warp + 0.4 * slow), Float(chr.contrast), Float(chr.sat), Float(chr.density))
        u.uG = SIMD4(Float(form.edge), Float(form.regular), Float(form.fine), Float(form.soft))
        u.uSt = SIMD4(Float(album.a), Float(album.b), Float(album.mix), Float(album.amt))
        if realSun && (cur.style == "weite" || cur.style == "gebirge") { u.uSt = sunNow() }   /* these worlds read uSt as the sun */
        if (cur.style == "landscape" && cur.scene == "road") || cur.style == "landstrasse" { u.uSt = sunNow() }
        if cur.style == "nachtstadt" { u.uSt = sunNow() }   /* the city at night: only the real moon phase (w) is used */   /* the drive: always the real time of day */
        if cur.style == "pieces" { u.uSt = core.piecesStep(now, a[3], covMix, live(), info, albumKey) }   /* Zerlegen: the round */
        if cur.style == "kamera3d", let r = renderer {          /* Kamerafahrt 3D: the camera circles the cut-out subject */
            let a = r.subject[covFrom], b = r.subject[1 - covFrom], m = Float(covMix)
            u.uSt = a + (b - a) * m
        }
        var d = [SIMD4<Float>](repeating: SIMD4(0, 0, -1, 0), count: 6)
        for (i, x) in drops.prefix(6).enumerated() { d[i] = SIMD4(Float(x.x), Float(x.y), Float((now - x.born) / 1000), Float(x.col)) }
        u.d0 = d[0]; u.d1 = d[1]; u.d2 = d[2]; u.d3 = d[3]; u.d4 = d[4]; u.d5 = d[5]
        u.au0 = f3(au[0], 0); u.au1 = f3(au[1], 0); u.au2 = f3(au[2], 0)
        u.c0t = f3(pal[0], t); u.c1f = f3(pal[1], fade * dip); u.c2c = f3(pal[2], cov); u.c3m = f3(pal[3], covMix)
        u.resSeed = SIMD4(Float(size.width), Float(size.height), Float(seed[0]), Float(seed[1]))
        u.misc = SIMD4(Float(geoLay), Float(min(20, (now - geoBeatAt) / 1000)), Float(wind), Float(prog ?? 0.3))
        u.q = SIMD4(quality, 0, 0, 0)
        return u
    }

    /* ---------- remote: the next or previous world (saved like a choice on the page "Art") ---------- */
    func swipe(_ dir: Int) {
        let w = wanted()
        let tv = kit.tvWorlds ?? []
        /* "Auto" comes first, then the worlds in the order of the page, then those only on the Apple TV */
        let seq = [["auto"]] + kit.swipe.filter { !$0.isEmpty && kit.worlds.contains($0[0]) } + tv.map { [$0] }
        var i = 0
        if !(tvStyle.isEmpty && style == "auto") { for (k, it) in seq.enumerated() where k > 0 && it[0] == w.style && (it.count < 2 || it[1] == (w.scene.isEmpty ? "plain" : w.scene)) { i = k } }
        let it = seq[(i + dir + seq.count) % seq.count]
        if it[0] == "auto" {
            tvStyle = ""
            style = "auto"; sceneOpt = "auto"
            Net.post(server?.url("/art"), ["world": "auto", "scene": "auto"])
            flash(kit.names?["w.auto"] ?? "Auto")
            return
        }
        if tv.contains(it[0]) {
            tvStyle = it[0]
            flash(kit.names?["w." + it[0]] ?? it[0])
            return
        }
        tvStyle = ""
        var body: [String: Any] = ["world": it[0]]
        style = it[0]
        if it.count > 1 { sceneOpt = it[1]; body["scene"] = it[1] }
        Net.post(server?.url("/art"), body)
        var name = kit.names?["w." + it[0]] ?? it[0]
        if it.count > 1 { name += " · " + (kit.names?["sc." + it[1]] ?? it[1]) }
        flash(name)
    }

    /* the remote: a light tap in the middle of the clickpad switches the lyrics on and off (for everyone: the page
       "Art" shows the same switch) */
    func toggleLyrics() {
        lyricsOn.toggle()
        lyrLoad()
        Net.post(server?.url("/art"), ["lyrics": lyricsOn])
        flash(lyricsOn ? "Liedtext an" : "Liedtext aus")
    }

    func flash(_ text: String) {
        toast = text
        toastWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.toast = nil }
        toastWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.8, execute: w)
    }

    /* remote left / right: the previous or next track (the player restarts the track first after 3 s, like a CD player);
       while a own radio station plays, the tag service steps to the previous or next station and names it */
    func track(_ dir: Int) {
        Net.post(server?.url("/mpd/cmd"), ["action": dir < 0 ? "prev" : "next"]) { [weak self] r in
            guard let name = (r as? [String: Any])?["station"] as? String, !name.isEmpty else { return }
            DispatchQueue.main.async { self?.flash(name) }
        }
    }

    func playPause() {
        Net.post(server?.url("/mpd/cmd"), ["action": "toggle"])
    }

    func statsLine(_ r: (w: Int, h: Int, scale: Double, fps: Double, target: Int, gpu: Double)) {
        guard showStats else { return }
        var s = cur.style + (cur.style == "landscape" ? " (\(cur.scene))" : "")
        s += " · Metal · \(r.w)×\(r.h) (\(Int(r.scale * 100)) %) · " + String(format: "%.1f/%ld fps · GPU %.1f ms", r.fps, r.target, r.gpu)
        s += "\n" + (vinyl ? "Vinyl" : mode == "live" ? "Live" : "Independent") + " · \(status) · VU \(vu)"
        if let i = info {
            let e = (i["energy"] as? NSNumber)?.stringValue ?? "–", b = (i["bpm"] as? NSNumber)?.stringValue ?? "–"
            s += " · Energy \(e) · \(b) BPM"
        }
        s += " · Cover " + (coverPal != nil ? "ja" : "nein")
        s += "\n" + String(format: "Bass %.2f · Mitten %.2f · Höhen %.2f · Pegel %.2f", a[0], a[1], a[2], a[3])
        stats = s
    }
}

func clamp(_ x: Double, _ lo: Double, _ hi: Double) -> Double { x < lo ? lo : x > hi ? hi : x }

/* artcore.js artFollow: towards the target with a rise and a fall time constant (ms) */
func follow(_ prev: Double, _ target: Double, _ dt: Double, _ rise: Double, _ fall: Double) -> Double {
    let tau = target > prev ? rise : fall
    return prev + (target - prev) * (1 - exp(-dt / max(1, tau)))
}
