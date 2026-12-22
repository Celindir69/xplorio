import Foundation
import JavaScriptCore

/* ArtKit.json (made by tvos/tools/artkit.js from the web version): the shaders as Metal source, one program per
   world (landscapes: one per scene), and web/js/artcore.js as it is. */
struct ArtKit: Decodable {
    struct Program: Decodable {
        let world: String
        let scene: String
        let msl: String
        let textures: [String]
        let target: String?        /* an earlier pass of a world: "ring8" (the layers of a 3D world, 8 bit per channel) */
        let passes: [String]?      /* a world in several passes: these programs first (Renderer.drawRing) */
        let ring: Ring?            /* layers drawn column by column into a ring (Renderer.drawRing) */
    }
    /* how fast the layers of a ring world glide: camera speed (m per unit of uT), focal length (picture heights),
       the typical distance of each layer (m), as in the world's GLSL */
    struct Ring: Decodable {
        let speed: Double
        let foc: Double
        let depth: [Double]
    }
    let from: String
    let worlds: [String]
    let scenes: [String]
    let swipe: [[String]]
    let tvWorlds: [String]?        /* worlds only the Apple TV has (tvos/worlds), chosen with the remote */
    let names: [String: String]?
    let programs: [String: Program]
    let artcore: String

    static func load() -> ArtKit? {
        guard let url = Bundle.main.url(forResource: "ArtKit", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        do { return try JSONDecoder().decode(ArtKit.self, from: data) }
        catch { NSLog("ArtKit: %@", String(describing: error)); return nil }
    }
}

/* number from JSON or JavaScript (NSNumber), with a default */
func num(_ v: Any?, _ d: Double = 0) -> Double {
    if let n = v as? NSNumber { return n.doubleValue }
    return d
}
func str(_ v: Any?) -> String { (v as? String) ?? "" }

struct Chr {
    var warp = 2.7, speed = 0.6, react = 0.55, contrast = 1.0, sat = 1.0, density = 0.375
    init() {}
    init(_ d: [String: Any]) {
        warp = num(d["warp"], warp); speed = num(d["speed"], speed); react = num(d["react"], react)
        contrast = num(d["contrast"], contrast); sat = num(d["sat"], sat); density = num(d["density"], density)
    }
    mutating func approach(_ o: Chr, _ k: Double) {
        warp += (o.warp - warp) * k; speed += (o.speed - speed) * k; react += (o.react - react) * k
        contrast += (o.contrast - contrast) * k; sat += (o.sat - sat) * k; density += (o.density - density) * k
    }
}

struct ArtForm {
    var edge = 0.4, regular = 0.5, fine = 0.35, soft = 0.4
    init() {}
    init(_ d: [String: Any]) {
        edge = num(d["edge"], edge); regular = num(d["regular"], regular); fine = num(d["fine"], fine); soft = num(d["soft"], soft)
    }
    mutating func approach(_ o: ArtForm, _ k: Double) {
        edge += (o.edge - edge) * k; regular += (o.regular - regular) * k; fine += (o.fine - fine) * k; soft += (o.soft - soft) * k
    }
    var dict: [String: Any] { ["edge": edge, "regular": regular, "fine": fine, "soft": soft] }
}

struct LyricLine {
    let t: Double
    let text: String
    let b: Int
}

/* web/js/artcore.js in JavaScriptCore: the same palette, character, world choice, mixes and lyrics as in the browser.
   Only the main thread uses it. */
final class Core {
    private let ctx: JSContext
    private let groupsJS: JSValue
    let groups: [Int]
    private var gains: [JSValue] = []
    private var mixMem: JSValue

    init?(source: String) {
        guard let c = JSContext() else { return nil }
        ctx = c
        c.exceptionHandler = { _, e in NSLog("artcore: %@", e?.toString() ?? "?") }
        c.evaluateScript(source)
        guard let g = c.objectForKeyedSubscript("artGroups"), !g.isUndefined,
              let gv = g.call(withArguments: []) else { return nil }
        groupsJS = gv
        groups = (gv.toArray() ?? []).map { Int(num($0)) }
        mixMem = c.objectForKeyedSubscript("artMixMem").call(withArguments: [])
        resetGains()
    }

