import Foundation
import Metal
import MetalKit
import Vision
import UIKit

/* The uniform block of all worlds (ArtU in the generated Metal source, std140, 320 bytes). The order is fixed in
   tvos/tools/artkit.js, which checks the offsets against the compiler; floats that follow a vec3 share its 16 bytes. */
struct Uniforms {
    var uA = SIMD4<Float>(repeating: 0)          /* bass, mids, highs, level */
    var uK = SIMD4<Float>(repeating: 0)          /* warp, contrast, saturation, density */
    var uG = SIMD4<Float>(repeating: 0)          /* form: edge, regular, fine, soft */
    var uSt = SIMD4<Float>(repeating: 0)         /* Album Art: style A, style B, mix, amount */
    var d0 = SIMD4<Float>(0, 0, -1, 0), d1 = SIMD4<Float>(0, 0, -1, 0), d2 = SIMD4<Float>(0, 0, -1, 0)
    var d3 = SIMD4<Float>(0, 0, -1, 0), d4 = SIMD4<Float>(0, 0, -1, 0), d5 = SIMD4<Float>(0, 0, -1, 0)   /* ink drops */
    var au0 = SIMD4<Float>(repeating: 0), au1 = SIMD4<Float>(repeating: 0), au2 = SIMD4<Float>(repeating: 0)   /* aurora */
    var c0t = SIMD4<Float>(repeating: 0)         /* uC0, uT */
    var c1f = SIMD4<Float>(repeating: 0)         /* uC1, uFade */
    var c2c = SIMD4<Float>(repeating: 0)         /* uC2, uCov */
    var c3m = SIMD4<Float>(repeating: 0)         /* uC3, uCovMix */
    var resSeed = SIMD4<Float>(repeating: 0)     /* uRes, uSeed */
    var misc = SIMD4<Float>(repeating: 0)        /* uLay, uPulse, uWind, uProg */
    var q = SIMD4<Float>(repeating: 0)           /* uQ (quality), uTx, uTz, uFlip (worlds in several passes) */
}

/* Metal: one pipeline per program of ArtKit.json, compiled on the device when the app starts (one after the other,
   the one shown first). A full-screen triangle, the world's fragment shader does the rest. The picture is drawn at
   most at the chosen width (4K by default) and smaller while the frames come late, like the web version. */
final class Renderer: NSObject, MTKViewDelegate {
    let device: MTLDevice
    private let queue: MTLCommandQueue
    private let kit: ArtKit
    weak var engine: Engine?
    private var vertexFn: MTLFunction?
    private var pixelFormat: MTLPixelFormat
    private var pipelines: [String: MTLRenderPipelineState] = [:]
    private(set) var failed: [String: String] = [:]
    private var queued: [String] = []
    private var compiling = false
    private var cover: [MTLTexture]
    /* per cover slot: centre of the cut-out subject (x, y from the top left, 0...1), its share of the picture, 1 if found */
    private(set) var subject = [SIMD4<Float>](repeating: SIMD4(0.5, 0.5, 0, 0), count: 2)
    private var hist: [MTLTexture] = []
    private var histAt = 0
    private let sampler: MTLSamplerState
    private let nearest: MTLSamplerState
    private let ringSampler: MTLSamplerState
    private let loader: MTKTextureLoader

    /* settings (Settings.swift) */
    var targetFps = 60 { didSet { resetAdapt() } }
    var maxWidth: CGFloat = 3840 { didSet { resetAdapt() } }
    /* off: always the chosen resolution (only the emergency brake stays), to see what the Apple TV really manages */
    var adaptive = true { didSet { if adaptive != oldValue { resetAdapt() } } }

