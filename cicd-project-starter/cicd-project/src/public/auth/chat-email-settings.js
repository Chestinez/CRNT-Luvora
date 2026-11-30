(() => {
  const form = document.querySelector('#chat-email-form');
  const fields = document.querySelector('#chat-email-fields');
  const enabled = document.querySelector('#chat-email-enabled');
  const status = document.querySelector('#chat-email-status');
  const reload = document.querySelector('#reload-chat-email');

  async function update(save = false) {
    fields.disabled = true;
    reload.hidden = true;
    status.textContent = save ? 'Saving notification settings…' : 'Loading notification settings…';
    try {
      const response = await fetch('/api/auth/chat-email', {
        cache: 'no-store',
        ...(save && {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Luvora-Request': '1' },
          body: JSON.stringify({ enabled: enabled.checked }),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load notification settings.');
      enabled.checked = data.enabled;
      fields.disabled = false;
      status.textContent = save ? 'Notification settings saved.' : '';
    } catch (error) {
      status.textContent = error.message;
      reload.hidden = false;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    update(true);
  });
  reload.addEventListener('click', () => update());
  window.addEventListener('pageshow', () => update());
})();
