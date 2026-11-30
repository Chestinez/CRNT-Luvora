'use strict';
(() => {
  const el = (id) => document.getElementById(id);
  const editing = new URLSearchParams(window.location.search).get('mode') === 'edit';
  const photoPath = '/photos/primary';
  const fileInput = el('photo-file');
  let profile;
  let selectedFile = null;
  let localPhotoUrl;
  let savedPhotoUrl;
  let photoSaved = false;
  let busy = false;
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

  if (editing) {
    document.title = 'Edit profile · Luvora';
    el('section-label').textContent = 'My profile';
    el('title').textContent = 'Edit profile';
    el('save-basics').textContent = 'Save changes';
    el('cancel-edit').hidden = false;
    el('cancel-edit').addEventListener('click', () => window.location.replace('/my-profile/'));
  }

  function genderChoice() {
    return document.querySelector('input[name="gender"]:checked');
  }
  function genderValue() {
    return genderChoice()?.value === ':custom:'
      ? el('custom-gender').value.trim()
      : genderChoice()?.value || '';
  }
  function syncGenderField() {
    const custom = genderChoice()?.value === ':custom:';
    el('custom-field').hidden = !custom;
    el('custom-gender').disabled = !custom;
    el('custom-gender').required = custom;
  }
  function updatePreview() {
    if (!profile) return;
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
    const choice = genderChoice();
    const genderLabel =
      choice?.value === ':custom:' ? genderValue() : choice?.nextElementSibling.textContent;
    const byline = [genderLabel || '', el('pronouns').value]
      .map((v) => v.trim())
      .filter(Boolean)
      .join(' · ');
    el('byline').textContent = byline;
    el('byline').hidden = !byline;
    const bio = el('bio').value.trim();
    const length = Array.from(bio).length;
    el('bio').setCustomValidity(
      length > 150 && bio !== (profile.bio ?? '').trim()
        ? 'Shorten your bio to 150 characters.'
        : '',
    );
    el('bio-count').textContent = length + ' / 150';
    el('preview-bio').textContent = bio;
    el('preview-bio').hidden = !bio;
    el('sign').textContent = sign || '';
    el('sign').hidden = !sign;
    el('preview-interests').replaceChildren(
      ...Array.from(el('interest-choices').querySelectorAll('input:checked'), (input) => {
        const tag = document.createElement('span');
        tag.textContent = input.nextElementSibling.textContent;
        return tag;
      }),
    );
    el('preview').hidden = false;
  }

  async function request(path, options) {
    const response = await fetch('/api/profile-setup/me' + path, options);
    const result = await response.json();
    if (response.status === 401) window.location.replace('/login');
    if (result.code === 'MFA_REQUIRED') window.location.replace('/auth/security.html');
    if (!response.ok)
      throw Object.assign(new Error(result.error || 'Profile request failed.'), {
        status: response.status,
      });
    return result;
  }
  function showPhoto(url) {
    for (const id of ['primary-photo', 'photo-thumbnail']) {
      const img = el(id);
      img.hidden = !url;
      if (url) img.src = url;
      else img.removeAttribute('src');
    }
    el('avatar').hidden = Boolean(url);
    el('photo-initial').hidden = Boolean(url);
    el('choose-photo').textContent = url || photoSaved ? 'Change photo' : 'Add photo';
  }
  async function loadPhoto() {
    el('retry-photo').hidden = true;
    el('photo-error').textContent = '';
    try {
      const { photo } = await request(photoPath);
      photoSaved = Boolean(photo);
      savedPhotoUrl = photo?.url;
      if (!selectedFile) showPhoto(savedPhotoUrl);
    } catch (error) {
      el('photo-error').textContent = error.message;
      el('retry-photo').hidden = false;
    }
  }
  function showForm() {
    el('name').value = profile.display_name ?? '';
    el('bio').value = profile.bio ?? '';
    el('birthday').max = profile.latest_birthday;
    el('birthday').value = profile.birthday ?? '';
    const savedGender = profile.gender ?? '';
    const radios = [...document.querySelectorAll('input[name="gender"]')];
    const preset = radios.some(
      (radio) => radio.value === savedGender && savedGender !== ':custom:',
    );
    for (const radio of radios)
      radio.checked = Boolean(savedGender) && radio.value === (preset ? savedGender : ':custom:');
    el('custom-gender').value = preset ? '' : savedGender;
    syncGenderField();
    el('pronouns').value = profile.pronouns ?? '';
    const catalog = profile.interest_catalog ?? [];
    const selected = new Set(profile.interests ?? []);
    el('interest-field').hidden = !catalog.length;
    el('interest-choices').replaceChildren(
      ...catalog.map(({ slug, label }) => {
        const choice = document.createElement('label');
        choice.className = 'choice';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = slug;
        checkbox.checked = selected.has(slug);
        const text = document.createElement('span');
        text.textContent = label;
        choice.append(checkbox, text);
        return choice;
      }),
    );
    el('status').textContent = '';
    el('basics').hidden = false;
    el('fields').disabled = false;
    el('cancel-edit').disabled = false;
    updatePreview();
  }
  async function load() {
    el('reload').hidden = true;
    el('error').textContent = '';
    el('status').textContent = 'Loading your profile…';
    try {
      ({ profile } = await request(''));
      photoSaved = profile.has_primary_photo === true;
      await loadPhoto();
      showForm();
    } catch (error) {
      el('status').textContent = '';
      el('error').textContent = error.message;
      el('reload').hidden = false;
    }
  }

  el('basics').addEventListener('input', () => {
    syncGenderField();
    updatePreview();
  });
  el('choose-photo').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    el('photo-error').textContent = '';
    if (localPhotoUrl) URL.revokeObjectURL(localPhotoUrl);
    localPhotoUrl = undefined;
    selectedFile = null;
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      !file.size ||
      file.size > 8 * 1024 * 1024
    ) {
      fileInput.value = '';
      el('photo-status').textContent = '';
      el('photo-error').textContent = 'Choose a JPEG, PNG or WebP between 1 byte and 8 MiB.';
      showPhoto(savedPhotoUrl);
      return;
    }
    selectedFile = file;
    localPhotoUrl = URL.createObjectURL(file);
    showPhoto(localPhotoUrl);
    el('photo-status').textContent = 'Photo ready to save.';
  });
  el('primary-photo').addEventListener('error', () => {
    el('primary-photo').hidden = true;
    el('avatar').hidden = false;
    el('photo-thumbnail').hidden = true;
    el('photo-initial').hidden = false;
    el('photo-error').textContent =
      'Could not display this photo. Choose another photo or retry the saved preview.';
    el('retry-photo').hidden = !photoSaved;
  });
  el('retry-photo').addEventListener('click', loadPhoto);

  el('basics').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || el('fields').disabled) return;
    if (!editing && !photoSaved && !selectedFile) {
      el('photo-error').textContent = 'Add a profile photo before continuing.';
      el('choose-photo').focus();
      return;
    }
    busy = true;
    el('fields').disabled = true;
    el('error').textContent = '';
    el('status').textContent = 'Saving your profile…';
    let uploadingPhoto = false;
    try {
      ({ profile } = await request('/basics', {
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
      }));
      if (selectedFile) {
        uploadingPhoto = true;
        el('status').textContent = 'Saving your photo…';
        const result = await request(photoPath, {
          method: 'POST',
          headers: { 'Content-Type': selectedFile.type },
          body: selectedFile,
        });
        if (result.saved !== true)
          throw new Error('Your photo could not be confirmed. Please try again.');
        photoSaved = true;
        savedPhotoUrl = localPhotoUrl;
        selectedFile = null;
        fileInput.value = '';
        el('photo-status').textContent = 'Your photo is saved.';
      }
      window.location.replace(editing ? '/my-profile/' : '/compatibility/');
    } catch (error) {
      el('error').textContent = uploadingPhoto
        ? 'Your details are saved. ' + error.message + ' Your selected photo is ready to retry.'
        : error.message;
      el('reload').hidden = error.status !== 409;
      el('fields').disabled = error.status === 409;
    } finally {
      busy = false;
      if (el('reload').hidden) el('fields').disabled = false;
      el('status').textContent = '';
    }
  });
  el('reload').addEventListener('click', load);
  load();
})();
