(() => {
  const form = document.querySelector('#details-form');
  const fields = document.querySelector('#profile-fields');
  const birthDate = document.querySelector('#birth-date');
  const notice = document.querySelector('#profile-notice');
  const profileUrl = '/api/profiles/me';

  let savedInterests = [];

  async function profileRequest(options) {
    const response = await fetch(profileUrl, options);
    const data = await response.json();
    if (response.status === 401) {
      window.location.replace('/login');
      return null;
    }
    if (data.code === 'MFA_REQUIRED') {
      window.location.replace('/auth/security.html');
      return null;
    }
    if (!response.ok) throw new Error(data.error || 'Could not load your profile.');
    return data;
  }

  async function load() {
    try {
      const data = await profileRequest();
      if (!data) return;
      const { profile } = data;
      for (const key of [
        'display_name',
        'bio',
        'gender',
        'pronouns',
        'region_code',
        'relationship_goal',
      ]) {
        form.elements.namedItem(key).value = profile[key] ?? '';
      }
      birthDate.disabled = profile.has_date_of_birth;
      birthDate.required = !profile.has_date_of_birth;
      document.querySelector('#birth-field').hidden = profile.has_date_of_birth;
      savedInterests = profile.interests;
      notice.textContent = '';
      fields.disabled = false;
    } catch (error) {
      notice.textContent = `${error.message} Reload the page to try again.`;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    const body = { ...Object.fromEntries(values), interests: savedInterests };
    fields.disabled = true;
    notice.textContent = 'Saving your profile…';
    try {
      const data = await profileRequest({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!data) return;
      if (data.profile.has_date_of_birth) {
        birthDate.disabled = true;
        birthDate.required = false;
        document.querySelector('#birth-field').hidden = true;
      }
      notice.textContent = 'Profile saved.';
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      fields.disabled = false;
    }
  });

  void load();
})();