    private func fn(_ name: String, _ args: [Any]) -> JSValue? {
        guard let f = ctx.objectForKeyedSubscript(name), !f.isUndefined else { return nil }
        return f.call(withArguments: args)
    }
    private func global(_ name: String) -> JSValue? { ctx.objectForKeyedSubscript(name) }
    private func js(_ v: Any?) -> Any { v ?? NSNull() }
    private func dict(_ v: JSValue?) -> [String: Any] {
        guard let v = v, v.isObject, let d = v.toDictionary() else { return [:] }
        var out: [String: Any] = [:]
        for (k, x) in d { if let ks = k as? String { out[ks] = x } }
        return out
    }

    func resetGains() {
        gains = (0..<4).compactMap { _ in fn("artGain", []) }
    }

    func hash(_ s: String) -> UInt32 { fn("artHash", [s])?.toUInt32() ?? 0 }

    func character(_ info: [String: Any]?, _ dyn: String) -> Chr { Chr(dict(fn("artCharacter", [js(info), dyn]))) }
    func form(_ info: [String: Any]?) -> ArtForm { ArtForm(dict(fn("artForm", [js(info)]))) }
    func scene(_ info: [String: Any]?) -> String { fn("artScene", [js(info)])?.toString() ?? "plain" }
    func world(_ info: [String: Any]?, cover: Bool, recent: [String], seed: UInt32, skip: [String]) -> String {
        fn("artWorld", [js(info), cover, recent, NSNumber(value: seed), skip])?.toString() ?? "fluid"
    }
    func geoLayout(_ form: ArtForm, seed: UInt32) -> Int { Int(fn("artGeoLayout", [form.dict, NSNumber(value: seed)])?.toInt32() ?? 0) }
    func auroraTint(_ info: [String: Any]?, seed: UInt32) -> Int { Int(fn("artAuroraTint", [js(info), NSNumber(value: seed)])?.toInt32() ?? 0) }
    func mixInfo(_ m: [String: Any]) -> [String: Any]? {
        let v = fn("artMixInfo", [m])
        return v == nil || v!.isNull ? nil : dict(v)
    }

    /* palette from RGBA pixels (32 x 32) -> [ground, color, color, highlight] or nil (a cover with hardly any color) */
    func palette(_ px: [UInt8]) -> [[Double]]? {
        guard let v = fn("artPalette", [px.map { Int($0) }]), !v.isNull, let a = v.toArray() else { return nil }
        let p = a.map { (($0 as? [Any]) ?? []).map { num($0) } }
        return p.count == 4 && p.allSatisfy({ $0.count == 3 }) ? p : nil
    }
    func list3(_ name: String) -> [[[Double]]] {
        ((global(name)?.toArray()) ?? []).map { (($0 as? [Any]) ?? []).map { (($0 as? [Any]) ?? []).map { num($0) } } }
    }
    func number(_ name: String, _ d: Double) -> Double { global(name)?.toNumber()?.doubleValue ?? d }
    func numberIn(_ name: String, _ key: String, _ d: Double) -> Double {
        global(name)?.objectForKeyedSubscript(key)?.toNumber()?.doubleValue ?? d
    }

    /* spectrum: [bass, mids, highs] in dB from the 32 bands, then through the automatic gain -> 0..1 */
    func levels(_ bands: [Double]) -> [Double] {
        ((fn("artLevels", [bands, groupsJS])?.toArray()) ?? []).map { num($0, -99) }
    }
    func gain(_ i: Int, _ db: Double, _ dt: Double) -> Double {
        guard i < gains.count else { return 0 }
        return gains[i].invokeMethod("feed", withArguments: [db, dt])?.toDouble() ?? 0
    }
    func gainRef(_ i: Int) -> Double {
        guard i < gains.count else { return -20 }
        return gains[i].invokeMethod("ref", withArguments: [])?.toDouble() ?? -20
    }

