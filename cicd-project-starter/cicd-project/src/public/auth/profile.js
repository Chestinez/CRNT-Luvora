(() => {
  const form = document.querySelector('#details-form');
  const fields = document.querySelector('#profile-fields');
  const birthDate = document.querySelector('#birth-date');
  const interests = document.querySelector('#interest-options');
  const notice = document.querySelector('#profile-notice');
  const visibility = document.querySelector('#profile-visibility');
  const profileUrl = '/api/profiles/me';

  function showVisibility(profile) {
    if (!profile.onboarding_complete) {
      visibility.textContent = 'Save your profile to complete setup.';
    } else if (profile.verification_status !== 'approved') {
      visibility.textContent =
        profile.verification_status === 'pending'
          ? 'Your face verification is under review. Discovery requires approval.'
          : 'Discovery requires approved face verification before your profile can appear.';
    } else {
      visibility.textContent = profile.is_discoverable
        ? 'Discovery visibility is on. Matching preferences still apply.'
        : 'Your profile is private. Turn on Discovery visibility in Settings when you’re ready.';
    }
  }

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
      const { profile, interestCatalog } = data;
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
      interests.replaceChildren(
        ...interestCatalog.map(({ slug, label }) => {
          const choice = document.createElement('label');
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.name = 'interests';
          checkbox.value = slug;
          checkbox.checked = profile.interests.includes(slug);
          choice.append(checkbox, label);
          return choice;
        }),
      );
      if (!interestCatalog.length) interests.textContent = 'Interest choices are unavailable.';
      showVisibility(profile);
      notice.textContent = '';
      fields.disabled = false;
    } catch (error) {
      notice.textContent = `${error.message} Reload the page to try again.`;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    const body = { ...Object.fromEntries(values), interests: values.getAll('interests') };
    fields.disabled = true;
    notice.textContent = 'Saving your profile…';
    try {
      const data = await profileRequest({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!data) return;
      showVisibility(data.profile);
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
