import Foundation
import DiffactlyCore

// `diffactly rpc`: the engine as newline-delimited JSON over stdin/stdout, used by
// the cross-platform desktop app. Request: {"id":1,"method":"…","params":{…}}.
// Reply: {"id":1,"result":…} or {"id":1,"error":"…"}; streaming methods first send
// {"id":1,"event":…}. {"method":"cancel","params":{"id":1}} stops a request.
// All ranges are UTF-16 {"location","length"}, the same units as JavaScript strings.

struct RPCError: Error, CustomStringConvertible {
    let description: String
    init(_ d: String) { description = d }
}

typealias JSON = [String: Any]

private let outputLock = NSLock()

func rpcSend(_ object: JSON) {
    guard var data = try? JSONSerialization.data(withJSONObject: object) else { return }
    data.append(10)
    outputLock.lock()
    FileHandle.standardOutput.write(data)
    outputLock.unlock()
}

/// Codable → JSON object (so Codable core types and hand-built dictionaries mix).
func encoded<T: Encodable>(_ value: T) -> Any {
    guard let data = try? JSONEncoder().encode(value) else { return NSNull() }
    return (try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])) ?? NSNull()
}

func decoded<T: Decodable>(_ type: T.Type, _ value: Any?) throws -> T {
    guard let value, !(value is NSNull) else { throw RPCError("missing \(T.self)") }
    let data = try JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
    return try JSONDecoder().decode(T.self, from: data)
}

struct Params {
    let raw: JSON
    func string(_ k: String, _ fallback: String? = nil) throws -> String {
        if let s = raw[k] as? String { return s }
        if let fallback { return fallback }
        throw RPCError("missing string '\(k)'")
    }
    func optionalString(_ k: String) -> String? { raw[k] as? String }
    func int(_ k: String, _ fallback: Int? = nil) throws -> Int {
        if let n = raw[k] as? Int { return n }
        if let n = raw[k] as? Double { return Int(n) }
        if let fallback { return fallback }
        throw RPCError("missing number '\(k)'")
    }
    func double(_ k: String, _ fallback: Double) -> Double { (raw[k] as? Double) ?? (raw[k] as? Int).map(Double.init) ?? fallback }
    func bool(_ k: String, _ fallback: Bool = false) -> Bool { raw[k] as? Bool ?? fallback }
    func strings(_ k: String) -> [String] { raw[k] as? [String] ?? [] }
    func object(_ k: String) throws -> Params {
        guard let o = raw[k] as? JSON else { throw RPCError("missing object '\(k)'") }
        return Params(raw: o)
    }
    func range(_ k: String) throws -> NSRange {
        guard let o = raw[k] as? JSON else { throw RPCError("missing range '\(k)'") }
        return try rangeValue(o)
    }
    func ranges(_ k: String) throws -> [NSRange] { try (raw[k] as? [JSON] ?? []).map(rangeValue) }
    func options() throws -> DiffOptions { raw["options"] == nil ? DiffOptions() : try decoded(DiffOptions.self, raw["options"]) }
    func references() throws -> [ReferenceDocument] { raw["references"] == nil ? [] : try decoded([ReferenceDocument].self, raw["references"]) }
    func markup() -> TextMarkup? {
        switch raw["markup"] as? String { case "latex": return .latex; case "plain": return .plain; default: return nil }
    }
    func strength() -> RewriteStrength { (raw["strength"] as? String).flatMap(RewriteStrength.init) ?? .moderate }
}

func rangeValue(_ o: JSON) throws -> NSRange {
    guard let loc = (o["location"] as? Int) ?? (o["location"] as? Double).map(Int.init),
          let len = (o["length"] as? Int) ?? (o["length"] as? Double).map(Int.init) else { throw RPCError("bad range") }
    return NSRange(location: loc < 0 ? NSNotFound : loc, length: len)
}

func rangeJSON(_ r: NSRange) -> JSON { ["location": r.location == NSNotFound ? -1 : r.location, "length": r.length] }

