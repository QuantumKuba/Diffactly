interface FaqItem {
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    question: "How is Diffactly different from Diffchecker and other online diff tools?",
    answer:
      "Diffactly runs 100% client-side in your browser tab so zero bytes of your code, configs, or manuscripts ever touch a server. Unlike basic line-only tools, Diffactly uses weighted line alignment, Smart typo-level highlighting, and moved-block detection — and pairs with a native macOS, Windows, and Linux desktop workbench.",
  },
  {
    question: "Does Diffactly upload my text or files to a cloud server?",
    answer:
      "No. Both the free web diff checker and the offline-first Desktop Pro app compare files strictly on your own device. In Desktop Pro, optional AI writing tools stay completely disabled until you connect your own API key (encrypted in the OS keystore) or a local model server such as Ollama, LM Studio, or oMLX.",
  },
  {
    question: "What is included in the $49 Diffactly Desktop Pro lifetime license?",
    answer:
      "A single $49 one-time payment unlocks the native SwiftUI macOS 14+ app, the Windows 10+ and Linux x64 desktop apps powered by the same compiled Swift diff engine, multi-tab workspaces, autosaved .diffactly sessions, the Insights and AI-tell scanner, BYO-model AI rewrites, inline comments, and the diffactly CLI with git diff integration.",
  },
  {
    question: "Can Diffactly compare LaTeX papers, technical specs, and multi-file projects?",
    answer:
      "Yes. Diffactly tracks moved paragraphs and edited blocks across long prose and code. Desktop Pro includes an Academic Humanizer that preserves LaTeX commands, equations, and citation keys, lets you attach entire reference folders for context, and saves .diffactly sessions as plain-text files alongside readable Session.json for clean version control.",
  },
];

export function FaqSection() {
  return (
    <section
      id="faq"
      aria-labelledby="faq-heading"
      className="border-t border-[var(--rule)] py-16 sm:py-24"
    >
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <div className="mb-3 text-sm font-semibold text-[var(--ink-secondary)]">
            Questions & architecture
          </div>
          <h2
            id="faq-heading"
            className="text-2xl font-semibold tracking-tight text-[var(--ink)] sm:text-3xl"
          >
            Straight answers on privacy, pricing, and desktop parity.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[var(--ink-secondary)]">
            How the browser engine compares to the compiled Swift core, and what stays strictly
            local on your machine.
          </p>
        </div>

        <div className="divide-y divide-[var(--rule)] border-y border-[var(--rule)] lg:col-span-8">
          {FAQ_ITEMS.map((item) => (
            <article key={item.question} className="py-6 first:pt-2 lg:first:pt-0">
              <h3 className="text-base font-semibold tracking-tight text-[var(--ink)]">
                {item.question}
              </h3>
              <p className="mt-2 max-w-[68ch] text-sm leading-relaxed text-[var(--ink-secondary)]">
                {item.answer}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
