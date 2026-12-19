(() => {
  const qs = (selector) => document.querySelector(selector);
  const qsa = (selector) => [...document.querySelectorAll(selector)];

  const slider = qs('#views');
  if (slider) {
    const viewLabel = qs('#views-label');
    const earningsLabel = qs('#earnings-label');
    let selectedRate = 150;
    const update = () => {
      const views = Number(slider.value);
      if (viewLabel) viewLabel.textContent = views.toLocaleString('en-US');
      if (earningsLabel) earningsLabel.textContent = `Rs ${Math.round(views * selectedRate / 1000).toLocaleString('en-US')}`;
    };
    slider.addEventListener('input', update);
    qsa('.rate-buttons button').forEach((button) => button.addEventListener('click', () => {
      selectedRate = Number(button.dataset.rate);
      qsa('.rate-buttons button').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
      update();
    }));
    update();
  }

  const setMessage = (selector, message) => {
    const element = qs(selector);
    element.textContent = message;
    element.hidden = false;
  };
  const postJson = async (path, payload) => {
    let response, result;
    try {
      response = await fetch(path, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      result = await response.json();
    } catch { throw new Error('Could not reach Salt Clips. Check your connection and try again.'); }
    if (!response.ok) throw new Error(result.error || 'Please try again later.');
    return result;
  };
  const workspaceFor = (user) => user.admin ? '/admin.html' : '/dashboard.html';

  const brandForm = qs('#brand-form');
  if (brandForm) {
    const success = qs('#brand-success');
    brandForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = brandForm.querySelector('button[type="submit"]');
      button.disabled = true;
      qs('#brand-error').hidden = true;
      try {
        await postJson('/api/inquiries', Object.fromEntries(new FormData(brandForm)));
        brandForm.reset();
        brandForm.hidden = true;
        success.hidden = false;
        success.focus();
      } catch (error) {
        setMessage('#brand-error', error.message);
      } finally { button.disabled = false; }
    });
    qs('#brand-reset').addEventListener('click', () => {
      success.hidden = true;
      brandForm.hidden = false;
      brandForm.elements.name.focus();
    });
  }

  const campaignGrid = qs('#campaign-grid');
  if (campaignGrid) {
    const types = { clipping: 'Clipping', ugc: 'Original UGC', sound: 'Sound campaign', logo: 'Logo campaign', theme_page: 'Theme page campaign' };
    const platforms = { tiktok: 'TikTok', instagram: 'Reels', youtube: 'Shorts', facebook: 'Facebook' };
    const rupees = (paisa) => `Rs ${(paisa / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    // The sample cards stay, with their label, until a real campaign is live.
    fetch('/api/campaigns').then((response) => response.ok ? response.json() : { campaigns: [] }).then(({ campaigns }) => {
      if (!campaigns.length) return;
      const template = campaignGrid.querySelector('article');
      campaignGrid.replaceChildren(...campaigns.map((campaign) => {
        const card = template.cloneNode(true);
        card.querySelector('.campaign-art').className = `campaign-art art-${campaign.art}`;
        card.querySelector('.campaign-art span').textContent = `${campaign.category} · ${types[campaign.type]}`;
        card.querySelector('h3').textContent = campaign.title;
        const values = [`${rupees(campaign.rate)} / 1K views`, rupees(campaign.cap), campaign.platforms.map((name) => platforms[name]).join(' · ')];
        card.querySelectorAll('dd').forEach((cell, index) => { cell.textContent = values[index]; });
        return card;
      }));
      qs('#campaign-note').hidden = true;
      qs('[data-campaign-link]').textContent = 'See live campaigns';
    }).catch(() => {});
  }

  // Signed-in visitors go to their workspace instead of the account forms.
  fetch('/api/auth/me').then((response) => response.ok ? response.json() : null).then((session) => {
    if (!session) return;
    if (qs('#signup-tab')) location.replace(workspaceFor(session.user));
    qsa('[data-signed-out]').forEach((element) => { element.hidden = true; });
    qsa('[data-signed-in]').forEach((element) => {
      element.hidden = false;
      if (session.user.admin) element.href = '/admin.html';
    });
  }).catch(() => {});

  const signupTab = qs('#signup-tab');
  if (signupTab) {
    let pendingEmail = '';
    let pendingIntent = 'signup';
    const showPanel = (name) => {
      qs('#auth-tabs').hidden = !['signup', 'login'].includes(name);
      qs('#signup-panel').hidden = name !== 'signup';
      qs('#login').hidden = name !== 'login';
      qs('#reset-panel').hidden = name !== 'reset';
      qs('#code-panel').hidden = name !== 'code';
    };
    const selectTab = (name) => {
      const signup = name === 'signup';
      signupTab.setAttribute('aria-selected', String(signup));
      qs('#login-tab').setAttribute('aria-selected', String(!signup));
      showPanel(name);
      history.replaceState(null, '', signup ? '/signup.html' : '/signup.html#login');
    };
    signupTab.addEventListener('click', () => selectTab('signup'));
    qs('#login-tab').addEventListener('click', () => selectTab('login'));
    if (location.hash === '#login') selectTab('login');
    const requestCode = async (event, intent) => {
      event.preventDefault();
      const form = event.currentTarget;
      if (!form.reportValidity()) return;
      const button = form.querySelector('button[type="submit"]');
      const resultSelector = intent === 'signup' ? '#signup-result' : '#reset-result';
      qs(resultSelector).hidden = true;
      button.disabled = true;
      try {
        const data = Object.fromEntries(new FormData(form));
        await postJson('/api/auth/request-code', { intent, email: data.email, name: data.name, password: data.password });
        pendingEmail = data.email.trim();
        pendingIntent = intent;
        if (intent === 'signup') form.elements.password.value = '';
        showPanel('code');
        qs('#code-form').hidden = false;
        qs('#code-back').hidden = false;
        qs('#code-result').hidden = true;
        qs('#code-form').reset();
        qs('#new-password-field').hidden = intent !== 'reset';
        qs('#new-password-field input').required = intent === 'reset';
        qs('#code-submit').textContent = intent === 'reset' ? 'Set new password' : 'Verify email';
        qs('#code-intro').textContent = 'If this address is eligible, enter the six-digit code we sent. It expires in 10 minutes.';
        qs('#code-form input').focus();
      } catch (error) {
        setMessage(resultSelector, error.message || 'Please try again later.');
      } finally { button.disabled = false; }
    };
    qs('#signup-form').addEventListener('submit', (event) => requestCode(event, 'signup'));
    qs('#reset-request-form').addEventListener('submit', (event) => requestCode(event, 'reset'));
    qs('#login-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      if (!form.reportValidity()) return;
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      qs('#login-result').hidden = true;
      try {
        const data = Object.fromEntries(new FormData(form));
        const response = await postJson('/api/auth/login', data);
        form.elements.password.value = '';
        location.assign(workspaceFor(response.user));
      } catch (error) {
        setMessage('#login-result', error.message || 'Please try again later.');
      } finally { button.disabled = false; }
    });
    qs('#forgot-password').addEventListener('click', () => {
      qs('#reset-request-form').elements.email.value = qs('#login-form').elements.email.value;
      showPanel('reset');
    });
    qs('#reset-back').addEventListener('click', () => selectTab('login'));
    qs('#code-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      if (!form.reportValidity()) return;
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      qs('#code-result').hidden = true;
      try {
        const data = Object.fromEntries(new FormData(form));
        const response = pendingIntent === 'reset'
          ? await postJson('/api/auth/reset-password', { email: pendingEmail, code: data.code, newPassword: data.newPassword })
          : await postJson('/api/auth/verify-signup', { email: pendingEmail, code: data.code });
        if (pendingIntent === 'signup') { location.assign(workspaceFor(response.user)); return; }
        qs('#code-form').hidden = true;
        qs('#code-intro').textContent = 'Your password has been updated.';
        qs('#code-back').textContent = 'Back to login';
        setMessage('#code-result', 'Log in with your new password. Other sessions have been signed out.');
      } catch (error) {
        setMessage('#code-result', error.message || 'Please try again later.');
      } finally { button.disabled = false; }
    });
    qs('#code-back').addEventListener('click', () => {
      qs('#code-back').textContent = 'Use another email';
      if (pendingIntent === 'reset' && qs('#code-form').hidden) selectTab('login');
      else if (pendingIntent === 'reset') showPanel('reset');
      else selectTab('signup');
    });
  }
})();