func messagesJSON(_ m: RewritePrompt.Messages) -> JSON {
    ["context": m.context, "system": m.system, "user": m.user, "estimatedTokens": m.estimatedTokens]
}

func reportJSON(_ r: AITells.Report) -> JSON {
    [
        "hits": r.hits.map { ["text": $0.text, "category": $0.category.rawValue, "range": rangeJSON($0.range)] as JSON },
        "wordCount": r.wordCount, "emDashes": r.emDashes, "burstinessCV": r.burstinessCV,
        "hasUniformCadence": r.hasUniformCadence, "density": r.density, "level": r.level.rawValue,
        "levelTitle": r.level.title,
        "topPhrases": r.topPhrases.map { ["phrase": $0.phrase, "count": $0.count] as JSON },
    ]
}

func countsJSON(_ c: TextCounts) -> JSON { ["words": c.words, "characters": c.characters, "lines": c.lines] }

func matchJSON(_ m: PassageMatch.Match?) -> Any {
    guard let m else { return NSNull() }
    return ["lines": m.lines, "text": m.text, "isIdentical": m.isIdentical, "isMarked": m.isMarked] as JSON
}

func rewriteSpec(_ p: Params) throws -> RewriteSpec {
    RewriteSpec(
        leftText: try p.string("leftText", ""), rightText: try p.string("rightText", ""),
        leftTitle: try p.string("leftTitle", "Original"), rightTitle: try p.string("rightTitle", "Changed"),
        source: (p.optionalString("source")).flatMap(RewriteSource.init) ?? .both,
        leftWeight: p.double("leftWeight", 0.5), strength: p.strength(),
        instructions: try p.string("instructions", ""), extraNotes: try p.string("extraNotes", ""),
        avoidAITells: p.bool("avoidAITells", true), preserveFormatting: p.bool("preserveFormatting", true),
        references: try p.references(), markup: p.markup(), academic: p.bool("academic")
    )
}

func selectionSpec(_ p: Params) throws -> SelectionRewriteSpec {
    SelectionRewriteSpec(
        documentText: try p.string("documentText"), documentTitle: try p.string("documentTitle", "Changed"),
        fileName: p.optionalString("fileName"), range: try p.range("range"),
        otherText: p.optionalString("otherText"), otherTitle: try p.string("otherTitle", "Original"),
        counterpart: p.optionalString("counterpart"), counterpartIsMarked: p.bool("counterpartIsMarked"),
        markedExcerpts: p.strings("markedExcerpts"), passageWeight: p.double("passageWeight", 1),
        strength: p.strength(), instructions: try p.string("instructions", ""), extraNotes: try p.string("extraNotes", ""),
        avoidAITells: p.bool("avoidAITells", true), references: try p.references(), markup: p.markup(),
        academic: p.bool("academic")
    )
}

func endpoint(_ p: Params) throws -> LLMEndpoint {
    LLMEndpoint(
        kind: try p.optionalString("kind").flatMap(LLMProviderKind.init) ?? { throw RPCError("unknown provider") }(),
        baseURL: try p.string("baseURL"), apiKey: try p.string("apiKey", ""), model: try p.string("model", ""),
        thinking: p.optionalString("thinking").flatMap(ThinkingEffort.init) ?? .full
    )
}

func change(_ p: Params) throws -> (old: NSRange, new: NSRange) {
    let c = try p.object("change")
    return (try c.range("old"), try c.range("new"))
}

func outcomeJSON(_ o: TrackedRange.Outcome) -> JSON {
    switch o {
    case .intact(let r): return ["kind": "intact", "range": rangeJSON(r)]
    case .edited(let r): return ["kind": "edited", "range": rangeJSON(r)]
    case .removed: return ["kind": "removed"]
    }
}

