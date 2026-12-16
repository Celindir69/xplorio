import Foundation

/* The tag service of Xplorio on the Mac mini (default port 8766). Requests and their answers run on the main thread,
   like everything else in the app (no locks needed). POST carries "X-Xplorio" and JSON: the tag service only takes
   writes with that marker (tags/guard.js), a request without an Origin header is fine there. */
struct Server: Equatable {
    var host: String
    var port: Int

    var base: String {
        let h = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host   /* IPv6 */
        return "http://\(h):\(port)"
    }
    func url(_ path: String) -> URL? { URL(string: base + path) }
}

enum Net {
    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 12
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.httpMaximumConnectionsPerHost = 6
        return URLSession(configuration: c, delegate: nil, delegateQueue: .main)
    }()

    /* GET, JSON -> callback on the main thread (nil: no answer, not 200 or no JSON) */
    static func json(_ url: URL?, _ done: @escaping (Any?) -> Void) {
        guard let url = url else { done(nil); return }
        session.dataTask(with: url) { data, resp, _ in
            guard let data = data, (resp as? HTTPURLResponse)?.statusCode == 200 else { done(nil); return }
            done(try? JSONSerialization.jsonObject(with: data))
        }.resume()
    }

    static func post(_ url: URL?, _ body: [String: Any], _ done: ((Any?) -> Void)? = nil) {
        guard let url = url, let data = try? JSONSerialization.data(withJSONObject: body) else { done?(nil); return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.httpBody = data
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("1", forHTTPHeaderField: "X-Xplorio")
        session.dataTask(with: req) { data, _, _ in
            done?(data.flatMap { try? JSONSerialization.jsonObject(with: $0) })
        }.resume()
    }

    /* raw bytes (covers): callback on the main thread */
    static func data(_ url: URL?, _ done: @escaping (Data?) -> Void) {
        guard let url = url else { done(nil); return }
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        session.dataTask(with: req) { data, resp, _ in
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            done(code == 200 ? data : nil)
        }.resume()
    }

    /* a query value, encoded like encodeURIComponent */
    static func q(_ s: String) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-_.!~*'()")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
    }
}

/* Server-Sent Events (GET /vu?spec=1, /mpd/events, /art/events): one line "data: …" per message. Each data line is
   handed on at once with the last "event:" name (the tag service sends one data line per event). Reconnects by itself
   with growing pauses (1 s up to 15 s) until stop(). */
final class EventStream: NSObject, URLSessionDataDelegate {
    private let url: URL
    private let onEvent: (String, String) -> Void
    private let onOpen: (Bool) -> Void
    private var session: URLSession?
    private var buffer = Data()
    private var event = "message"
    private var stopped = false
    private var delay: Double = 1
    private(set) var open = false

    init(url: URL, onOpen: @escaping (Bool) -> Void = { _ in }, onEvent: @escaping (String, String) -> Void) {
        self.url = url
        self.onEvent = onEvent
        self.onOpen = onOpen
        super.init()
    }

    func start() {
        stopped = false
        connect()
    }

    func stop() {
        stopped = true
        session?.invalidateAndCancel()
        session = nil
        if open { open = false; onOpen(false) }
    }

    private func connect() {
        guard !stopped else { return }
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 45                  /* the tag service sends a keepalive every 15 s */
        c.timeoutIntervalForResource = 7 * 24 * 3600
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        let s = URLSession(configuration: c, delegate: self, delegateQueue: .main)
        session = s
        buffer = Data()
        event = "message"
        var req = URLRequest(url: url)
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        s.dataTask(with: req).resume()
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { completionHandler(.cancel); return }
        delay = 1
        if !open { open = true; onOpen(true) }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard session === self.session else { return }
        buffer.append(data)
        while let nl = buffer.firstIndex(of: 0x0A) {
            var lineData = buffer.subdata(in: buffer.startIndex..<nl)
            buffer.removeSubrange(buffer.startIndex...nl)
            if lineData.last == 0x0D { lineData.removeLast() }
            let line = String(decoding: lineData, as: UTF8.self)
            if line.isEmpty { event = "message"; continue }
            if line.hasPrefix("event:") {
                event = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
            } else if line.hasPrefix("data:") {
                var d = line.dropFirst(5)
                if d.first == " " { d = d.dropFirst() }
                onEvent(event, String(d))
            }
            if stopped { return }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard session === self.session else { return }
        session.finishTasksAndInvalidate()
        self.session = nil
        if open { open = false; onOpen(false) }
        guard !stopped else { return }
        let wait = delay
        delay = min(15, delay * 2)
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in
            guard let self = self, !self.stopped, self.session == nil else { return }
            self.connect()
        }
    }
}
