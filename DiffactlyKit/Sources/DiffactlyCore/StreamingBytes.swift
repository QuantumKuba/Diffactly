#if canImport(FoundationNetworking)
import Foundation
import FoundationNetworking

// Linux and Windows Foundation lack `URLSession.bytes(for:)`; this stands in for
// the small part of it LLMClient uses (byte iteration and `.lines`).
extension URLSession {
    struct AsyncBytes: AsyncSequence {
        typealias Element = UInt8
        let chunks: AsyncThrowingStream<Data, Error>

        struct AsyncIterator: AsyncIteratorProtocol {
            var source: AsyncThrowingStream<Data, Error>.AsyncIterator
            var buffer = Data()
            var index = 0
            mutating func next() async throws -> UInt8? {
                while index >= buffer.count {
                    guard let chunk = try await source.next() else { return nil }
                    buffer = chunk
                    index = 0
                }
                defer { index += 1 }
                return buffer[buffer.startIndex + index]
            }
        }
        func makeAsyncIterator() -> AsyncIterator { AsyncIterator(source: chunks.makeAsyncIterator()) }

        /// Lines split at LF, with a trailing CR dropped (SSE uses either).
        var lines: AsyncThrowingStream<String, Error> {
            let bytes = self
            return AsyncThrowingStream { continuation in
                let task = Task {
                    do {
                        var line = [UInt8]()
                        for try await byte in bytes {
                            if byte == 10 {
                                if line.last == 13 { line.removeLast() }
                                continuation.yield(String(decoding: line, as: UTF8.self))
                                line.removeAll(keepingCapacity: true)
                            } else {
                                line.append(byte)
                            }
                        }
                        if !line.isEmpty { continuation.yield(String(decoding: line, as: UTF8.self)) }
                        continuation.finish()
                    } catch {
                        continuation.finish(throwing: error)
                    }
                }
                continuation.onTermination = { _ in task.cancel() }
            }
        }
    }

    private final class StreamDelegate: NSObject, URLSessionDataDelegate, @unchecked Sendable {
        let chunks: AsyncThrowingStream<Data, Error>.Continuation
        var response: CheckedContinuation<URLResponse, Error>?
        let lock = NSLock()

        init(chunks: AsyncThrowingStream<Data, Error>.Continuation) { self.chunks = chunks }

        func resumeResponse(_ result: Result<URLResponse, Error>) {
            lock.lock(); let c = response; response = nil; lock.unlock()
            c?.resume(with: result)
        }
        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
            resumeResponse(.success(response))
            completionHandler(.allow)
        }
        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            chunks.yield(data)
        }
        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            if let error {
                resumeResponse(.failure(error))
                chunks.finish(throwing: error)
            } else {
                chunks.finish()
            }
            session.finishTasksAndInvalidate()
        }
    }

    func bytes(for request: URLRequest) async throws -> (AsyncBytes, URLResponse) {
        var continuation: AsyncThrowingStream<Data, Error>.Continuation!
        let chunks = AsyncThrowingStream<Data, Error> { continuation = $0 }
        let delegate = StreamDelegate(chunks: continuation)
        let session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        let task = session.dataTask(with: request)
        continuation.onTermination = { _ in task.cancel() }
        let response = try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (c: CheckedContinuation<URLResponse, Error>) in
                delegate.lock.lock(); delegate.response = c; delegate.lock.unlock()
                task.resume()
            }
        } onCancel: { task.cancel() }
        return (AsyncBytes(chunks: chunks), response)
    }
}
#endif