/// Static facts the UI needs to build its menus and settings.
func catalog() -> JSON {
    [
        "providers": LLMProviderKind.allCases.map { k -> JSON in
            [
                "id": k.rawValue, "title": k.title, "apiStyle": k.apiStyle.rawValue, "isLocal": k.isLocal,
                "requiresAPIKey": k.requiresAPIKey, "defaultBaseURL": k.defaultBaseURL, "defaultModel": k.defaultModel,
                "apiKeyHelp": k.apiKeyHelp, "thinkingOptions": ThinkingEffort.options(for: k).map(\.rawValue),
            ]
        },
        "thinking": ThinkingEffort.allCases.map { ["id": $0.rawValue, "title": $0.title, "tokenBudget": $0.tokenBudget as Any] as JSON },
        "strengths": RewriteStrength.allCases.map { ["id": $0.rawValue, "title": $0.title, "summary": $0.transparentSummary] as JSON },
        "levels": DiffLevel.allCases.map { ["id": $0.rawValue, "title": $0.title] as JSON },
        "transforms": TextTransform.allCases.map { ["id": $0.rawValue, "title": $0.title] as JSON },
        "summaryDetails": SummaryDetail.allCases.map { ["id": $0.rawValue, "title": $0.title] as JSON },
        "summaryFocuses": SummaryFocus.allCases.map { ["id": $0.rawValue, "title": $0.title] as JSON },
        "tellCategories": AITells.Category.allCases.map { ["id": $0.rawValue, "title": $0.title] as JSON },
        "placeholders": RewritePrompt.placeholders,
        "academicPhrases": AcademicHumanizer.phrases,
        "limits": [
            "referenceCharacters": ReferenceContext.characterLimit, "summaryFullText": DiffSummaryPrompt.fullTextLimit,
            "summaryPatch": DiffSummaryPrompt.patchLimit, "selectionDocument": SelectionRewrite.documentLimit,
            "selectionOther": SelectionRewrite.otherVersionLimit, "passageMatch": PassageMatch.characterLimit,
        ] as JSON,
        "markers": ["start": SelectionRewrite.startMarker, "end": SelectionRewrite.endMarker],
        "version": version,
    ]
}

