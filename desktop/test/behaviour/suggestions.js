(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const byText = (sel, text, root) => $$(sel, root).find((e) => e.textContent.trim() === text);
  const W = window.__diffactly.model;
  const Doc = W.doc.constructor;
  localStorage.setItem("rewrite.secondPassMode", JSON.stringify("off"));
  const SM = (doc) => doc.features.find((f) => "compared" in f && "presented" in f);
  const RH = (doc) => doc.features.find((f) => "records" in f && "takeRewrites" in f);
  const failures = [];
  const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) failures.push(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };
  const ok = (v, msg) => { if (!v) failures.push(msg); };
  const make = (left, right) => { const tab = W.newTab(new Doc(left, right, false)); tab.doc.mode = "edit"; return tab.doc; };
  const range = (doc, side, s) => ({ location: doc.text(side).indexOf(s), length: s.length });
  const sub = (doc, side, r) => doc.text(side).slice(r.location, r.location + r.length);
  const settle = async (doc) => { await SM(doc).settled(); await sleep(10); await SM(doc).settled(); };
  const set = async (doc, side, text) => { doc.setText(text, side); await settle(doc); };
  const waitFor = async (cond, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (cond()) return true; await sleep(50); } failures.push("timed out: " + what); return false; };

  // Get the AISuggestion class from a setup started by the menu command path (no provider yet: setups still work).
  let S;
  {
    const doc = make("", "Intro. A pivotal sentence. Outro.");
    const m = SM(doc);
    const r = range(doc, "right", "A pivotal sentence.");
    doc.updateSelection("right", "A pivotal sentence.", r);
    await sleep(50);
    // The toolbar's AI menu → "Humanize Selection with Options…"
    $$(".toolbar .menu-button").find((b) => b.textContent.includes("AI")).querySelector(".menu-arrow").click();
    await sleep(100);
    byText(".popup-menu .menu-item", "Humanize Selection with Options…").click();
    await waitFor(() => m.suggestions.length === 1, "setup from menu");
    const s = m.suggestions[0];
    S = s.constructor;
    eq(s.status, "configuring", "setup status");
    eq(s.job, undefined, "setup sends nothing");
    eq(s.settings, undefined, "setup has no settings");
    ok(!s.isReady, "setup not ready");
    eq(m.presented?.id, s.id, "setup card opens");
    eq(m.marks("right").map((x) => x.style), ["pending"], "setup mark pending");
    eq(await m.accept(s.id), false, "setup can't be accepted");
    eq(r, s.range, "setup range");
    await sleep(200);
    ok(!!document.querySelector(".suggestion-card") && document.querySelector(".suggestion-card").textContent.includes("Suggestion Settings"), "setup card shown");
    ok(document.querySelector(".suggestion-card").textContent.includes("Add an AI provider in Settings first."), "setup blocker without a provider");
    // Dismissing drops a setup.
    m.cardClosed(s.id);
    eq(m.suggestions.length, 0, "dismissed setup removed");
    W.closeTab();
  }

  const suggest = (doc, passage, replacement, side = "right", present = true) => {
    const s = new S(side, range(doc, side, passage), passage, "ready");
    s.replacement = replacement; s.isComplete = true;
    SM(doc).add(s, present);
    return s;
  };
  const answer = (s, text, label = "Humanize", finish = true) => {
    const token = s.beginAnswer(label);
    if (text !== null) s.updateAnswer(token, (a) => { a.replacement = text; });
    if (!finish) return token;
    s.updateAnswer(token, (a) => { a.isComplete = true; a.duration = 3; a.status = text === null ? { failed: "Offline" } : text === "" ? { failed: "The model returned no text." } : "ready"; });
    s.answerFinished(token);
    return token;
  };

  // MARK: Accepting and rejecting
  {
    const doc = make("", "First paragraph.\n\nA pivotal sentence that underscores things.\n\nLast paragraph."), m = SM(doc);
    const s = suggest(doc, "A pivotal sentence that underscores things.", "A plain sentence.");
    eq(m.presented?.id, s.id, "card opens");
    eq(m.marks("right").map((x) => x.style), ["ready"], "ready mark");
    eq(m.marks("left"), [], "no left marks");
    eq(await m.accept(s.id), true, "accept");
    eq(doc.rightText, "First paragraph.\n\nA plain sentence.\n\nLast paragraph.", "only the passage replaced");
    eq(m.suggestions.length, 0, "accepted removed"); eq(m.presented, undefined, "card closed after accept");
    eq(sub(doc, "right", doc.selectionRequest.range), "A plain sentence.", "new text selected");
    W.closeTab();
  }
  {
    const doc = make("", "Keep this exact sentence."), m = SM(doc);
    const s = suggest(doc, "exact sentence", "different words");
    m.reject(s.id);
    eq(doc.rightText, "Keep this exact sentence.", "reject keeps"); eq(m.suggestions.length, 0, "rejected gone");
    // An answer set directly becomes V1.
    const t = suggest(doc, "exact sentence", "precise line");
    answer(t, "plain line");
    eq(t.versions.map((v) => v.text), ["precise line", "plain line"], "direct answer becomes V1");
    W.closeTab();
  }
  {
    const doc = make("", "One. Two. Three."), m = SM(doc);
    const s = new S("right", range(doc, "right", "Two."), "Two.");
    s.replacement = "Half an answ";
    m.add(s);
    ok(!s.isReady, "pending not ready"); eq(await m.accept(s.id), false, "pending can't be accepted");
    eq(m.marks("right")[0].style, "pending", "pending style");
    W.closeTab();
  }
  {
    const doc = make("", "Alpha beta gamma delta."), m = SM(doc);
    const first = suggest(doc, "beta gamma", "x"), second = suggest(doc, "gamma delta", "y");
    eq(m.suggestions.map((x) => x.id), [second.id], "new replaces overlapping"); eq(first.job, undefined, "replaced cancelled");
    W.closeTab();
  }
  {
    const doc = make("", "One leverages. Two delves. Three stays."), m = SM(doc);
    suggest(doc, "One leverages.", "One uses."); suggest(doc, "Two delves.", "Two digs.");
    const pending = new S("right", range(doc, "right", "Three stays."), "Three stays.");
    m.add(pending, false);
    await m.acceptAll(); await settle(doc);
    eq(doc.rightText, "One uses. Two digs. Three stays.", "accept all");
    eq(m.suggestions.map((x) => x.id), [pending.id], "unfinished stay");
    eq(sub(doc, "right", pending.range), "Three stays.", "and still point at their passage");
    W.closeTab();
  }
  // MARK: Following the passage
  {
    const doc = make("", "Intro. Target sentence here. Outro."), m = SM(doc);
    const s = suggest(doc, "Target sentence here.", "Better sentence.");
    await set(doc, "right", "A new opening line. Intro. Target sentence here. Outro.");
    eq(sub(doc, "right", s.range), "Target sentence here.", "follows insert");
    await set(doc, "right", doc.rightText + " And an ending.");
    eq(s.status, "ready", "still ready");
    eq(await m.accept(s.id), true, "accept after edits");
    eq(doc.rightText, "A new opening line. Intro. Better sentence. Outro. And an ending.", "accepted in place");
    W.closeTab();
  }
  {
    const doc = make("", "Intro. Target sentence here. Outro."), m = SM(doc);
    const s = suggest(doc, "Target sentence here.", "Better sentence.");
    await set(doc, "right", "Intro. Target phrase here. Outro.");
    eq(s.status, "stale", "edited → stale"); eq(m.marks("right")[0].style, "stale", "stale mark");
    eq(await m.accept(s.id), false, "stale can't be accepted");
    await set(doc, "right", "Intro. Target sentence here. Outro.");
    eq(s.status, "ready", "undo brings it back");
    W.closeTab();
  }
  {
    const doc = make("Left text.", "Right passage here."), m = SM(doc);
    const s = suggest(doc, "passage", "section");
    doc.swapSides(); await settle(doc);
    eq(s.side, "left", "travels with text"); eq(sub(doc, "left", s.range), "passage", "swap range");
    doc.clear("left"); await settle(doc);
    eq(m.suggestions.length, 0, "clearing drops");
    W.closeTab();
  }
  {
    const doc = make("", "Keep. Change me. Keep."), m = SM(doc);
    const s = suggest(doc, "Change me.", "Changed.");
    eq(m.textApplying(s), "Keep. Changed. Keep.", "preview text"); eq(doc.rightText, "Keep. Change me. Keep.", "preview doesn't apply");
    W.closeTab();
  }
  // MARK: Versions
  {
    const doc = make("", "Keep. Change me. Keep."), m = SM(doc);
    const s = new S("right", range(doc, "right", "Change me."), "Change me.");
    m.add(s);
    answer(s, "First try.", "Humanize · Light");
    eq(s.versionCount, 1, "one version");
    answer(s, "Second try.", "Humanize · Strong");
    eq(s.versions.map((v) => v.text), ["First try.", "Second try."], "two versions"); eq(s.shownVersionNumber, 2, "newest shown");
    s.showVersionNumber(1);
    eq(s.replacement, "First try.", "V1 shown"); eq(s.label, "Humanize · Light", "V1 label"); ok(s.isReady, "V1 ready");
    eq(m.textApplying(s), "Keep. First try. Keep.", "compare shows V1");
    eq(await m.accept(s.id), true, "accept V1"); eq(doc.rightText, "Keep. First try. Keep.", "V1 accepted");
    W.closeTab();
  }
  {
    const doc = make("", "One. Two. Three."), m = SM(doc);
    const s = new S("right", range(doc, "right", "Two."), "Two.");
    m.add(s);
    answer(s, "2."); answer(s, null);
    eq(s.status, { failed: "Offline" }, "failure on show"); eq(s.versionCount, 2, "failure listed"); eq(s.shownVersionNumber, 2, "failure numbered");
    s.showVersionNumber(1);
    eq(s.status, "ready", "V1 back"); eq(s.attemptStatus, { failed: "Offline" }, "attempt failed");
    s.showVersion(undefined); eq(s.status, { failed: "Offline" }, "failure again");
    s.showVersionNumber(1);
    eq(await m.accept(s.id), true, "accept after failure"); eq(doc.rightText, "One. 2. Three.", "accepted V1");
    W.closeTab();
  }
  {
    const s = new S("right", { location: 0, length: 4 }, "Text");
    answer(s, "V1 text");
    const token = answer(s, "Half", "Humanize", false);
    eq(s.status, "drafting", "writing"); eq(s.shownVersionNumber, 2, "writing is V2");
    s.showVersionNumber(1);
    eq(s.replacement, "V1 text", "earlier while writing"); ok(s.isReady, "earlier acceptable"); eq(s.attemptStatus, "drafting", "attempt drafting");
    s.updateAnswer(token, (a) => { a.replacement = "Half and the rest"; });
    eq(s.replacement, "V1 text", "stream behind");
    s.updateAnswer(token, (a) => { a.isComplete = true; a.status = "ready"; });
    s.answerFinished(token);
    eq(s.versions.map((v) => v.text), ["V1 text", "Half and the rest"], "filed"); eq(s.shownVersionNumber, 1, "pick stays"); eq(s.attemptStatus, undefined, "no attempt");
    s.showVersionNumber(2); eq(s.replacement, "Half and the rest", "V2");

    const c = new S("right", { location: 0, length: 4 }, "Text");
    answer(c, "Kept");
    const t2 = answer(c, "Unfinish", "Humanize", false);
    ok(c.canDiscardAttempt, "can discard");
    c.discardAttempt();
    eq([c.status, c.replacement, c.versionCount], ["ready", "Kept", 1], "discarded");
    c.updateAnswer(t2, (a) => { a.replacement = "Late"; }); c.answerFinished(t2);
    eq([c.replacement, c.versionCount], ["Kept", 1], "late update ignored");

    const r = new S("right", { location: 0, length: 4 }, "Text");
    const old = answer(r, "Old", "Humanize", false); answer(r, "New", "Humanize", false);
    r.updateAnswer(old, (a) => { a.replacement = "Old, later"; });
    eq(r.replacement, "New", "replaced request can't write");

    const v = new S("right", { location: 0, length: 4 }, "Text");
    answer(v, "first");
    for (let i = 2; i <= S.versionLimit; i++) answer(v, `answer ${i}`);
    const tok = answer(v, "newest", "Humanize", false);
    v.showVersionNumber(1);
    v.updateAnswer(tok, (a) => { a.isComplete = true; a.status = "ready"; }); v.answerFinished(tok);
    eq(v.versions.length, S.versionLimit, "capped"); eq(v.versions[0].text, "first", "on show kept");
    ok(!v.versions.some((x) => x.text === "answer 2"), "oldest other dropped"); eq(v.versions[v.versions.length - 1].text, "newest", "newest last");
  }
  {
    const doc = make("", "Intro. Target sentence here. Outro."), m = SM(doc);
    const s = new S("right", range(doc, "right", "Target sentence here."), "Target sentence here.");
    m.add(s);
    answer(s, "Better sentence."); answer(s, "Stream", "Humanize", false);
    s.showVersionNumber(1);
    await set(doc, "right", "Intro. Target phrase here. Outro.");
    eq(s.status, "stale", "stale while hidden stream");
    await set(doc, "right", "Intro. Target sentence here. Outro.");
    eq(s.status, "ready", "back ready"); eq(s.attemptStatus, undefined, "hidden stream dropped"); eq(s.versionCount, 1, "one version left");
    eq(await m.accept(s.id), true, "accept"); eq(doc.rightText, "Intro. Better sentence. Outro.", "accepted");
    W.closeTab();
  }
  // MARK: Setups
  {
    const doc = make("", "One leverages. Two delves. Three stays."), m = SM(doc);
    suggest(doc, "One leverages.", "One uses.");
    const setup = new S("right", range(doc, "right", "Two delves."), "Two delves.", "configuring");
    m.add(setup);
    await m.acceptAll(); await settle(doc);
    eq(doc.rightText, "One uses. Two delves. Three stays.", "setup not accepted");
    eq(m.suggestions.map((x) => x.id), [setup.id], "setup stays"); eq(sub(doc, "right", setup.range), "Two delves.", "setup follows");
    m.rejectAll(); eq(m.suggestions.length, 0, "reject all");
    const ready = suggest(doc, "Three stays.", "3.");
    m.cardClosed(ready.id); eq(m.suggestions.map((x) => x.id), [ready.id], "closing keeps a written one"); eq(m.presented, undefined, "closed");
    // Edits inside a setup keep it and follow the passage.
    m.rejectAll();
    const s2 = new S("right", range(doc, "right", "Two delves."), "Two delves.", "configuring");
    m.add(s2);
    await set(doc, "right", "New start. One uses. Two delves. Three stays.");
    eq(sub(doc, "right", s2.range), "Two delves.", "setup follows insert");
    await set(doc, "right", "New start. One uses. Two dove. Three stays.");
    eq(s2.status, "configuring", "setup survives edit"); eq(sub(doc, "right", s2.range), "Two dove.", "setup follows edit");
    eq(m.marks("right").map((x) => x.style), ["accepted", "pending"], "history + setup marks");
    W.closeTab();
  }
  // MARK: Refinements
  const passage = "The study was pivotal. It showed a clear effect. Results were robust.";
  const refDoc = () => make("", `Intro.\n\n${passage}\n\nOutro.`);
  const withAnswers = (doc, answers) => {
    const s = new S("right", range(doc, "right", passage), passage, "ready");
    SM(doc).add(s, false);
    for (const t of answers) answer(s, t, "Test");
    return s;
  };
  const vr = (s, t) => ({ location: s.replacement.indexOf(t), length: t.length });
  {
    const doc = refDoc(), m = SM(doc);
    const s = withAnswers(doc, ["The study mattered. It showed a strong effect. Results held."]);
    const part = s.addRefinement(vr(s, "It showed a strong effect."));
    eq(part.original, "It showed a strong effect.", "part original");
    eq(s.composedReplacement, "The study mattered. It showed a strong effect. Results held.", "unchanged until answered");
    answer(part, "The effect was plain to see.");
    eq(s.composedReplacement, "The study mattered. The effect was plain to see. Results held.", "part composed");
    eq(await m.accept(s.id), true, "accept with part");
    eq(doc.rightText, "Intro.\n\nThe study mattered. The effect was plain to see. Results held.\n\nOutro.", "part accepted");
    W.closeTab();
  }
  {
    const doc = refDoc(), m = SM(doc);
    const s = withAnswers(doc, ["V one. Sentence A1. Tail one.", "V two. Sentence A2. Tail two."]);
    const part = s.addRefinement(vr(s, "V two. Sentence A2."));
    answer(part, "First pick."); answer(part, "Second pick."); answer(part, "Third pick.");
    eq(part.versionCount, 3, "part versions");
    part.showVersionNumber(1);
    eq(s.composedReplacement, "First pick. Tail two.", "part pick");
    s.showVersionNumber(1);
    eq(s.refinements.length, 0, "V1 has no parts"); eq(s.composedReplacement, "V one. Sentence A1. Tail one.", "V1 composed");
    eq(s.refinementCount(s.versions[1].id), 1, "V2 count");
    s.showVersionNumber(2);
    eq(s.refinements.map((x) => x.id), [part.id], "V2 parts back"); eq(m.textApplying(s), "Intro.\n\nFirst pick. Tail two.\n\nOutro.", "compare combination");
    W.closeTab();
  }
  {
    const doc = refDoc();
    const s = withAnswers(doc, ["One. Two. Three."]);
    const part = s.addRefinement(vr(s, "Two."));
    answer(part, "Deux.");
    eq(s.composedReplacement, "One. Deux. Three.", "deux");
    part.usesParentWording = true; eq(s.composedReplacement, "One. Two. Three.", "keep wording");
    part.usesParentWording = false; s.removeRefinement(part);
    eq([s.refinements.length, s.composedReplacement], [0, "One. Two. Three."], "removed part");

    const p2 = s.addRefinement(vr(s, "Two."));
    eq(s.addRefinement(vr(s, "One. Two.")), undefined, "overlap refused");
    eq(s.addRefinement({ location: 4, length: 1 }), undefined, "whitespace refused");
    answer(p2, "A much longer second sentence.");
    const composed = s.composedReplacement;
    eq(composed, "One. A much longer second sentence. Three.", "longer");
    const three = { location: composed.indexOf("Three."), length: 6 };
    eq(s.versionRangeForComposed(three), vr(s, "Three."), "traced back");
    eq(s.composedRangeForVersion(vr(s, "Three.")), three, "traced forward");
    eq(s.versionRangeForComposed({ location: composed.indexOf("longer"), length: 6 }), undefined, "inside part");
    ok(!!s.addRefinement(vr(s, "Three.")), "second part");
    eq(s.refinements.map((x) => x.original), ["Two.", "Three."], "text order");
    W.closeTab();
  }
  {
    const doc = refDoc(), m = SM(doc);
    const s = withAnswers(doc, ["One. Two. Three."]);
    const part = s.addRefinement(vr(s, "Two."));
    answer(part, "Deux.");
    const token = part.beginAnswer("Again");
    part.updateAnswer(token, (a) => { a.replacement = "Zw"; });
    eq(s.composedReplacement, "One. Zw Three.", "new answer shows as written");
    ok(!s.isAcceptable, "not acceptable while part writes"); eq(await m.accept(s.id), false, "accept waits");
    part.showVersionNumber(1);
    ok(s.isAcceptable, "acceptable on finished pick"); eq(s.composedReplacement, "One. Deux. Three.", "deux again");
    W.closeTab();
  }
  {
    const doc = refDoc();
    const s = new S("right", range(doc, "right", passage), passage, "ready");
    s.replacement = "One. Two."; s.isComplete = true;
    SM(doc).add(s, false);
    eq(s.shownVersionNumber, undefined, "direct unnumbered");
    ok(!!s.addRefinement({ location: 5, length: 4 }), "refine direct");
    eq([s.shownVersionNumber, s.versions.map((v) => v.text)], [1, ["One. Two."]], "direct became V1");
    W.closeTab();
  }
  // MARK: History
  {
    const doc = make("", "Intro.\n\nA pivotal sentence.\n\nOutro."), m = SM(doc), h = RH(doc);
    const s = withAnswersOn(doc, "A pivotal sentence.", ["A plain one."]);
    eq(await m.accept(s.id), true, "accept for history");
    const rec = h.records[0];
    eq(rec.steps[0].original, "A pivotal sentence.", "history original"); eq(sub(doc, "right", rec.range), "A plain one.", "history range");
    eq(rec.steps[0].label, "Humanize · test", "history label");
    eq(m.marks("right").map((x) => x.style), ["accepted"], "accepted mark");
    await h.revert(rec.id); await settle(doc);
    eq(doc.rightText, "Intro.\n\nA pivotal sentence.\n\nOutro.", "reverted");
    eq(h.record(rec.id).text, "A pivotal sentence.", "history follows revert");
    eq(m.marks("right").map((x) => x.style), ["history"], "history mark");
    await h.showStep(1, rec.id); await settle(doc);
    eq(doc.rightText, "Intro.\n\nA plain one.\n\nOutro.", "step 1 again");
    W.closeTab();
  }
  function withAnswersOn(doc, p, answers) {
    const s = new S("right", range(doc, "right", p), p, "ready");
    SM(doc).add(s, false);
    for (const t of answers) answer(s, t, "Humanize · test");
    return s;
  }
  {
    const doc = make("", "Intro.\n\nFirst words.\n\nOutro."), m = SM(doc), h = RH(doc);
    eq(await m.accept(withAnswersOn(doc, "First words.", ["Second words."]).id), true, "first accept");
    await settle(doc);
    eq(await m.accept(withAnswersOn(doc, "Second words.", ["Third words, longer."]).id), true, "second accept");
    await settle(doc);
    eq(h.records.length, 1, "one record");
    eq([h.records[0].steps[0].original, ...h.records[0].steps.map((s) => s.rewrite)], ["First words.", "Second words.", "Third words, longer."], "texts kept");
    await h.revert(h.records[0].id); await settle(doc);
    eq(doc.rightText, "Intro.\n\nFirst words.\n\nOutro.", "back to first original");
    W.closeTab();
  }
  {
    const doc = make("", "One two. Three four."), m = SM(doc), h = RH(doc);
    await m.accept(withAnswersOn(doc, "Three four.", ["3 4."]).id); await settle(doc);
    await m.accept(withAnswersOn(doc, "One two. 3 4.", ["Everything new."]).id); await settle(doc);
    eq(h.records.length, 1, "wider carries");
    eq([h.records[0].steps[0].original, ...h.records[0].steps.map((s) => s.rewrite)], ["One two. Three four.", "One two. 3 4.", "Everything new."], "wider texts");
    W.closeTab();
  }
  {
    const doc = make("", "Intro.\n\nOld text.\n\nOutro."), m = SM(doc), h = RH(doc);
    await m.accept(withAnswersOn(doc, "Old text.", ["New text."]).id); await settle(doc);
    await set(doc, "right", "Added first. " + doc.rightText);
    eq(sub(doc, "right", h.records[0].range), "New text.", "history follows insert");
    await set(doc, "right", doc.rightText.replace("New text.", "New text, edited."));
    eq(h.records[0].text, "New text, edited.", "hand edit followed");
    await h.revert(h.records[0].id); await settle(doc);
    ok(doc.rightText.includes("\n\nOld text.\n\n"), "revert after hand edit");
    W.closeTab();
  }
  {
    const original = "Intro.\n\nOld text.\n\nOutro.";
    const doc = make("", original), m = SM(doc), h = RH(doc);
    await m.accept(withAnswersOn(doc, "Old text.", ["Quite different words here."]).id); await settle(doc);
    await set(doc, "right", original);
    eq(h.records[0] && h.records[0].text, "Old text.", "undo leaves history on the original");
    W.closeTab();
  }
  {
    const doc = make("", "Intro.\n\nOne. Two. Three.\n\nOutro."), m = SM(doc), h = RH(doc);
    const s = withAnswersOn(doc, "One. Two. Three.", ["Uno. Dos. Tres.", "Un. Deux. Trois."]);
    const part = s.addRefinement(vr(s, "Deux."));
    answer(part, "Zwei.");
    eq(await m.accept(s.id), true, "accept with part for reopen");
    eq(doc.rightText, "Intro.\n\nUn. Zwei. Trois.\n\nOutro.", "accepted combination");
    const reopened = await h.reopen(h.records[0].id); await settle(doc);
    eq(doc.rightText, "Intro.\n\nOne. Two. Three.\n\nOutro.", "reopen puts back");
    eq(h.records.length, 0, "step back to suggestion");
    eq(m.suggestions.map((x) => x.id), [reopened.id], "reopened listed");
    eq([reopened.versionCount, reopened.shownVersionNumber, reopened.composedReplacement], [2, 2, "Un. Zwei. Trois."], "reopened versions and part");
    eq(sub(doc, "right", reopened.range), "One. Two. Three.", "reopened range");
    eq(await m.accept(reopened.id), true, "accept again");
    await settle(doc);
    // Saved sessions
    const s2 = withAnswersOn(doc, "Outro.", ["One. Two. Three.", "Uno. Dos. Tres."]);
    s2.showVersionNumber(1);
    const p = s2.addRefinement(vr(s2, "Two.")); answer(p, "Deux."); answer(p, "Zwei."); p.showVersionNumber(1);
    const kept = s2.addRefinement(vr(s2, "Three.")); answer(kept, "Trois."); kept.usesParentWording = true;
    const sugState = JSON.parse(JSON.stringify(m.snapshot())), histState = JSON.parse(JSON.stringify(h.snapshot()));
    ok(typeof histState[0].steps[0].date === "string" && histState[0].steps[0].date.endsWith("Z"), "ISO dates");
    const restored = make("", doc.rightText), rm = SM(restored), rh = RH(restored);
    await rm.restore(sugState); await rh.restore(histState);
    const back = rm.suggestions[0];
    eq(back.shownVersionNumber, 1, "restored shown");
    eq(back.refinements.map((x) => x.original), ["Two.", "Three."], "restored parts");
    eq(back.refinements[0].versions.map((v) => v.text), ["Deux.", "Zwei."], "restored part versions");
    eq(back.refinements[0].shownVersionNumber, 1, "restored part pick"); ok(back.refinements[1].usesParentWording, "restored keep wording");
    eq(back.composedReplacement, "One. Deux. Three.", "restored combination");
    eq(back.refinementCount(back.versions[1].id), 0, "V2 no parts");
    const rec = rh.records[0];
    ok(!!rec && rec.steps[rec.steps.length - 1].suggestion, "restored history keeps suggestion");
    ok(!!(await rh.reopen(rec.id)), "restored history reopens");
    W.closeTab(); W.closeTab();
  }
  {
    const doc = make("", "Alpha one.\n\nBeta two.\n\nGamma three."), m = SM(doc), h = RH(doc);
    withAnswersOn(doc, "Alpha one.", ["A much longer alpha sentence."]); withAnswersOn(doc, "Gamma three.", ["G."]);
    await m.acceptAll(); await settle(doc);
    eq(doc.rightText, "A much longer alpha sentence.\n\nBeta two.\n\nG.", "accept all text");
    eq(h.on("right").map((r) => sub(doc, "right", r.range)), ["A much longer alpha sentence.", "G."], "accept all records");
    eq(h.on("right").map((r) => r.steps[0].original), ["Alpha one.", "Gamma three."], "accept all originals");
    W.closeTab();
  }
  // Selecting inside a finished suggestion offers that part (no model needed).
  {
    const doc = refDoc(), m = SM(doc);
    const s = withAnswers(doc, ["The study mattered. It showed a strong effect in practice. Results held."]);
    doc.updateSelection("right", "It showed a clear effect.", range(doc, "right", "It showed a clear effect."));
    $$(".toolbar .menu-button").find((b) => b.textContent.includes("AI")).querySelector(".menu-arrow").click();
    await sleep(100);
    byText(".popup-menu .menu-item", "Humanize Selection").click();
    await waitFor(() => m.presented?.id === s.id, "present existing");
    eq(m.suggestions.map((x) => x.id), [s.id], "passage suggestion stays");
    eq(s.versionCount, 1, "nothing sent");
    await sleep(300);
    ok(document.querySelector(".suggestion-text") && document.getSelection().toString() === "It showed a strong effect in practice.", "card selects the carried-over words: " + document.getSelection().toString());
    ok(!!byText(".suggestion-card button", "Rewrite Just This"), "rewrite just this offered");
    W.closeTab();
  }
  // Comment and suggestion cards: opening one on purpose closes the other; hovering never replaces a pinned one.
  {
    const doc = make("", "One comment here. Two suggestion here."), m = SM(doc);
    const cm = doc.features.find((f) => "showsResolved" in f && "snapshot" in f);
    const c = cm.add("right", range(doc, "right", "One comment here."), "Note.", false);
    const s = suggest(doc, "Two suggestion here.", "Two.");
    eq(m.presented?.id, s.id, "suggestion pinned");
    cm.present(c.id, false); eq(cm.presented, undefined, "hovered comment doesn't replace pinned suggestion");
    cm.present(c.id, true); eq(cm.presented?.id, c.id, "comment pinned"); eq(m.presented, undefined, "suggestion card closed");
    m.present(s.id, false); eq(m.presented, undefined, "hover suggestion doesn't replace pinned comment");
    m.present(s.id, true); eq(cm.presented, undefined, "comment closed by pinned suggestion");
    W.closeTab();
  }
  if (failures.length) throw new Error(failures.length + " failures:\n" + failures.join("\n"));
  return "all passed";
})()
