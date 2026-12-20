import Foundation
import Synchronization
import Testing

@testable import RelayRemote

private let home = "192.168.1.2"
private let tailnet = "100.80.1.2"

/// A computer on the far end of a network tests can cut: hosts not `reachable` swallow what's sent, as a dead route does.
private final class StandInComputer: SocketFactory, Sendable {
    private struct Net {
        var reachable: Set<String> = []
        var dials: [String] = []
        var lines: [Line] = []
    }

    private let key = KeyPair.generate()
    private let bridge: Int
    private let net = Mutex(Net())

    init(bridge: Int = Bridge.version, reachable: Set<String> = []) {
        self.bridge = bridge
        net.withLock { $0.reachable = reachable }
    }

    var dials: [String] { net.withLock { $0.dials } }

    var credentials: RemoteCredentials {
        RemoteCredentials(
            hosts: [home, tailnet], port: 7000, key: Base64URL.encode(key.publicKey), name: "Mac", deviceId: "d", token: "t")
    }

    /// The phone is on another network: these hosts answer there, and every open connection is gone, untold.
    func move(to reachable: Set<String>) {
        let lines = net.withLock { net in
            net.reachable = reachable
            return net.lines
        }
        for line in lines { line.cut.withLock { $0 = true } }
    }

    func open(url: URL, queue: DispatchQueue, handler: @escaping @Sendable (SocketEvent) -> Void) -> RemoteSocket {
        let host = url.host() ?? ""
        let line = net.withLock { net in
            let line = Line(key: key, bridge: bridge, cut: !net.reachable.contains(host), queue: queue, handler: handler)
            net.dials.append(host)
            net.lines.append(line)
            return line
        }
        line.hear(.open)
        return line
    }

    final class Line: RemoteSocket, @unchecked Sendable {
        let cut: Mutex<Bool>
        private let key: KeyPair
        private let bridge: Int
        private let queue: DispatchQueue
        private let handler: @Sendable (SocketEvent) -> Void
        /// Touched only on the client's queue.
        private var channel: Channel?

        init(key: KeyPair, bridge: Int, cut: Bool, queue: DispatchQueue, handler: @escaping @Sendable (SocketEvent) -> Void) {
            (self.key, self.bridge, self.queue, self.handler) = (key, bridge, queue, handler)
            self.cut = Mutex(cut)
        }

        func hear(_ event: SocketEvent) {
            if cut.withLock({ $0 }) { return }
            queue.async { self.handler(event) }
        }

        func send(_ data: WireData) {
            if cut.withLock({ $0 }) { return }
            guard let channel else {
                guard case .text(let hello) = data,
                    let handshake = try? ServerHandshake(staticKey: key, clientHello: hello)
                else { return }
                channel = handshake.channel
                return hear(.message(.text(handshake.hello)))
            }
            guard case .json(let text)? = try? openWire(channel, data) else { return }
            if text.contains("\"auth\"") {
                answer(channel, #"{"t":"ready","name":"Mac","bridge":\#(bridge)}"#)
            } else if text.contains("\"background\"") {
                answer(channel, #"{"t":"tick"}"#)
            }
        }

        private func answer(_ channel: Channel, _ frame: String) {
            hear(.message(sealFrame(channel, frame, compact: false)))
        }

        func cancel() { cut.withLock { $0 = true } }
    }
}

/// Leaving home and coming back, with the waits shortened.
@Suite struct ReconnectTests {
    private func started(_ computer: StandInComputer) async -> RemoteClient {
        var options = RemoteClientOptions()
        options.stagger = .milliseconds(20)
        options.hanging = .milliseconds(100)
        options.probe = .milliseconds(200)
        let client = RemoteClient(.saved(computer.credentials), sockets: computer, options: options)
        await client.start()
        return client
    }

    /// Whether the link is up over `host` within a few seconds, well short of a dial's own 15.
    private func online(_ client: RemoteClient, over host: String) async -> Bool {
        for _ in 0..<500 {
            if await client.route?.host == host { return true }
            try? await Task.sleep(for: .milliseconds(10))
        }
        return false
    }

    @Test func tailscaleComingUpReplacesAHangingAttempt() async {
        let computer = StandInComputer()
        let client = await started(computer)
        #expect(await client.status.state == .connecting)
        computer.move(to: [tailnet])
        await client.networkMoved()
        #expect(await online(client, over: tailnet))
        await client.close()
    }

    @Test func aLinkTheMoveKilledIsReplaced() async {
        let computer = StandInComputer(reachable: [home])
        let client = await started(computer)
        #expect(await online(client, over: home))
        computer.move(to: [tailnet])
        await client.networkMoved()
        #expect(await online(client, over: tailnet))
        await client.close()
    }

    @Test(arguments: [Bridge.version, Bridge.background - 1])
    func aLinkThatSurvivesTheMoveStays(bridge: Int) async throws {
        let computer = StandInComputer(bridge: bridge, reachable: [home])
        let client = await started(computer)
        #expect(await online(client, over: home))
        await client.networkMoved()
        try await Task.sleep(for: .milliseconds(600))
        #expect(await client.status.state == .online)
        #expect(computer.dials == [home])
        await client.close()
    }

    @Test func wakingStartsAHangingAttemptOver() async throws {
        let computer = StandInComputer()
        let client = await started(computer)
        try await Task.sleep(for: .milliseconds(150))
        computer.move(to: [home])
        await client.wake()
        #expect(await online(client, over: home))
        await client.close()
    }
}
