import { useState } from "react";
import { directory, groupKinds, type Book, type Group } from "./book";
type Person = Book["People"][number];
export type Draft = {
  suggestion?: string;
  person?: Person;
  merge?: boolean;
  target?: string;
  members?: string[];
  name?: string;
  kind?: Group["kind"];
};

export function suggestions(book: Book) {
  const { people, resolve, groups, group } = directory(book);
  const sets = new Map<string, Set<string>>();
  const add = (label: string, id: string) => {
    const set = sets.get(label) ?? new Set<string>();
    set.add(id);
    sets.set(label, set);
  };
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const surnames = new Map<string, string>();
  for (const p of people) {
    const words = p.name.split(/\s+/);
    if (words.length > 1) {
      const surname = words.at(-1)!;
      surnames.set(norm(surname), surname);
      add("surname:" + norm(surname), p.id);
    }
  }
  for (const a of book.Addresses)
    if (!a.end && a.address && people.some((p) => p.id === resolve(a.personId)))
      add(
        "address:" + norm(a.address) + " · " + norm(a.country),
        resolve(a.personId),
      );
  const result = [];
  for (const [key, set] of sets) {
    if (set.size < 2) continue;
    const family = key.startsWith("surname:");
    const label = family ? surnames.get(key.slice(8))! : key.slice(8);
    const kind = family
      ? ("Wider family" as const)
      : ("Nuclear family" as const);
    if (
      groups.some((p) => {
        const g = group(p.id)!;
        return (
          g.kind === kind && [...set].every((id) => g.members.includes(id))
        );
      })
    )
      continue;
    const person = family
      ? people.find(
          (p) =>
            norm(p.name) === norm(label + "s") &&
            !p.email &&
            !p.phone &&
            !directory(book).aliases(p.id).length &&
            !groups.some((g) => group(g.id)?.members.includes(p.id)),
        )
      : undefined;
    const members = [...set].filter((id) => id !== person?.id);
    const names = people
      .filter((p) => members.includes(p.id))
      .map((p) => p.name);
    result.push({
      key,
      label,
      names,
      draft: {
        kind,
        person,
        members,
        name:
          person?.name ??
          (family ? label + " family" : names.join(" & ").slice(0, 200)),
      },
    });
  }
  return result.sort((a, b) => a.key.localeCompare(b.key));
}

export function Organise({
  book,
  draft,
  save,
  cancel,
  busy,
}: {
  book: Book;
  draft: Draft;
  save: (cmd: object, id: string) => void;
  cancel: () => void;
  busy: boolean;
}) {
  const { people, group } = directory(book);
  const [id] = useState(() => draft.person?.id ?? crypto.randomUUID());
  const old = group(id);
  const [members, set] = useState(old?.members ?? draft.members ?? []);
  const [target, pick] = useState(draft.target ?? "");
  const [query, search] = useState("");
  const [kind, choose] = useState<Group["kind"]>(
    old?.kind ?? draft.kind ?? "Group",
  );
  const options = people
    .filter((p) => p.id !== id)
    .sort((a, b) => a.name.localeCompare(b.name));
  const matches = options.filter((p) =>
    p.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const destination = options.find((p) => p.id === target);
  const toggle = (who: string) =>
    set(
      members.includes(who)
        ? members.filter((m) => m !== who)
        : [...members, who],
    );
  return (
    <form
      className="book"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        const name = draft.merge
          ? draft.person!.name
          : String(new FormData(e.currentTarget).get("name")).trim();
        if (!name || (draft.merge && !destination)) return;
        save(
          {
            action: "organise",
            id,
            name,
            previous: book.organisation?.[id],
            value: draft.merge ? { kind: "Alias", target } : { kind, members },
          },
          draft.merge ? target : id,
        );
      }}
    >
      <h2>
        {draft.merge
          ? "Merge " + draft.person?.name + " into…"
          : old
            ? "Edit group"
            : draft.person
              ? "Convert contact to group"
              : "New family or group"}
      </h2>
      {draft.merge ? (
        <p>
          Keep one contact. Both names, contact details, addresses, memberships
          and gifts will stay linked. Private gifts stay private. This affects
          everyone and cannot be undone in the app.
        </p>
      ) : (
        <>
          <label>
            Group name
            <input
              className="text-field"
              name="name"
              required
              maxLength={200}
              defaultValue={draft.name ?? draft.person?.name}
            />
          </label>
          <label>
            Type
            <select
              className="text-field"
              value={kind}
              onChange={(e) => choose(e.target.value as Group["kind"])}
            >
              {groupKinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <small>
            Members can belong to several groups and live at different
            addresses. Membership is shared.
          </small>
          <strong>{members.length} selected</strong>
          <div className="tags">
            {options
              .filter((p) => members.includes(p.id))
              .map((p) => (
                <button type="button" key={p.id} onClick={() => toggle(p.id)}>
                  {p.name} ×
                </button>
              ))}
          </div>
        </>
      )}
      <input
        className="text-field"
        aria-label="Search contacts"
        placeholder="Search contacts"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {!draft.merge && matches.length > 0 && query.trim() && (
        <button
          className="secondary-button"
          type="button"
          onClick={() =>
            set([...new Set([...members, ...matches.map((p) => p.id)])])
          }
        >
          Select all {matches.length} matches
        </button>
      )}
      <div className="choices">
        {matches.map((p) => (
          <label key={p.id}>
            <input
              type={draft.merge ? "radio" : "checkbox"}
              checked={draft.merge ? target === p.id : members.includes(p.id)}
              onChange={() => (draft.merge ? pick(p.id) : toggle(p.id))}
            />
            {p.name}
          </label>
        ))}
      </div>
      <div className="book-line">
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={cancel}
        >
          Cancel
        </button>
        <button
          className="primary-button"
          disabled={busy || (!!draft.merge && !destination)}
        >
          {busy
            ? "Saving…"
            : draft.merge
              ? "Merge into " + (destination?.name ?? "contact")
              : "Save group"}
        </button>
      </div>
    </form>
  );
}
