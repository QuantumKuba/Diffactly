(async () => {
  const D = window.diffactly;
  const S = window.__diffactlySessions;
  const model = window.__diffactly.model;
  const WindowModel = model.constructor;
  const log = [];
  const assert = (cond, msg) => { if (!cond) throw new Error("FAILED: " + msg); log.push("ok " + msg); };
  const eq = (a, b, msg) => assert(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)?.slice(0, 300)} vs ${JSON.stringify(b)?.slice(0, 300)})`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const r = (doc, side, text) => { const i = doc.text(side).indexOf(text); if (i < 0) throw new Error("no " + text); return { location: i, length: text.length }; };
  const info = await D.app.info();
  const base = `${info.temp}/diffactly-sessions-smoke-${Date.now()}`;
  await D.fs.mkdir(base);

  // MARK: A busy window: two tabs, a file-backed side, comments, highlights, a link, AI state, references.
  const doc = model.doc;
  doc.setText("Intro.\n\nThe first claim is bold.\n\nA second claim.\n\nOutro.", "left");
  doc.setText("Intro.\n\nThe first claim is modest.\n\nA second claim, revised.\n\nOutro.", "right");
  await D.fs.writeText(`${base}/chapter.tex`, "Intro.");
  doc.restoreFile(`${base}/chapter.tex`, "chapter.tex", "left");
  doc.setTitle("Draft", "left");
  doc.setTitle("Final", "right");
  doc.setTabTitle("Chapter 3");
  doc.options = { ...doc.options, ignoreCase: true, ignoredStrings: ["TODO"] };
  doc.wrapLines = false;
  const comments = S.commentsOf(doc);
  comments.add("right", r(doc, "right", "The first claim is modest."), "Too hedged?", false);
  const resolved = comments.add("left", r(doc, "left", "A second claim."), "Fixed.", false);
  comments.setResolved(resolved.id, true);
  comments.showsResolved = true;
  S.sourceMarks(doc).mark(r(doc, "left", "The first claim is bold."), "left");
  S.passageLinks(doc).addLink(r(doc, "left", "A second claim."), r(doc, "right", "A second claim, revised."));
  const rs = S.rewriteSession(doc);
  rs.set({ strength: "strong", source: "right" });
  rs.extraNotes = "Keep the citations.";
  rs.setResultForTesting("Whole text, take one.", "Run 1");
  rs.setResultForTesting("Whole text, take two.", "Run 2");
  rs.setSummaryForTesting("**In short:** the claim softened.", "Brief summary");
  rs.task = "rewrite";
  await D.fs.writeText(`${base}/notes.md`, "Background notes.");
  rs.references.restore([
    { id: "11111111-1111-4111-8111-111111111111", name: "notes.md", kind: "file", isEnabled: true, textFile: "x", filePath: `${base}/notes.md` },
    { id: "22222222-2222-4222-8222-222222222222", name: "Pasted text 1", kind: "pasted", isEnabled: false, textFile: "y" },
  ], { x: "Background notes.", y: "Reviewer 2 said so." });

  const sugg = { side: "right", ...r(doc, "right", "A second claim, revised."), original: "A second claim, revised.", isStale: false, shownVersion: 0, versions: [
    { text: "Another claim.", label: "Humanize · V1", date: "1970-01-01T00:16:40.000Z", didAudit: false },
    { text: "A further claim.", label: "Humanize · V2", basisLabel: "Based on the selection", date: "1970-01-01T00:33:20.000Z", duration: 3.5, didAudit: true, truncation: "answer" },
  ] };
  await S.suggestionsOf(doc).restore([sugg]);
  eq(S.suggestionsOf(doc).snapshot(), [sugg], "a pending suggestion is in place");
  const tab2 = model.newTab();
  tab2.doc.setText("B left", "left");
  tab2.doc.setText("B right text", "right");
  S.commentsOf(tab2.doc).add("right", r(tab2.doc, "right", "right"), "On B.", false);
  model.select(model.tabs[0].id);
  await sleep(300);

  const controller = S.controllerFor(model);
  const path = `${base}/Thesis.diffactly`;
  assert(await controller.create(path), "creates the session");
  assert(model.tabs.every((t) => t.doc.sessionName === "Thesis"), "every tab is in the session");
  const json = await D.fs.readText(`${path}/Session.json`);
  assert(json.startsWith('{\n  "activeTab" : "'), "Swift-style pretty printing with sorted keys");
  assert(!json.includes("Intro."), "texts aren't duplicated in the manifest");
  assert(/"created" : "\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"/.test(json), "dates are ISO 8601 with milliseconds");
  assert(!json.includes("fileBookmark"), "no bookmarks written");
  const id1 = doc.sessionTabID;
  eq(await D.fs.readText(`${path}/Tabs/${id1}/left.tex`), doc.leftText, "left text stored as left.tex");
  eq(await D.fs.readText(`${path}/Tabs/${id1}/right.txt`), doc.rightText, "right text stored as right.txt");
  eq(await D.fs.readText(`${path}/Tabs/${id1}/References/22222222-2222-4222-8222-222222222222.txt`), "Reviewer 2 said so.", "reference copy stored");
  const recentsNow = JSON.parse(localStorage.getItem("sessions.recent"));
  eq(recentsNow[0].path, path, "noted as recent");

  // MARK: Reopen into a fresh window and compare everything.
  const w2 = new WindowModel();
  const c2 = S.controllerFor(w2);
  await c2.open(path);
  eq(w2.tabs.length, 2, "both tabs come back");
  eq(w2.selected.doc.sessionTabID, id1, "the active tab is selected");
  for (let i = 0; i < 2; i++) eq(S.captureTab(w2.tabs[i].doc), S.captureTab(model.tabs[i].doc), `tab ${i + 1} comes back with everything in it`);
  const copy = w2.tabs[0].doc;
  eq(copy.leftPath, `${base}/chapter.tex`, "file-backed side");
  eq(copy.displayTabTitle, "Chapter 3", "tab title");
  eq(S.commentsOf(copy).comments.map((c) => [c.body, c.isResolved]), [["Too hedged?", false], ["Fixed.", true]], "comments");
  eq(S.sourceMarks(copy).snapshot().map((m) => m.text), ["The first claim is bold."], "highlights");
  eq(S.passageLinks(copy).links.length, 1, "link");
  eq(S.suggestionsOf(copy).snapshot(), [sugg], "suggestion with its versions");
  const rs2 = S.rewriteSession(copy);
  eq([rs2.strength, rs2.extraNotes, rs2.output, rs2.summary], ["strong", "Keep the citations.", "Whole text, take two.", "**In short:** the claim softened."], "AI sheet state");
  eq(rs2.references.attachedItems.map((i) => [i.name, i.isEnabled, i.text]), [["notes.md", true, "Background notes."], ["Pasted text 1", false, "Reviewer 2 said so."]], "references");
  eq(S.encodeManifest(c2.makePackage().manifest), S.encodeManifest(controller.makePackage().manifest), "a reopened session saves exactly what was written");

  // MARK: Saving as you go; closing a tab removes it.
  model.tabs[1].doc.setText("B right, edited", "right");
  await sleep(2200);
  const read1 = await D.session.read(path);
  assert(Object.values(read1.texts).includes("B right, edited"), "autosaved without asking");
  const id2 = model.tabs[1].doc.sessionTabID;
  model.closeTab(model.tabs[1].id);
  await sleep(400);
  const read2 = await D.session.read(path);
  eq(read2.manifest.tabs.map((t) => t.id), [id1], "the closed tab leaves the session");
  assert(!(await D.fs.exists(`${path}/Tabs/${id2}`)), "its folder goes");
  doc.setTabTitle("Renamed");
  await controller.saveCommand(doc);
  eq((await D.session.read(path)).manifest.tabs[0].title, "Renamed", "Save Session saves right away");

  // MARK: A session written by the macOS app.
  const mac = `${base}/Mac Made.diffactly`;
  const T = "6F1D3E52-7C0B-4E39-9E7A-2B1C7D9A0F11";
  const ref = "0A6B9C1D-2E3F-4A5B-8C7D-9E0F1A2B3C4D";
  await D.fs.mkdir(`${mac}/Tabs/${T}/References`);
  await D.fs.writeText(`${mac}/Tabs/${T}/left.md`, "Alpha.\n\nThe passage.\n\nOmega.");
  await D.fs.writeText(`${mac}/Tabs/${T}/right.txt`, "Alpha.\n\nA passage.\n\nOmega, revised.");
  await D.fs.writeText(`${mac}/Tabs/${T}/References/${ref}.txt`, "Saved copy of the reference.");
  await D.fs.writeText(`${mac}/Session.json`, `{
  "activeTab" : "${T}",
  "app" : "1.6",
  "format" : 1,
  "tabs" : [
    {
      "ai" : {
        "academicVoice" : false,
        "avoidAITells" : true,
        "extraNotes" : "Mind the tense.",
        "history" : [
          {
            "didAudit" : true,
            "duration" : 4.25,
            "id" : "9B2E1F3A-4C5D-4E6F-8A7B-1C2D3E4F5A6B",
            "label" : "Humanize · V1",
            "outputBudget" : 4096,
            "sourceText" : "Alpha.\\n\\nA passage.\\n\\nOmega, revised.",
            "subject" : {
              "kind" : "text",
              "source" : "right"
            },
            "task" : "rewrite",
            "text" : "Alpha. A rewritten passage. Omega.",
            "date" : "2026-11-30T09:15:42.120Z"
          }
        ],
        "includeOtherSide" : true,
        "leftWeight" : 0.5,
        "passageWeight" : 1,
        "preserveFormatting" : true,
        "promptID" : "builtin.humanize",
        "secondPass" : "auto",
        "shownRewrite" : "9B2E1F3A-4C5D-4E6F-8A7B-1C2D3E4F5A6B",
        "source" : "right",
        "strength" : "light",
        "summaryDetail" : "brief",
        "summaryFocus" : "meaning",
        "task" : "rewrite",
        "temperature" : 0.8,
        "useCustomTemperature" : false
      },
      "comments" : [
        {
          "body" : "Is this still true?",
          "created" : "2026-11-29T18:01:02.003Z",
          "edited" : "2026-11-29T18:05:00Z",
          "id" : "C0FFEE00-1111-4222-8333-444455556666",
          "isDetached" : false,
          "isResolved" : false,
          "length" : 12,
          "location" : 0,
          "originalQuote" : "The passage.",
          "quote" : "The passage.",
          "side" : "left"
        }
      ],
      "highlights" : [
        {
          "length" : 6,
          "location" : 22,
          "side" : "left",
          "text" : "Omega."
        }
      ],
      "id" : "${T}",
      "left" : {
        "fileBookmark" : "Ym9va21hcmsgZGF0YQ==",
        "fileName" : "paper.md",
        "filePath" : "/Users/someone/Documents/paper.md",
        "textFile" : "Tabs/${T}/left.md",
        "title" : "Submitted"
      },
      "links" : [
        {
          "isAutomatic" : false,
          "leftLength" : 12,
          "leftLocation" : 8,
          "leftText" : "The passage.",
          "rightLength" : 10,
          "rightLocation" : 8,
          "rightText" : "A passage."
        }
      ],
      "references" : [
        {
          "fileBookmark" : "Ym9va21hcmsgZGF0YQ==",
          "filePath" : "/nonexistent/background.tex",
          "id" : "${ref}",
          "isEnabled" : true,
          "kind" : "file",
          "modified" : "2026-11-01T12:00:00.000Z",
          "name" : "background.tex",
          "textFile" : "Tabs/${T}/References/${ref}.txt"
        }
      ],
      "right" : {
        "textFile" : "Tabs/${T}/right.txt",
        "title" : "Revised"
      },
      "suggestions" : [

      ],
      "title" : "",
      "view" : {
        "collapseUnchanged" : true,
        "mode" : "split",
        "options" : {
          "detectMoves" : true,
          "ignoreCase" : false,
          "ignoreDashes" : true,
          "ignoreQuotes" : false,
          "ignoreWhitespace" : false,
          "ignoredStrings" : [

          ],
          "level" : "word"
        },
        "showInsights" : false,
        "showsComments" : true,
        "showsResolvedComments" : false,
        "wrapLines" : true
      }
    }
  ]
}`);
  const w3 = new WindowModel();
  await S.controllerFor(w3).open(mac);
  const m = w3.doc;
  eq([m.leftText, m.rightText], ["Alpha.\n\nThe passage.\n\nOmega.", "Alpha.\n\nA passage.\n\nOmega, revised."], "macOS session: texts");
  eq([m.title("left"), m.title("right"), m.leftName, m.leftPath, m.rightName], ["Submitted", "Revised", "paper.md", "/Users/someone/Documents/paper.md", undefined], "macOS session: titles and files");
  eq([m.mode, m.collapseUnchanged, m.options.level, m.options.ignoreDashes], ["split", true, "word", true], "macOS session: view settings");
  const mc = S.commentsOf(m).comments[0];
  eq([mc.body, mc.isDetached, mc.range.location, mc.range.length, mc.createdAt.toISOString()], ["Is this still true?", false, 8, 12, "2026-11-29T18:01:02.003Z"], "macOS session: comment found again (stale offset)");
  eq(S.sourceMarks(m).snapshot(), [{ side: "left", location: 22, length: 6, text: "Omega." }], "macOS session: highlight");
  eq(S.passageLinks(m).links.length, 1, "macOS session: link");
  const rs3 = S.rewriteSession(m);
  eq([rs3.strength, rs3.extraNotes, rs3.output, rs3.versions("rewrite").length], ["light", "Mind the tense.", "Alpha. A rewritten passage. Omega.", 1], "macOS session: AI history");
  eq(rs3.references.attachedItems.map((i) => [i.name, i.text]), [["background.tex", "Saved copy of the reference."]], "macOS session: reference from its saved copy");
  eq(m.sessionName, "Mac Made", "macOS session: tab subtitle");

  // MARK: Packages that can't be opened.
  await D.fs.mkdir(`${base}/Empty.diffactly`);
  assert((await D.session.read(`${base}/Empty.diffactly`)).error.includes("isn’t a Diffactly session"), "an empty folder isn't a session");
  await D.fs.mkdir(`${base}/Future.diffactly`);
  await D.fs.writeText(`${base}/Future.diffactly/Session.json`, '{"format": 99, "tabs": [], "something": "new"}');
  assert((await D.session.read(`${base}/Future.diffactly`)).error.includes("newer version"), "newer formats are refused");
  await D.fs.remove(`${mac}/Tabs/${T}/right.txt`);
  assert((await D.session.read(mac)).error.includes("missing"), "a missing text is reported");
  const escaping = (await D.fs.readText(`${mac}/Session.json`)).replace(`Tabs/${T}/left.md`, "../../secret.txt");
  await D.fs.writeText(`${mac}/Session.json`, escaping);
  assert((await D.session.read(mac)).error.includes("outside"), "a text outside the package isn't followed");
  assert(!(await D.session.read(`${mac}/Session.json`)).manifest, "the Session.json path names the package too");
  // A failed first save leaves what was there.
  const blocked = await D.session.write(`${base}/nope/\u0000bad.diffactly`, "{}", { "Tabs/a/left.txt": "x" }, null);
  assert(!!blocked.error, "an impossible save reports an error");
  assert(await D.fs.exists(`${path}/Session.json`), "the saved session is untouched");

  // The toolbar's session menu, open.
  document.querySelector(".session-menu .menu-arrow").click();
  await sleep(200);
  return log.join("\n");
})()
