import Foundation
import Metal
import MetalKit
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
    /* worlds that cost far more than the others (Landschaft 3D): they start small and grow as far as the frame rate allows */
    private var lastKey = ""
    private var heavy: Set<String> { Set((kit.tvWorlds ?? []).filter { kit.programs[$0]?.ring == nil }) }   /* ring worlds are cheap per frame */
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
        let format: MTLPixelFormat = p.target == "tile32" ? .rgba32Float : p.target == "half16" ? .rgba16Float :
            p.target == "ring8" ? .rgba8Unorm : pixelFormat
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
    /* a cover into one of the two slots (at most 1024 x 1024, square like the web version's canvas) */
    func loadCover(_ cg: CGImage, slot: Int, done: @escaping (Bool) -> Void) {
        let ld = loader
        DispatchQueue.global(qos: .userInitiated).async {
            let n = min(1024, max(cg.width, cg.height, 64))
            var tex: MTLTexture?
            if let ctx = CGContext(data: nil, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4,
                                   space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
                ctx.interpolationQuality = .high
                ctx.draw(cg, in: CGRect(x: 0, y: 0, width: n, height: n))
                if let img = ctx.makeImage() {
                    tex = try? ld.newTexture(cgImage: img, options: [.SRGB: false, .generateMipmaps: false,
                                                                    .textureUsage: NSNumber(value: MTLTextureUsage.shaderRead.rawValue),
                                                                    .textureStorageMode: NSNumber(value: MTLStorageMode.private.rawValue)])
                }
            }
            DispatchQueue.main.async {
                guard let t = tex, slot >= 0, slot < 2 else { done(false); return }
                self.cover[slot] = t
                done(true)
            }
        }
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
        if kit.programs[key]?.passes == nil || kit.programs[key]?.ring != nil { tileTex = nil; cloudTex = nil; tileSeed = .zero }   /* 64 MB less */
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
        if let m = multi, ([frame.key] + m).contains(where: { failed[$0] != nil }) { multi = nil; broken = true }
        let ring = kit.programs[frame.key]?.ring
        let ready = multi.map { ring != nil ? drawRing(cb, frame.key, $0, ring!, &u) : drawPasses(cb, frame.key, $0, &u) } ?? true
        if let enc = cb.makeRenderCommandEncoder(descriptor: rpd) {
            if ready, let ps = broken ? pipelines["fluid"] : multi == nil ? pipeline(frame.key) : pipelines[frame.key] {
                enc.setRenderPipelineState(ps)
                enc.setFragmentBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 0)
                enc.setFragmentTexture(cover[frame.covFrom], index: 1)
                enc.setFragmentTexture(cover[1 - frame.covFrom], index: 2)
                if !hist.isEmpty { enc.setFragmentTexture(hist[histAt], index: 3) }
                enc.setFragmentSamplerState(sampler, index: 1)
                enc.setFragmentSamplerState(sampler, index: 2)
                enc.setFragmentSamplerState(sampler, index: 3)
                if ring != nil && multi != nil {
                    enc.setFragmentTexture(ringTex, index: 4); enc.setFragmentSamplerState(ringSampler, index: 4)
                } else if multi != nil {
                    enc.setFragmentTexture(tileTex, index: 4); enc.setFragmentSamplerState(nearest, index: 4)
                    enc.setFragmentTexture(cloudTex, index: 5); enc.setFragmentSamplerState(sampler, index: 5)
                }
                enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            }
            enc.endEncoding()
        }
        cb.addCompletedHandler { [weak self] b in
            let ms = (b.gpuEndTime - b.gpuStartTime) * 1000
            DispatchQueue.main.async { if ms > 0 && ms < 1000 { self?.gpuSum += ms; self?.gpuN += 1 } }
        }
        cb.present(drawable)
        cb.commit()
        measure(now, view, engine)
    }

    /* ---------- worlds in several passes (Landschaft 3D, tvos/worlds/terra.glsl) ----------
       pass 1: the coarse terrain as a tile of 2048 x 2048 texels of 4 m, a ring that moves on with the camera: each
               frame draws only the rows that come into view (at most 256), the whole tile only after a new seed or a jump
       pass 2: the clouds in half the picture's size
       Until the tile is full the picture stays black (the world fades in anyway). */
    private var tileTex: MTLTexture?, cloudTex: MTLTexture?
    private var tileHi = 0, tileStart = 0, tileSeed = SIMD2<Float>.zero
    private static let tileN = 2048

    private func drawPasses(_ cb: MTLCommandBuffer, _ key: String, _ passes: [String], _ u: inout Uniforms) -> Bool {
        guard passes.count == 2, let pTile = pipelines[passes[0]], let pCloud = pipelines[passes[1]],
              pipelines[key] != nil else { return false }
        let n = Renderer.tileN
        if tileTex == nil {
            let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba32Float, width: n, height: n, mipmapped: false)
            td.usage = [.renderTarget, .shaderRead]; td.storageMode = .private
            tileTex = device.makeTexture(descriptor: td); tileSeed = .zero
        }
        guard let tile = tileTex else { return false }
        /* the camera flies along z = uT * 16 m (terra.glsl, camera()); the tile reaches 6.8 km ahead and 1.4 km behind */
        let want = Int((Double(u.c0t.w) * 16 / 4).rounded(.down)) + 1700
        let seed = SIMD2(u.resSeed.z, u.resSeed.w)
        if seed != tileSeed || want < tileHi - 300 || want - tileHi > n {
            tileSeed = seed; tileHi = want - n; tileStart = tileHi
        }
        let todo = min(max(0, want - tileHi), 256)
        if todo > 0 {
            let rp = MTLRenderPassDescriptor()
            rp.colorAttachments[0].texture = tile
            rp.colorAttachments[0].loadAction = .load
            rp.colorAttachments[0].storeAction = .store
            if let enc = cb.makeRenderCommandEncoder(descriptor: rp) {
                var tu = u
                tu.resSeed.x = Float(n); tu.resSeed.y = Float(n); tu.q.z = Float(tileHi)
                enc.setRenderPipelineState(pTile)
                enc.setFragmentBytes(&tu, length: MemoryLayout<Uniforms>.stride, index: 0)
                enc.setViewport(MTLViewport(originX: 0, originY: 0, width: Double(n), height: Double(n), znear: 0, zfar: 1))
                let r0 = ((tileHi % n) + n) % n
                for (y, h) in r0 + todo <= n ? [(r0, todo)] : [(r0, n - r0), (0, todo - (n - r0))] {
                    enc.setScissorRect(MTLScissorRect(x: 0, y: y, width: n, height: h))
                    enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
                }
                enc.endEncoding()
            }
            tileHi += todo
        }
        guard tileHi - tileStart >= n else { return false }
        u.q.z = Float(tileHi - n)                           /* uTz: the oldest row still in the tile */
        /* clouds in half the size */
        let cw = max(1, Int(u.resSeed.x) / 2), ch = max(1, Int(u.resSeed.y) / 2)
        if cloudTex?.width != cw || cloudTex?.height != ch {
            let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: cw, height: ch, mipmapped: false)
            td.usage = [.renderTarget, .shaderRead]; td.storageMode = .private
            cloudTex = device.makeTexture(descriptor: td)
        }
        guard let clouds = cloudTex else { return false }
        let rp = MTLRenderPassDescriptor()
        rp.colorAttachments[0].texture = clouds
        rp.colorAttachments[0].loadAction = .dontCare
        rp.colorAttachments[0].storeAction = .store
        guard let enc = cb.makeRenderCommandEncoder(descriptor: rp) else { return false }
        var cu = u
        cu.resSeed.x = Float(cw); cu.resSeed.y = Float(ch)
        enc.setRenderPipelineState(pCloud)
        enc.setFragmentBytes(&cu, length: MemoryLayout<Uniforms>.stride, index: 0)
        enc.setFragmentTexture(tile, index: 4); enc.setFragmentSamplerState(nearest, index: 4)
        enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        enc.endEncoding()
        return true
    }

    /* ---------- ring worlds (Gebirge 3D, tvos/worlds/gebirge.glsl) ----------
       Three layers (far, middle, near), each H rows high and W columns wide, stacked in one texture. Each column is the
       view straight ahead from its own place on the shore, so a layer can glide sideways: the picture shows the
       columns around the camera (uT * speed), the nearer the layer the faster they pass. New columns are drawn as they
       come into view; besides, a few columns per frame are drawn again in turn, so the light follows the sun (a sweep
       through a layer takes some 15 s). Until all three layers are full the picture stays black (about two seconds). */
    private var ringTex: MTLTexture?
    private var ringKey = "", ringH = 0, ringW = 0
    private var ringHi = [Int](repeating: 0, count: 3), ringLo = [Int](repeating: 0, count: 3), ringRef = [Int](repeating: 0, count: 3)
    private var ringFixedSeed = SIMD2<Float>.zero
    private var ringBusyUntil = 0.0

    private func drawRing(_ cb: MTLCommandBuffer, _ key: String, _ passes: [String], _ ring: ArtKit.Ring, _ u: inout Uniforms) -> Bool {
        guard passes.count == 1, ring.depth.count == 3, let pLayer = pipelines[passes[0]], pipelines[key] != nil else { return false }
        /* rows per layer: 1440 for pictures above 1080p, 1080 below (independent of the adaptive size: no new drawing when it changes) */
        let h = maxWidth > 1920 ? 1440 : 1080
        let scr = (view?.window?.screen ?? UIScreen.main).nativeBounds.size
        let asp = scr.height > 0 ? Double(max(scr.width, scr.height) / min(scr.width, scr.height)) : 16.0 / 9.0
        let vis = Int((asp * Double(h)).rounded(.up)), w = vis + 64
        if ringKey != key || ringH != h || ringW != w || ringTex == nil {
            let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: w, height: 3 * h, mipmapped: false)
            td.usage = [.renderTarget, .shaderRead]; td.storageMode = .private
            ringTex = device.makeTexture(descriptor: td)
            ringKey = key; ringH = h; ringW = w
            ringHi = [Int.min, Int.min, Int.min]
            ringFixedSeed = SIMD2(u.resSeed.z, u.resSeed.w)    /* the landscape stays the same for as long as the world is shown */
        }
        guard let tex = ringTex else { return false }
        u.resSeed.z = ringFixedSeed.x; u.resSeed.w = ringFixedSeed.y
        let camera = Double(u.c0t.w) * ring.speed
        var lu = u
        lu.resSeed.x = Float(w); lu.resSeed.y = Float(3 * h)
        var jobs: [(layer: Int, start: Int, count: Int)] = []
        var ready = true
        for k in 0..<3 {
            let centre = camera * ring.foc * Double(h) / ring.depth[k]
            let a = Int((centre - Double(vis) / 2).rounded(.down)) - 2, b = Int((centre + Double(vis) / 2).rounded(.up)) + 2
            /* start anew: first time, or the camera jumped (a new start of uT) */
            if ringHi[k] == Int.min || a < ringLo[k] || a > ringHi[k] { ringLo[k] = a; ringHi[k] = a; ringRef[k] = a }
            if ringHi[k] < b {
                let n = min(b - ringHi[k], 48)
                jobs.append((k, ringHi[k], n)); ringHi[k] += n
                if n > 4 { ringBusyUntil = Engine.ms() + 2500 }   /* filling: slow frames that say nothing about the size */
            }
            ringLo[k] = max(ringLo[k], ringHi[k] - w)
            if ringHi[k] < b { ready = false; continue }
            /* the light follows the sun: two columns per frame drawn again, in turn */
            if ringRef[k] < ringLo[k] || ringRef[k] >= ringHi[k] { ringRef[k] = ringLo[k] }
            let n = min(2, ringHi[k] - ringRef[k])
            if n > 0 { jobs.append((k, ringRef[k], n)); ringRef[k] += n }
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
