'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const state = { user: null, isAdmin: false, csrfToken: '', categories: [], posts: [], preferences: {}, notifications: [], nextCursor: null };
  let category = '', sort = 'newest', search = '', authMode = 'login', editingId = null, recoveryKey = '', reportTarget = null, toastTimer, loadVersion = 0;
  let feedLimit = 50;
  let selectedPost = new URLSearchParams(location.search).get('post') || '';
  const fragment = new URLSearchParams(location.hash.slice(1));
  let ownerToken = fragment.get('owner') || '';
  if (ownerToken) history.replaceState(null, '', location.pathname + location.search);
  const openedComments = new Set(), pendingRequests = new Map();
  const transientActions = new Set(['register', 'login', 'recover', 'logout', 'claimAdmin', 'deleteAccount', 'rotateRecovery']);
  function el(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
  function button(text, fn, className = '') { const node = el('button', className, text); node.type = 'button'; node.addEventListener('click', () => Promise.resolve(fn(node)).catch((error) => toast(error.message))); return node; }
  function on(id, event, fn) { $(id).addEventListener(event, (e) => { Promise.resolve(fn(e)).catch((error) => toast(error.message)); }); }
  function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5500); }
  function open(id) { if (!$(id).open) $(id).showModal(); }
  function date(value) { const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleString('nb-NO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function download(name, text, type = 'text/plain;charset=utf-8') { const url = URL.createObjectURL(new Blob([text], { type })); const a = el('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  async function copy(text) { if (!navigator.clipboard) throw new Error('Kopiering er ikke tilgjengelig. Bruk Last ned i stedet.'); await navigator.clipboard.writeText(text); }
  async function api(action, payload) {
    const writing = payload !== undefined;
    const qs = new URLSearchParams({ action });
    if (!writing && (action === 'bootstrap' || action === 'feed')) { if (category) qs.set('category', category); qs.set('sort', sort); qs.set('limit', String(feedLimit)); if (search) qs.set('search', search); if (selectedPost) qs.set('postId', selectedPost); }
    const key = writing && !transientActions.has(action) ? JSON.stringify({ action, ...payload }) : null;
    let requestId = key && pendingRequests.get(key);
    if (!requestId) requestId = crypto.randomUUID();
    if (key) pendingRequests.set(key, requestId);
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch('/api/community?' + qs, { method: writing ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', signal: controller.signal, headers: writing ? { 'Content-Type': 'application/json', 'X-CSRF-Token': state.csrfToken } : { Accept: 'application/json' }, body: writing ? JSON.stringify({ action, ...payload, requestId }) : undefined });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok === false) { if (key && response.status < 500) pendingRequests.delete(key); const error = new Error(data.error || (response.status === 429 ? 'Litt mange forsøk. Vent et øyeblikk og prøv igjen.' : 'Handlingen kunne ikke fullføres. Prøv igjen.')); error.status = response.status; throw error; }
      if (key) pendingRequests.delete(key);
      if (data.csrfToken) state.csrfToken = data.csrfToken;
      return data;
    } catch (error) { if (error.name === 'AbortError') throw new Error('Det tok for lang tid. Prøv igjen – samme innsending blir ikke laget dobbelt.'); throw error; }
    finally { clearTimeout(timer); }
  }
  function apply(data) { for (const key of ['user', 'isAdmin', 'csrfToken', 'categories', 'posts', 'preferences', 'notifications', 'nextCursor']) if (Object.prototype.hasOwnProperty.call(data, key)) state[key] = data[key]; }
  async function load() {
    const version = ++loadVersion;
    try { const data = await api('bootstrap'); if (version !== loadVersion) return; apply(data); $('serviceMessage').hidden = true; for (const id of ['accountButton','startConversation','emptyPostButton']) $(id).disabled = false; render(); }
    catch (error) { if (version !== loadVersion) return; if (error.status === 404 && selectedPost) { state.posts = []; render(); return; } for (const id of ['accountButton','startConversation','emptyPostButton']) $(id).disabled = true; $('serviceMessage').replaceChildren(el('span', '', 'Samtalene kunne ikke lastes. Rettighetshjelperen kan fortsatt brukes. '), button('Prøv igjen', load, 'secondary-button')); $('serviceMessage').hidden = false; $('feed').replaceChildren(); $('emptyState').hidden = true; }
  }
  async function mutate(action, payload, node) { if (node) node.disabled = true; try { const data = await api(action, payload); await load(); return data; } finally { if (node) node.disabled = false; } }
  function needLogin() { if (state.user) return false; setAuth('login'); open('authDialog'); return true; }
  function render() {
    $('accountButton').textContent = state.user ? 'Min konto' : 'Logg inn'; $('notificationsButton').hidden = !state.user; $('adminButton').hidden = !state.isAdmin;
    const unread = state.notifications.filter((n) => !n.read).length; $('notificationCount').textContent = unread ? '(' + unread + ')' : '';
    $('ownerSetup').hidden = !ownerToken; $('claimOwnerButton').textContent = state.user ? 'Aktiver administratortilgang' : 'Opprett konto eller logg inn';
    const list = $('categoryList'); list.replaceChildren();
    for (const name of ['', ...state.categories]) { const item = button(name || 'Alle samtaler', async () => { category = name; selectedPost = ''; await load(); }, 'category-button' + (category === name ? ' active' : '')); item.setAttribute('aria-pressed', String(category === name)); list.append(item); }
    const current = $('postCategory').value;
    $('postCategory').replaceChildren(new Option('Velg tema', ''), ...state.categories.map((name) => new Option(name, name))); if (state.categories.includes(current)) $('postCategory').value = current;
    $('sortMenu').value = sort; $('loadMore').hidden = !state.nextCursor;
    $('feedTitle').textContent = selectedPost ? 'Samtalen' : sort === 'saved' ? 'Lagrede innlegg' : sort === 'mine' ? 'Mine innlegg' : category || 'Samtaler';
    $('feedDescription').textContent = sort === 'foryou' ? (state.preferences.personalized ? 'Temaene du selv har valgt vises først.' : 'Velg interesser på Min konto for en personlig rekkefølge.') : sort === 'saved' ? 'Innleggene du vil finne igjen.' : 'Spørsmål, erfaringer og små steg videre.';
    $('clearFilter').hidden = !selectedPost && !search && !category && sort === 'newest';
    $('feed').replaceChildren(...state.posts.map(renderPost));
    $('emptyState').hidden = state.posts.length > 0;
    $('emptyDescription').textContent = selectedPost ? 'Innlegget er ikke tilgjengelig. Det kan være fjernet eller vente på godkjenning.' : search ? 'Vi fant ingen treff. Prøv et annet ord eller vis alle samtaler.' : sort === 'saved' ? 'Trykk «Lagre» på en samtale for å finne den igjen her.' : 'Ingen samtaler her ennå. Du kan starte den første, eller utforske rettighetshjelperen.';
  }
  function openComposer(post) {
    if (needLogin()) return;
    editingId = post ? post.id : null; $('postForm').reset(); $('postStatus').textContent = '';
    $('composerTitle').textContent = post ? 'Rediger innlegget' : 'Hva har du på hjertet?'; $('publishButton').textContent = post ? 'Lagre endringer' : 'Publiser innlegg';
    if (post) { $('postTitle').value = post.title; $('postContent').value = post.content; $('postCategory').value = post.category; $('postTags').value = (post.tags || []).join(', '); $('postAnonymously').checked = post.isAnonymous !== false; }
    else if (category) $('postCategory').value = category;
    $('composer').hidden = false; $('composer').scrollIntoView({ block: 'start', behavior: 'auto' }); $('postTitle').focus();
  }
  function showReport(post, comment) { if (needLogin()) return; reportTarget = { postId: post.id, ...(comment ? { commentId: comment.id } : {}) }; $('reportForm').reset(); $('reportStatus').textContent = ''; open('reportDialog'); }
  function renderPost(post) {
    const card = el('article', 'post-card'); card.id = 'post-' + post.id;
    if (post.moderationStatus !== 'approved') card.append(el('div', 'pending-note', post.moderationStatus === 'blocked' ? 'Innlegget er skjult. Bare du og moderator kan se det.' : 'Venter på moderering. Bare du og moderator kan se innlegget.'));
    const top = el('div', 'post-top'); top.append(el('span', 'tag', post.category)); const meta = el('div', 'post-meta'); meta.append(el('span', 'post-author', post.author), el('span', '', '·'), el('time', '', date(post.createdAt || post.created_at))); top.append(meta); card.append(top, el('h3', '', post.title), el('p', 'post-content', post.content));
    if (post.authorBadge) card.append(el('span', 'tag', post.authorBadge));
    if (post.moderationReason && (post.owned || state.isAdmin)) card.append(el('p', 'small-text', post.moderationReason));
    if (post.tags?.length) { const row = el('div', 'tag-row'); post.tags.forEach((tag) => row.append(el('span', '', '#' + tag))); card.append(row); }
    const actions = el('div', 'post-actions');
    const vote = button('♡ Hjalp meg · ' + post.upvotes, async (node) => { if (!needLogin()) await mutate('vote', { postId: post.id, active: !post.liked }, node); }); vote.setAttribute('aria-pressed', String(Boolean(post.liked)));
    const commentsButton = button('◌ ' + post.comments.length + ' svar', () => { if (openedComments.has(post.id)) openedComments.delete(post.id); else openedComments.add(post.id); comments.hidden = !openedComments.has(post.id); commentsButton.setAttribute('aria-expanded', String(!comments.hidden)); }); commentsButton.setAttribute('aria-expanded', String(openedComments.has(post.id))); commentsButton.setAttribute('aria-controls', 'comments-' + post.id);
    const saved = button(post.saved ? '◆ Lagret' : '◇ Lagre', async (node) => { if (!needLogin()) await mutate('save', { postId: post.id, active: !post.saved }, node); }); saved.setAttribute('aria-pressed', String(Boolean(post.saved)));
    const menu = el('div', 'post-menu'); menu.hidden = true;
    const menuButton = button('•••', () => { menu.hidden = !menu.hidden; menuButton.setAttribute('aria-expanded', String(!menu.hidden)); }, 'menu-toggle'); menuButton.setAttribute('aria-label', 'Flere valg for innlegget'); menuButton.setAttribute('aria-expanded', 'false');
    menu.append(button('Kopier lenke', async () => { await copy(location.origin + '/?post=' + encodeURIComponent(post.id)); toast('Lenken er kopiert.'); }), button('Rapporter', () => showReport(post)), button('Skjul innlegg', async (node) => { if (!needLogin()) { await mutate('hide', { postId: post.id, active: true }, node); toast('Innlegget er skjult for deg.'); } }));
    if (!post.owned) menu.append(button('Skjul forfatter', async (node) => { if (!needLogin()) { await mutate('blockAuthor', { postId: post.id, active: true }, node); toast('Du ser ikke lenger innlegg fra denne forfatteren.'); } }));
    if (post.owned || state.isAdmin) menu.append(button('Rediger', () => openComposer(post)), button('Slett innlegg', async (node) => { if (confirm('Slette dette innlegget og tilhørende kommentarer?')) { await mutate('deletePost', { postId: post.id }, node); toast('Innlegget er slettet.'); } }));
    actions.append(vote, commentsButton, saved, menuButton); card.append(actions, menu);
    const comments = el('section', 'comments'); comments.id = 'comments-' + post.id; comments.hidden = !openedComments.has(post.id); comments.setAttribute('aria-label', 'Svar i samtalen');
    const commentList = el('div', 'comment-list'); let replyId = null;
    const form = el('form', 'comment-form'), label = el('label', '', 'Skriv et svar'), input = el('textarea'); input.id = 'reply-' + post.id; input.required = true; input.minLength = 3; input.maxLength = 500; input.rows = 3; label.htmlFor = input.id; input.placeholder = 'Et støttende eller nyttig svar …';
    const replyHint = el('p', 'small-text'); replyHint.hidden = true;
    const anonLabel = el('label', 'consent'), anon = el('input'); anon.type = 'checkbox'; anon.checked = true; anonLabel.append(anon, el('span', '', 'Svar som «Anonym bruker»'));
    const status = el('p', 'form-status'); status.setAttribute('role', 'status'); const submit = el('button', 'primary-button', 'Send svar'); submit.type = 'submit';
    for (const comment of post.comments) {
      const item = el('div', 'comment' + (comment.parentId ? ' reply' : '')); const cm = el('div', 'comment-meta'); cm.append(el('strong', '', comment.author), el('time', '', date(comment.createdAt || comment.created_at))); item.append(cm, el('p', '', comment.content));
      if (comment.moderationStatus !== 'approved') item.append(el('small', '', comment.moderationStatus === 'blocked' ? 'Skjult av moderator' : 'Venter på moderering'));
      const ca = el('div', 'comment-actions'); ca.append(button('Svar', () => { if (!needLogin()) { replyId = comment.id; replyHint.textContent = 'Du svarer på en kommentar i samtalen.'; replyHint.hidden = false; input.focus(); } }), button('Rapporter', () => showReport(post, comment)));
      if (comment.owned || state.isAdmin) ca.append(button('Slett', async (node) => { if (confirm('Slette kommentaren din?')) await mutate('deleteComment', { commentId: comment.id }, node); }));
      item.append(ca); commentList.append(item);
    }
    form.append(label, replyHint, input, anonLabel, submit, status);
    form.addEventListener('submit', async (event) => { event.preventDefault(); if (needLogin()) return; submit.disabled = true; status.textContent = ''; try { const data = await api('comment', { postId: post.id, content: input.value.trim(), isAnonymous: anon.checked, ...(replyId ? { parentId: replyId } : {}) }); input.value = ''; await load(); toast(data.message || 'Svaret er sendt. Nye bidrag kan vente på moderering.'); } catch (error) { status.textContent = error.message; } finally { submit.disabled = false; } });
    comments.append(commentList, form); card.append(comments); return card;
  }
  function setAuth(mode) { authMode = mode; $('authStatus').textContent = ''; $('authTitle').textContent = mode === 'register' ? 'Bli en del av gjengen' : mode === 'recover' ? 'Få tilgang igjen' : 'Velkommen tilbake'; $('authIntro').textContent = mode === 'register' ? 'Velg et kallenavn. Kontoen er for NAV-gjengen, og vi trenger ikke e-postadressen din.' : mode === 'recover' ? 'Bruk nøkkelen du lagret da du opprettet kontoen, og velg et nytt passord.' : 'Logg inn med brukernavnet ditt. Du trenger ikke bruke det virkelige navnet ditt.'; $('authSubmit').textContent = mode === 'register' ? 'Opprett konto' : mode === 'recover' ? 'Lag nytt passord' : 'Logg inn'; $('loginTab').setAttribute('aria-pressed', String(mode === 'login')); $('registerTab').setAttribute('aria-pressed', String(mode === 'register')); $('termsLabel').hidden = mode !== 'register'; $('termsConsent').required = mode === 'register'; $('recoveryKeyField').hidden = mode !== 'recover'; $('authRecoveryKey').required = mode === 'recover'; $('passwordLabel').textContent = mode === 'recover' ? 'Nytt passord' : 'Passord'; $('passwordHint').hidden = mode === 'login'; $('authPassword').autocomplete = mode === 'login' ? 'current-password' : 'new-password'; }
  function showAccount() {
    if (needLogin()) return;
    $('accountName').textContent = 'Du er logget inn som ' + state.user.username + (state.isAdmin ? ' · Administrator' : ''); $('topicChoices').replaceChildren();
    for (const topic of state.categories) { const label = el('label'), input = el('input'); input.type = 'checkbox'; input.name = 'topic'; input.value = topic; input.checked = (state.preferences.topics || []).includes(topic); label.append(input, el('span', '', topic)); $('topicChoices').append(label); }
    $('personalized').checked = Boolean(state.preferences.personalized); $('notificationsEnabled').checked = state.preferences.notifications !== false; $('preferencesStatus').textContent = ''; $('deleteStatus').textContent = ''; $('deleteAccountForm').reset(); open('accountDialog');
  }
  async function claimOwner() {
    if (!ownerToken) return;
    if (needLogin()) return;
    $('claimOwnerButton').disabled = true;
    try { await api('claimAdmin', { adminCode: ownerToken }); ownerToken = ''; await load(); toast('Administratortilgangen er aktivert.'); await showAdmin(); } catch (error) { $('ownerStatus').textContent = error.message; } finally { $('claimOwnerButton').disabled = false; }
  }
  async function showAdmin() {
    if (!state.isAdmin) return;
    open('adminDialog'); $('adminStatus').textContent = 'Henter køen …';
    try {
      const data = await api('adminQueue'); $('adminQueue').replaceChildren();
      const entries = [...(data.posts || []).map((item) => ({ kind: 'post', item })), ...(data.comments || []).map((item) => ({ kind: 'comment', item })), ...(data.reports || []).map((item) => ({ kind: 'report', item }))];
      $('adminStatus').textContent = entries.length ? entries.length + ' bidrag og rapporter i køen.' : 'Alt er gjennomgått. Køen er tom.';
      for (const { kind, item } of entries) {
        const card = el('article', 'queue-item'); card.append(el('small', '', (kind === 'report' ? 'Rapport' : kind === 'comment' ? 'Kommentar' : 'Innlegg') + ' · ' + date(item.createdAt || item.created_at)), el('h3', '', item.title || (kind === 'report' ? 'Rapportert innhold' : 'Kommentar til vurdering')), el('p', '', item.content || item.reason || ''));
        const row = el('div', 'button-row');
        const moderate = async (status, node) => { node.disabled = true; try { await api('adminModerate', { kind, id: item.id, status }); await load(); await showAdmin(); } catch (error) { $('adminStatus').textContent = error.message; } finally { node.disabled = false; } };
        if (kind === 'report') { row.append(button('Skjul rapportert innhold', async (node) => { node.disabled = true; try { await api('adminModerate', { kind: item.targetType, id: item.targetId, status: 'blocked', reason: 'Skjult etter mottatt rapport.' }); await api('adminModerate', { kind: 'report', id: item.id, status: 'resolved' }); await load(); await showAdmin(); } catch (error) { $('adminStatus').textContent = error.message; } finally { node.disabled = false; } }, 'secondary-button')); row.append(button('Marker behandlet', (node) => moderate('resolved', node), 'secondary-button')); if (item.postId) row.append(button('Åpne samtale', async () => { selectedPost = item.postId; $('adminDialog').close(); await load(); $('innlegg').scrollIntoView(); }, 'secondary-button')); }
        else row.append(button('Godkjenn', (node) => moderate('approved', node), 'primary-button'), button('Skjul', (node) => moderate('blocked', node), 'secondary-button'));
        card.append(row); $('adminQueue').append(card);
      }
    } catch (error) { $('adminStatus').textContent = error.message; }
  }
  document.querySelectorAll('[data-close]').forEach((node) => node.addEventListener('click', () => $(node.dataset.close).close()));
  on('startConversation', 'click', () => openComposer()); on('emptyPostButton', 'click', () => openComposer()); on('closeComposer', 'click', () => { $('composer').hidden = true; editingId = null; });
  on('accountButton', 'click', showAccount); on('interestsButton', 'click', showAccount); on('loginTab', 'click', () => setAuth('login')); on('registerTab', 'click', () => setAuth('register')); on('recoverTab', 'click', () => setAuth('recover')); on('claimOwnerButton', 'click', claimOwner);
  on('sortMenu', 'change', async (event) => { sort = event.target.value; selectedPost = ''; if ((sort === 'saved' || sort === 'foryou' || sort === 'mine') && needLogin()) { sort = 'newest'; $('sortMenu').value = sort; return; } await load(); });
  on('savedButton', 'click', async () => { if (!needLogin()) { sort = 'saved'; selectedPost = ''; await load(); } });
  on('searchForm', 'submit', async (event) => { event.preventDefault(); search = $('searchInput').value.trim(); selectedPost = ''; await load(); });
  on('clearFilter', 'click', async () => { category = ''; sort = 'newest'; search = ''; selectedPost = ''; $('searchInput').value = ''; history.replaceState(null, '', '/'); await load(); });
  on('authForm', 'submit', async (event) => {
    event.preventDefault(); const mode = authMode; const node = $('authSubmit'); node.disabled = true; $('authStatus').textContent = '';
    try { const payload = { username: $('authUsername').value.trim(), ...(mode === 'recover' ? { recoveryKey: $('authRecoveryKey').value.trim(), newPassword: $('authPassword').value } : { password: $('authPassword').value }), ...(mode === 'register' ? { termsAccepted: $('termsConsent').checked } : {}) }; const data = await api(mode, payload); apply(data); $('authForm').reset(); $('authDialog').close(); await load(); if (data.recoveryKey) { recoveryKey = data.recoveryKey; $('recoveryValue').textContent = recoveryKey; $('recoverySaved').checked = false; $('finishRecovery').disabled = true; open('recoveryDialog'); } else if (ownerToken) await claimOwner(); else toast('Du er logget inn.'); }
    catch (error) { $('authStatus').textContent = error.message; } finally { node.disabled = false; }
  });
  $('recoveryDialog').addEventListener('cancel', (event) => { if (!$('recoverySaved').checked) event.preventDefault(); });
  on('copyRecovery', 'click', async () => { await copy(recoveryKey); $('recoveryStatus').textContent = 'Nøkkelen er kopiert.'; });
  on('downloadRecovery', 'click', () => { download('nav-gjengen-gjenopprettingsnokkel.txt', 'NAV-gjengen\nBrukernavn: ' + state.user.username + '\nGjenopprettingsnøkkel: ' + recoveryKey + '\nOppbevar privat. Nøkkelen gir tilgang til kontoen din.\n'); $('recoveryStatus').textContent = 'Nøkkelen er lastet ned. Oppbevar filen privat.'; });
  on('recoverySaved', 'change', () => { $('finishRecovery').disabled = !$('recoverySaved').checked; });
  on('finishRecovery', 'click', async () => { if (!$('recoverySaved').checked) return; $('recoveryDialog').close(); $('recoveryValue').textContent = ''; recoveryKey = ''; if (ownerToken) await claimOwner(); });
  on('postForm', 'submit', async (event) => { event.preventDefault(); if (needLogin()) return; const node = $('publishButton'); node.disabled = true; $('postStatus').textContent = ''; try { const data = await api(editingId ? 'editPost' : 'post', { ...(editingId ? { postId: editingId } : {}), title: $('postTitle').value.trim(), content: $('postContent').value.trim(), category: $('postCategory').value, isAnonymous: $('postAnonymously').checked, tags: $('postTags').value.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 5) }); $('postForm').reset(); $('composer').hidden = true; editingId = null; category = ''; sort = 'newest'; search = ''; selectedPost = ''; $('searchInput').value = ''; await load(); toast(data.message || 'Innlegget er lagret. Nye bidrag kan vente på moderering.'); } catch (error) { $('postStatus').textContent = error.message; } finally { node.disabled = false; } });
  on('reportForm', 'submit', async (event) => { event.preventDefault(); const node = event.target.querySelector('[type=submit]'); node.disabled = true; try { const details = $('reportDetails').value.trim(); await api('report', { ...reportTarget, reason: $('reportReason').value + (details ? ': ' + details : '') }); $('reportDialog').close(); toast('Takk. Rapporten er sendt til moderator.'); } catch (error) { $('reportStatus').textContent = error.message; } finally { node.disabled = false; } });
  on('preferencesForm', 'submit', async (event) => { event.preventDefault(); const node = event.target.querySelector('[type=submit]'); node.disabled = true; try { await api('preferences', { topics: Array.from($('topicChoices').querySelectorAll('input:checked')).map((input) => input.value), personalized: $('personalized').checked, notifications: $('notificationsEnabled').checked }); await load(); $('preferencesStatus').textContent = 'Innstillingene er lagret.'; } catch (error) { $('preferencesStatus').textContent = error.message; } finally { node.disabled = false; } });
  on('exportAccount', 'click', async () => { const data = await api('export', {}); download('nav-gjengen-mine-data.json', JSON.stringify(data.export || data, null, 2), 'application/json'); toast('Dine data er lastet ned. Oppbevar filen privat.'); });
  on('clearBlocked', 'click', async () => { await api('preferences', { clearBlocked: true }); await load(); $('preferencesStatus').textContent = 'Skjulte forfattere er synlige igjen.'; });
  on('logoutButton', 'click', async () => { await api('logout', {}); $('accountDialog').close(); openedComments.clear(); await load(); toast('Du er logget ut.'); });
  on('deleteAccountForm', 'submit', async (event) => { event.preventDefault(); const node = event.target.querySelector('[type=submit]'); node.disabled = true; try { await api('deleteAccount', { password: $('deletePassword').value, confirmation: $('deleteConfirmation').value }); $('accountDialog').close(); $('deleteAccountForm').reset(); openedComments.clear(); await load(); toast('Kontoen og innholdet ditt er slettet fra den aktive databasen.'); } catch (error) { $('deleteStatus').textContent = error.message; } finally { node.disabled = false; } });
  on('notificationsButton', 'click', () => { $('notificationsList').replaceChildren(); if (!state.notifications.length) $('notificationsList').append(el('p', 'small-text', 'Ingen varsler ennå.')); for (const item of state.notifications) { const row = el('article', 'notification-item' + (item.read ? '' : ' unread')); row.append(el('p', '', item.message), el('small', '', date(item.createdAt))); if (item.postId) row.append(button('Åpne samtale →', async () => { selectedPost = item.postId; $('notificationsDialog').close(); await load(); $('innlegg').scrollIntoView(); })); $('notificationsList').append(row); } open('notificationsDialog'); });
  on('markNotificationsRead', 'click', async () => { await api('readNotifications', {}); await load(); $('notificationsDialog').close(); });
  on('adminButton', 'click', showAdmin); on('refreshAdmin', 'click', showAdmin);
  window.addEventListener('pagehide', () => { ownerToken = ''; recoveryKey = ''; pendingRequests.clear(); $('recoveryValue').textContent = ''; document.querySelectorAll('input[type=password]').forEach((input) => { input.value = ''; }); });
  on('loadMore', 'click', async (event) => { event.target.disabled = true; try { const next = state.nextCursor; if (next === null) return; const response = await fetch('/api/community?' + new URLSearchParams({action:'feed',cursor:String(next),limit:'50',sort,category,search}), {cache:'no-store',credentials:'same-origin'}); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Kunne ikke hente flere samtaler.'); const seen = new Set(state.posts.map(p => p.id)); state.posts.push(...data.posts.filter(p => !seen.has(p.id))); state.nextCursor = data.nextCursor; render(); } finally { event.target.disabled = false; } });
  on('clearHidden', 'click', async () => { await api('preferences', {clearHidden:true}); await load(); $('preferencesStatus').textContent = 'Skjulte innlegg er synlige igjen.'; });
  on('rotateRecovery', 'click', async (event) => { event.target.disabled = true; try { const data = await api('rotateRecovery', {password:$('currentPassword').value}); recoveryKey = data.recoveryKey; $('currentPassword').value = ''; $('accountDialog').close(); $('recoveryValue').textContent = recoveryKey; $('recoverySaved').checked = false; $('finishRecovery').disabled = true; open('recoveryDialog'); } catch(error) { $('passwordStatus').textContent = error.message; } finally {event.target.disabled=false;} });
  on('passwordForm', 'submit', async (event) => { event.preventDefault(); const node = event.target.querySelector('[type=submit]'); node.disabled = true; try { await api('changePassword', {password:$('currentPassword').value,newPassword:$('newPassword').value}); $('passwordForm').reset(); $('accountDialog').close(); await load(); setAuth('login'); open('authDialog'); $('authStatus').textContent = 'Passordet er endret. Logg inn med det nye passordet.'; } catch(error) { $('passwordStatus').textContent = error.message; } finally {node.disabled=false;} });
  on('adminRoleForm', 'submit', async (event) => { event.preventDefault(); const node = event.target.querySelector('[type=submit]'); node.disabled = true; try { await api('adminRole', {username:$('roleUsername').value.trim(),role:$('roleSelect').value}); await load(); $('roleStatus').textContent = 'Rollen er oppdatert.'; if (!state.isAdmin) $('adminDialog').close(); } catch(error) { $('roleStatus').textContent = error.message; } finally {node.disabled=false;} });
  on('editorialPost', 'click', async (event) => { event.target.disabled = true; try { await api('adminVedi', {category:'AAP'}); await load(); $('adminDialog').close(); toast('Velkomstinnlegget er publisert.'); } finally {event.target.disabled=false;} });
  load().then(() => { if (new URLSearchParams(location.search).get('admin') === '1') { if(state.isAdmin) showAdmin(); else needLogin(); } });
})();
