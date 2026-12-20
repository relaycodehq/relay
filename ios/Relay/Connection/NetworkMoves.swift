import Foundation
import Network

/// Ticks each time the phone has moved to another network, or a VPN came up or went. The network
/// it starts on and having none aren't moves; coming back from none is.
nonisolated func networkMoves() -> AsyncStream<Void> {
    let (moves, sink) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
    let watch = NetworkWatch { sink.yield() }
    sink.onTermination = { _ in watch.stop() }
    watch.start()
    return moves
}

/// Everything mutable is touched only on `queue`, where the monitor calls back too.
private nonisolated final class NetworkWatch: @unchecked Sendable {
    private let queue = DispatchQueue(label: "relay.network")
    private let monitor = NWPathMonitor()
    private let moved: @Sendable () -> Void
    private var known: NWPath?
    private var settling: DispatchWorkItem?

    init(moved: @escaping @Sendable () -> Void) { self.moved = moved }

    func start() {
        monitor.pathUpdateHandler = { [weak self] path in self?.update(path) }
        monitor.start(queue: queue)
    }

    func stop() { monitor.cancel() }

    private func update(_ path: NWPath) {
        guard path != known else { return }
        let first = known == nil
        known = path
        settling?.cancel()
        guard !first, path.status == .satisfied else { return }
        // A move comes as several updates; the last one is where the phone ended up.
        let settled = DispatchWorkItem(block: moved)
        settling = settled
        queue.asyncAfter(deadline: .now() + .milliseconds(300), execute: settled)
    }
}
