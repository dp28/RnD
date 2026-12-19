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
export function AddressBook() {
  const [book, setBook] = useState<Book>();
  const [needsPeople, setNeedsPeople] = useState<boolean>();
  const [onlyMe, setOnlyMe] = useState(false);
  const [selected, select] = useState("");
  const [query, search] = useState("");
  const [editor, edit] = useState<Editor>();
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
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
            personId: selected,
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
  if (!person) {
    const people = book.People.filter((p) =>
      p.name.toLowerCase().includes(query.trim().toLowerCase()),
    ).sort((a, b) => a.name.localeCompare(b.name));
    return (
      <div className="book">
        <div className="book-line">
          <strong>
            {book.People.length}{" "}
            {book.People.length === 1 ? "person" : "people"}
          </strong>
          <button
            className="primary-button"
            onClick={() => edit({ table: "People" })}
          >
            <Plus size={16} />
            Add person
          </button>
        </div>
        {book.People.length > 0 && (
          <input
            className="text-field"
            aria-label="Find a person"
            placeholder="Find a person"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        )}
        {people.map((p) => (
          <button
            className="book-line book-row"
            key={p.id}
            onClick={() => select(p.id)}
          >
            {p.name}
            <ChevronRight size={16} />
          </button>
        ))}
        {!people.length && (
          <p>
            {query
              ? "No matching people."
              : "Add someone to start collecting gift ideas and keeping their address history."}
          </p>
        )}
      </div>
    );
  }
  const gifts = [
    ...book.Gifts.map((g) => ({ ...g, personal: false })),
    ...(book.privateGifts ?? []).map((g) => ({ ...g, personal: true })),
  ].filter((g) => g.personId === selected);
  const addresses = book.Addresses.filter((a) => a.personId === selected).sort(
    (a, b) => b.start.localeCompare(a.start),
  );
  return (
    <div className="book">
      <div className="book-line">
        <button onClick={() => select("")}>← All people</button>
        <button
          className="secondary-button"
          onClick={() => edit({ table: "People", entry: person })}
        >
          Edit contact
        </button>
      </div>
      <h3>{person.name}</h3>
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
      {["Planned", "Given"].map((status) => {
        const list = gifts
          .filter((g) => g.status === status)
          .sort((a, b) => b.date.localeCompare(a.date));
        return (
          <section key={status}>
            <small>
              {status} · {list.length}
            </small>
            {list.map((g) => (
              <button
                className="book-row"
                key={String(g.personal) + g.id}
                onClick={() =>
                  edit({ table: "Gifts", entry: g, personal: g.personal })
                }
              >
                {g.personal && (
                  <>
                    <LockKeyhole size={13} /> Only me ·{" "}
                  </>
                )}
                {g.name}
                <small>{[g.date, g.notes].filter(Boolean).join(" · ")}</small>
              </button>
            ))}
          </section>
        );
      })}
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
