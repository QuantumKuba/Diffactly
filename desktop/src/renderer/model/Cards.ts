// One card over the editors at a time: suggestion and comment cards share the
// space. Opening one on purpose closes the other's; merely pointing at a
// passage never replaces a card of the other kind that was opened on purpose
// (the macOS app does this in DiffDocument.presentComment and the editor).
type Holder = {
  /** Whether its card was opened on purpose; undefined when it shows none. */
  pinned(): boolean | undefined;
  close(): void;
};

const holders = new WeakMap<object, Map<string, Holder>>();

export function registerCard(doc: object, kind: string, holder: Holder) {
  let map = holders.get(doc);
  if (!map) { map = new Map(); holders.set(doc, map); }
  map.set(kind, holder);
}

/** Called before `kind` opens a card; false when it must not (pointing while another kind's card is pinned). */
export function claimCard(doc: object, kind: string, pinned: boolean): boolean {
  const others = [...(holders.get(doc) ?? new Map<string, Holder>())].filter(([k]) => k !== kind).map(([, h]) => h);
  if (!pinned && others.some((h) => h.pinned() === true)) return false;
  for (const h of others) if (h.pinned() !== undefined) h.close();
  return true;
}
