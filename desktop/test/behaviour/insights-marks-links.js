(async () => {
  const model = window.__diffactly.model;
  const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));
  const eq = (a, b, what) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${what}: expected ${B}, got ${A}`); };
  const ok = (c, what) => { if (!c) throw new Error(what); };
  const fresh = async (left, right) => {
    const tab = model.newTab();
    const doc = tab.doc;
    doc.mode = "edit";
    doc.setText(left, "left"); doc.setText(right, "right");
    await tick(150); // editors render and create the features
    const marks = doc.features.find((f) => "markedExcerpts" in f);
    const links = doc.features.find((f) => "linkAcceptedRewrite" in f);
    ok(marks && links, "features attached");
    return { doc, marks, links };
  };
  const at = (doc, side, s) => { const i = doc.text(side).indexOf(s); ok(i >= 0, `find ${s}`); return { location: i, length: s.length }; };
  const sub = (doc, side, r) => doc.text(side).slice(r.location, r.location + r.length);

  // --- Source marks ---
  let { doc, marks, links } = await fresh("Alpha. Beta. Gamma.", "");
  marks.mark(at(doc, "left", "Beta."), "left");
  doc.leftText = "Intro! Alpha. Beta. Gamma. Outro.";
  await marks.settled();
  eq(marks.on("left")[0].text, "Beta.", "mark moves with edits");
  eq(sub(doc, "left", marks.on("left")[0].range), "Beta.", "mark range current");

  ({ doc, marks } = await fresh("Alpha. Beta gamma. Delta.", ""));
  marks.mark(at(doc, "left", "Beta gamma."), "left");
  doc.leftText = "Alpha. Beta new gamma. Delta.";
  await marks.settled();
  eq(marks.on("left")[0]?.text, "Beta new gamma.", "editing inside keeps covering");

  ({ doc, marks } = await fresh("Alpha. Beta. Gamma.", ""));
  marks.mark(at(doc, "left", "Beta."), "left");
  doc.leftText = "";
  await marks.settled();
  eq(marks.marks.length, 0, "mark dropped when text gone");

  ({ doc, marks } = await fresh("Left text here.", "Right text here."));
  marks.mark(at(doc, "left", "Left text"), "left");
  doc.swapSides();
  eq(marks.on("left").length, 0, "swap: none left");
  eq(marks.on("right")[0]?.text, "Left text", "swap: moved right");

  ({ doc, marks } = await fresh("One two three four five.", ""));
  marks.mark(at(doc, "left", "One two"), "left");
  marks.mark(at(doc, "left", "two three"), "left");
  marks.mark({ location: 3, length: 1 }, "left");
  eq(marks.on("left").map((m) => m.text), ["One two three"], "merge");
  ({ doc, marks } = await fresh("a   b", ""));
  marks.mark({ location: 1, length: 3 }, "left");
  eq(marks.marks.length, 0, "blank ignored");

  ({ doc, marks } = await fresh("Keep this sentence. Other.", ""));
  doc.updateSelection("left", "this sentence", at(doc, "left", "this sentence"));
  await marks.toggleSelection();
  ok(marks.selectionIsMarked, "toggle marks");
  await marks.toggleSelection();
  eq(marks.marks.length, 0, "toggle unmarks");

  ({ doc, marks } = await fresh("Alpha. Beta.", "Gamma. Delta."));
  marks.mark(at(doc, "left", "Alpha."), "left");
  marks.mark(at(doc, "right", "Delta."), "right");
  marks.removeAt(2, "left");
  eq(marks.on("left").length, 0, "remove at index");
  eq(marks.marks.length, 1, "other side kept");
  marks.clear();
  eq(marks.marks.length, 0, "clear all");

  // Rapid edits, and a mark made while an edit is still being followed.
  ({ doc, marks } = await fresh("one two three", ""));
  marks.mark(at(doc, "left", "three"), "left");
  doc.leftText = "zero one two three";
  doc.leftText = "zero, one two three";
  doc.leftText = "minus zero, one two three";
  marks.mark(at(doc, "left", "minus"), "left");
  doc.leftText = "[minus zero, one two three]";
  await marks.settled();
  eq(marks.on("left").map((m) => m.text), ["minus", "three"], "rapid edits");
  eq(marks.on("left").map((m) => sub(doc, "left", m.range)), ["minus", "three"], "rapid edit ranges");

  // Highlights replace the automatic match.
  ({ doc, marks } = await fresh("Intro stays.\nThe old results were good.\nA second old line.\nOutro stays.",
    "Intro stays.\nThe new results were excellent.\nA second new line.\nOutro stays."));
  marks.mark(at(doc, "left", "A second old line."), "left");
  const m = await marks.markedCounterpart("right", "The new results were excellent.");
  ok(m?.isMarked, "counterpart marked");
  eq(m.text, "A second old line.", "counterpart text");
  marks.mark(at(doc, "right", "Outro stays."), "right");
  eq(marks.markedExcerpts("right", at(doc, "right", "The new results")), ["Outro stays."], "excerpts");
  const snap = marks.snapshot();
  eq(snap[0], { side: "left", location: doc.leftText.indexOf("A second old"), length: 18, text: "A second old line." }, "highlight snapshot");
  doc.leftText = "Inserted.\n" + doc.leftText;
  await marks.settled();
  await marks.restore(snap);
  eq(marks.on("left")[0]?.text, "A second old line.", "restore relocates");
  eq(sub(doc, "left", marks.on("left")[0].range), "A second old line.", "restored range");

  // --- Links ---
  ({ doc, links } = await fresh("Left intro.\n\nThe cat sat.", "Right intro.\n\nA feline rested."));
  doc.updateSelection("left", "The cat sat.", at(doc, "left", "The cat sat."));
  await links.linkSelection();
  eq(links.pending?.side, "left", "pending end");
  eq(links.links.length, 0, "no link yet");
  doc.updateSelection("right", "A feline rested.", at(doc, "right", "A feline rested."));
  await links.linkSelection();
  ok(!links.pending, "pending cleared");
  eq([links.links[0]?.leftText, links.links[0]?.rightText, links.links[0]?.isAutomatic], ["The cat sat.", "A feline rested.", false], "link made");
  eq(doc.userLinkLines()[0].left, [3, 3], "link lines");

  ({ doc, links } = await fresh("Keep.\n\nLeft part.", "Right part."));
  links.addLink(at(doc, "left", "Left part."), { location: 0, length: 11 });
  doc.leftText = "New first line.\n" + doc.leftText;
  await links.settled();
  eq(sub(doc, "left", links.links[0].left), "Left part.", "link follows");
  eq(doc.userLinkLines()[0].left, [4, 4], "link lines after edit");
  doc.rightText = "";
  await links.settled();
  eq(links.links.length, 0, "link goes with its text");

  ({ doc, links } = await fresh("Something unrelated.\n\nThe cat sat on the mat.", "A feline rested upon a rug.\n\nOther."));
  links.addLink(at(doc, "left", "The cat sat on the mat."), at(doc, "right", "A feline rested upon a rug."));
  const lm = await links.linkedCounterpart("right", { location: 0, length: 10 }, "A feline r");
  eq([lm?.text, lm?.isMarked], ["The cat sat on the mat.", true], "linked counterpart");

  ({ doc, links } = await fresh("one\ntwo\n\nfour\n", "Rewritten."));
  links.linkAcceptedRewrite("right", { location: 0, length: 10 }, { lines: [2, 4], text: "", isIdentical: false, isMarked: false });
  eq([links.links[0]?.leftText, links.links[0]?.isAutomatic], ["two\n\nfour", true], "accepted rewrite link");
  links.removeAll();
  links.linkAcceptedRewrite("right", { location: 0, length: 10 }, { lines: [3], text: "", isIdentical: false, isMarked: false });
  eq(links.links.length, 0, "blank line has no text to link");

  ({ doc, links } = await fresh("Left.", "Right."));
  links.addLink({ location: 0, length: 5 }, { location: 0, length: 6 });
  doc.swapSides();
  eq([links.links[0].leftText, links.links[0].rightText], ["Right.", "Left."], "swap link ends");
  const ls = links.snapshot();
  eq(ls[0], { leftLocation: 0, leftLength: 6, leftText: "Right.", rightLocation: 0, rightLength: 5, rightText: "Left.", isAutomatic: false }, "link snapshot");
  links.removeAll();
  await links.restore(ls);
  eq(links.links.length, 1, "link restored");
  ok(!doc.isPristine, "not pristine with a link");

  // Pending end follows edits; a stale one starts over.
  ({ doc, links } = await fresh("aaa bbb", "ccc"));
  links.linkRange(at(doc, "left", "bbb"), "left");
  doc.leftText = "zzz aaa bbb";
  await links.settled();
  eq(sub(doc, "left", links.pending.range), "bbb", "pending follows");

  // Menu commands: labels and enablement.
  ({ doc, marks, links } = await fresh("x y", "z"));
  doc.updateSelection("left", "x", { location: 0, length: 1 });
  ({ doc } = await fresh("a\nb\nc\nd", "a\nB\nc\nD"));
  doc.showInsights = true;
  await tick(300);
  const buckets = document.querySelectorAll(".change-map .bucket");
  ok(buckets.length > 0, "change map drawn");
  buckets[buckets.length - 1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  eq(doc.currentHunk, doc.result.hunks.length - 1, "change map click focuses the last change");
  ok(document.querySelector(".insights .similarity-value")?.textContent.endsWith("%"), "similarity shown");

  // --- Empty comparison: "Show Editors" switches to Edit mode, like the toolbar's mode picker ---
  const emptyDoc = model.newTab().doc;
  emptyDoc.setText("", "left"); emptyDoc.setText("", "right");
  emptyDoc.mode = "split";
  await tick(200);
  const showEditors = [...document.querySelectorAll(".identical button")].find((b) => b.textContent === "Show Editors");
  ok(showEditors, "Show Editors button on the empty state");
  showEditors.click();
  await tick(50);
  eq(emptyDoc.mode, "edit", "Show Editors switches to Edit mode");
  emptyDoc.setText("Same", "left"); emptyDoc.setText("Same", "right");
  emptyDoc.mode = "split";
  await tick(200);
  ok(document.querySelector(".identical") && !document.querySelector(".identical button"), "identical texts: no Show Editors button");
  return "behaviour ok";
})()