/// Runs one request. `emit` sends streaming events for it.
func handle(_ method: String, _ p: Params, emit: @escaping @Sendable (JSON) -> Void) async throws -> Any {
    switch method {
    case "catalog":
        return catalog()

    // Comparison
    case "compare":
        return encoded(DiffEngine.compare(try p.string("left"), try p.string("right"), options: try p.options()))
    case "analyze":
        // Everything a window recomputes after an edit, in one round trip.
        let left = try p.string("left"), right = try p.string("right")
        let result = DiffEngine.compare(left, right, options: try p.options())
        return [
            "result": encoded(result),
            "wordShifts": encoded(DiffInsights.wordShifts(left: left, right: right, limit: try p.int("shiftLimit", 8))),
            "changeMap": encoded(DiffInsights.changeMap(result, buckets: try p.int("buckets", 24))),
            "composition": encoded(DiffInsights.composition(result)),
            // Unified layout without text: segments come from `rows[rowID]`.
            "unified": UnifiedFormatter.hunks(result, context: nil).flatMap(\.lines).map { l -> JSON in
                ["kind": l.kind == .context ? "context" : (l.kind == .removed ? "removed" : "added"),
                 "leftNumber": l.leftNumber as Any, "rightNumber": l.rightNumber as Any, "rowID": l.rowID, "moveID": l.moveID as Any]
            },
            "leftTells": reportJSON(AITells.scan(left)), "rightTells": reportJSON(AITells.scan(right)),
            "leftCounts": countsJSON(TextCounts(left)), "rightCounts": countsJSON(TextCounts(right)),
        ] as JSON
    case "inlineChanges":
        return encoded(DiffEngine.inlineChanges(try p.string("left"), try p.string("right"), options: try p.options()))
    case "patch":
        let result = DiffEngine.compare(try p.string("left"), try p.string("right"), options: try p.options())
        return UnifiedFormatter.patch(result, leftLabel: try p.string("leftLabel", "a"), rightLabel: try p.string("rightLabel", "b"),
                                      context: try p.int("context", 3))
    case "transform":
        guard let t = TextTransform(rawValue: try p.string("transform")) else { throw RPCError("unknown transform") }
        return t.apply(to: try p.string("text"))
    case "counts":
        return p.strings("texts").map { countsJSON(TextCounts($0)) }

    // Writing analysis
    case "tells":
        return reportJSON(AITells.scan(try p.string("text")))
    case "verify":
        let v = AITells.verify(source: try p.string("source"), result: try p.string("result"))
        return ["sourceNumberCount": v.sourceNumberCount, "missingNumbers": v.missingNumbers, "burstinessCV": v.burstinessCV,
                "allNumbersPreserved": v.allNumbersPreserved] as JSON
    case "missingNumbers":
        return AITells.missingNumbers(from: try p.string("source"), in: try p.string("target"))
    case "academicFlags":
        return AcademicHumanizer.flaggedPhrases(in: try p.string("text"))
    case "markup":
        return TextMarkup.detect(try p.string("text"), fileName: p.optionalString("fileName")) == .latex ? "latex" : "plain"

    // Prompts
    case "rewriteMessages":
        return messagesJSON(RewritePrompt.messages(for: try rewriteSpec(try p.object("spec"))))
    case "rewriteAudit":
        return messagesJSON(RewritePrompt.auditMessages(draft: try p.string("draft"), spec: try rewriteSpec(try p.object("spec")),
                                                         flagged: p.strings("flagged"), missingNumbers: p.strings("missingNumbers")))
    case "clean":
        return RewritePrompt.clean(try p.string("text"))
    case "summaryMessages", "summaryIncludesFullTexts":
        let s = try p.object("spec")
        let left = try s.string("leftText"), right = try s.string("rightText")
        let spec = DiffSummarySpec(
            leftText: left, rightText: right,
            leftTitle: try s.string("leftTitle", "Original"), rightTitle: try s.string("rightTitle", "Changed"),
            result: DiffEngine.compare(left, right, options: try s.options()),
            detail: s.optionalString("detail").flatMap(SummaryDetail.init) ?? .brief,
            focus: s.optionalString("focus").flatMap(SummaryFocus.init) ?? .meaning,
            extraNotes: try s.string("extraNotes", ""), references: try s.references()
        )
        return method == "summaryMessages" ? messagesJSON(DiffSummaryPrompt.messages(for: spec)) : DiffSummaryPrompt.includesFullTexts(spec)
    case "selectionMessages":
        let spec = try selectionSpec(try p.object("spec"))
        var m = messagesJSON(SelectionRewrite.messages(for: spec))
        m["passage"] = spec.passage
        m["blendsCounterpart"] = spec.blendsCounterpart
        return m
    case "selectionAudit":
        return messagesJSON(SelectionRewrite.auditMessages(draft: try p.string("draft"), spec: try selectionSpec(try p.object("spec")),
                                                            flagged: p.strings("flagged"), missingNumbers: p.strings("missingNumbers")))
    case "referenceBlock":
        return ReferenceContext.block(try p.references())
    case "outputBudget":
        return OutputBudget.tokens(answerTokens: try p.int("answerTokens"), cloud: try p.int("cloud"), inputTokens: try p.int("inputTokens"),
                                   contextLength: p.raw["contextLength"] as? Int, isLocal: p.bool("isLocal"))

    // Passages and ranges
    case "fit":
        return SelectionRewrite.fit(try p.string("replacement"), replacing: try p.string("original"))
    case "locate":
        return SelectionRewrite.locate(try p.string("passage"), in: try p.string("text"), near: try p.range("near")).map(rangeJSON) ?? NSNull()
    case "counterpart":
        let fromLeft = p.bool("fromLeft"), text = try p.string("text"), other = try p.string("otherText")
        let result = DiffEngine.compare(fromLeft ? text : other, fromLeft ? other : text, options: try p.options())
        return matchJSON(PassageMatch.counterpart(in: result, fromLeft: fromLeft, range: try p.range("range"), text: text, otherText: other))
    case "marked":
        return matchJSON(PassageMatch.marked(try p.ranges("ranges"), in: try p.string("otherText"), passage: try p.string("passage", "")))
    case "track":
        // Follows many passages through one edit (suggestions, comments, marks…).
        let old = try p.string("old"), new = try p.string("new")
        let c = TrackedRange.changedRanges(old: old, new: new)
        let items = try (p.raw["items"] as? [JSON] ?? []).map { item -> JSON in
            let ip = Params(raw: item)
            let range = try ip.range("range")
            if new.isEmpty { return outcomeJSON(.removed) }
            return outcomeJSON(TrackedRange.follow(range, passage: try ip.string("passage", ""), change: c, new: new))
        }
        return ["change": ["old": rangeJSON(c.old), "new": rangeJSON(c.new)] as JSON, "items": items] as JSON
    case "shift":
        return TrackedRange.shift(try p.int("location"), change: try change(p))
    case "alignMap":
        return PassageAlignment.map(try p.range("range"), from: try p.string("old"), to: try p.string("new")).map(rangeJSON) ?? NSNull()
    case "trimmed":
        return rangeJSON(PassageAlignment.trimmed(try p.range("range"), in: try p.string("text") as NSString))

    // Models
    case "models":
        return try await LLMClient(endpoint: try endpoint(try p.object("endpoint"))).listModelInfo().map { encoded($0) }
    case "stream":
        let r = try p.object("request")
        let messages = try decoded([LLMMessage].self, r.raw["messages"])
        let request = LLMRequest(context: try r.string("context", ""), system: try r.string("system", ""), messages: messages,
                                 temperature: r.raw["temperature"] as? Double, maxTokens: try r.int("maxTokens", 8192))
        var text = ""
        var truncated = false
        for try await delta in LLMClient(endpoint: try endpoint(try p.object("endpoint"))).stream(request) {
            try Task.checkCancellation()
            switch delta {
            case .text(let t): text += t; emit(["text": t])
            case .reasoning(let t): emit(["reasoning": t])
            case .truncated: truncated = true; emit(["truncated": true])
            }
        }
        return ["text": text, "truncated": truncated] as JSON
    default:
        throw RPCError("unknown method '\(method)'")
    }
}

