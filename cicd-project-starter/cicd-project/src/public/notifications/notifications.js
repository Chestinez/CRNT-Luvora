/* global io */
(() => {
  const widget = document.querySelector('[data-notifications]');
  if (!widget) return;
  const socket = (window.luvoraSocket ||= io({ transports: ['websocket'] }));
  const titles = {
    connection_request: 'New connection request',
    matched: 'You’re connected!',
    connection_ended: 'Connection ended',
  };
  function notificationText(row) {
    if (row.kind !== 'message') return titles[row.kind] || 'New activity';
    if (!row.message_preview) return 'Message unavailable';
    const preview = row.message_preview.replace(/\s+/g, ' ').trim();
    return `${row.sender_name || 'Message'}: ${preview}`;
  }
  const bell = document.createElement('button');
  bell.type = 'button';
  bell.className = 'notification-bell';
  bell.textContent = 'Notifications';
  bell.setAttribute('aria-expanded', 'false');
  bell.setAttribute('aria-controls', 'notification-panel');
  const panel = document.createElement('section');
  panel.id = 'notification-panel';
  panel.className = 'notification-panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Notifications');
  const heading = document.createElement('h2');
  heading.textContent = 'Notifications';
  const all = document.createElement('button');
  all.type = 'button';
  all.textContent = 'Mark shown as read';
  const desktopSettings = document.createElement('div');
  desktopSettings.className = 'notification-desktop-settings';
  const desktopButton = document.createElement('button');
  desktopButton.type = 'button';
  const desktopHelp = document.createElement('p');
  desktopHelp.id = 'notification-desktop-help';
  desktopHelp.textContent = 'Message previews may appear on your Windows lock screen.';
  desktopButton.setAttribute('aria-describedby', desktopHelp.id);
  const desktopStatus = document.createElement('p');
  desktopStatus.setAttribute('role', 'status');
  desktopSettings.append(desktopButton, desktopHelp, desktopStatus);
  const feedback = document.createElement('p');
  feedback.setAttribute('role', 'status');
  const items = document.createElement('div');
  panel.append(heading, all, desktopSettings, feedback, items);
  widget.append(bell, panel);
  const toast = document.createElement('div');
  toast.className = 'notification-toast';
  toast.setAttribute('role', 'status');
  toast.hidden = true;
  document.body.append(toast);
  let rows = [],
    seen = new Set(),
    initialized = false,
    loading = false,
    again = false,
    toastTimer;

  const desktopPreference = 'luvora.desktopNotifications';
  const desktopHistory = 'luvora.desktopNotificationIds';
  const desktopSupported =
    window.isSecureContext && typeof window.Notification?.requestPermission === 'function';
  let desktopEnabled = storedValue(desktopPreference) === 'on';
  let displayedIds = [];

  function storedValue(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function saveValue(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // The current tab can still show alerts when storage is unavailable.
    }
  }

  function updateDesktopButton() {
    if (!desktopSupported) return;
    desktopButton.textContent =
      desktopEnabled && Notification.permission === 'granted'
        ? 'Disable desktop notifications'
        : 'Enable desktop notifications';
  }

  desktopSettings.hidden = !desktopSupported;
  updateDesktopButton();
  desktopButton.onclick = async () => {
    desktopButton.disabled = true;
    desktopStatus.textContent = '';
    try {
      const turningOff = desktopEnabled && Notification.permission === 'granted';
      const permission =
        Notification.permission === 'default'
          ? await Notification.requestPermission()
          : Notification.permission;
      if (permission === 'granted') {
        desktopEnabled = !turningOff;
        saveValue(desktopPreference, desktopEnabled ? 'on' : 'off');
      } else if (permission === 'denied') {
        desktopEnabled = false;
        saveValue(desktopPreference, 'off');
        desktopStatus.textContent =
          'Allow notifications in your browser’s site settings to enable alerts.';
      }
    } catch {
      desktopStatus.textContent = 'This browser could not enable desktop notifications.';
    } finally {
      desktopButton.disabled = false;
      updateDesktopButton();
    }
  };

  window.addEventListener('focus', updateDesktopButton);
  window.addEventListener('storage', (event) => {
    if (event.key !== desktopPreference) return;
    desktopEnabled = event.newValue === 'on';
    updateDesktopButton();
  });

  function showDesktopNotifications(fresh) {
    if (!desktopSupported || !desktopEnabled) return;

    const show = () => {
      if (!desktopEnabled || Notification.permission !== 'granted') return;
      if (storedValue(desktopPreference) === 'off') return;
      const recent = storedValue(desktopHistory)?.split(',') ?? displayedIds;
      const seenOnDesktop = new Set(recent);
      const shown = [];

      // The inbox is newest first. Show a burst in arrival order on the desktop.
      for (const row of fresh.slice().reverse()) {
        if (seenOnDesktop.has(row.id)) continue;
        try {
          const alert = new Notification('Luvora', {
            body: notificationText(row),
            tag: `luvora-notification-${row.id}`,
          });
          alert.onclick = (event) => {
            event.preventDefault();
            window.focus();
            alert.close();
            const destination = href(row);
            if (destination !== location.pathname + location.search)
              window.location.assign(destination);
          };
          seenOnDesktop.add(row.id);
          shown.unshift(row.id);
        } catch {
          desktopStatus.textContent = 'This browser could not show a desktop notification.';
        }
      }
      if (shown.length) {
        displayedIds = [...shown, ...recent].slice(0, 100);
        saveValue(desktopHistory, displayedIds.join(','));
      }
    };

    // Serialize display across tabs so each item creates only one Windows alert.
    if (navigator.locks) void navigator.locks.request(desktopHistory, show).catch(show);
    else show();
  }

  async function api(path = '', options = {}) {
    const response = await fetch(`/api/notifications${path}`, {
      cache: 'no-store',
      ...options,
    });
    if (response.status === 204) return;
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load notifications.');
    return data;
  }
  function href(row) {
    return row.kind === 'connection_request'
      ? '/discovery/?tab=connections'
      : `/chat/?conversation=${encodeURIComponent(row.entity_id)}`;
  }
  async function mark(ids) {
    if (!ids.length) return;
    await api('/read', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    await refresh();
  }
  function render(data) {
    rows = data.notifications;
    bell.textContent = `Notifications${data.unread ? ` (${data.unread > 99 ? '99+' : data.unread})` : ''}`;
    bell.setAttribute('aria-label', `Notifications, ${data.unread} unread`);
    all.disabled = !rows.some((row) => !row.read_at);
    items.replaceChildren();
    if (!rows.length) items.textContent = 'You’re all caught up.';
    for (const row of rows) {
      const link = document.createElement('a');
      link.href = href(row);
      link.className = `notification-item${row.read_at ? '' : ' unread'}`;
      const title = document.createElement('strong');
      title.textContent = notificationText(row);
      const time = document.createElement('time');
      time.dateTime = row.created_at;
      time.textContent = new Date(row.created_at).toLocaleString();
      link.append(title, time);
      link.addEventListener('click', async (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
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
    const arrived = rows.filter((row) => !seen.has(row.id));
    if (initialized && arrived.length) showDesktopNotifications(arrived);
    const fresh = arrived.filter((row) => !row.read_at);
    if (initialized && fresh.length) {
      toast.textContent =
        fresh.length === 1 ? notificationText(fresh[0]) : `${fresh.length} new notifications`;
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
      feedback.textContent = '';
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
    bell.setAttribute('aria-expanded', String(!panel.hidden));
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
  document.addEventListener('click', (event) => {
    if (!widget.contains(event.target)) {
      panel.hidden = true;
      bell.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      panel.hidden = true;
      bell.setAttribute('aria-expanded', 'false');
      bell.focus();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  socket.on('connect', () => {
    refresh();
    window.dispatchEvent(new Event('luvora:changed'));
  });
  socket.on('chat:changed', () => {
    refresh();
    window.dispatchEvent(new Event('luvora:changed'));
  });
  socket.on('notifications:changed', refresh);
  window.addEventListener('luvora:notifications-read', refresh);
  if (new URLSearchParams(location.search).get('tab') === 'connections')
    document.querySelector('#connections-tab')?.click();
  refresh();
})();
