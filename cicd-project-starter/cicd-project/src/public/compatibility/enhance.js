'use strict';
(() => {
  const el = (id) => document.getElementById(id);
  const managing = new URLSearchParams(window.location.search).get('manage') === '1';
  let assessment;
  let busy = false;
  function routeSession(response, data) {
    if (response.status === 401) window.location.replace('/login');
    if (data.code === 'MFA_REQUIRED') window.location.replace('/auth/security.html');
  }
  async function load() {
    el('content').hidden = true;
    el('status').hidden = false;
    el('discovery-link').hidden = !managing;
    el('retry').hidden = true;
    el('notice').textContent = '';
    el('status').textContent = 'Loading your progress…';
    try {
      const response = await fetch('/api/compatibility/assessment');
      const data = await response.json();
      routeSession(response, data);
      if (!response.ok) throw new Error(data.error || 'Could not load progress.');
      assessment = data.assessment;
      const complete = Boolean(assessment?.core_completed_at);
      if (!managing && !complete) {
        window.location.replace('./');
        return;
      }
      document.title = managing
        ? 'My preferences · Luvora'
        : 'Discover your MBTI character · Luvora';
      el('invitation').hidden = managing;
      el('management').hidden = !managing;
      el('status').hidden = !managing;
      el('status').textContent = complete
        ? 'Your core preferences are saved.'
        : 'Complete your core preferences to receive compatibility recommendations.';
      el('core').href = complete ? './?edit=1' : './';
      el('core').querySelector('strong').textContent = complete
        ? 'Edit my Discovery preference and answers →'
        : 'Complete my core preferences →';
      el('delete').hidden = !assessment;
      el('content').hidden = false;
    } catch (error) {
      el('status').textContent = '';
      el('notice').textContent = error.message;
      el('retry').hidden = false;
    }
  }
  el('retry').addEventListener('click', load);
  el('delete').addEventListener('click', async () => {
    if (
      busy ||
      !assessment ||
      !window.confirm(
        'Delete all compatibility answers and partner preferences? This cannot be undone.',
      )
    )
      return;
    busy = true;
    el('delete').disabled = true;
    try {
      const response = await fetch('/api/compatibility/assessment', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: assessment.revision }),
      });
      if (!response.ok) {
        const data = await response.json();
        routeSession(response, data);
        throw new Error(data.error || 'Could not delete answers.');
      }
      await load();
    } catch (error) {
      el('notice').textContent = error.message;
      el('retry').hidden = false;
    } finally {
      busy = false;
      el('delete').disabled = false;
    }
  });
  load();
})();