    /* resolution: at most maxWidth, times the scale the frame rate allows */
    /* a world the Apple TV cannot draw at 60 fps in a good size runs at 30 fps in full size instead (until the next world) */
    private var halfRate = false
    private var shrunkFrom: CGFloat = 0, shrunkFps = 0.0, holdUntil = 0.0
    private var scale: CGFloat = 1, goodWins = 0, resizedAt = 0.0, failedScale: CGFloat = 9, failedAt = 0.0
    private var winAt = 0.0, winFrames = 0, gpuSum = 0.0, gpuN = 0
    private var fpsShown = 0.0, gpuShown = 0.0
    /* worlds that cost far more than the others (none at the moment): they start small and grow as far as the frame rate allows */
    private var lastKey = ""
    private var heavy: Set<String> { [] }               /* none at the moment: the 3D worlds draw their layers once (drawRing) */
    private weak var view: MTKView?
    private var lastBounds = CGSize.zero

    private static let vertexSource = """
    #include <metal_stdlib>
    using namespace metal;
    struct ArtVOut { float4 position [[position]]; };
    vertex ArtVOut artVertex(uint vid [[vertex_id]]) {
        float2 p[3] = { float2(-1.0, -1.0), float2(3.0, -1.0), float2(-1.0, 3.0) };
        ArtVOut o;
        o.position = float4(p[vid], 0.0, 1.0);
        return o;
    }
    """

