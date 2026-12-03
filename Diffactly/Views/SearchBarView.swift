import SwiftUI
import AppKit

struct SearchBarView: View {
    @ObservedObject var document: DiffDocument
    @FocusState private var isFieldFocused: Bool

    var body: some View {
        let search = document.search
        let scopeTitle = search.scope.title(in: document)

        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(.secondary)
                .font(.body.weight(.medium))

            TextField("Find in \(scopeTitle)…", text: $document.search.query)
                .textFieldStyle(.plain)
                .font(.callout)
                .focused($isFieldFocused)
                .frame(minWidth: 120, idealWidth: 160)
                .onSubmit {
                    isFieldFocused = true
                    let isShift = NSApp.currentEvent?.modifierFlags.contains(.shift) == true || NSEvent.modifierFlags.contains(.shift)
                    if isShift {
                        document.search.findPrevious()
                    } else {
                        document.search.findNext()
                    }
                }

            if !search.query.isEmpty {
                Text(search.matchSummary)
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(search.matches.isEmpty ? Color.red : Color.secondary)
                    .lineLimit(1)
            }

            // Options toggles (Aa, \b, .*)
            HStack(spacing: 2) {
                SearchOptionButton(
                    title: "Aa",
                    name: "Match Case",
                    tooltip: "Match Case (Aa)",
                    isOn: $document.search.caseSensitive
                )
                SearchOptionButton(
                    title: "\\b",
                    name: "Match Whole Word",
                    tooltip: "Match Whole Word (\\b)",
                    isOn: $document.search.wholeWord
                )
                SearchOptionButton(
                    title: ".*",
                    name: "Regular Expression",
                    tooltip: "Regular Expression (.*)",
                    isMonospaced: true,
                    isOn: $document.search.useRegex
                )
            }

            Divider()
                .frame(height: 16)

            // Scope Picker
            Picker("Scope", selection: $document.search.scope) {
                Text("All").tag(SearchScope.both)
                Text(document.title(for: .left)).tag(SearchScope.left)
                Text(document.title(for: .right)).tag(SearchScope.right)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .controlSize(.small)
            .fixedSize()

            Divider()
                .frame(height: 16)

            // Navigation Previous / Next
            HStack(spacing: 4) {
                Button {
                    document.search.findPrevious()
                } label: {
                    Image(systemName: "chevron.up")
                        .font(.callout.weight(.semibold))
                        .frame(width: 22, height: 22)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Previous Match")
                .disabled(search.matches.isEmpty)
                .help("Previous Match (⇧⌘G or ⇧Enter)")

                Button {
                    document.search.findNext()
                } label: {
                    Image(systemName: "chevron.down")
                        .font(.callout.weight(.semibold))
                        .frame(width: 22, height: 22)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Next Match")
                .disabled(search.matches.isEmpty)
                .help("Next Match (⌘G or Enter)")
            }

            Divider()
                .frame(height: 16)

            // Close button
            Button {
                document.search.closeSearch()
            } label: {
                Image(systemName: "xmark")
                    .font(.callout.weight(.medium))
                    .frame(width: 22, height: 22)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Close Find Bar")
            .help("Close (Esc)")
            .keyboardShortcut(.escape, modifiers: [])
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .modifier(FloatingBarBackground())
        .onAppear {
            isFieldFocused = true
        }
        .onChange(of: document.search.isPresented) { _, presented in
            if presented {
                DispatchQueue.main.async {
                    isFieldFocused = true
                }
            }
        }
        .onExitCommand {
            document.search.closeSearch()
        }
    }
}

private struct SearchOptionButton: View {
    let title: String
    /// What VoiceOver reads, with the on/off state of the toggle.
    let name: String
    let tooltip: String
    var isMonospaced: Bool = false
    @Binding var isOn: Bool

    var body: some View {
        Toggle(isOn: $isOn) {
            Text(title)
                .font(isMonospaced ? .caption.weight(.bold).monospaced() : .caption.weight(.semibold))
        }
        .toggleStyle(.button)
        .controlSize(.small)
        .accessibilityLabel(name)
        .help(tooltip)
    }
}

/// Liquid Glass on macOS 26 and later, the material with a hairline and shadow before.
private struct FloatingBarBackground: ViewModifier {
    func body(content: Content) -> some View {
        if #available(macOS 26, *) {
            content.glassEffect(.regular, in: .rect(cornerRadius: 12))
        } else {
            content
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .stroke(Color(nsColor: .separatorColor).opacity(0.8), lineWidth: 0.5)
                )
                .shadow(color: Color.black.opacity(0.12), radius: 6, x: 0, y: 3)
        }
    }
}
