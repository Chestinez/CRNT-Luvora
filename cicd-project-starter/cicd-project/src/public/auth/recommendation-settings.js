(() => {
  const fields = document.querySelector('#recommendation-fields');
  const enabledInput = document.querySelector('#personalize-for-you');
  const reset = document.querySelector('#reset-learned-preferences');
  const reload = document.querySelector('#reload-recommendation-settings');
  const status = document.querySelector('#recommendation-status');
  const endpoint = '/api/discovery/profiles/learning';
  let enabled;
  let busy = false;

  async function update(method = 'GET') {
    if (busy) return;
    busy = true;
    fields.disabled = true;
    reload.hidden = true;
    status.textContent = method === 'GET' ? 'Loading recommendation settings…' : 'Saving…';
    try {
      const options = { method };
      if (method !== 'GET') {
        options.headers = { 'Content-Type': 'application/json' };
        options.body = JSON.stringify(method === 'PUT' ? { enabled: enabledInput.checked } : {});
      }
      const response = await fetch(endpoint, options);
      const result = await response.json();
      if (response.status === 401) return window.location.replace('/login');
      if (result.code === 'MFA_REQUIRED') return window.location.replace('/auth/security.html');
      if (!response.ok)
        throw new Error(result.error || 'Could not update recommendation settings.');
      enabled = result.enabled;
      if (method === 'DELETE') {
        status.textContent = 'Learned preferences reset.';
      } else if (method === 'PUT') {
        status.textContent = enabled ? 'Personalization is on.' : 'Personalization is off.';
      } else {
        status.textContent = '';
      }
    } catch (error) {
      status.textContent = error.message;
      reload.hidden = false;
    } finally {
      enabledInput.checked = enabled === true;
      reset.disabled = enabled !== true;
      fields.disabled = enabled === undefined;
      busy = false;
    }
  }

  enabledInput.addEventListener('change', () => update('PUT'));
  reset.addEventListener('click', () => update('DELETE'));
  reload.addEventListener('click', () => update());
  window.addEventListener('pageshow', () => update());
})();
