/* global io */
(() => {
  const socket = (window.luvoraSocket ||= io({ transports: ["websocket"] }));
  const titles = {
    connection_request: "New connection request",
    matched: "You’re connected!",
    connection_ended: "Connection ended",
  };
  function notificationText(row) {
    if (row.kind !== "message") return titles[row.kind] || "New activity";
    if (!row.message_preview) return "Message unavailable";
    const preview = row.message_preview.replace(/\s+/g, " ").trim();
    return `${row.sender_name || "Message"}: ${preview}`;
  }
  const host =
    document.querySelector("header .feed-header") ||
    document.querySelector("header .page-width") ||
    document.querySelector("header");
  if (!host) return;
  const widget = document.createElement("div");
  widget.className = "notification-widget";
  const bell = document.createElement("button");
  bell.type = "button";
  bell.className = "notification-bell";
  bell.textContent = "Notifications";
  bell.setAttribute("aria-expanded", "false");
  bell.setAttribute("aria-controls", "notification-panel");
  const panel = document.createElement("section");
  panel.id = "notification-panel";
  panel.className = "notification-panel";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Notifications");
  const heading = document.createElement("h2");
  heading.textContent = "Notifications";
  const all = document.createElement("button");
  all.type = "button";
  all.textContent = "Mark shown as read";
  const feedback = document.createElement("p");
  feedback.setAttribute("role", "status");
  const items = document.createElement("div");
  panel.append(heading, all, feedback, items);
  widget.append(bell, panel);
  host.append(widget);
  const toast = document.createElement("div");
  toast.className = "notification-toast";
  toast.setAttribute("role", "status");
  toast.hidden = true;
  document.body.append(toast);
  let rows = [],
    seen = new Set(),
    initialized = false,
    loading = false,
    again = false,
    toastTimer;
  async function api(path = "", options = {}) {
    const response = await fetch(`/api/notifications${path}`, {
      cache: "no-store",
      ...options,
    });
    if (response.status === 204) return;
    const data = await response.json();
    if (!response.ok)
      throw new Error(data.error || "Could not load notifications.");
    return data;
  }
  function href(row) {
    return row.kind === "connection_request"
      ? "/discovery/?tab=connections"
      : `/chat/?conversation=${encodeURIComponent(row.entity_id)}`;
  }
  async function mark(ids) {
    if (!ids.length) return;
    await api("/read", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    await refresh();
  }
  function render(data) {
    rows = data.notifications;
    bell.textContent = `Notifications${data.unread ? ` (${data.unread > 99 ? "99+" : data.unread})` : ""}`;
    bell.setAttribute("aria-label", `Notifications, ${data.unread} unread`);
    all.disabled = !rows.some((row) => !row.read_at);
    items.replaceChildren();
    if (!rows.length) items.textContent = "You’re all caught up.";
    for (const row of rows) {
      const link = document.createElement("a");
      link.href = href(row);
      link.className = `notification-item${row.read_at ? "" : " unread"}`;
      const title = document.createElement("strong");
      title.textContent = notificationText(row);
      const time = document.createElement("time");
      time.dateTime = row.created_at;
      time.textContent = new Date(row.created_at).toLocaleString();
      link.append(title, time);
      link.addEventListener("click", async (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        try {
          if (!row.read_at) await mark([row.id]);
        } catch {
          /* Navigation remains available if marking read fails. */
        }
        window.location.assign(link.href);
      });
      items.append(link);
    }
    const fresh = rows.filter((row) => !row.read_at && !seen.has(row.id));
    if (initialized && fresh.length) {
      toast.textContent =
        fresh.length === 1
          ? notificationText(fresh[0])
          : `${fresh.length} new notifications`;
      toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toast.hidden = true;
      }, 5000);
    }
    rows.forEach((row) => seen.add(row.id));
    initialized = true;
  }
  async function refresh() {
    if (loading) {
      again = true;
      return;
    }
    loading = true;
    try {
      render(await api());
      feedback.textContent = "";
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      loading = false;
      if (again) {
        again = false;
        refresh();
      }
    }
  }
  bell.onclick = () => {
    panel.hidden = !panel.hidden;
    bell.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) refresh();
  };
  all.onclick = async () => {
    all.disabled = true;
    try {
      await mark(rows.filter((row) => !row.read_at).map((row) => row.id));
    } catch (error) {
      feedback.textContent = error.message;
      all.disabled = false;
    }
  };
  document.addEventListener("click", (event) => {
    if (!widget.contains(event.target)) {
      panel.hidden = true;
      bell.setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      panel.hidden = true;
      bell.setAttribute("aria-expanded", "false");
      bell.focus();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  socket.on("connect", () => {
    refresh();
    window.dispatchEvent(new Event("luvora:changed"));
  });
  socket.on("chat:changed", () => {
    refresh();
    window.dispatchEvent(new Event("luvora:changed"));
  });
  socket.on("notifications:changed", refresh);
  if (new URLSearchParams(location.search).get("tab") === "connections")
    document.querySelector("#connections-tab")?.click();
  refresh();
})();
