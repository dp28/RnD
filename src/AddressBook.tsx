import { Organise, suggestions, type Draft } from "./Organise";
import { directory } from "./book";
import { importSchema, planImport, type ImportFile } from "./bookImport";
import { useEffect, useState } from "react";
import { ChevronRight, LockKeyhole, Plus } from "lucide-react";
import { schemas, type Book, type Entry, type Table } from "./book";

type Editor = { table: Table; entry?: Entry; personal?: boolean };
function SheetSetup({
  personal,
  enabled,
  busy,
  check,
}: {
  personal: boolean;
  enabled: boolean;
  busy: boolean;
  check: () => void;
}) {
  return (
    <section className="sheet-setup" aria-label="Spreadsheet setup">
      <strong>
        {personal ? "Set up private gifts" : "Set up People & gifts"}
      </strong>
      <p>
        {personal
          ? "Your gift stays unsaved until your private spreadsheet is connected."
          : "Your household needs a shared spreadsheet for contacts, addresses and gifts."}
      </p>
      {enabled ? (
        <>
          <p>
            Sign in with the Google account you use for RnD. Allow access to
            files the app creates or you select. RnD will create a spreadsheet
            in your Drive and give its service account edit access.
          </p>
          <p>
            {personal
              ? "Only your RnD account will see these gifts in the app. Keep the file restricted in Drive."
              : "Everyone in your RnD household will see these records in the app."}{" "}
            The central Config file stores the link.
          </p>
          <a
            className="primary-button"
            href={
              "/api/setup?feature=" + (personal ? "private-gifts" : "people")
            }
            target="_blank"
            rel="noopener"
          >
            Create spreadsheet with Google ↗
          </a>
          <p>When Google finishes, return here to check the connection.</p>
        </>
      ) : (
        <p>
          Ask the app owner to enable Google setup or link{" "}
          {personal ? "your private spreadsheet" : "the shared spreadsheet"} in
          Config.
        </p>
      )}
      <button
        type="button"
        className="secondary-button"
        onClick={check}
        disabled={busy}
      >
        {busy ? "Checking…" : "Check connection"}
      </button>
    </section>
  );
}
export function AddressBook({ giftsPage }: { giftsPage: boolean }) {
  const [reviewed, markReviewed] = useState<string[]>([]);
  const [draft, organise] = useState<Draft>();
  const [tab, switchTab] = useState(
    new URLSearchParams(location.hash.split("?")[1]).get("review") === "groups"
      ? "Suggestions"
      : "People",
  );
  const [showPicker, picker] = useState(false);
  const [statusFilter, filter] = useState("All");
  const [groupFilter, chooseGroup] = useState("");

  const [book, setBook] = useState<Book>();
  const [needsPeople, setNeedsPeople] = useState<boolean>();
  const [onlyMe, setOnlyMe] = useState(false);
  const [selected, select] = useState("");
  const [query, search] = useState("");
  const [importing, setImporting] = useState(false);
  const [incoming, setIncoming] = useState<ImportFile>();
  const [receipt, setReceipt] = useState("");
  const [editor, edit] = useState<Editor>();
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [draft, selected, editor, importing]);
  const person = book?.People.find((p) => p.id === selected);
  async function load(change?: object, signal?: AbortSignal) {
    wait(true);
    report("");
    try {
      const response = await fetch("/api/book", {
        signal,
        cache: "no-store",
        ...(change
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(change),
            }
          : {}),
      });
      if (!response.ok) throw Error();
      const next: Book & { needsPeople?: boolean } = await response.json();
      if (next.needsPeople && !book && !change) {
        setNeedsPeople(!!next.setupEnabled);
        return;
      }
      if (!Array.isArray(next.People)) throw Error();
      setBook(next);
      if (!book && !giftsPage) {
        const params = new URLSearchParams(location.hash.split("?")[1]);
        const { people } = directory(next);
        const find = (key: string) =>
          people.filter((p) => p.name === params.get(key));
        const from = find("merge"),
          to = find("into");
        if (from.length === 1 && to.length === 1 && from[0].id !== to[0].id)
          organise({ person: from[0], merge: true, target: to[0].id });
      }
      if (!change && onlyMe && !next.privateGifts)
        report(
          "No private spreadsheet connected yet. Your draft is still here.",
        );
      return true;
    } catch {
      if (!signal?.aborted)
        report(
          change
            ? "Save could not be confirmed. Check your connection and reopen the book before retrying."
            : "Couldn’t open the address book. Check your connection and Google Sheets setup.",
        );
    } finally {
      if (!signal?.aborted) wait(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, []);
  const warning = error && <p role="alert">{error}</p>;
  if (!book && needsPeople !== undefined)
    return (
      <div className="book">
        <SheetSetup
          personal={false}
          enabled={needsPeople}
          busy={busy}
          check={async () => {
            if (!(await load()))
              report("No connection yet. Finish setup and try again.");
          }}
        />
        {warning}
      </div>
    );
  if (!book)
    return (
      <>
        {warning || "Opening address book…"}
        {error && (
          <button className="secondary-button" onClick={() => load()}>
            Retry
          </button>
        )}
      </>
    );
  const {
    resolve,
    visible,
    people: individuals,
    groups,
    group,
    aliases,
  } = directory(book);
  if (draft)
    return (
      <>
        {warning}
        <Organise
          book={book}
          busy={busy}
          draft={draft}
          cancel={() => organise(undefined)}
          save={async (cmd, id) => {
            if (await load(cmd)) {
              organise(undefined);
              if (draft.suggestion) {
                markReviewed([...reviewed, draft.suggestion]);
                setReceipt(
                  "Group saved. Review the next suggestion when ready.",
                );
              } else select(id);
              search("");
              if (draft.merge) history.replaceState(null, "", "#addresses");
            }
          }}
        />
      </>
    );
  if (importing) {
    let plan: ReturnType<typeof planImport> | undefined,
      problem = "";
    if (incoming) {
      try {
        plan = planImport(incoming, book);
      } catch (e) {
        problem = e instanceof Error ? e.message : "Review the file.";
      }
    }
    const count = plan
      ? plan.People.length + plan.Addresses.length + plan.Gifts.length
      : 0;
    const needsPrivate = incoming?.private && !book.privateGifts;
    return (
      <div className="book">
        <h3>Import people & gifts</h3>
        <label>
          Choose an RnD JSON file
          <input
            className="text-field"
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              setIncoming(undefined);
              report("");
              if (!file) return;
              if (file.size > 750000)
                return report("Choose a file under 750 KB.");
              wait(true);
              try {
                setIncoming(importSchema.parse(JSON.parse(await file.text())));
              } catch {
                report("Choose a valid RnD address book JSON file.");
              } finally {
                wait(false);
              }
            }}
          />
        </label>
        {problem && <p role="alert">{problem}</p>}
        {plan && incoming && (
          <>
            <strong>
              {incoming.private
                ? "Only me · Private gifts"
                : "Shared with everyone in this household"}
            </strong>
            <p>
              {plan.People.length} new people · {plan.Addresses.length}{" "}
              addresses · {plan.Gifts.length} gifts
            </p>
            {plan.matches.length > 0 && (
              <p>
                Link to existing contacts with matching names:{" "}
                {plan.matches.join(", ")}
              </p>
            )}
            <small>
              Existing records will stay unchanged. Previously imported records
              are skipped.
            </small>
            <details>
              <summary>Review additions</summary>
              {incoming.People.map((p) => {
                const id = plan.links.get(p.id);
                const items = [...plan.Addresses, ...plan.Gifts].filter(
                  (row) => row.personId === id,
                );
                if (!items.length && !plan.People.some((row) => row.id === id))
                  return null;
                return (
                  <div key={p.id} className="book-row">
                    <strong>{p.name}</strong>
                    {items.map((row) => (
                      <small key={row.id}>
                        {"address" in row
                          ? [row.address, row.country, row.start, row.end]
                              .filter(Boolean)
                              .join(" · ")
                          : [row.name, row.status, row.notes]
                              .filter(Boolean)
                              .join(" · ")}
                      </small>
                    ))}
                  </div>
                );
              })}
            </details>
            {needsPrivate && (
              <SheetSetup
                personal
                enabled={!!book.setupEnabled}
                busy={busy}
                check={() => load()}
              />
            )}
            {!count && <p>Nothing new to import.</p>}
          </>
        )}
        {warning}
        <div className="book-line">
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() => {
              setImporting(false);
              setIncoming(undefined);
              report("");
            }}
          >
            Cancel
          </button>
          <button
            className="primary-button"
            disabled={busy || !count || needsPrivate}
            onClick={async () => {
              if (incoming && (await load(incoming))) {
                setReceipt(
                  incoming.private
                    ? "Private gift import complete."
                    : "Shared import complete.",
                );
                setIncoming(undefined);
                setImporting(false);
                search("");
              }
            }}
          >
            {busy
              ? "Please wait…"
              : incoming?.private
                ? "Import privately"
                : "Import to shared book"}
          </button>
        </div>
      </div>
    );
  }
  if (editor) {
    const { table, entry, personal } = editor;
    const isPrivate = !!personal || (table === "Gifts" && !entry && onlyMe);
    const needsSetup = isPrivate && !book.privateGifts;
    const field = (
      key: string,
      label: string,
      type = "text",
      required = false,
    ) => {
      const props = {
        name: key,
        required,
        defaultValue: entry?.[key as keyof Entry] ?? "",
        className: "text-field",
      };
      return (
        <label>
          {label}
          {type === "textarea" ? (
            <textarea {...props} rows={3} />
          ) : (
            <input {...props} type={type} />
          )}
        </label>
      );
    };
    return (
      <form
        className="book"
        autoComplete="off"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || needsSetup) return;
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          const parsed = schemas[table].safeParse({
            ...fields,
            id: entry?.id ?? crypto.randomUUID(),
            personId: entry && "personId" in entry ? entry.personId : selected,
          });
          if (!parsed.success) return report(parsed.error.issues[0].message);
          if (
            await load({
              table,
              entry: parsed.data,
              private: isPrivate,
            })
          ) {
            if (table === "People") select(parsed.data.id);
            setOnlyMe(false);
            edit(undefined);
          }
        }}
      >
        <h3>
          {entry ? "Edit" : "Add"}{" "}
          {{ People: "person", Addresses: "address", Gifts: "gift" }[table]}
          {person && table !== "People" && " · " + person.name}
        </h3>
        {table === "People" ? (
          <>
            {field("name", "Name", "text", true)}
            {field("email", "Email (optional)", "email")}
            {field("phone", "Phone (optional)", "tel")}
          </>
        ) : table === "Addresses" ? (
          <>
            {field("address", "Full address", "textarea")}
            {field("country", "Country")}
            <div className="book-line">
              {field("start", "Start")}
              {field("end", "End")}
            </div>
          </>
        ) : (
          <>
            {field("name", "Gift", "text", true)}
            <label>
              Status
              <select
                className="text-field"
                name="status"
                defaultValue={
                  entry && "status" in entry ? entry.status : "Planned"
                }
              >
                <option>Planned</option>
                <option>Given</option>
              </select>
            </label>
            {field("date", "Gift date (optional)")}
            {field("notes", "Notes or occasion", "textarea")}
            {!entry && (
              <label>
                <input
                  type="checkbox"
                  name="personal"
                  checked={onlyMe}
                  disabled={busy}
                  onChange={(e) => {
                    setOnlyMe(e.target.checked);
                    report("");
                  }}
                />{" "}
                Only me
              </label>
            )}
          </>
        )}
        {table !== "People" && (
          <small>Dates can be blank, YYYY, YYYY-MM or YYYY-MM-DD.</small>
        )}
        {needsSetup ? (
          <SheetSetup
            personal
            enabled={!!book.setupEnabled}
            busy={busy}
            check={() => load()}
          />
        ) : (
          <small>
            {isPrivate
              ? "Only you can see this gift in RnD."
              : "Shared with everyone in this household."}
          </small>
        )}
        {warning}
        <div className="book-line">
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => {
              setOnlyMe(false);
              edit(undefined);
              report("");
            }}
          >
            Cancel
          </button>
          <button className="primary-button" disabled={busy || needsSetup}>
            {busy && !needsSetup ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    );
  }
  const allGifts = [
    ...book.Gifts.map((g) => ({ ...g, personal: false })),
    ...(book.privateGifts ?? []).map((g) => ({ ...g, personal: true })),
  ];
  const sorted = [...visible].sort((a, b) => a.name.localeCompare(b.name));
  const matches = (id: string) =>
    [...aliases(id), ...sorted.filter((p) => p.id === id)].some((p) =>
      p.name.toLowerCase().includes(query.trim().toLowerCase()),
    );
  const recipient = (id: string) =>
    !groupFilter ||
    id === groupFilter ||
    group(groupFilter)?.members.includes(id);
  const searchBox = (
    <>
      <input
        className="text-field"
        aria-label="Find a person or group"
        placeholder="Find a person or group"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {groups.length > 0 && (
        <select
          className="text-field"
          aria-label="Filter by group"
          value={groupFilter}
          onChange={(e) => chooseGroup(e.target.value)}
        >
          <option value="">All groups</option>
          {groups.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
    </>
  );
  const startGift = (id: string) => {
    select(id);
    picker(false);
    setOnlyMe(false);
    edit({ table: "Gifts" });
  };
  const giftList = (id: string) => {
    const gifts = allGifts.filter((g) => resolve(g.personId) === id);
    return (
      <>
        {["Planned", "Given"]
          .filter(
            (status) =>
              !giftsPage || statusFilter === "All" || status === statusFilter,
          )
          .map((status) => {
            const list = gifts
              .filter((g) => g.status === status)
              .sort((a, b) => b.date.localeCompare(a.date));
            if (!list.length) return null;
            return (
              <section key={status}>
                <small>
                  {status} · {list.length}
                </small>
                {list.map((g) => (
                  <button
                    className="book-row"
                    key={String(g.personal) + g.id}
                    onClick={() => {
                      if (draft.suggestion) {
                        markReviewed([...reviewed, draft.suggestion]);
                        setReceipt(
                          "Group saved. Review the next suggestion when ready.",
                        );
                      } else select(id);
                      edit({ table: "Gifts", entry: g, personal: g.personal });
                    }}
                  >
                    {g.personal && (
                      <>
                        <LockKeyhole size={13} /> Only me ·{" "}
                      </>
                    )}
                    {g.name}
                    <small>
                      {[g.date, g.notes].filter(Boolean).join(" · ")}
                    </small>
                  </button>
                ))}
              </section>
            );
          })}
      </>
    );
  };
  if (giftsPage) {
    const recipients = sorted.filter(
      (p) =>
        matches(p.id) &&
        recipient(p.id) &&
        (showPicker ||
          allGifts.some(
            (g) =>
              resolve(g.personId) === p.id &&
              (statusFilter === "All" || g.status === statusFilter),
          )),
    );
    return (
      <div className="book">
        <div className="book-line">
          <strong>{showPicker ? "Choose a recipient" : "By recipient"}</strong>
          <button
            className="primary-button"
            onClick={() => {
              search("");
              chooseGroup("");
              filter("All");
              picker(!showPicker);
            }}
          >
            {showPicker ? "Cancel" : "+ Add gift"}
          </button>
        </div>
        {searchBox}
        {!showPicker && (
          <div className="tabs">
            {["All", "Planned", "Given"].map((t) => (
              <button
                key={t}
                aria-pressed={statusFilter === t}
                onClick={() => filter(t)}
              >
                {t}
              </button>
            ))}
          </div>
        )}
        {!recipients.length && (
          <p>
            {showPicker
              ? "No matching recipients. Add people or groups in the address book."
              : "No gifts to show. Add a gift for a person or a group."}
          </p>
        )}
        {recipients.map((p) =>
          showPicker ? (
            <button
              className="book-row"
              key={p.id}
              onClick={() => startGift(p.id)}
            >
              {p.name}
              {group(p.id) && " · " + group(p.id)?.kind}
            </button>
          ) : (
            <article className="recipient" key={p.id}>
              <div className="book-line">
                <h2>
                  {p.name}
                  <small>{group(p.id)?.kind}</small>
                </h2>
                <button
                  className="secondary-button"
                  onClick={() => startGift(p.id)}
                >
                  + Gift
                </button>
              </div>
              {giftList(p.id)}
            </article>
          ),
        )}
      </div>
    );
  }
  if (!person) {
    const proposals =
      tab === "Suggestions"
        ? suggestions(book).filter((item) => !reviewed.includes(item.key))
        : [];
    const list = sorted.filter(
      (p) =>
        matches(p.id) &&
        recipient(p.id) &&
        (tab === "Groups" ? group(p.id) : !group(p.id)),
    );
    return (
      <div className="book">
        <div className="book-line">
          <button
            className="primary-button"
            onClick={() => edit({ table: "People" })}
          >
            <Plus size={16} />
            Add person
          </button>
          <button className="secondary-button" onClick={() => organise({})}>
            + New group
          </button>
          <button
            onClick={() => {
              setImporting(true);
              setReceipt("");
              report("");
            }}
          >
            Import file
          </button>
        </div>
        {receipt && <p role="status">{receipt}</p>}
        <div className="tabs">
          {["People", "Groups", "Suggestions"].map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                switchTab(t);
                search("");
                chooseGroup("");
              }}
            >
              {t}
            </button>
          ))}
        </div>
        {tab === "Suggestions" ? (
          <>
            <p>
              Review {proposals.length} possible families by current address or
              surname. Adjust the members before saving. No one is grouped
              automatically.
            </p>
            {proposals.map(({ key, label, names, draft }) => (
              <button
                key={key}
                className="book-row"
                onClick={() => organise({ ...draft, suggestion: key })}
              >
                <small>
                  {draft.kind} · {names.length} people
                </small>
                <strong>{label}</strong>
                <p>{names.join(" · ")}</p>Review →
              </button>
            ))}
            {!proposals.length && (
              <small>
                No more matches. Create a group to pick members yourself.
              </small>
            )}
          </>
        ) : (
          <>
            {searchBox}
            <small>
              {list.length} {tab.toLowerCase()}
            </small>
            <div>
              {list.map((p) => (
                <button
                  className="book-line book-row"
                  key={p.id}
                  onClick={() => select(p.id)}
                >
                  <span>
                    {p.name}
                    <small>
                      {group(p.id)
                        ? group(p.id)?.kind +
                          " · " +
                          group(p.id)?.members.length +
                          " members"
                        : groups
                            .filter((g) => group(g.id)?.members.includes(p.id))
                            .map((g) => g.name)
                            .join(" · ")}
                    </small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
            {!list.length && (
              <p>
                {tab === "Groups"
                  ? "Create a group or review Suggestions."
                  : "No matching people."}
              </p>
            )}
          </>
        )}
      </div>
    );
  }
  const current = group(selected);
  const linked = aliases(selected);
  const addresses = book.Addresses.filter(
    (a) => resolve(a.personId) === selected,
  ).sort((a, b) => b.start.localeCompare(a.start));
  return (
    <div className="book">
      <div className="book-line">
        <button onClick={() => select("")}>← Address book</button>
        <button
          className="secondary-button"
          onClick={() =>
            current
              ? organise({ person })
              : edit({ table: "People", entry: person })
          }
        >
          {current ? "Edit group" : "Edit contact"}
        </button>
      </div>
      <h2>{person.name}</h2>
      {linked.map((p) => (
        <div key={p.id}>
          Also known as {p.name}{" "}
          <small>{[p.email, p.phone].filter(Boolean).join(" · ")}</small>
        </div>
      ))}
      {current ? (
        <>
          <strong>
            {current.kind} · {current.members.length} members
          </strong>
          {individuals
            .filter((p) => current.members.includes(p.id))
            .map((p) => (
              <button
                className="book-row"
                key={p.id}
                onClick={() => select(p.id)}
              >
                {p.name}
                {book.Addresses.filter(
                  (a) => !a.end && resolve(a.personId) === p.id,
                ).map((a) => (
                  <small key={a.id}>
                    {[a.address, a.country].filter(Boolean).join(", ")}
                  </small>
                ))}
              </button>
            ))}
        </>
      ) : (
        <>
          <div className="tags">
            {groups
              .filter((g) => group(g.id)?.members.includes(selected))
              .map((g) => (
                <button key={g.id} onClick={() => select(g.id)}>
                  {g.name}
                </button>
              ))}
            <button onClick={() => organise({ members: [selected] })}>
              + Start group
            </button>
          </div>
          <div className="book-line">
            <button onClick={() => organise({ person, merge: true })}>
              Merge duplicate
            </button>
            {!linked.length &&
              !groups.some((g) => group(g.id)?.members.includes(selected)) && (
                <button onClick={() => organise({ person })}>
                  Convert to group
                </button>
              )}
          </div>
        </>
      )}

      {person.email && <a href={"mailto:" + person.email}>{person.email}</a>}
      {person.phone && <a href={"tel:" + person.phone}>{person.phone}</a>}
      <div className="book-line">
        <strong>Gifts</strong>
        <button
          className="primary-button"
          onClick={() => edit({ table: "Gifts" })}
        >
          + Add gift
        </button>
      </div>
      {giftList(selected)}
      <div className="book-line">
        <strong>Address history</strong>
        <button
          className="secondary-button"
          onClick={() => edit({ table: "Addresses" })}
        >
          + Add address
        </button>
      </div>
      {addresses.map((a) => (
        <button
          className="book-row"
          key={a.id}
          onClick={() => edit({ table: "Addresses", entry: a })}
        >
          {[a.address, a.country].filter(Boolean).join("\n")}
          <small>
            {[a.start && "From " + a.start, a.end && "Until " + a.end]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </button>
      ))}
      <small>Tap a gift or address to edit it.</small>
    </div>
  );
}
