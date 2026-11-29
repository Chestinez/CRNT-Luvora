'use strict';
const el = (id) => document.getElementById(id);

async function read(path) {
  const response = await fetch('/api/profile-setup/me' + path, { cache: 'no-store' });
  if (response.status === 401) window.location.replace('/login');
  if (!response.ok) throw new Error('Profile request failed');
  return response.json();
}

function optional(id, value) {
  el(id).textContent = value || '';
  el(id).hidden = !value;
}

async function loadPhoto() {
  const image = el('photo');
  try {
    const { photo } = await read('/photos/primary');
    if (!photo) {
      el('photo-status').textContent = 'No profile photo yet';
      return;
    }
    image.src = photo.url;
    await image.decode();
    image.hidden = false;
    el('initial').hidden = true;
    el('photo-status').hidden = true;
  } catch {
    el('photo-status').textContent = 'Couldn’t load your photo. Refresh to retry.';
  }
}

async function loadProfile() {
  try {
    const { profile } = await read('');
    const name = profile.display_name || 'Your profile';
    el('identity').textContent = [name, profile.age].filter((v) => v != null).join(', ');
    el('initial').textContent = Array.from(name.trim())[0] || '♡';
    optional('pronouns', profile.pronouns);
    el('bio').textContent = profile.bio || 'No bio yet.';
    const labels = new Map([
      ['woman', 'Woman'],
      ['man', 'Man'],
      ['non-binary', 'Non-binary'],
    ]);
    optional('gender', labels.get(profile.gender) || profile.gender);
    optional('zodiac', profile.zodiac_sign);
    el('about').hidden = !profile.gender && !profile.zodiac_sign;
    el('profile').hidden = false;
    el('status').hidden = true;
    await loadPhoto();
  } catch {
    el('status').textContent = 'Couldn’t load your profile. Refresh to retry.';
  }
}

loadProfile();
