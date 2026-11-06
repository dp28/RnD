import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CloudOff,
  Download,
  ExternalLink,
  GripVertical,
  ListPlus,
  LoaderCircle,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Settings2,
  ShoppingBasket,
  Sparkles,
  Sun,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  normalize,
  suggestCategory,
  type Category,
  type Item,
  type List,
} from "./model";
import {
  aiCategory,
  discardFailed,
  enqueue,
  exportData,
  forgetDevice,
  retryFailed,
  sync,
  useHousehold,
} from "./store";

function Brand({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand ${small ? "small" : ""}`}>
      <img src="/icon.svg" alt="" />
      <span>
        RnD<span className="brand-dot">.</span>
      </span>
    </span>
  );
}
function Modal({
  title,
  subtitle,
  children,
  onClose,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-inner">
        <div className="modal-heading">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function App() {
  const data = useHousehold();
  const { state, pending, status, config } = data;
  const [selected, setSelected] = useState(
    () => localStorage.getItem("rnd-list") || "groceries",
  );
  const [modal, setModal] = useState<
    "settings" | "categories" | "new-list" | "lists" | null
  >(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const [theme, setTheme] = useState(
    () => localStorage.getItem("rnd-theme") || "system",
  );
  const [ai, setAI] = useState(() => localStorage.getItem("rnd-ai") === "true");
  const [notice, setNotice] = useState("");
  const [undoItems, setUndoItems] = useState<string[]>([]);
  const [mobileLists, setMobileLists] = useState(false);
  const [desktop, setDesktop] = useState(
    () => matchMedia("(min-width: 701px)").matches,
  );
  useEffect(() => {
    const media = matchMedia("(min-width: 701px)");
    const update = () => setDesktop(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const activeLists = state.lists.filter((l) => !l.archived);
  const list = activeLists.find((l) => l.id === selected) || activeLists[0];
  const categories = state.categories
    .filter((c) => c.listId === list?.id)
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  const items = state.items.filter((i) => i.listId === list?.id && !i.archived);
  const done = items.filter((i) => i.done).length;
  const totalRemaining = state.items.filter(
    (i) => !i.archived && !i.done && activeLists.some((l) => l.id === i.listId),
  ).length;
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      const resolved =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = resolved;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", resolved === "dark" ? "#171e1b" : "#f6f5f0");
    };
    localStorage.setItem("rnd-theme", theme);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [theme]);
  useEffect(() => {
    localStorage.setItem("rnd-list", selected);
  }, [selected]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const selectList = (id: string) => {
    setSelected(id);
    setMobileLists(false);
    setUndoItems([]);
  };
  const syncLabel =
    status === "syncing"
      ? "Syncing"
      : status === "online"
        ? pending.length
          ? `${pending.length} to sync`
          : "All changes synced"
        : status === "offline"
          ? "Offline · saved here"
          : status === "login"
            ? "Sign in to sync"
            : status === "loading"
              ? "Opening your space"
              : "Saved on this device";
  const syncIcon =
    status === "syncing" || status === "loading" ? (
      <LoaderCircle size={14} className="spin" />
    ) : status === "online" ? (
      <span className="status-dot" />
    ) : (
      <CloudOff size={14} />
    );
  const clearDone = async () => {
    const itemIds = items.filter((i) => i.done).map((i) => i.id);
    if (await enqueue({ type: "items.clear", itemIds })) {
      setUndoItems(itemIds);
      setNotice(
        `${itemIds.length} completed ${itemIds.length === 1 ? "item" : "items"} cleared`,
      );
    }
  };
  const undoClear = async () => {
    for (const itemId of undoItems)
      await enqueue({ type: "item.patch", itemId, patch: { archived: false } });
    setUndoItems([]);
    setNotice("Completed items restored");
  };
  return (
    <div className="app-shell">
      <aside
        className={`sidebar ${mobileLists ? "mobile-open" : ""}`}
        aria-label="Shopping lists"
        inert={!desktop && !mobileLists}
      >
        <div className="sidebar-brand">
          <Brand />
          <button
            className="icon-button mobile-only"
            onClick={() => setMobileLists(false)}
            aria-label="Close lists"
          >
            <X size={20} />
          </button>
        </div>
        <div className="space-label">
          <span className="space-avatar">
            R<span>+</span>D
          </span>
          <div>
            Your shared space<small>A little less to remember.</small>
          </div>
        </div>
        <div className="nav-heading">
          <span>YOUR LISTS</span>
          <button
            className="icon-button"
            onClick={() => setModal("new-list")}
            aria-label="Create a list"
          >
            <Plus size={17} />
          </button>
        </div>
        <nav className="list-nav">
          {activeLists.map((l) => {
            const count = state.items.filter(
              (i) => i.listId === l.id && !i.archived && !i.done,
            ).length;
            return (
              <button
                key={l.id}
                className={list?.id === l.id ? "nav-list active" : "nav-list"}
                onClick={() => selectList(l.id)}
                aria-current={list?.id === l.id ? "page" : undefined}
              >
                <ShoppingBasket size={18} strokeWidth={1.6} />
                <span>{l.name}</span>
                <span className="nav-count">{count}</span>
              </button>
            );
          })}
        </nav>
        <button className="new-list-link" onClick={() => setModal("new-list")}>
          <Plus size={17} /> New list
        </button>
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <span className="note-spark">✳</span>
            <p>
              Less mental clutter.
              <br />
              More room for life.
            </p>
            <small>
              {activeLists.length} {activeLists.length === 1 ? "list" : "lists"}{" "}
              · {totalRemaining} things to pick up
            </small>
          </div>
          <button
            className="sidebar-settings"
            onClick={() => setModal("settings")}
          >
            <Settings2 size={18} />
            <span>Settings & appearance</span>
          </button>
          <div className="private-label">
            <span className="status-dot" /> Just the two of you
          </div>
        </div>
      </aside>
      {mobileLists && (
        <button
          className="sidebar-scrim"
          aria-label="Close list menu"
          onClick={() => setMobileLists(false)}
        />
      )}
      <main>
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-only"
              aria-label="Open lists"
              onClick={() => setMobileLists(true)}
            >
              <Menu size={20} />
            </button>
            <span className="desktop-only">Your home</span>
            <ChevronRight size={14} className="desktop-only" />
            <span>Shopping lists</span>
          </div>
          <div className="topbar-right">
            <button
              className={`sync-pill ${status === "online" ? "connected" : ""}`}
              onClick={() =>
                status === "login" ? location.assign("/") : void sync()
              }
              title={
                data.lastSynced
                  ? `Last synced ${new Date(data.lastSynced).toLocaleTimeString()}`
                  : "Tap to retry sync"
              }
            >
              {syncIcon}
              <span>{syncLabel}</span>
            </button>
            <button
              className="icon-button"
              aria-label="Settings"
              onClick={() => setModal("settings")}
            >
              <Settings2 size={18} />
            </button>
          </div>
        </header>
        <div className="main-content">
          <div className="page-intro">
            <div className="eyebrow">EVERYDAY, TOGETHER</div>
            <p>
              A little less to remember<span>.</span>
            </p>
            <div className="intro-date">
              {new Date().toLocaleDateString("en-GB", {
                weekday: "long",
                day: "numeric",
                month: "long",
              })}
            </div>
          </div>
          {data.ready &&
            (status === "setup" ||
              status === "error" ||
              status === "login" ||
              data.storageError) && (
              <div className="connection-banner" role="status">
                <CloudOff size={18} />
                <div>
                  <strong>
                    {status === "login"
                      ? "A quick sign-in is needed"
                      : data.storageError
                        ? "Device storage needs attention"
                        : "Your shared connection needs attention"}
                  </strong>
                  <p>{data.message}</p>
                </div>
                <button
                  onClick={() =>
                    status === "login" ? location.assign("/") : void sync()
                  }
                >
                  {status === "login" ? "Sign in" : "Retry"}
                </button>
              </div>
            )}
          {!!data.failed.length && (
            <div className="connection-banner error" role="alert">
              <div>
                <strong>
                  {data.failed.length} changes need your attention
                </strong>
                <p>
                  {data.failed[0].error} Your attempted changes are retained in
                  the device backup.
                </p>
                <div className="button-row">
                  <button onClick={() => void retryFailed()}>
                    Retry changes
                  </button>
                  <button onClick={exportData}>Export backup</button>
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          "Discard these failed changes? Export a backup first if you want to keep them.",
                        )
                      )
                        void discardFailed();
                    }}
                  >
                    Discard
                  </button>
                </div>
              </div>
            </div>
          )}
          {!data.ready ? (
            <div className="loading-state">
              <LoaderCircle className="spin" /> Opening your space…
            </div>
          ) : list ? (
            <section className="list-panel" aria-labelledby="list-title">
              <div className="list-heading">
                <div className="list-symbol">
                  <ShoppingBasket size={25} strokeWidth={1.5} />
                </div>
                <div className="list-title-block">
                  <h1 id="list-title">{list.name}</h1>
                  <p>
                    {items.length
                      ? `${items.length - done} to pick up${done ? ` · ${done} in the basket` : ""}`
                      : "Make room for a fresh list."}
                  </p>
                </div>
                <button
                  className="icon-button"
                  aria-label="Manage lists"
                  onClick={() => setModal("lists")}
                >
                  <MoreHorizontal size={23} />
                </button>
              </div>
              <div className="list-mobile-tabs">
                {activeLists.map((l) => (
                  <button
                    key={l.id}
                    className={l.id === list.id ? "selected" : ""}
                    onClick={() => selectList(l.id)}
                  >
                    {l.name}
                  </button>
                ))}
                <button
                  aria-label="New list"
                  onClick={() => setModal("new-list")}
                >
                  <Plus size={16} />
                </button>
              </div>
              <AddItem
                key={list.id}
                listId={list.id}
                categories={categories}
                ai={ai && !!config?.ai}
                disabled={data.storageError}
              />
              <div className="list-toolbar">
                <span>
                  <span className="tiny-dot" />{" "}
                  {items.length
                    ? `${items.length} ${items.length === 1 ? "item" : "items"}`
                    : "Your list starts here"}
                </span>
                <button onClick={() => setModal("categories")}>
                  <Settings2 size={14} /> Arrange categories
                </button>
              </div>
              <div className="category-groups">
                {categories.map((category, index) => {
                  const grouped = items
                    .filter((i) => i.categoryId === category.id)
                    .sort(
                      (a, b) =>
                        Number(a.done) - Number(b.done) ||
                        a.createdAt.localeCompare(b.createdAt) ||
                        a.id.localeCompare(b.id),
                    );
                  if (!grouped.length) return null;
                  return (
                    <section
                      className="category-group"
                      key={category.id}
                      aria-label={category.name}
                    >
                      <h2>
                        <span
                          className={`category-marker color-${index % 6}`}
                        />
                        <span>{category.name}</span>
                        <span className="category-count">
                          {grouped.filter((i) => !i.done).length}
                        </span>
                      </h2>
                      <div className="item-rows">
                        {grouped.map((item) => (
                          <div
                            className={`item-row ${item.done ? "done" : ""}`}
                            key={item.id}
                          >
                            <button
                              className="check-button"
                              role="checkbox"
                              aria-checked={item.done}
                              aria-label={`${item.done ? "Uncheck" : "Complete"} ${item.name}`}
                              disabled={data.storageError}
                              onClick={() =>
                                void enqueue({
                                  type: "item.patch",
                                  itemId: item.id,
                                  patch: { done: !item.done },
                                })
                              }
                            >
                              <span>
                                {item.done && (
                                  <Check size={14} strokeWidth={2.6} />
                                )}
                              </span>
                            </button>
                            <button
                              className="item-edit"
                              onClick={() => setEditing(item)}
                            >
                              <span className="item-name">{item.name}</span>
                              {item.quantity && (
                                <span className="quantity">
                                  {item.quantity}
                                </span>
                              )}
                              <MoreHorizontal size={17} className="item-more" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
              {!items.length && (
                <div className="empty-state">
                  <div className="empty-illustration">
                    <span />
                    <ShoppingBasket size={44} strokeWidth={1.2} />
                    <span />
                  </div>
                  <h2>A fresh start.</h2>
                  <p>
                    Add your first item above.
                    <br />
                    We’ll remember the little things for next time.
                  </p>
                  <div className="empty-shortcuts">
                    {["Milk", "Eggs", "Bananas"].map((name) => (
                      <button
                        key={name}
                        disabled={data.storageError}
                        onClick={() => {
                          const suggested = suggestCategory(
                            name,
                            state.history,
                          );
                          const category =
                            categories.find((c) => c.name === suggested.name) ||
                            categories.at(-1);
                          if (category)
                            void enqueue({
                              type: "item.add",
                              itemId: crypto.randomUUID(),
                              listId: list.id,
                              name,
                              quantity: "",
                              categoryId: category.id,
                            });
                        }}
                      >
                        <Plus size={13} />
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <footer className="list-footer">
                <span>
                  {done > 0 ? (
                    <>
                      <span className="completion-ring">
                        <Check size={12} />
                      </span>
                      {done} of {items.length} picked up
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} /> One less thing on your mind.
                    </>
                  )}
                </span>
                {done > 0 && (
                  <button
                    className="clear-button"
                    disabled={data.storageError}
                    onClick={() => void clearDone()}
                  >
                    <Trash2 size={14} /> Clear completed
                  </button>
                )}
              </footer>
            </section>
          ) : (
            <div className="empty-state">
              <h1>Your space is ready.</h1>
              <button
                className="primary-button"
                onClick={() => setModal("new-list")}
              >
                Create a list
              </button>
            </div>
          )}
          <div className="below-list">
            <span>
              <span className="status-dot" />
              {status === "offline"
                ? "Works offline. Syncs when you’re back."
                : "Shared lists. A lighter everyday."}
            </span>
            <span className="desktop-only">
              Made for your home <span className="little-flower">✳</span>
            </span>
          </div>
        </div>
      </main>
      {notice && (
        <div className="toast" role="status">
          <Check size={16} />
          <span>{notice}</span>
          {undoItems.length > 0 && (
            <button onClick={() => void undoClear()}>
              <Undo2 size={15} /> Undo
            </button>
          )}
          <button
            aria-label="Dismiss notification"
            onClick={() => setNotice("")}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {undoItems.length > 0 && !notice && (
        <button className="undo-floating" onClick={() => void undoClear()}>
          <Undo2 size={15} /> Undo clear
        </button>
      )}
      {modal === "new-list" && (
        <NameDialog
          title="A list for anything."
          subtitle="The weekly shop, a weekend away, a project at home."
          label="List name"
          placeholder="e.g. Weekend away"
          submit="Create list"
          onClose={() => setModal(null)}
          onSave={async (name) => {
            const listId = crypto.randomUUID();
            if (await enqueue({ type: "list.add", listId, name })) {
              selectList(listId);
              setModal(null);
            }
          }}
        />
      )}
      {modal === "categories" && list && (
        <CategoryDialog
          categories={categories}
          listId={list.id}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "lists" && (
        <ManageLists
          selected={list?.id}
          onClose={() => setModal(null)}
          onCreate={() => setModal("new-list")}
        />
      )}
      {editing && (
        <EditItem
          item={editing}
          categories={categories}
          onClose={() => setEditing(null)}
        />
      )}
      {modal === "settings" && (
        <Modal
          title="Make yourself at home."
          subtitle="A few small things, just how you like them."
          onClose={() => setModal(null)}
        >
          <div className="settings-section">
            <label className="field-label">Appearance</label>
            <div className="segmented">
              {[
                { id: "system", label: "System", icon: <Circle size={15} /> },
                { id: "light", label: "Light", icon: <Sun size={15} /> },
                { id: "dark", label: "Dark", icon: <Moon size={15} /> },
              ].map((t) => (
                <button
                  key={t.id}
                  aria-pressed={theme === t.id}
                  className={theme === t.id ? "selected" : ""}
                  onClick={() => setTheme(t.id)}
                >
                  {t.icon}
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="settings-section">
            <label className="toggle-label">
              <div>
                <strong>AI category suggestions</strong>
                <p>
                  {config?.ai
                    ? "For unfamiliar items. Sends the item name and category names to Gemini."
                    : "History and grocery rules already work offline. Connect a Gemini API key to add AI."}
                </p>
              </div>
              <input
                type="checkbox"
                checked={ai}
                disabled={!config?.ai}
                onChange={(e) => {
                  setAI(e.target.checked);
                  localStorage.setItem("rnd-ai", String(e.target.checked));
                }}
              />
            </label>
          </div>
          <div className="settings-section">
            <strong className="field-label">Your shared space</strong>
            <p className="settings-description">
              {config?.email ||
                "Google sign-in and Sheets will be available after deployment setup."}
            </p>
            {config?.sheetUrl && (
              <a
                className="settings-link"
                href={config.sheetUrl}
                target="_blank"
                rel="noreferrer"
              >
                Open your Google Sheet <ArrowUpRight size={16} />
              </a>
            )}
            <button
              className="settings-link"
              onClick={() => {
                void sync();
                setNotice("Checking for updates");
              }}
            >
              <RefreshCw size={15} />
              Sync now{pending.length > 0 ? ` · ${pending.length} pending` : ""}
            </button>
            <button className="settings-link" onClick={exportData}>
              <Download size={15} />
              Export device backup
            </button>
            <p className="settings-description">
              Backups include your lists and pending changes. Changes are synced
              while RnD is open; mobile browsers may pause background apps.
            </p>
          </div>
          <div className="settings-section">
            <strong className="field-label">Keep RnD close</strong>
            <p className="settings-description">
              <strong>iPhone:</strong> open in Safari → Share → Add to Home
              Screen.
              <br />
              <strong>Android:</strong> open in Chrome → menu → Install app /
              Add to Home screen.
            </p>
            <p className="settings-description">
              Open your lists once while online before going offline. Device
              storage stays available offline until you clear it or the browser
              removes it.
            </p>
          </div>
          <button
            className="settings-link danger"
            onClick={() => {
              if (pending.length || data.failed.length) {
                setNotice(
                  "Sync or export pending changes before forgetting this device.",
                );
                return;
              }
              if (
                confirm(
                  "Remove local lists from this device and sign out? Shared data in Sheets is kept.",
                )
              )
                void forgetDevice().catch((e) => setNotice(e.message));
            }}
          >
            <LogOut size={15} /> Forget this device & sign out
          </button>
          <div className="settings-brand">
            <Brand small />
            <span>A little less to remember.</span>
          </div>
        </Modal>
      )}
    </div>
  );
}

function AddItem({
  listId,
  categories,
  ai,
  disabled,
}: {
  listId: string;
  categories: Category[];
  ai: boolean;
  disabled: boolean;
}) {
  const { state, status } = useHousehold();
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [chosenCategory, setChosenCategory] = useState("");
  const [aiName, setAIName] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const suggestion = suggestCategory(name, state.history);
  const autoCategory =
    categories.find((c) => c.name === (aiName || suggestion.name)) ||
    categories.find((c) => c.name === "Other") ||
    categories[0];
  const categoryId = chosenCategory || autoCategory?.id || "";
  const matches = name.trim()
    ? state.history
        .filter((h) => normalize(h.name).includes(normalize(name)))
        .sort(
          (a, b) => b.uses - a.uses || b.lastUsedAt.localeCompare(a.lastUsedAt),
        )
        .slice(0, 5)
    : [];
  useEffect(() => {
    setAIName(null);
    if (
      !ai ||
      status !== "online" ||
      chosenCategory ||
      name.trim().length < 3 ||
      suggestion.source !== "unknown"
    )
      return;
    let stale = false;
    const timer = setTimeout(() => {
      void aiCategory(
        name.trim(),
        categories.map((c) => c.name),
      ).then((result) => {
        if (!stale) setAIName(result);
      });
    }, 800);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [
    name,
    ai,
    status,
    chosenCategory,
    suggestion.source,
    categories.map((c) => c.name).join("|"),
  ]);
  const add = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!name.trim() || saving || !categoryId || disabled) return;
    setSaving(true);
    if (
      await enqueue({
        type: "item.add",
        itemId: crypto.randomUUID(),
        listId,
        name: name.trim(),
        quantity,
        categoryId,
      })
    ) {
      setName("");
      setQuantity("");
      setChosenCategory("");
      setAIName(null);
    }
    setSaving(false);
    input.current?.focus();
  };
  return (
    <form className="add-item" onSubmit={(e) => void add(e)} autoComplete="off">
      <div className="add-main">
        <Plus size={20} strokeWidth={1.6} />
        <input
          ref={input}
          aria-label="Item name"
          placeholder="What do we need?"
          value={name}
          maxLength={160}
          disabled={disabled}
          onChange={(e) => {
            setName(e.target.value);
            setChosenCategory("");
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
        />
        <button
          type="submit"
          className="add-button"
          aria-label="Add item"
          disabled={!name.trim() || saving || disabled}
        >
          <span>Add</span>
          <Plus size={17} />
        </button>
      </div>
      <div className="add-details">
        <label className="add-category">
          <Sparkles size={12} />
          <select
            aria-label="Item category"
            value={categoryId}
            onChange={(e) => setChosenCategory(e.target.value)}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <ChevronDown size={12} />
        </label>
        <span className="add-divider" />
        <input
          className="quantity-input"
          aria-label="Quantity"
          placeholder="Qty / note"
          maxLength={60}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <span className="add-hint">
          {chosenCategory
            ? "Your choice"
            : name.trim()
              ? suggestion.source === "history"
                ? "Remembered for you"
                : aiName
                  ? "AI suggestion"
                  : "Suggested category"
              : "Quick add, less thinking"}
        </span>
      </div>
      {focused && matches.length > 0 && (
        <div
          className="suggestions"
          role="listbox"
          aria-label="Previously added items"
        >
          {matches.map((h) => (
            <button
              type="button"
              key={h.id}
              role="option"
              aria-selected={false}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setName(h.name);
                setChosenCategory(
                  categories.find((c) => c.name === h.categoryName)?.id || "",
                );
                setFocused(false);
                input.current?.focus();
              }}
            >
              <span>
                <RefreshCw size={13} />
                {h.name}
              </span>
              <small>{h.categoryName}</small>
            </button>
          ))}
        </div>
      )}
    </form>
  );
}

function NameDialog({
  title,
  subtitle,
  label,
  placeholder,
  submit,
  initial = "",
  onSave,
  onClose,
}: {
  title: string;
  subtitle?: string;
  label: string;
  placeholder?: string;
  submit: string;
  initial?: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  return (
    <Modal title={title} subtitle={subtitle} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim() && !saving) {
            setSaving(true);
            void onSave(value.trim()).finally(() => setSaving(false));
          }
        }}
      >
        <label className="field-label" htmlFor="dialog-name">
          {label}
        </label>
        <input
          id="dialog-name"
          autoFocus
          className="text-field"
          maxLength={160}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          required
        />
        <div className="dialog-actions">
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary-button" disabled={saving || !value.trim()}>
            {submit}
            <Plus size={16} />
          </button>
        </div>
      </form>
    </Modal>
  );
}
function EditItem({
  item,
  categories,
  onClose,
}: {
  item: Item;
  categories: Category[];
  onClose: () => void;
}) {
  const [name, setName] = useState(item.name);
  const [quantity, setQuantity] = useState(item.quantity);
  const [categoryId, setCategory] = useState(item.categoryId);
  const [saving, setSaving] = useState(false);
  return (
    <Modal
      title="The little details."
      subtitle="Changes are shared with your other half."
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (saving) return;
          setSaving(true);
          const patch: Record<string, string> = {};
          if (name.trim() !== item.name) patch.name = name.trim();
          if (quantity !== item.quantity) patch.quantity = quantity;
          if (categoryId !== item.categoryId) patch.categoryId = categoryId;
          void enqueue({ type: "item.patch", itemId: item.id, patch })
            .then((ok) => {
              if (ok) onClose();
            })
            .finally(() => setSaving(false));
        }}
      >
        <label className="field-label" htmlFor="edit-name">
          Item
        </label>
        <input
          id="edit-name"
          className="text-field"
          autoFocus
          value={name}
          maxLength={160}
          required
          onChange={(e) => setName(e.target.value)}
        />
        <label className="field-label" htmlFor="edit-quantity">
          Quantity or note
        </label>
        <input
          id="edit-quantity"
          className="text-field"
          value={quantity}
          maxLength={60}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <label className="field-label" htmlFor="edit-category">
          Category
        </label>
        <select
          id="edit-category"
          className="text-field"
          value={categoryId}
          onChange={(e) => setCategory(e.target.value)}
        >
          {categories.map((c) => (
            <option value={c.id} key={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <div className="dialog-actions">
          <button
            type="button"
            className="danger text-button"
            onClick={() =>
              void enqueue({
                type: "item.patch",
                itemId: item.id,
                patch: { archived: true },
              }).then((ok) => {
                if (ok) onClose();
              })
            }
          >
            <Trash2 size={15} />
            Remove item
          </button>
          <button className="primary-button" disabled={!name.trim() || saving}>
            Save changes
            <Check size={16} />
          </button>
        </div>
      </form>
    </Modal>
  );
}
function CategoryDialog({
  categories,
  listId,
  onClose,
}: {
  categories: Category[];
  listId: string;
  onClose: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [rename, setRename] = useState("");
  const drag = useRef<string | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= categories.length) return;
    const ids = categories.map((c) => c.id);
    const [id] = ids.splice(from, 1);
    ids.splice(to, 0, id);
    void enqueue({ type: "category.order", listId, categoryIds: ids });
  };
  return (
    <Modal
      title="Your route around the shop."
      subtitle="Order categories to match the aisles. Drag or use the arrows."
      onClose={onClose}
    >
      <div className="category-manager">
        {categories.map((c, i) => (
          <div
            className="category-manage-row"
            key={c.id}
            draggable
            onDragStart={() => {
              drag.current = c.id;
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const from = categories.findIndex((c) => c.id === drag.current);
              if (from >= 0) move(from, i);
              drag.current = null;
            }}
          >
            <GripVertical size={16} className="grip" />
            <span className={`category-marker color-${i % 6}`} />
            {renaming === c.id ? (
              <form
                className="inline-rename"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (rename.trim())
                    void enqueue({
                      type: "category.rename",
                      categoryId: c.id,
                      name: rename.trim(),
                    }).then((ok) => {
                      if (ok) setRenaming(null);
                    });
                }}
              >
                <input
                  aria-label={`Rename ${c.name}`}
                  autoFocus
                  maxLength={160}
                  value={rename}
                  onChange={(e) => setRename(e.target.value)}
                />
                <button className="icon-button" aria-label="Save category name">
                  <Check size={16} />
                </button>
              </form>
            ) : (
              <button
                className="category-name-button"
                onClick={() => {
                  setRenaming(c.id);
                  setRename(c.name);
                }}
                title="Rename category"
              >
                {c.name}
              </button>
            )}
            <button
              className="icon-button"
              aria-label={`Move ${c.name} up`}
              disabled={i === 0}
              onClick={() => move(i, i - 1)}
            >
              <ArrowUp size={16} />
            </button>
            <button
              className="icon-button"
              aria-label={`Move ${c.name} down`}
              disabled={i === categories.length - 1}
              onClick={() => move(i, i + 1)}
            >
              <ArrowDown size={16} />
            </button>
          </div>
        ))}
      </div>
      <form
        className="new-category-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (newName.trim())
            void enqueue({
              type: "category.add",
              listId,
              categoryId: crypto.randomUUID(),
              name: newName.trim(),
            }).then((ok) => {
              if (ok) setNewName("");
            });
        }}
      >
        <input
          aria-label="New category name"
          placeholder="Add a category…"
          className="text-field"
          maxLength={160}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <button
          className="primary-button"
          aria-label="Add category"
          disabled={!newName.trim()}
        >
          <Plus size={18} />
        </button>
      </form>
      <button className="primary-button full-width" onClick={onClose}>
        All set
        <Check size={16} />
      </button>
    </Modal>
  );
}
function ManageLists({
  selected,
  onClose,
  onCreate,
}: {
  selected?: string;
  onClose: () => void;
  onCreate: () => void;
}) {
  const { state } = useHousehold();
  const [renaming, setRenaming] = useState<List | null>(null);
  if (renaming)
    return (
      <NameDialog
        title="A new name."
        label="List name"
        initial={renaming.name}
        submit="Save name"
        onClose={() => setRenaming(null)}
        onSave={async (name) => {
          if (
            await enqueue({
              type: "list.patch",
              listId: renaming.id,
              patch: { name },
            })
          )
            setRenaming(null);
        }}
      />
    );
  return (
    <Modal
      title="A place for every list."
      subtitle="Archive a list to put it away. Its items and history stay safe."
      onClose={onClose}
    >
      <div className="managed-lists">
        {state.lists.map((l) => (
          <div
            className={`managed-list ${l.archived ? "archived" : ""}`}
            key={l.id}
          >
            <ShoppingBasket size={19} />
            <button
              className="managed-list-name"
              onClick={() => setRenaming(l)}
            >
              {l.name}
              <small>
                {l.archived
                  ? "Archived"
                  : l.id === selected
                    ? "Current list · tap to rename"
                    : "Tap to rename"}
              </small>
            </button>
            <button
              className="text-button"
              disabled={
                !l.archived &&
                state.lists.filter((l) => !l.archived).length === 1
              }
              onClick={() =>
                void enqueue({
                  type: "list.patch",
                  listId: l.id,
                  patch: { archived: !l.archived },
                })
              }
            >
              {l.archived ? "Restore" : "Archive"}
            </button>
          </div>
        ))}
      </div>
      <button className="primary-button full-width" onClick={onCreate}>
        <ListPlus size={16} />
        Create a list
      </button>
    </Modal>
  );
}
