import {
  lazy,
  Suspense,
  type FormEvent,
  useEffect,
  useState,
  useRef,
} from "react";
import {
  Search,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  BookOpen,
  LockKeyhole,
  Settings2,
  MapPin,
  ImagePlus,
  Star,
  Check,
  PenLine,
  X,
  ExternalLink,
} from "lucide-react";
import {
  today,
  iso,
  due,
  question,
  type Imported,
  imported,
  type Entry,
  type Question,
} from "./diary";
import { parseDiaryCSV, review } from "./diaryImport";
import { searchTerms, type DiaryMatch } from "./diarySearch";
import "./diary.css";

type Snapshot = {
  actor: string;
  connect?: boolean;
  enabled?: boolean;
  url: string;
  entry: Entry;
  dates: string[];
  questions: Question[];
  revision: string;
};
const setup = (feature: string) => "/api/setup?feature=" + feature;
async function api(
  date: string,
  actor?: string,
  body?: unknown,
  picker = "",
  search = false,
) {
  const params = new URLSearchParams({
    date,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  if (search) params.set("search", "1");
  if (picker) params.set("picker", picker);
  const r = await fetch("/api/diary?" + params, {
    cache: "no-store",
    redirect: "error",
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      "X-Diary-Owner": actor || "",
    },
    body: JSON.stringify(body),
  });
  const data = (await r.json()) as Snapshot & {
    error?: string;
    images: string[];
    authorize?: boolean;
    matches: DiaryMatch[];
  };
  if (!r.ok) throw Error(data.error || "Check your connection.");
  return data;
}
const DiaryStory = lazy(() => import("./DiaryStory"));

function DiarySearch({
  actor,
  date,
  choose,
  open,
  close,
}: {
  open: boolean;
  close: () => void;
  actor: string;
  date: string;
  choose: (day: string) => boolean;
}) {
  const [query, setQuery] = useState("");

  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<DiaryMatch[]>();
  const [limit, setLimit] = useState(30);
  const terms = searchTerms(query);
  function highlight(text: string) {
    const escaped = terms.map((term) =>
      term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    );
    return text
      .split(new RegExp("(" + escaped.join("|") + ")", "iu"))
      .map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
  }
  async function search(e: FormEvent) {
    e.preventDefault();
    if (!terms.length || working) return;
    setWorking(true);
    setError("");
    setResults(undefined);
    setLimit(30);
    try {
      const data = await api(date, actor, { query }, "", true);
      setResults(data.matches);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not search the diary.",
      );
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="diary-search">
      {open && (
        <div className="search-panel">
          <form role="search" onSubmit={search}>
            <input
              autoFocus
              type="search"
              autoComplete="off"
              spellCheck={false}
              maxLength={160}
              aria-label="Search entries"
              placeholder="Search entries"
              value={query}
              disabled={working}
              onChange={(e) => {
                setQuery(e.target.value);
                setResults(undefined);
                setError("");
              }}
            />
            <button
              type="submit"
              className="solid"
              disabled={working || !terms.length}
            >
              Search
            </button>
            <button
              type="button"
              aria-label="Close search"
              onClick={() => close()}
            >
              <X size={18} />
            </button>
          </form>
          <small role="status">
            {working
              ? "Searching…"
              : results
                ? results.length === 0
                  ? "No matching days."
                  : results.length +
                    " matching " +
                    (results.length === 1 ? "day" : "days")
                : "Matches all words. Use quotes for an exact phrase."}
          </small>
          {error && <p role="alert">{error}</p>}
          <div className="search-results">
            {results?.slice(0, limit).map((match) => (
              <button
                key={match.date}
                aria-current={match.date === date ? "date" : undefined}
                onClick={() => {
                  if (choose(match.date)) close();
                }}
              >
                <time dateTime={match.date}>
                  {new Date(match.date + "T12:00").toLocaleDateString("en-GB", {
                    weekday: "short",
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </time>
                <span>{highlight(match.excerpt)}</span>
              </button>
            ))}
            {results && results.length > limit && (
              <button onClick={() => setLimit(limit + 30)}>
                Show more days
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
function Calendar({
  date,
  dates,
  select,
}: {
  date: string;
  dates: string[];
  select: (d: string) => void;
}) {
  const [y, m, d] = date.split("-").map(Number);
  const now = today(),
    year = +now.slice(0, 4),
    first = Math.min(year - 6, y, ...dates.map((v) => +v.slice(0, 4)));
  const marked = new Set(dates);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    wrap.current
      ?.querySelectorAll<HTMLElement>("[aria-pressed=true]")
      .forEach((el) => {
        const row = el.parentElement!;
        row.scrollLeft = el.offsetLeft - (row.clientWidth - el.clientWidth) / 2;
      });
  }, [date]);
  function jump(a: number, b: number) {
    select(
      [
        now,
        iso(new Date(a, b - 1, Math.min(d, new Date(a, b, 0).getDate()))),
      ].sort()[0],
    );
  }
  return (
    <div ref={wrap} className="calendar">
      <div className="date-tools">
        <button
          aria-label="Previous month"
          disabled={y === 1000 && m === 1}
          onClick={() => jump(y, m - 1)}
        >
          <ChevronLeft size={17} />
        </button>
        <select
          aria-label="Month"
          value={m}
          onChange={(e) => jump(y, +e.target.value)}
        >
          {Array.from({ length: 12 }, (_, j) => (
            <option
              key={j}
              value={j + 1}
              disabled={iso(new Date(y, j, 1)) > now}
            >
              {new Date(y, j, 1).toLocaleString("en-GB", { month: "short" })}
            </option>
          ))}
        </select>
        <select
          aria-label="Year"
          value={y}
          onChange={(e) => jump(+e.target.value, m)}
        >
          {Array.from({ length: year - first + 1 }, (_, j) => (
            <option key={j}>{year - j}</option>
          ))}
        </select>
        <button
          aria-label="Next month"
          disabled={iso(new Date(y, m, 1)) > now}
          onClick={() => jump(y, m + 1)}
        >
          <ChevronRight size={17} />
        </button>
        <button onClick={() => select(now)}>Today</button>
        <label className="jump-date" title="Jump to date">
          <CalendarDays size={17} />
          <input
            type="date"
            aria-label="Jump to date"
            value={date}
            max={now}
            min="1000-01-01"
            onClick={(e) => {
              if (e.currentTarget.showPicker) {
                e.preventDefault();
                e.currentTarget.showPicker();
              }
            }}
            onChange={(e) => {
              if (e.target.value && e.target.validity.valid)
                select(e.target.value);
            }}
          />
        </label>
      </div>
      <div className="strip">
        {Array.from({ length: new Date(y, m, 0).getDate() }, (_, j) => {
          const i = j + 1;
          const day = new Date(y, m - 1, i),
            key = iso(day),
            missing = key <= now && !marked.has(key);
          return (
            <button
              key={i}
              aria-label={key + (missing ? ", missing entry" : "")}
              aria-pressed={i === d}
              disabled={key > now}
              onClick={() => select(key)}
            >
              <small>{day.toLocaleString("en-GB", { weekday: "short" })}</small>
              <strong>{i}</strong>
              <i className={missing ? "missing" : ""} />
            </button>
          );
        })}
      </div>
      <small className="date-key">
        <i className="missing" /> Missing entry
      </small>
    </div>
  );
}
async function thumbnail(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement("canvas");
  for (let size = 640; size >= 160; size -= 80) {
    const scale = Math.min(1, size / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.78);
    if (url.length <= 48000) return url;
  }
  throw Error("Photo is too large.");
}
function Photos({
  entry,
  actor,
  change,
  q,
}: {
  entry: Entry;
  actor: string;
  change?: (photos: Entry["photos"]) => void;
  q?: string;
}) {
  const [step, setStep] = useState("start"),
    [link, setLink] = useState(""),
    [error, setError] = useState("");
  const files = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState(false);
  const group = entry.photos.filter((p) => p.question === q);
  async function pick(local?: File[]) {
    setError("");
    setWorking(true);
    try {
      let sources: (string | File)[];
      if (local) sources = local;
      else {
        const res = await api(entry.date, actor, {}, step);
        if (res.authorize) {
          setLink(setup("photos"));
          setStep("start");
          setError(res.error || "");
          return;
        }
        if (res.url) {
          setLink(res.url);
          setStep("finish");
          return;
        }
        sources = res.images;
      }
      if (entry.photos.length + sources.length > 16)
        throw Error("Choose up to 16 photos per entry.");
      // Decode one full-size device image at a time on mobile.
      const photos: Entry["photos"] = [];
      for (const source of sources) {
        const src =
          typeof source === "string"
            ? source
            : await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () =>
                  reject(Error("Could not read this photo."));
                reader.readAsDataURL(source);
              });
        photos.push({
          src: await thumbnail(src),
          question: q,
          primary: !group.length && !photos.length,
        });
      }
      change?.([...entry.photos, ...photos]);
      setLink("");
      setStep("start");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add photos.");
    } finally {
      setWorking(false);
    }
  }
  function tile(p: Entry["photos"][number]) {
    return (
      <div className="tile" key={entry.photos.indexOf(p)}>
        <img src={p.src} alt="Diary photo" />
        {change && (
          <div className="line">
            <button
              aria-pressed={p.primary}
              onClick={() =>
                change(
                  entry.photos.map((x) =>
                    x === p ? { ...x, primary: !x.primary } : x,
                  ),
                )
              }
            >
              <Star size={15} fill={p.primary ? "currentColor" : "none"} />{" "}
              Primary
            </button>
            <button
              aria-label="Remove photo"
              onClick={() => change(entry.photos.filter((x) => x !== p))}
            >
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    );
  }
  const rest = group.filter((p) => !p.primary);
  return (
    <div>
      <div className="tiles">
        {group.filter((p) => change || p.primary).map(tile)}
      </div>
      {!change && rest.length > 0 && (
        <details>
          <summary>More photos ({rest.length})</summary>
          <div className="tiles">{rest.map(tile)}</div>
        </details>
      )}
      {change && (
        <div className="line">
          {link && (
            <a
              href={link}
              target="_blank"
              rel={step === "start" ? "noopener" : "noreferrer"}
            >
              {step === "start" ? "Connect Google Photos" : "Open picker"} ↗
            </a>
          )}
          <button disabled={working} onClick={() => pick()}>
            <ImagePlus size={17} />
            {step === "start"
              ? link
                ? "Check connection"
                : "Choose photos"
              : "Import selection"}
          </button>
          <input
            type="file"
            hidden
            style={{ display: "none" }}
            accept="image/*"
            multiple
            aria-label="Device photos"
            ref={files}
            onChange={(e) => {
              const selected = Array.from(e.target.files || []);
              e.target.value = "";
              if (selected.length) void pick(selected);
            }}
          />
          <button disabled={working} onClick={() => files.current?.click()}>
            From device
          </button>
          {working && <small role="status">Loading photos…</small>}
          {link && (
            <button
              disabled={working}
              onClick={() => {
                setLink("");
                setStep("start");
                setError("");
              }}
            >
              Cancel
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
// The geolocation API timeout may exclude time waiting for permission.
function currentLocation(timeout: number): Promise<string> {
  return new Promise<string>((resolve) => {
    const timer = window.setTimeout(() => resolve(""), timeout);
    const finish = (value: string) => {
      window.clearTimeout(timer);
      resolve(value);
    };
    try {
      if (!navigator.geolocation) return finish("");
      navigator.geolocation.getCurrentPosition(
        ({ coords }) =>
          finish(
            coords.latitude.toFixed(5) + ", " + coords.longitude.toFixed(5),
          ),
        () => finish(""),
        { timeout, maximumAge: 30000 },
      );
    } catch {
      finish("");
    }
  });
}

export function Diary() {
  const [data, set] = useState<Snapshot>(),
    [date, setDate] = useState(today),
    [draft, edit] = useState<Entry>(),
    [settings, configure] = useState(false),
    [searchOpen, setSearchOpen] = useState(false),
    [searchRevision, refreshSearch] = useState(0),
    [error, warn] = useState(""),
    [autoLocate, setAutoLocate] = useState(true),
    [locationNote, setLocationNote] = useState(""),
    [busy, wait] = useState(true);
  const dirty =
    !!draft && JSON.stringify(draft) !== JSON.stringify(data?.entry);
  const leave = () => !dirty || confirm("Discard unsaved changes?");
  useEffect(() => {
    function hide() {
      set(undefined);
      edit(undefined);
    }
    function restore(e: PageTransitionEvent) {
      if (e.persisted) location.reload();
    }
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);
  async function load(day = date, op?: unknown) {
    wait(true);
    warn("");
    let saved = false;
    try {
      if (op) {
        await api(day, data?.actor, op);
        saved = true;
        refreshSearch((n) => n + 1);
        setSearchOpen(false);
      }
      const next: Snapshot = await api(day);
      set(next);
      setAutoLocate(true);
      setLocationNote("");
      setDate(day);
      edit(
        !next.connect && day === today() && !next.dates.includes(day)
          ? next.entry
          : undefined,
      );
      return true;
    } catch (e) {
      warn(
        saved
          ? "Saved. Reload to see the latest entry."
          : e instanceof Error
            ? e.message
            : "Check your connection.",
      );
      return false;
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const entry = draft || data?.entry;
  // Use the selected calendar day, independent of device timezone and save time.
  const photosDay = new Date(date + "T00:00:00Z").toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const patch = (v: Partial<Entry>) => edit((old) => old && { ...old, ...v });
  const searchUrl =
    "https://photos.google.com/search/" +
    encodeURIComponent(photosDay.replace(",", ""));
  const android = /Android/i.test(navigator.userAgent);
  // Android App Links may route a web search to the Photos home screen.
  const browserSearch = android
    ? "intent://" +
      searchUrl.slice("https://".length) +
      "#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=" +
      encodeURIComponent(searchUrl) +
      ";end"
    : searchUrl;
  const photos = (q?: string) =>
    entry &&
    data && (
      <Photos
        key={date + (q || "") + !!draft}
        entry={entry}
        actor={data.actor}
        q={q}
        change={draft ? (p) => patch({ photos: p }) : undefined}
      />
    );
  const newEntry = !!data && !data.connect && !data.dates.includes(date);
  async function locate() {
    wait(true);
    setLocationNote("Finding your location…");
    const location = await currentLocation(10000);
    if (location) patch({ location });
    setLocationNote(
      location ? "" : "Location unavailable. You can enter a place manually.",
    );
    wait(false);
  }
  async function saveEntry(entry: Entry) {
    const hasContent =
      entry.text.trim() ||
      entry.photos.length ||
      Object.values(entry.answers).some(Boolean);
    if (!newEntry || !autoLocate || entry.location.trim() || !hasContent) {
      await load(date, { type: "save", entry });
      return;
    }
    wait(true);
    setLocationNote("Finding your location…");
    const location = await currentLocation(5000);
    setLocationNote("");
    const saved = await load(date, {
      type: "save",
      entry: { ...entry, location },
    });
    if (saved && !location)
      setLocationNote("Saved without a location. Edit to add one.");
  }
  const choose = (day: string) => {
    if (day === date) return true;
    if (!leave()) return false;
    void load(day);
    return true;
  };
  return (
    <div className="diary">
      <header className="line">
        <a href="/" aria-label="Back to RnD">
          <ArrowLeft size={20} />
        </a>
        <BookOpen size={23} />
        <h1>Diary</h1>
        <small title={data?.actor}>
          <LockKeyhole size={14} /> Private
        </small>
        {entry && !settings && (
          <button
            aria-label="Search diary"
            aria-expanded={searchOpen}
            disabled={busy}
            title="Search diary"
            onClick={() => setSearchOpen(!searchOpen)}
          >
            <Search size={19} />
          </button>
        )}
        {entry && (
          <button
            disabled={busy}
            onClick={() => {
              if (leave()) {
                if (!settings) edit(undefined);
                else if (date === today() && !data?.dates.includes(date))
                  edit(data?.entry);
                setSearchOpen(false);
                configure(!settings);
                warn("");
              }
            }}
          >
            <Settings2 size={17} />
            {settings ? "Done" : "Settings"}
          </button>
        )}
      </header>
      {error && (
        <div role="alert">
          {error}{" "}
          <a href={setup("diary")} target="_blank" rel="noopener">
            Reconnect
          </a>{" "}
          <button onClick={() => leave() && load()}>Reload</button>
        </div>
      )}
      {busy && <progress aria-label="Loading diary" />}
      <fieldset disabled={busy}>
        {data?.connect ? (
          <section>
            <h2>Your private diary</h2>
            <p>
              Use {data.actor} to create a spreadsheet in your own Google Drive.
              Entries stay separate from household lists.
            </p>
            {data.enabled ? (
              <>
                <a
                  className="solid"
                  href={setup("diary")}
                  target="_blank"
                  rel="noopener"
                >
                  Create private sheet
                </a>{" "}
                <button onClick={() => load()}>Check connection</button>
              </>
            ) : (
              <p>Enable Google OAuth setup to connect your diary.</p>
            )}
          </section>
        ) : (
          data &&
          entry &&
          (settings ? (
            <Settings
              key={data.actor}
              data={data}
              save={(op) => load(date, op)}
            />
          ) : (
            <>
              <DiarySearch
                key={data.actor + ":" + searchRevision}
                date={date}
                actor={data.actor}
                choose={choose}
                open={searchOpen}
                close={() => setSearchOpen(false)}
              />
              <Calendar date={date} dates={data.dates} select={choose} />
              <section>
                <div className="line">
                  <h2>
                    {new Date(date + "T12:00").toLocaleDateString("en-GB", {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}
                  </h2>
                  {!draft && (
                    <button
                      onClick={() => {
                        setLocationNote("");
                        edit(entry);
                      }}
                    >
                      <PenLine size={16} /> Edit
                    </button>
                  )}
                </div>
                <a
                  href={browserSearch}
                  target={android ? undefined : "_blank"}
                  rel="noreferrer"
                >
                  Google Photos · {photosDay} <ExternalLink size={14} />
                </a>
                {android && (
                  <a href={searchUrl} target="_blank" rel="noreferrer">
                    Web link
                  </a>
                )}
                {photos()}
                {draft ? (
                  <textarea
                    className="story"
                    aria-label="Diary entry"
                    placeholder="How was your day?"
                    maxLength={49000}
                    value={entry.text}
                    onChange={(e) => patch({ text: e.target.value })}
                  />
                ) : entry.text ? (
                  <Suspense fallback={<p className="story">Loading entry…</p>}>
                    <DiaryStory text={entry.text} />
                  </Suspense>
                ) : (
                  !data.dates.includes(date) && (
                    <p className="story">No entry for this day.</p>
                  )
                )}
                {draft ? (
                  <>
                    <div className="line">
                      <input
                        aria-label="Location"
                        placeholder="Add a place"
                        maxLength={250}
                        value={entry.location}
                        onChange={(e) => {
                          patch({ location: e.target.value });
                          setAutoLocate(false);
                          setLocationNote("");
                        }}
                      />
                      <button onClick={locate}>
                        <MapPin size={16} /> Use location
                      </button>
                    </div>
                    {newEntry && !entry.location.trim() && (
                      <label className="auto-location">
                        <input
                          type="checkbox"
                          checked={autoLocate}
                          onChange={(e) => setAutoLocate(e.target.checked)}
                        />
                        Add my current location on save
                      </label>
                    )}
                  </>
                ) : (
                  entry.location && (
                    <p>
                      <MapPin size={16} /> {entry.location}
                    </p>
                  )
                )}
                {locationNote && <small role="status">{locationNote}</small>}
                {data.questions
                  .filter(
                    (q) =>
                      due(q, date) ||
                      entry.answers[q.id] ||
                      entry.photos.some((p) => p.question === q.id),
                  )
                  .map((q) => {
                    const value = entry.answers[q.id] || "",
                      answer = (v: string) =>
                        patch({ answers: { ...entry.answers, [q.id]: v } });
                    return (
                      <div className="response" key={q.id}>
                        <b>{q.label}</b>
                        {q.kind === "Photo" ? (
                          photos(q.id)
                        ) : !draft ? (
                          <p>{value || "—"}</p>
                        ) : q.kind === "Multiple choice" ? (
                          <select
                            aria-label={q.label}
                            value={value}
                            onChange={(e) => answer(e.target.value)}
                          >
                            <option value="">Select…</option>
                            {q.options.map((o) => (
                              <option key={o}>{o}</option>
                            ))}
                          </select>
                        ) : q.kind === "Number" ? (
                          <input
                            type="number"
                            step="any"
                            aria-label={q.label}
                            value={value}
                            onChange={(e) => answer(e.target.value)}
                          />
                        ) : (
                          <textarea
                            aria-label={q.label}
                            maxLength={5000}
                            value={value}
                            onChange={(e) => answer(e.target.value)}
                          />
                        )}
                      </div>
                    );
                  })}
                {entry.updated && (
                  <small>
                    Last updated{" "}
                    {entry.updated.includes("T")
                      ? new Date(entry.updated).toLocaleString("en-GB")
                      : entry.updated}
                  </small>
                )}
                {draft && (
                  <div className="line actions">
                    <button onClick={() => leave() && edit(undefined)}>
                      Cancel
                    </button>
                    <button className="solid" onClick={() => saveEntry(entry)}>
                      <Check size={17} /> Save entry
                    </button>
                  </div>
                )}
              </section>
            </>
          ))
        )}
      </fieldset>
    </div>
  );
}
function Settings({
  data,
  save,
}: {
  data: Snapshot;
  save: (op: unknown) => Promise<boolean>;
}) {
  const [kind, type] = useState<Question["kind"]>("Text"),
    [repeat, cadence] = useState("Daily"),
    [error, warn] = useState("");
  const update = (questions: Question[]) =>
    save({ type: "settings", revision: data.revision, questions });
  return (
    <>
      <section>
        <h2>Questions</h2>
        {data.questions.map((q) => (
          <div className="line response" key={q.id}>
            <div>
              <b>{q.label}</b>
              <small>
                {q.kind} · Every {q.interval} day(s) from {q.start} ·{" "}
                {q.count || "Unlimited"}
              </small>
            </div>
            <button
              onClick={() =>
                update(
                  data.questions.map((v) =>
                    v === q ? { ...q, archived: !q.archived } : v,
                  ),
                )
              }
            >
              {q.archived ? "Restore" : "Archive"}
            </button>
          </div>
        ))}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget,
              f = new FormData(form);
            const q = question.safeParse({
              id: crypto.randomUUID(),
              kind,
              label: f.get("label"),
              options: [
                ...new Set(
                  String(f.get("choices") || "")
                    .split("\n")
                    .map((s) => s.trim())
                    .filter(Boolean),
                ),
              ],
              interval:
                repeat === "Daily"
                  ? 1
                  : repeat === "Weekly"
                    ? 7
                    : Number(f.get("interval")),
              start: f.get("start"),
              count: Number(f.get("count")) || null,
              archived: false,
            });
            if (!q.success)
              return warn(
                "Check your question and provide at least two distinct choices for multiple choice.",
              );
            warn("");
            if (await update([...data.questions, q.data])) {
              form.reset();
              type("Text");
              cadence("Daily");
            }
          }}
        >
          <label>
            New question
            <input
              required
              name="label"
              maxLength={200}
              placeholder="What made you smile?"
            />
          </label>
          <label>
            Response
            <select
              value={kind}
              onChange={(e) => type(e.target.value as Question["kind"])}
            >
              {question.shape.kind.options.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          {kind === "Multiple choice" && (
            <label>
              Choices, one per line
              <textarea required name="choices" />
            </label>
          )}
          <div className="line">
            <label>
              First date
              <input name="start" type="date" defaultValue={today()} required />
            </label>
            <label>
              Repeat
              <select value={repeat} onChange={(e) => cadence(e.target.value)}>
                <option>Daily</option>
                <option>Weekly</option>
                <option>Custom</option>
              </select>
            </label>
          </div>
          {repeat === "Weekly" && (
            <small>Repeats on the weekday of the first date.</small>
          )}
          {repeat === "Custom" && (
            <label>
              Every how many days?
              <input
                type="number"
                required
                name="interval"
                min="1"
                max="3650"
                defaultValue="3"
              />
            </label>
          )}
          <label>
            Number of occurrences
            <input type="number" min="1" name="count" placeholder="No limit" />
          </label>
          <button className="solid">Add question</button>
        </form>
        {error && <p role="alert">{error}</p>}
      </section>
      <section>
        <h2>Private storage</h2>
        <p>{data.actor}</p>
        <a href={data.url} target="_blank" rel="noreferrer">
          Open private Google Sheet ↗
        </a>
        <ImportDiary data={data} save={save} />
      </section>
    </>
  );
}
function ImportDiary({
  data,
  save,
}: {
  data: Snapshot;
  save: (op: unknown) => Promise<boolean>;
}) {
  const [rows, preview] = useState<Imported[]>([]),
    [error, warn] = useState(""),
    [choices, choose] = useState<Record<string, string>>({});
  const { unique, conflicts } = review(rows);
  const selected = [...unique];
  const dates = new Set(data.dates);
  let issue = "";
  for (const versions of conflicts) {
    let kept = 0;
    versions.forEach((row, i) => {
      const value = choices[row.date + "-" + i];
      if (!value) issue = "Review every duplicate before importing.";
      else if (value !== "skip") {
        selected.push({ ...row, date: value });
        kept++;
      }
    });
    if (!kept && !issue)
      issue = "Keep at least one version of " + versions[0].date + ".";
  }
  for (const row of selected) {
    if (dates.has(row.date) || row.date > today()) {
      issue = "Existing, duplicate or future date: " + row.date;
      break;
    }
    dates.add(row.date);
  }
  return (
    <>
      <label>
        Import diary CSV or JSON
        <input
          type="file"
          accept=".csv,.json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            preview([]);
            warn("");
            choose({});
            if (!file) return;
            try {
              const source = await file.text();
              const r = file.name.toLowerCase().endsWith(".csv")
                ? parseDiaryCSV(source)
                : imported.array().parse(JSON.parse(source));
              if (!r.length) throw Error("No entries found.");
              preview(r);
            } catch (e) {
              warn(e instanceof Error ? e.message : "Invalid file.");
            }
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {rows.length > 0 && (
        <>
          <p>
            {unique.length} unique entries · {conflicts.length} dates to review
          </p>
          {conflicts.map((versions) => (
            <details key={versions[0].date}>
              <summary>
                {versions[0].date} ·{" "}
                {versions.every((v, i) => choices[v.date + "-" + i])
                  ? "Reviewed"
                  : "Review"}
              </summary>
              {versions.map((v, i) => {
                const key = v.date + "-" + i;
                return (
                  <div className="version" key={key}>
                    <small>
                      {i === 0 ? "Latest · " : ""}
                      {v.updated}
                    </small>
                    <p>{v.text}</p>
                    <div className="line">
                      <button
                        aria-pressed={choices[key] === v.date}
                        onClick={() => choose({ ...choices, [key]: v.date })}
                      >
                        Keep date
                      </button>
                      <button
                        aria-pressed={choices[key] === "skip"}
                        onClick={() => choose({ ...choices, [key]: "skip" })}
                      >
                        Skip
                      </button>
                      <label>
                        Move to
                        <input
                          type="date"
                          max={today()}
                          value={
                            choices[key] === "skip" || choices[key] === v.date
                              ? ""
                              : choices[key] || ""
                          }
                          onChange={(e) =>
                            choose({ ...choices, [key]: e.target.value })
                          }
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </details>
          ))}
          {issue && <p>{issue}</p>}
          <button
            disabled={!!issue}
            className="solid"
            onClick={async () => {
              if (await save({ type: "import", rows: selected })) preview([]);
            }}
          >
            Import {selected.length} entries
          </button>
        </>
      )}
    </>
  );
}
