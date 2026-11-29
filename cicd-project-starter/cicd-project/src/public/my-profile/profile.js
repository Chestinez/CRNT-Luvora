'use strict';
const el = (id) => document.getElementById(id);

async function read(path) {
  const response = await fetch(path, { cache: 'no-store' });
  if (response.status === 401) window.location.replace('/login');
  const data = await response.json();
  if (data.code === 'MFA_REQUIRED') window.location.replace('/auth/security.html');
  if (!response.ok) throw new Error('Profile request failed');
  return data;
}

function optional(id, value) {
  el(id).textContent = value || '';
  el(id).hidden = !value;
}

async function loadPhoto() {
  const image = el('photo');
  try {
    const { photo } = await read('/api/profile-setup/me/photos/primary');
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

async function loadPersonality() {
  try {
    const { assessment } = await read('/api/personality/assessment');
    const type = assessment?.result?.type;
    const character = assessment?.published && window.LuvoraPersonality.characters[type];
    if (character) {
      el('personality-type').textContent = type;
      el('character-name').textContent = character.name;
      el('character-symbol').textContent = character.symbol;
      el('personality-result').hidden = false;
      const image = el('character-image');
      image.onload = () => {
        image.hidden = false;
        el('character-symbol').hidden = true;
      };
      image.src = '/personality/mascots/' + type + '.png';
    } else {
      const link = el('quiz-link');
      if (assessment?.result) link.textContent = 'View my result';
      else link.textContent = assessment ? 'Resume quiz' : 'Take the quiz';
      link.hidden = false;
    }
    el('personality-status').hidden = true;
  } catch {
    el('personality-status').textContent = 'Couldn’t load your personality. Refresh to retry.';
  }
}

async function loadProfile() {
  try {
    const { profile } = await read('/api/profile-setup/me');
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
    optional('region', profile.region_code);
    optional('goal', profile.relationship_goal);
    const interests = profile.interests ?? [];
    const catalog = new Map(
      (profile.interest_catalog ?? []).map(({ slug, label }) => [slug, label]),
    );
    el('interests').replaceChildren(
      ...interests.map((slug) => {
        const interest = document.createElement('li');
        interest.textContent = catalog.get(slug) ?? slug;
        return interest;
      }),
    );
    el('interests').hidden = !interests.length;
    el('about').hidden = !(
      profile.gender ||
      profile.zodiac_sign ||
      profile.region_code ||
      profile.relationship_goal ||
      interests.length
    );
    const readiness = window.LuvoraProfileReadiness(profile);
    if (readiness) {
      el('discovery-readiness-text').textContent = readiness.text;
      if (readiness.href) {
        el('discovery-readiness-action').href = readiness.href;
        el('discovery-readiness-action').textContent = readiness.label;
        el('discovery-readiness-action').hidden = false;
      }
      el('discovery-readiness').hidden = false;
    }
    el('profile').hidden = false;
    el('status').hidden = true;
    await Promise.all([loadPhoto(), loadPersonality()]);
  } catch {
    el('status').textContent = 'Couldn’t load your profile. Refresh to retry.';
  }
}

loadProfile();
