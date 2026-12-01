(async () => {
  const W = window.__diffactly.model;
  const Doc = W.doc.constructor;
  const cm = (doc) => doc.features.find((f) => "showsResolved" in f && "snapshot" in f);
  const failures = [];
  const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) failures.push(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };
  const ok = (v, msg) => { if (!v) failures.push(msg); };
  const make = (left, right) => { const tab = W.newTab(new Doc(left, right, false)); tab.doc.mode = "edit"; return tab.doc; };
  const range = (doc, side, s) => ({ location: doc.text(side).indexOf(s), length: s.length });
  const comment = (doc, passage, body = "A note.", side = "right") => cm(doc).add(side, range(doc, side, passage), body, false);
  const anchored = (doc, c) => doc.text(c.side).slice(c.range.location, c.range.location + c.range.length);
  const set = async (doc, side, text) => { doc.setText(text, side); await cm(doc).settled(); };

  { // adding trims and opens
    const doc = make("", "Intro.\n  The key claim.  \nOutro."), m = cm(doc);
    const c = m.add("right", range(doc, "right", "  The key claim.  \n"));
    eq(anchored(doc, c), "The key claim.", "trim");
    eq(m.presented?.id, c.id, "presented"); eq(m.presented?.startsEditing, true, "startsEditing");
    eq(m.add("right", { location: 6, length: 1 }), undefined, "whitespace only");
    m.cardClosed(c.id); eq(m.comments.length, 0, "blank discarded");
    const kept = comment(doc, "Outro.", "Check this."); m.cardClosed(kept.id);
    eq(m.comments.map((x) => x.id), [kept.id], "written kept");
  }
  { // from selection
    const doc = make("", "One two three."), m = cm(doc);
    const r = range(doc, "right", "two");
    doc.updateSelection("right", "two", r);
    await m.addForSelection();
    eq(m.comments.length, 1, "selection count"); eq(m.comments[0]?.range, r, "selection range"); eq(m.comments[0]?.side, "right", "selection side");
  }
  { // insert before
    const doc = make("", "Intro. Target sentence. Outro.");
    const c = comment(doc, "Target sentence.");
    await set(doc, "right", "A brand new opening. Intro. Target sentence. Outro.");
    eq(anchored(doc, c), "Target sentence.", "insert before"); ok(!c.isDetached, "insert before attached");
  }
  { // insert after; typing against the ends
    const doc = make("", "Intro. Target sentence. Outro.");
    const c = comment(doc, "Target sentence."); const before = { location: c.range.location, length: c.range.length };
    await set(doc, "right", doc.rightText + " And an ending.");
    eq({ location: c.range.location, length: c.range.length }, before, "insert after");
    await set(doc, "right", "Intro. XTarget sentence.Y Outro. And an ending.");
    eq(anchored(doc, c), "Target sentence.", "no stretch");
  }
  { // edit inside
    const doc = make("", "Hello brave world");
    const c = comment(doc, "brave");
    await set(doc, "right", "Hello braXve world");
    eq(anchored(doc, c), "braXve", "edited inside"); eq(c.quote, "braXve", "quote"); eq(c.originalQuote, "brave", "original quote");
    await set(doc, "right", "Hello aXve world");
    ok(!c.isDetached, "partial delete attached"); eq(anchored(doc, c), "aXve", "partial delete");
  }
  { // delete detaches, undo reattaches
    const doc = make("", "Keep this. Delete this sentence. Keep that."), m = cm(doc);
    const c = comment(doc, "Delete this sentence.", "Too wordy.");
    await set(doc, "right", "Keep this.  Keep that.");
    ok(c.isDetached, "detached"); eq(m.comments.map((x) => x.id), [c.id], "still listed"); eq(c.body, "Too wordy.", "body");
    eq(c.snippet, "Delete this sentence.", "snippet"); eq(m.marks("right").length, 0, "not painted");
    ok(!m.navigable.includes(c), "not navigable");
    await set(doc, "right", "Keep this. Delete this sentence. Keep that.");
    ok(!c.isDetached, "reattached"); eq(anchored(doc, c), "Delete this sentence.", "reattached anchor");
  }
  { // other occurrences don't reattach
    const doc = make("", "alpha beta gamma");
    const c = comment(doc, "beta");
    await set(doc, "right", "alpha  gamma"); ok(c.isDetached, "occ detached");
    await set(doc, "right", "alpha  gamma delta"); ok(c.isDetached, "occ still detached");
    await set(doc, "right", "beta alpha  gamma delta"); ok(!c.isDetached, "occ came back"); eq(anchored(doc, c), "beta", "occ anchor");
  }
  { // replacing the passage
    const doc = make("", "An introductory paragraph. A pivotal sentence. A closing paragraph."), m = cm(doc);
    const c = comment(doc, "A pivotal sentence.");
    doc.replace(c.range, "right", "A plain one."); await m.settled();
    ok(!c.isDetached, "rewrite attached"); eq(anchored(doc, c), "A plain one.", "rewrite anchor");
    await set(doc, "right", "Something else entirely, and much longer than before.");
    ok(c.isDetached, "paste over detaches"); eq(m.marks("right").length, 0, "paste over unpainted");
  }
  { // clearing pasted text
    const doc = make("Left side.", "Some pasted text."), m = cm(doc);
    const c = comment(doc, "pasted");
    doc.clear("right"); await m.settled();
    eq(m.comments.map((x) => x.id), [c.id], "clear keeps"); ok(c.isDetached, "clear detaches");
  }
  { // swapping
    const doc = make("Left original words.", "Right changed passage here."), m = cm(doc);
    const right = comment(doc, "changed passage"); const left = comment(doc, "original", "n", "left");
    doc.swapSides(); await m.settled();
    eq(right.side, "left", "swap right->left"); eq(left.side, "right", "swap left->right");
    eq(anchored(doc, right), "changed passage", "swap anchor r"); eq(anchored(doc, left), "original", "swap anchor l");
    eq(m.marks("left").map((c) => c.id), [right.id], "swap marks");
    // an edit queued before the swap still lands on the right comments
    await set(doc, "left", "XX " + doc.leftText);
    eq(anchored(doc, right), "changed passage", "edit after swap");
  }
  { // resolved
    const doc = make("", "One. Two. Three."), m = cm(doc);
    const c = comment(doc, "Two.");
    m.setResolved(c.id, true);
    eq(m.comments.length, 1, "resolved listed"); eq(m.openCount, 0, "open count"); eq(m.marks("right").length, 0, "resolved unpainted");
    m.setShowsResolved(true); eq(m.marks("right").map((x) => x.isResolved), [true], "resolved shown");
    m.setShowsResolved(false); m.reveal(c.id);
    eq(m.marks("right").map((x) => x.id), [c.id], "revealed painted"); eq(doc.selectionRequest?.range, c.range, "revealed selected");
  }
  { // next / previous
    const doc = make("Left one.", "First. Second. Third."), m = cm(doc);
    const third = comment(doc, "Third."), first = comment(doc, "First."), left = comment(doc, "one", "n", "left"), resolved = comment(doc, "Second.");
    m.setResolved(resolved.id, true);
    m.showNext(); eq(m.presented?.id, left.id, "next 1");
    m.showNext(); eq(m.presented?.id, first.id, "next 2");
    m.showNext(); eq(m.presented?.id, third.id, "next 3 skips resolved");
    m.showNext(); eq(m.presented?.id, left.id, "wraps");
    m.showPrevious(); eq(m.presented?.id, third.id, "previous");
  }
  { // hover never replaces a pinned card; delete closes
    const doc = make("", "One. Two."), m = cm(doc);
    const a = comment(doc, "One."), b = comment(doc, "Two.");
    m.present(a.id, true); m.present(b.id, false); eq(m.presented?.id, a.id, "pinned stays");
    m.reveal(b.id); m.delete(b.id); eq(m.presented, undefined, "delete closes"); eq(m.comments.length, 1, "deleted");
  }
  { // sessions snapshot / restore
    const doc = make("Left text.", "Right passage here. And more."), m = cm(doc);
    const c = comment(doc, "passage here"); m.setResolved(c.id, true); m.setShowing(true);
    const snap = JSON.parse(JSON.stringify(m.snapshot()));
    const doc2 = make("Left text.", "New line. Right passage here. And more."), m2 = cm(doc2);
    await m2.restore(snap);
    eq(m2.comments.length, 1, "restore count"); eq(anchored(doc2, m2.comments[0]), "passage here", "restore anchor");
    ok(m2.comments[0].isResolved && m2.isShowing, "restore flags");
    eq(Object.keys(snap.comments[0]).sort(), ["body", "created", "edited", "id", "isDetached", "isResolved", "length", "location", "originalQuote", "quote", "side"], "CommentState keys");
  }
  // Saved with files
  const info = await window.diffactly.app.info();
  const dir = `${info.temp}/CommentTests-${Date.now()}`;
  await window.diffactly.fs.mkdir(dir);
  const write = async (text, name) => { const p = `${dir}/${name}`; await window.diffactly.fs.writeText(p, text); return p; };
  const Store = cm(W.tabs[0].doc).store.constructor;
  const store = new Store(Promise.resolve(`${dir}/Comments.json`));
  const withStore = (doc) => { cm(doc).store = store; return doc; };
  {
    const file = await write("Intro.\nThe claim we make.\nA sentence to cut.\nOutro.\n", "essay.txt");
    const first = withStore(make("", "")); await first.open(file, "right"); await cm(first).settled();
    const kept = comment(first, "The claim we make.", "Needs a source."); const gone = comment(first, "A sentence to cut.", "Cut this?");
    cm(first).setResolved(gone.id, true); cm(first).saveFileComments();
    await write("A new first line.\nIntro.\nThe claim we make.\nOutro.\n", "essay.txt");
    const second = withStore(make("", "")); await second.open(file, "right"); await cm(second).settled();
    eq(cm(second).comments.map((c) => c.id).sort(), [kept.id, gone.id].sort(), "reopened ids");
    const r = cm(second).comment(kept.id); eq(r?.body, "Needs a source.", "reopened body"); eq(r && anchored(second, r), "The claim we make.", "reopened anchor");
    const d = cm(second).comment(gone.id); ok(d?.isDetached && d?.isResolved, "reopened detached+resolved"); eq(d?.snippet, "A sentence to cut.", "reopened snippet");
  }
  {
    const a = await write("Alpha text here.", "a.txt"), b = await write("Beta text here.", "b.txt");
    const doc = withStore(make("", "")), m = cm(doc);
    await doc.open(a, "left"); await m.settled();
    const c = comment(doc, "Alpha", "n", "left");
    await doc.open(b, "left"); await m.settled();
    eq(m.comments.length, 0, "taken away");
    eq((await store.comments(a)).map((x) => x.id), [c.id], "saved with a");
    await doc.open(a, "left"); await m.settled();
    eq(m.comments.map((x) => x.id), [c.id], "back with a"); eq(m.comments[0] && anchored(doc, m.comments[0]), "Alpha", "back anchor");
  }
  {
    const file = `${dir}/x.md`;
    const store = new Store(Promise.resolve(`${dir}/Other.json`));
    const saved = { id: "ID1", body: "Note", quote: "q", originalQuote: "q0", location: 4, isResolved: true, isDetached: false, createdAt: "1970-01-01T00:16:40Z", editedAt: "1970-01-01T00:33:20Z" };
    await store.save([saved], file); eq(await store.comments(file), [saved], "store round trip");
    await store.save([], file); eq(await store.all(), {}, "empty file removed");
  }
  await window.diffactly.fs.remove(dir);
  while (W.tabs.length > 1) W.closeTab(W.tabs[W.tabs.length - 1].id);
  if (failures.length) throw new Error("FAILED:\n" + failures.join("\n"));
  return "comments: all behaviours pass";
})()