    init?(view: MTKView, kit: ArtKit) {
        guard let d = MTLCreateSystemDefaultDevice(), let q = d.makeCommandQueue() else { return nil }
        device = d
        queue = q
        self.kit = kit
        pixelFormat = .bgra8Unorm
        loader = MTKTextureLoader(device: d)
        let sd = MTLSamplerDescriptor()
        sd.minFilter = .linear; sd.magFilter = .linear
        sd.sAddressMode = .clampToEdge; sd.tAddressMode = .clampToEdge
        guard let s = d.makeSamplerState(descriptor: sd) else { return nil }
        sampler = s
        sd.minFilter = .nearest; sd.magFilter = .nearest
        guard let sn = d.makeSamplerState(descriptor: sd) else { return nil }
        nearest = sn
        sd.minFilter = .linear; sd.magFilter = .linear; sd.sAddressMode = .repeat     /* the ring repeats sideways */
        guard let sr = d.makeSamplerState(descriptor: sd) else { return nil }
        ringSampler = sr
        func tex(_ w: Int, _ h: Int, _ f: MTLPixelFormat, _ bytes: [UInt8]) -> MTLTexture? {
            let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: f, width: w, height: h, mipmapped: false)
            td.usage = .shaderRead
            guard let t = d.makeTexture(descriptor: td) else { return nil }
            t.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: bytes, bytesPerRow: bytes.count / h)
            return t
        }
        guard let c0 = tex(1, 1, .rgba8Unorm, [0, 0, 0, 255]), let c1 = tex(1, 1, .rgba8Unorm, [0, 0, 0, 255]) else { return nil }
        cover = [c0, c1]
        super.init()
        for _ in 0..<3 { if let h = tex(32, 48, .r8Unorm, [UInt8](repeating: 0, count: 32 * 48)) { hist.append(h) } }
        view.device = d
        view.colorPixelFormat = pixelFormat
        view.framebufferOnly = true
        view.autoResizeDrawable = false
        view.enableSetNeedsDisplay = false
        view.isPaused = false
        view.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
        view.preferredFramesPerSecond = targetFps
        view.delegate = self
        self.view = view
        do { vertexFn = try d.makeLibrary(source: Renderer.vertexSource, options: nil).makeFunction(name: "artVertex") }
        catch { NSLog("art: vertex shader: %@", String(describing: error)); return nil }
    }

    /* fast math: the GPU may round transcendental functions and reorder sums (much faster on the Apple TV);
       off: exactly the arithmetic of WebGL. A change compiles every program again. */
    var fastMath = true {
        didSet {
            guard fastMath != oldValue else { return }
            generation += 1; pipelines.removeAll(); failed.removeAll(); compiling = false
            prepareAll(first: lastKey.isEmpty ? "fluid" : lastKey)
        }
    }
    private var generation = 0

    /* ---------- programs ---------- */
    func isReady(_ key: String) -> Bool {
        if pipelines[key] != nil { return (kit.programs[key]?.passes ?? []).allSatisfy { pipelines[$0] != nil || failed[$0] != nil } }
        return failed[key] != nil && pipelines["fluid"] != nil
    }
    func pipeline(_ key: String) -> MTLRenderPipelineState? { pipelines[key] ?? (failed[key] != nil ? pipelines["fluid"] : nil) }

    /* compile this program next (before the ones still waiting) */
    func prepare(_ key: String) {
        guard let p = kit.programs[key] else { return }
        let keys = ([key] + (p.passes ?? [])).filter { pipelines[$0] == nil && failed[$0] == nil }
        guard !keys.isEmpty else { return }
        queued.removeAll { keys.contains($0) }
        queued.insert(contentsOf: keys, at: 0)
        next()
    }
    func prepareAll(first: String) {
        let keys = kit.programs.keys.sorted()
        queued = [first, "fluid"] + keys.filter { $0 != first && $0 != "fluid" }
        next()
    }
    private func next() {
        guard !compiling else { return }
        while let k = queued.first, pipelines[k] != nil || failed[k] != nil || kit.programs[k] == nil { queued.removeFirst() }
        guard let key = queued.first, let p = kit.programs[key], let vf = vertexFn else { return }
        queued.removeFirst()
        compiling = true
        let opts = MTLCompileOptions()
        if #available(tvOS 18.0, iOS 18.0, *) { opts.mathMode = fastMath ? .fast : .safe } else { opts.fastMathEnabled = fastMath }
        let format: MTLPixelFormat = p.target == "ring8" ? .rgba8Unorm : pixelFormat
        let gen = generation
        device.makeLibrary(source: p.msl, options: opts) { [weak self] lib, err in
            guard let self = self else { return }
            guard let fn = lib?.makeFunction(name: "artFragment") else {
                DispatchQueue.main.async { if gen == self.generation { self.fail(key, err.map { String(describing: $0) } ?? "no function") } }
                return
            }
            let pd = MTLRenderPipelineDescriptor()
            pd.label = key
            pd.vertexFunction = vf
            pd.fragmentFunction = fn
            pd.colorAttachments[0].pixelFormat = format
            self.device.makeRenderPipelineState(descriptor: pd) { state, err2 in
                DispatchQueue.main.async {
                    guard gen == self.generation else { return }      /* compiled with the old setting */
                    if let s = state { self.pipelines[key] = s; self.compiling = false; self.next() }
                    else { self.fail(key, err2.map { String(describing: $0) } ?? "pipeline") }
                }
            }
        }
    }
    private func fail(_ key: String, _ why: String) {
        NSLog("art: program %@ failed: %@", key, why)
        failed[key] = why
        compiling = false
        next()
    }

    /* ---------- textures ---------- */
    /* a cover into one of the two slots (at most 1024 x 1024, square like the web version's canvas). The alpha channel
       carries the cut-out subject for Kamerafahrt 3D: 1 background, 0 subject (Vision finds it on the Apple TV, tvOS 17).
       Without a subject the whole cover stays background (alpha 1), the other worlds read only rgb. */
    func loadCover(_ cg: CGImage, slot: Int, done: @escaping (Bool) -> Void) {
        let dev = device
        DispatchQueue.global(qos: .userInitiated).async {
            let n = min(1024, max(cg.width, cg.height, 64))
            var tex: MTLTexture?
            var sub = SIMD4<Float>(0.5, 0.5, 0, 0)
            if let ctx = CGContext(data: nil, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4,
                                   space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
               let data = ctx.data {
                ctx.interpolationQuality = .high
                ctx.draw(cg, in: CGRect(x: 0, y: 0, width: n, height: n))
                let px = data.bindMemory(to: UInt8.self, capacity: n * n * 4)
                for k in 0..<(n * n) { px[k * 4 + 3] = 255 }
                if let m = Renderer.subjectMask(cg, n) {
                    var sx = 0.0, sy = 0.0, sw = 0.0
                    for k in 0..<(n * n) {
                        px[k * 4 + 3] = 255 - m[k]
                        let w = Double(m[k]); sx += w * Double(k % n); sy += w * Double(k / n); sw += w
                    }
                    if sw > 0 { sub = SIMD4(Float(sx / sw / Double(n)), Float(sy / sw / Double(n)), Float(sw / 255 / Double(n * n)), 1) }
                }
                let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: n, height: n, mipmapped: false)
                d.usage = .shaderRead
                d.storageMode = .shared
                if let t = dev.makeTexture(descriptor: d) {
                    t.replace(region: MTLRegionMake2D(0, 0, n, n), mipmapLevel: 0, withBytes: data, bytesPerRow: n * 4)
                    tex = t
                }
            }
            DispatchQueue.main.async {
                guard let t = tex, slot >= 0, slot < 2 else { done(false); return }
                self.cover[slot] = t
                self.subject[slot] = sub
                done(true)
            }
        }
    }

    /* the subject of a cover (a person, an animal, an object in front) as n x n values 0...255, rows from the top like
       the picture; nil when Vision finds nothing or covers more than 85 % (then there is no background to set it off) */
    static func subjectMask(_ cg: CGImage, _ n: Int) -> [UInt8]? {
        let req = VNGenerateForegroundInstanceMaskRequest()
        let h = VNImageRequestHandler(cgImage: cg, options: [:])
        guard (try? h.perform([req])) != nil, let obs = req.results?.first, !obs.allInstances.isEmpty,
              let buf = try? obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: h) else { return nil }
        CVPixelBufferLockBaseAddress(buf, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(buf, .readOnly) }
        let w = CVPixelBufferGetWidth(buf), hh = CVPixelBufferGetHeight(buf), row = CVPixelBufferGetBytesPerRow(buf)
        guard CVPixelBufferGetPixelFormatType(buf) == kCVPixelFormatType_OneComponent32Float,
              let base = CVPixelBufferGetBaseAddress(buf), w > 0, hh > 0 else { return nil }
        var out = [UInt8](repeating: 0, count: n * n)
        var sum = 0
        for y in 0..<n {
            let p = base.advanced(by: min(hh - 1, y * hh / n) * row).assumingMemoryBound(to: Float.self)
            for x in 0..<n {
                let v = UInt8(max(0, min(255, p[min(w - 1, x * w / n)] * 255)))
                out[y * n + x] = v; sum += Int(v)
            }
        }
        let share = Double(sum) / Double(n * n * 255)
        return share > 0.01 && share < 0.85 ? out : nil
    }

    /* ---------- frame ---------- */
    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    private func resetAdapt() {
        scale = 1; goodWins = 0; shrunkFrom = 0; holdUntil = 0; failedScale = 9; resizedAt = Engine.ms(); halfRate = false
        view?.preferredFramesPerSecond = targetFps
        if let v = view { applySize(v) }
    }

    private func fullWidth(_ view: MTKView) -> CGFloat {
        let scr = (view.window?.screen ?? UIScreen.main).nativeBounds.size
        return min(maxWidth, max(view.bounds.size.width * view.contentScaleFactor, scr.width))
    }
    private func minScale(_ view: MTKView) -> CGFloat { min(1, 480 / max(1, fullWidth(view))) }

    private func programChanged(_ key: String, _ view: MTKView) {
        let full = fullWidth(view)
        if heavy.contains(key) {
            scale = min(scale, max(minScale(view), 1280 / max(1, full)))
            goodWins = 0; resizedAt = Engine.ms(); applySize(view)
        } else if heavy.contains(lastKey) || halfRate { resetAdapt() }
        if kit.programs[key]?.ring == nil { ringTex = nil }
        ringKey = ""                                       /* a ring world starts anew each time it is chosen */
    }

    private func applySize(_ view: MTKView) {
        /* the pixels of the screen itself (the view's own size can be small while SwiftUI lays it out) */
        let scr = (view.window?.screen ?? UIScreen.main).nativeBounds.size
        let b = view.bounds.size.width > 0 && view.bounds.size.height > 0 ? view.bounds.size : scr
        guard b.width > 0, b.height > 0 else { return }
        let full = min(maxWidth, max(b.width * view.contentScaleFactor, scr.width))
        let w = max(320, (full * scale).rounded()), h = max(180, (w * b.height / b.width).rounded())
        if view.drawableSize.width != w || view.drawableSize.height != h { view.drawableSize = CGSize(width: w, height: h) }
    }

    func draw(in view: MTKView) {
        guard let engine = engine else { return }
        if view.drawableSize.width < 2 || view.bounds.size != lastBounds { lastBounds = view.bounds.size; applySize(view) }
        let now = Engine.ms()
        let size = view.drawableSize
        guard let frame = engine.step(now: now, size: size),
              let rpd = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
              let cb = queue.makeCommandBuffer() else { return }
        if frame.key != lastKey {
            programChanged(frame.key, view); lastKey = frame.key     /* the new size counts from the next frame */
        }
        rpd.colorAttachments[0].loadAction = .clear
        rpd.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
        if let h = frame.hist, !hist.isEmpty {
            histAt = (histAt + 1) % hist.count             /* a texture the GPU may still read is not written */
            h.withUnsafeBytes { p in
                if let base = p.baseAddress { hist[histAt].replace(region: MTLRegionMake2D(0, 0, 32, 48), mipmapLevel: 0, withBytes: base, bytesPerRow: 32) }
            }
        }
        var u = frame.u
        u.q.w = 1                                           /* uFlip: Metal textures count rows from the top */
        /* a world in several passes; if one of them did not compile, Fluid instead */
        var multi = kit.programs[frame.key]?.passes, broken = false
        let ring = kit.programs[frame.key]?.ring
        if let m = multi, ring == nil || ([frame.key] + m).contains(where: { failed[$0] != nil }) { multi = nil; broken = true }
        let ready = multi.map { drawRing(cb, frame.key, $0, ring!, &u) } ?? true
        let ps = ready ? (broken ? pipelines["fluid"] : multi == nil ? pipeline(frame.key) : pipelines[frame.key]) : nil
        func world(_ enc: MTLRenderCommandEncoder, _ u: Uniforms) {
            guard let ps = ps else { return }
            var u = u
            enc.setRenderPipelineState(ps)
            enc.setFragmentBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 0)
            enc.setFragmentTexture(cover[frame.covFrom], index: 1)
            enc.setFragmentTexture(cover[1 - frame.covFrom], index: 2)
            if !hist.isEmpty { enc.setFragmentTexture(hist[histAt], index: 3) }
            enc.setFragmentSamplerState(sampler, index: 1)
            enc.setFragmentSamplerState(sampler, index: 2)
            enc.setFragmentSamplerState(sampler, index: 3)
            if multi != nil { enc.setFragmentTexture(ringTex, index: 4); enc.setFragmentSamplerState(ringSampler, index: 4) }
            enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        }
        if let enc = cb.makeRenderCommandEncoder(descriptor: rpd) {
            world(enc, u)
            enc.endEncoding()
        }
        if ps != nil, let p = engine.lyricProbe(now) { probe(cb, size, u, p.rect, p.seq, world) }
        cb.addCompletedHandler { [weak self] b in
            let ms = (b.gpuEndTime - b.gpuStartTime) * 1000
            DispatchQueue.main.async { if ms > 0 && ms < 1000 { self?.gpuSum += ms; self?.gpuN += 1 } }
        }
        cb.present(drawable)
        cb.commit()
        measure(now, view, engine)
    }

    /* ---------- lyrics: how bright the picture is behind the line ----------
       The drawable cannot be read (framebufferOnly, the fastest way to the screen), so for a measurement the world is
       drawn once more into a small picture of 192 pixels width (a few thousand pixels, nothing next to 4K), and the
       piece under the line goes to Engine.lyricMeasured when the GPU is done. At most twice a second, only with lyrics. */
    private var probeTex: MTLTexture?
    private func probe(_ cb: MTLCommandBuffer, _ size: CGSize, _ u: Uniforms, _ rect: SIMD4<Double>, _ seq: Int,
                       _ world: (MTLRenderCommandEncoder, Uniforms) -> Void) {
        let w = 192, h = max(2, Int((192 * size.height / max(1, size.width)).rounded()))
        if probeTex == nil || probeTex!.height != h {
            let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: pixelFormat, width: w, height: h, mipmapped: false)
            td.usage = .renderTarget; td.storageMode = .shared
            probeTex = device.makeTexture(descriptor: td)
        }
        guard let tex = probeTex else { return }
        let rp = MTLRenderPassDescriptor()
        rp.colorAttachments[0].texture = tex
        rp.colorAttachments[0].loadAction = .clear
        rp.colorAttachments[0].storeAction = .store
        rp.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
        guard let enc = cb.makeRenderCommandEncoder(descriptor: rp) else { return }
        var uu = u
        uu.resSeed.x = Float(w); uu.resSeed.y = Float(h)
        world(enc, uu)
        enc.endEncoding()
        let x0 = min(w - 1, Int(rect.x * Double(w))), x1 = max(x0 + 1, min(w, Int((rect.z * Double(w)).rounded(.up))))
        let y0 = min(h - 1, Int(rect.y * Double(h))), y1 = max(y0 + 1, min(h, Int((rect.w * Double(h)).rounded(.up))))
        cb.addCompletedHandler { [weak self] _ in
            let rw = x1 - x0, rh = y1 - y0
            var bgra = [UInt8](repeating: 0, count: rw * rh * 4)
            bgra.withUnsafeMutableBytes { p in
                if let base = p.baseAddress { tex.getBytes(base, bytesPerRow: rw * 4, from: MTLRegionMake2D(x0, y0, rw, rh), mipmapLevel: 0) }
            }
            var rgba = bgra
            for i in stride(from: 0, to: rgba.count, by: 4) { rgba[i] = bgra[i + 2]; rgba[i + 2] = bgra[i] }
            DispatchQueue.main.async { self?.engine?.lyricMeasured(rgba, seq: seq) }
        }
    }

    /* ---------- ring worlds (Gebirge 3D, tvos/worlds/gebirge.glsl) ----------
       Three layers (far, middle, near), each H rows high and W columns wide, stacked in one texture. Each column is the
       view straight ahead from its own place on the shore, so a layer can glide sideways: the picture shows the
       columns around the camera (uT * speed), the nearer the layer the faster they pass. New columns are drawn as they
       come into view. The light of the layers is the sun's when they were drawn; a new track draws them anew (the
       picture dims then anyway). Until all three layers are full the picture stays black (about a second). */
    private var ringTex: MTLTexture?
    private var ringKey = "", ringH = 0, ringW = 0
    private var ringHi = [Int](repeating: 0, count: 3), ringLo = [Int](repeating: 0, count: 3)
    private var ringFixedSeed = SIMD2<Float>.zero
    private var ringBusyUntil = 0.0
    private var ringProg: Float = 0, lastProg: Float = -1

    private func drawRing(_ cb: MTLCommandBuffer, _ key: String, _ passes: [String], _ ring: ArtKit.Ring, _ u: inout Uniforms) -> Bool {
        guard passes.count == 1, ring.depth.count == 3, let pLayer = pipelines[passes[0]], pipelines[key] != nil else { return false }
        /* rows per layer: 1440 for pictures above 1080p, 1080 below (independent of the adaptive size: no new drawing when it changes) */
        let h = maxWidth > 1920 ? 1440 : 1080
        let scr = (view?.window?.screen ?? UIScreen.main).nativeBounds.size
        let asp = scr.height > 0 ? Double(max(scr.width, scr.height) / min(scr.width, scr.height)) : 16.0 / 9.0
        /* drawn: the visible columns and a margin on both sides, for the reflections in the water, which look a little
           to the side (waves); without it they read columns never drawn (pink garbage at the right edge) */
        let margin = 96
        let vis = Int((asp * Double(h)).rounded(.up)), w = vis + 2 * margin + 64
        /* the layers keep the light of the sun as it was when they were drawn (drawing columns again while the sun
           moves showed edges running through the picture); a jump of the track position (new track) draws them anew */
        let prog = u.misc.w
        let jumped = lastProg >= 0 && abs(prog - lastProg) > 0.02
        lastProg = prog
        if ringKey != key || ringH != h || ringW != w || ringTex == nil {
            let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: w, height: 3 * h, mipmapped: false)
            td.usage = [.renderTarget, .shaderRead]; td.storageMode = .private
            ringTex = device.makeTexture(descriptor: td)
            if ringKey != key { ringFixedSeed = SIMD2(u.resSeed.z, u.resSeed.w) }   /* the landscape stays the same for as long as the world is shown */
            ringKey = key; ringH = h; ringW = w
            ringHi = [Int.min, Int.min, Int.min]
            ringProg = prog
        } else if jumped {
            ringHi = [Int.min, Int.min, Int.min]; ringProg = prog
        }
        guard let tex = ringTex else { return false }
        u.resSeed.z = ringFixedSeed.x; u.resSeed.w = ringFixedSeed.y
        let camera = Double(u.c0t.w) * ring.speed
        var lu = u
        lu.misc.w = ringProg
        lu.resSeed.x = Float(w); lu.resSeed.y = Float(3 * h)
        var jobs: [(layer: Int, start: Int, count: Int)] = []
        var ready = true
        for k in 0..<3 {
            let centre = camera * ring.foc * Double(h) / ring.depth[k]
            let a = Int((centre - Double(vis) / 2).rounded(.down)) - margin, b = Int((centre + Double(vis) / 2).rounded(.up)) + margin
            /* start anew: first time, or the camera jumped (a new start of uT) */
            if ringHi[k] == Int.min || a < ringLo[k] || a > ringHi[k] { ringLo[k] = a; ringHi[k] = a }
            if ringHi[k] < b {
                let n = min(b - ringHi[k], 48)
                jobs.append((k, ringHi[k], n)); ringHi[k] += n
                if n > 4 { ringBusyUntil = Engine.ms() + 2500 }   /* filling: slow frames that say nothing about the size */
            }
            ringLo[k] = max(ringLo[k], ringHi[k] - w)
            if ringHi[k] < b { ready = false }
        }
        if !jobs.isEmpty {
            let rp = MTLRenderPassDescriptor()
            rp.colorAttachments[0].texture = tex
            rp.colorAttachments[0].loadAction = .load
            rp.colorAttachments[0].storeAction = .store
            if let enc = cb.makeRenderCommandEncoder(descriptor: rp) {
                enc.setRenderPipelineState(pLayer)
                enc.setViewport(MTLViewport(originX: 0, originY: 0, width: Double(w), height: Double(3 * h), znear: 0, zfar: 1))
                for job in jobs {
                    lu.q.z = Float(job.start)                   /* uTz: the global column this batch starts with */
                    enc.setFragmentBytes(&lu, length: MemoryLayout<Uniforms>.stride, index: 0)
                    let c0 = ((job.start % w) + w) % w
                    for (x, n) in c0 + job.count <= w ? [(c0, job.count)] : [(c0, w - c0), (0, job.count - (w - c0))] {
                        enc.setScissorRect(MTLScissorRect(x: x, y: job.layer * h, width: n, height: h))
                        enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
                    }
                }
                enc.endEncoding()
            }
        }
        u.q.y = Float(w); u.q.z = Float(h)                  /* uTx, uTz for the picture: columns in the ring, rows per layer */
        return ready
    }

    /* every 2 s: frame rate and GPU time; too slow -> a smaller picture, long enough fine -> a little larger again */
    private func measure(_ now: Double, _ view: MTKView, _ engine: Engine) {
        winFrames += 1
        if winAt == 0 { winAt = now; return }
        /* emergency: frames far over budget make the whole Apple TV sluggish, so shrink at once and in proportion */
        let hz0 = (view.window?.screen ?? UIScreen.main).maximumFramesPerSecond
        let budget0 = 1000 / Double(min(halfRate ? 30 : targetFps, hz0 > 0 ? hz0 : targetFps))
        if gpuN >= 3, now - resizedAt > 400, now >= ringBusyUntil {
            let avg = gpuSum / Double(gpuN)
            if avg > budget0 * 2.5 && scale > minScale(view) {
                scale = max(minScale(view), scale * CGFloat(max(0.3, (budget0 * 0.75 / avg).squareRoot())))
                goodWins = 0; resizedAt = now; applySize(view)
                winAt = now; winFrames = 0; gpuSum = 0; gpuN = 0
                return
            }
        }
        guard now - winAt >= 2000 else { return }
        fpsShown = Double(winFrames) * 1000 / (now - winAt)
        gpuShown = gpuN > 0 ? gpuSum / Double(gpuN) : 0
        /* the TV may run at 50 Hz (PAL, "match frame rate"): then 50 fps is the most there is, and that is fine */
        let hz = (view.window?.screen ?? UIScreen.main).maximumFramesPerSecond
        let target = Double(min(halfRate ? 30 : targetFps, hz > 0 ? hz : targetFps))
        if !adaptive { }
        else if now - engine.startedAt < 6000 || now - resizedAt < 2500 || engine.fade < 0.9 || now < ringBusyUntil { /* start, fades: not fair */ }
        /* the frame rate decides: the GPU time of the Apple TV says little (Aurora in 1080p: 17 ms per frame
           and still all 60 fps, the GPU clocks down and works on frames in parallel). Down when frames are missed,
           up in small steps while every frame comes in time. A size that failed is not tried again for a minute. */
        /* a step down that brought no more frames: the resolution is not what holds the frames back
           (the CPU, a cover loading, the system). Go back up and leave the size alone for half a minute. */
        else if shrunkFrom > 0 && fpsShown < shrunkFps * 1.05 {
            scale = shrunkFrom; shrunkFrom = 0; holdUntil = now + 30000; failedScale = 9
            goodWins = 0; resizedAt = now; applySize(view)
        }
        else if fpsShown < target * 0.9 && scale > minScale(view) && now >= holdUntil {
            if scale * 0.88 < 0.7 && !halfRate && target >= 50 && !heavy.contains(lastKey) {
                /* below 70 % the picture gets soft: rather every other frame in full size (slow worlds look the same) */
                halfRate = true; view.preferredFramesPerSecond = 30
                scale = 1; shrunkFrom = 0; failedScale = 9
            } else {
                failedScale = scale; failedAt = now
                shrunkFrom = scale; shrunkFps = fpsShown
                scale = max(minScale(view), scale * 0.88)
            }
            goodWins = 0; resizedAt = now; applySize(view)
        } else if fpsShown >= target * 0.95 && scale < 1 {
            shrunkFrom = 0
            goodWins += 1
            /* a size that missed frames is the ceiling for five minutes: stay just below it instead of
               climbing back and failing again every half minute (the A15 is at its limit around 1080p) */
            let cap: CGFloat = now - failedAt < 300000 ? failedScale * 0.92 : 1
            let up = min(1, cap, scale * 1.2)
            if goodWins >= 2 && up > scale * 1.01 {
                scale = up; goodWins = 0; resizedAt = now; applySize(view)
            }
        } else { goodWins = 0; shrunkFrom = 0 }
        let w = Int(view.drawableSize.width), h = Int(view.drawableSize.height)
        engine.rendererDetail = "Apple TV · \(w)×\(h) · \(Int(fpsShown.rounded())) fps"
        engine.statsLine((w: w, h: h, scale: Double(scale), fps: fpsShown, target: Int(target), gpu: gpuShown))
        winAt = now; winFrames = 0; gpuSum = 0; gpuN = 0
    }
}