    /* mixes (tracks from changing albums): {mix, due} */
    func mixTrack(_ album: String, _ now: Double) -> (mix: Bool, due: Bool) {
        let d = dict(fn("artMixTrack", [mixMem, album, now]))
        return ((d["mix"] as? Bool) ?? false, (d["due"] as? Bool) ?? true)
    }
    func mixJump(_ info: [String: Any]?) -> Bool { fn("artMixJump", [mixMem, js(info)])?.toBool() ?? false }
    func mixChosen(_ album: String, _ info: [String: Any]?, _ now: Double) { _ = fn("artMixChosen", [mixMem, album, js(info), now]) }
    func setMixEnergy(_ e: Any?) { mixMem.setObject(js(e), forKeyedSubscript: "energy" as NSString) }

    /* lyrics */
    func lrc(_ text: String) -> [LyricLine] {
        ((fn("artLrc", [text])?.toArray()) ?? []).compactMap {
            guard let d = $0 as? [String: Any] else { return nil }
            return LyricLine(t: num(d["t"]), text: str(d["text"]), b: Int(num(d["b"])))
        }
    }
    func lyrKey(_ artist: String, _ title: String) -> String { fn("artLyrKey", [artist, title])?.toString() ?? "" }
    func lyricSpot(_ block: Int, _ seed: String) -> (x: Double, y: Double, align: String) {
        let d = dict(fn("artLyricSpot", [block, seed]))
        return (num(d["x"], 0.5), num(d["y"], 0.5), str(d["align"]))
    }
    /* lyrics on a light background: brightness behind the line (RGBA bytes) and the look of the line */
    func lyricLum(_ px: [UInt8]) -> Double? {
        guard let v = fn("artLyricLum", [px.map { Int($0) }, 1]), v.isNumber else { return nil }
        return v.toDouble()
    }
    func lyricLook(_ lum: Double?, _ dark: Bool, _ hi: [Double], _ ground: [Double], _ bass: Double)
        -> (dark: Bool, color: [Double], sh: [Double], sh2: [Double], glow: [Double])? {
        let lv: Any = lum.map { NSNumber(value: $0) } ?? NSNull()
        let d = dict(fn("artLyricLook", [lv, dark, hi, ground, bass]))
        func c(_ k: String) -> [Double]? { let v = ((d[k] as? [Any]) ?? []).map { num($0) }; return v.count == 4 ? v : nil }
        guard let co = c("color"), let sh = c("sh"), let sh2 = c("sh2"), let gl = c("glow") else { return nil }
        return ((d["dark"] as? Bool) ?? false, co, sh, sh2, gl)
    }
    func rgb2hsl(_ c: [Double]) -> [Double] { ((fn("artRgb2hsl", [c[0], c[1], c[2]])?.toArray()) ?? []).map { num($0) } }
    func hsl2rgb(_ h: Double, _ s: Double, _ l: Double) -> [Double] { ((fn("artHsl2rgb", [h, s, l])?.toArray()) ?? []).map { num($0) } }

    /* Living Album Art */
    func albumStyles(_ info: [String: Any]?, _ seed: String, _ cycle: Int) -> [Int] {
        ((fn("artAlbumStyles", [js(info), seed, cycle])?.toArray()) ?? []).map { Int(num($0)) }
    }
    func albumPhase(_ sec: Double, _ n: Int) -> (i: Int, j: Int, mix: Double, amt: Double) {
        let d = dict(fn("artAlbumPhase", [sec, n]))
        return (Int(num(d["i"])), Int(num(d["j"])), num(d["mix"]), num(d["amt"]))
    }
    func albumCycle(_ n: Int) -> Double { fn("artAlbumCycle", [n])?.toDouble() ?? 200 }
    /* Pieces: [way, apart, coming apart, seed] for uSt (artcore.js keeps the round) */
    func roadFlow(_ info: [String: Any]?, _ flow: Double, _ speed: Double) -> Double { fn("artRoadFlow", [js(info), flow, speed])?.toDouble() ?? flow }
    func piecesStep(_ now: Double, _ lvl: Double, _ covMix: Double, _ live: Bool, _ info: [String: Any]?, _ key: String) -> SIMD4<Float> {
        let v = (fn("artPiecesStep", [now, lvl, covMix, live, js(info), key])?.toArray() ?? []).map { Float(num($0)) }
        return v.count == 4 ? SIMD4(v[0], v[1], v[2], v[3]) : SIMD4(0, 0, 1, 0)
    }
}
