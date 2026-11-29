'use strict';
(() => {
  const el = (id) => document.getElementById(id);
  const endpoint = '/api/profile-setup/me/photos/primary';
  const img = el('primary-photo');
  const fileInput = el('photo-file');
  const uploadButton = el('upload-photo');
  const retryCheck = el('retry-photo');
  let busy = false;
  let focusNext = false;
  let saved = false;

  async function api(options) {
    const res = await fetch(endpoint, { cache: 'no-store', ...options });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Photo request failed.');
    return result;
  }

  function showPhotoCheckRetry() {
    retryCheck.textContent = saved ? 'Retry photo preview' : 'Retry photo check';
    retryCheck.hidden = false;
  }

  async function sync(file, manualCheck = false) {
    if (busy) return;
    busy = true;
    let uploadPending = Boolean(file);
    fileInput.disabled = true;
    uploadButton.disabled = true;
    retryCheck.hidden = true;
    el('photo-error').textContent = '';
    el('photo-status').textContent = file ? 'Uploading your photo…' : 'Checking your photo…';
    try {
      if (file) {
        const result = await api({
          method: 'POST',
          headers: { 'Content-Type': file.type },
          body: file,
        });
        saved = result.saved === true;
        uploadPending = false;
      }
      const { photo } = await api();
      saved = Boolean(photo);
      el('photo-form').hidden = saved;
      el('photo-continue').hidden = !saved;
      img.hidden = true;
      el('avatar').hidden = false;
      if (photo) img.src = photo.url;
      else img.removeAttribute('src');
      el('photo-status').textContent = photo
        ? 'Your primary photo is saved.'
        : manualCheck
          ? 'No primary photo has been saved yet.'
          : '';
    } catch (error) {
      el('photo-error').textContent = error.message;
      el('photo-status').textContent = saved ? 'Your primary photo is saved.' : '';
      if (saved) {
        el('photo-form').hidden = true;
        el('photo-continue').hidden = false;
      }
      if (uploadPending) {
        uploadButton.textContent = 'Retry upload';
      } else {
        showPhotoCheckRetry();
      }
    } finally {
      busy = false;
      fileInput.disabled = false;
      uploadButton.disabled = false;
      if (focusNext && !el('saved').hidden) {
        if (uploadPending) uploadButton.focus();
        else if (!retryCheck.hidden) retryCheck.focus();
        else if (saved) el('photo-continue').focus();
        else fileInput.focus();
      }
      focusNext = false;
    }
  }
  img.addEventListener('load', () => {
    img.hidden = false;
    el('avatar').hidden = true;
  });
  img.addEventListener('error', () => {
    if (!img.hasAttribute('src')) return;
    el('photo-error').textContent = 'The photo is saved, but the preview could not load.';
    showPhotoCheckRetry();
  });
  fileInput.addEventListener('change', () => {
    uploadButton.textContent = 'Upload photo';
  });
  el('photo-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const file = fileInput.files[0];
    if (
      !file ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      !file.size ||
      file.size > 8 * 1024 * 1024
    ) {
      el('photo-error').textContent = 'Choose a JPEG, PNG or WebP between 1 byte and 8 MiB.';
      return;
    }
    focusNext = true;
    sync(file);
  });
  document.addEventListener('luvora:basics-saved', () => {
    focusNext = true;
    sync();
  });
  retryCheck.addEventListener('click', () => {
    focusNext = true;
    sync(undefined, true);
  });
  sync();
})();