final class TaskTable: @unchecked Sendable {
    private var tasks: [Int: Task<Void, Never>] = [:]
    private let lock = NSLock()
    func set(_ id: Int, _ task: Task<Void, Never>?) { lock.lock(); tasks[id] = task; lock.unlock() }
    func cancel(_ id: Int) { lock.lock(); let t = tasks.removeValue(forKey: id); lock.unlock(); t?.cancel() }
}

func runRPC() -> Never {
    let tasks = TaskTable()
    let running = DispatchGroup()
    while let line = readLine(strippingNewline: true) {
        guard !line.isEmpty,
              let data = line.data(using: .utf8),
              let message = (try? JSONSerialization.jsonObject(with: data)) as? JSON,
              let method = message["method"] as? String else { continue }
        let id = (message["id"] as? Int) ?? 0
        let params = Params(raw: message["params"] as? JSON ?? [:])
        if method == "cancel" {
            if let target = params.raw["id"] as? Int { tasks.cancel(target) }
            continue
        }
        let raw = params.raw
        running.enter()
        let task = Task.detached {
            defer { running.leave() }
            let p = Params(raw: raw)
            do {
                let result = try await handle(method, p) { rpcSend(["id": id, "event": $0]) }
                rpcSend(["id": id, "result": result])
            } catch is CancellationError {
                rpcSend(["id": id, "error": "cancelled", "cancelled": true])
            } catch let error as LocalizedError {
                rpcSend(["id": id, "error": error.errorDescription ?? "\(error)"])
            } catch {
                rpcSend(["id": id, "error": Task.isCancelled ? "cancelled" : "\(error)", "cancelled": Task.isCancelled])
            }
            tasks.set(id, nil)
        }
        tasks.set(id, task)
    }
    running.wait()  // stdin closed: finish what was asked, then quit
    exit(0)
}
