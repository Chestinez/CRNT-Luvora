'use strict';
(() => {
  const el = (id) => document.getElementById(id);
  const editing = new URLSearchParams(window.location.search).get('mode') === 'edit';
  if (editing) {
    document.title = 'Edit profile · Luvora';
    el('section-label').textContent = 'My profile';
    el('title').textContent = 'Edit profile';
    el('save-basics').textContent = 'Save changes';
    el('cancel-edit').hidden = false;
    el('cancel-edit').addEventListener('click', () => window.location.replace('/my-profile/'));
  }
  let profile;
  const signs = [
    'Capricorn',
    'Aquarius',
    'Pisces',
    'Aries',
    'Taurus',
    'Gemini',
    'Cancer',
    'Leo',
    'Virgo',
    'Libra',
    'Scorpio',
    'Sagittarius',
  ];
  const boundaries = [20, 19, 21, 20, 21, 21, 23, 23, 23, 23, 22, 22];

  function syncGenderField() {
    const custom = el('gender').value === ':custom:';
    el('custom-field').hidden = !custom;
    el('custom-gender').disabled = !custom;
    el('custom-gender').required = custom;
  }
  function genderValue() {
    return el('gender').value === ':custom:'
      ? el('custom-gender').value.trim()
      : el('gender').value;
  }
  el('gender').addEventListener('change', () => {
    syncGenderField();
    updatePreview();
  });
  function updatePreview() {
    const name = el('name').value.trim();
    const birthday = el('birthday').value;
    const tooYoung = birthday && birthday > profile.latest_birthday;
    el('birthday-error').textContent = tooYoung ? 'You must be at least 18.' : '';
    let age;
    let sign;
    if (birthday && !tooYoung && el('birthday').validity.valid) {
      if (birthday === profile.birthday) {
        age = profile.age;
        sign = profile.zodiac_sign;
      } else {
        const [year, month, day] = birthday.split('-').map(Number);
        const today = profile.today || new Date().toISOString().slice(0, 10);
        age = Number(today.slice(0, 4)) - year - Number(today.slice(5) < birthday.slice(5));
        sign = signs[(month - 1 + Number(day >= boundaries[month - 1])) % 12];
      }
    }
    el('identity').textContent = [name || 'Your name', age].filter((v) => v != null).join(', ');
    el('avatar').textContent =
      name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((word) => Array.from(word)[0])
        .join('')
        .toLocaleUpperCase() || '♡';
    const genderLabel =
      el('gender').value && el('gender').value !== ':custom:'
        ? el('gender').selectedOptions[0].textContent
        : genderValue();
    const byline = [genderLabel, el('pronouns').value]
      .map((v) => v.trim())
      .filter(Boolean)
      .join(' · ');
    el('byline').textContent = byline;
    el('byline').hidden = !byline;
    const field = el('bio');
    const bio = field.value.trim();
    const length = Array.from(bio).length;
    field.setCustomValidity(
      length > 150 && bio !== (profile.bio ?? '').trim()
        ? 'Shorten your bio to 150 characters.'
        : '',
    );
    el('bio-count').textContent = length + ' / 150';
    el('preview-bio').textContent = bio;
    el('preview-bio').hidden = !bio;
    el('sign').textContent = sign || '';
    el('sign').hidden = !sign;
    el('preview').hidden = false;
  }
  el('basics').addEventListener('input', updatePreview);
  async function request(path, options) {
    const response = await fetch('/api/profile-setup/me' + path, options);
    const result = await response.json();
    if (response.status === 401) window.location.replace('/login');
    if (result.code === 'MFA_REQUIRED') window.location.replace('/auth/security.html');
    if (!response.ok)
      throw Object.assign(new Error(result.error || 'Could not load your profile.'), {
        status: response.status,
      });
    return result.profile;
  }
  function showInterests() {
    const catalog = profile.interest_catalog ?? [];
    const selected = new Set(profile.interests);
    el('interest-field').hidden = !catalog.length;
    el('interest-choices').replaceChildren(
      ...catalog.map(({ slug, label }) => {
        const choice = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = slug;
        checkbox.checked = selected.has(slug);
        choice.append(checkbox, label);
        return choice;
      }),
    );
  }
  function showForm() {
    el('name').value = profile.display_name ?? '';
    el('bio').value = profile.bio ?? '';
    el('birthday').max = profile.latest_birthday;
    el('birthday').value = profile.birthday ?? '';
    const savedGender = profile.gender ?? '';
    const preset = Array.from(el('gender').options).some(
      (option) => option.value !== ':custom:' && option.value === savedGender,
    );
    el('gender').value = preset ? savedGender : ':custom:';
    el('custom-gender').value = preset ? '' : savedGender;
    syncGenderField();
    el('pronouns').value = profile.pronouns ?? '';
    el('region-code').value = profile.region_code ?? '';
    el('relationship-goal').value = profile.relationship_goal ?? '';
    showInterests();
    el('status').textContent = '';
    el('basics').hidden = false;
    el('saved').hidden = true;
    el('fields').disabled = false;
    updatePreview();
  }
  async function load() {
    el('reload').hidden = true;
    el('error').textContent = '';
    el('status').textContent = 'Loading your profile…';
    try {
      profile = await request('');
      showForm();
    } catch (error) {
      el('status').textContent = '';
      el('error').textContent = error.message;
      el('reload').hidden = false;
    }
  }
  el('basics').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (el('fields').disabled) return;
    el('fields').disabled = true;
    el('error').textContent = '';
    el('status').textContent = 'Saving…';
    el('cancel-edit').disabled = true;
    try {
      profile = await request('/basics', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          display_name: el('name').value.trim(),
          birthday: el('birthday').value,
          gender: genderValue(),
          pronouns: el('pronouns').value.trim(),
          ...(el('bio').value.trim() !== (profile.bio ?? '').trim()
            ? { bio: el('bio').value.trim() }
            : {}),
          region_code: el('region-code').value.trim(),
          relationship_goal: el('relationship-goal').value.trim(),
          ...(!el('interest-field').hidden
            ? {
                interests: Array.from(
                  el('interest-choices').querySelectorAll(':checked'),
                  (choice) => choice.value,
                ),
              }
            : {}),
          revision: profile.revision,
        }),
      });
      if (editing) {
        window.location.replace('/my-profile/');
        return;
      }
      updatePreview();
      el('basics').hidden = true;
      el('saved').hidden = false;
      document.dispatchEvent(new Event('luvora:basics-saved'));
    } catch (error) {
      el('error').textContent = error.message;
      el('reload').hidden = error.status !== 409;
      el('fields').disabled = error.status === 409;
      el('cancel-edit').disabled = false;
    } finally {
      el('status').textContent = '';
    }
  });
  el('reload').addEventListener('click', load);
  el('edit').addEventListener('click', () => {
    showForm();
    el('name').focus();
  });
  load();
})();
