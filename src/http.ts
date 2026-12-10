import Fastify, { type FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import {
  CardService,
  ConversationSessionService,
  DeckService,
  InvitationScheduleService,
  OwnerDataService,
  SavedMemoryService,
} from "./database";
import {
  DomainError,
  type DrawCardInput,
  type FavoriteCardInput,
  type SkipCardInput,
} from "./domain";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const LOOPBACK_HOST = "127.0.0.1";
const ALLOWED_METHODS = "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS";
const ALLOWED_HEADERS = "Content-Type,X-Love-Goblin-Client,Idempotency-Key";
const COMPANION_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Love Goblin</title>
    <style>
      :root { color-scheme: light; font: 16px/1.5 system-ui, sans-serif; color: #172033; background: #f5f8ff; }
      body { margin: 0; }
      header, main { max-width: 64rem; margin: auto; padding: 1.25rem; }
      header { background: #174ea6; color: white; max-width: none; }
      h1, h2 { margin-block: 0 .75rem; }
      .layout { display: grid; gap: 1rem; grid-template-columns: minmax(14rem, 1fr) 2fr; }
      .wide { margin-block-start: 1rem; }
      section { background: white; border: 1px solid #cad5ea; border-radius: .75rem; padding: 1rem; }
      form { display: grid; gap: .65rem; margin-block-end: 1rem; }
      label { font-weight: 650; }
      input, select { box-sizing: border-box; width: 100%; border: 1px solid #7e91b7; border-radius: .4rem; padding: .6rem; color: #172033; background: white; }
      button { width: 100%; text-align: left; border: 1px solid #7e91b7; background: white; color: #172033; border-radius: .5rem; padding: .7rem; margin-block: .25rem; cursor: pointer; }
      button:hover, button:focus-visible, button[aria-current="true"] { border-color: #174ea6; outline: 3px solid #b8d1ff; }
      .card { border-top: 1px solid #d8e0ef; padding-block: .8rem; }
      .meta, #status { color: #52627e; font-size: .9rem; }
      @media (max-width: 42rem) { .layout { grid-template-columns: 1fr; } }
    </style>
  </head>
  <body>
    <header><h1>Love Goblin</h1><div>Small prompts for meaningful connection.</div></header>
    <main>
      <p id="status" role="status">Loading your decks…</p>
      <div class="layout">
        <section aria-labelledby="decks-heading">
          <h2 id="decks-heading">Decks</h2>
          <form id="deck-form"><label for="deck-name">New deck name</label><input id="deck-name" name="name" required maxlength="120"><button type="submit">Create deck</button></form>
          <div id="decks"></div>
        </section>
        <section aria-labelledby="cards-heading">
          <h2 id="cards-heading">Cards</h2>
          <form id="card-form" hidden>
            <label for="card-question">New card question</label><input id="card-question" name="question" required maxlength="2000">
            <label for="card-depth">Depth</label><select id="card-depth" name="depth"><option value="light">Light</option><option value="medium">Medium</option><option value="deep">Deep</option></select>
            <label for="card-topics">Topics</label><input id="card-topics" name="topics" required maxlength="500" placeholder="gratitude, dreams">
            <label for="card-contexts">Relationship contexts</label><input id="card-contexts" name="contexts" required maxlength="500" placeholder="partners, close friends">
            <button type="submit">Create card</button>
          </form>
          <label for="depth-filter">Filter cards by depth</label><select id="depth-filter"><option value="">All depths</option><option value="light">Light</option><option value="medium">Medium</option><option value="deep">Deep</option></select>
          <button id="draw-card" type="button" hidden>Draw a card</button>
          <div id="drawn-card" aria-live="polite"></div>
          <div id="cards"><p>Choose a deck to browse its cards.</p></div>
        </section>
      </div>
      <section class="wide" aria-labelledby="sessions-heading">
        <h2 id="sessions-heading">Session history</h2>
        <form id="session-form">
          <label for="session-date">When you connected</label><input id="session-date" name="effective_at" type="datetime-local" required>
          <label for="session-labels">Participant labels</label><input id="session-labels" name="participant_labels" maxlength="500" placeholder="Partner, me">
          <label for="session-reflection">Private reflection</label><input id="session-reflection" name="private_reflection" maxlength="10000" autocomplete="off">
          <div class="meta">Private reflections stay in owner-only storage and never appear in session history or shared materials.</div>
          <button type="submit">Save session</button>
        </form>
        <div id="sessions"></div>
      </section>
      <section class="wide" aria-labelledby="memories-heading">
        <h2 id="memories-heading">Private saved memories</h2>
        <p class="meta">Memories stay in owner-only local storage. Saving requires your explicit confirmation.</p>
        <form id="memory-form">
          <label for="memory-subject">Subject label</label><input id="memory-subject" name="subject_label" maxlength="120" placeholder="Partner">
          <label for="memory-content">Memory</label><input id="memory-content" name="content" required maxlength="10000" autocomplete="off">
          <label for="memory-sensitivity">Sensitivity</label><select id="memory-sensitivity" name="sensitivity"><option value="private">Private</option><option value="sensitive">Sensitive</option></select>
          <label><input id="memory-confirmed" name="confirmed" type="checkbox" required> I confirm that I want to save this memory</label>
          <button type="submit">Save memory</button>
        </form>
        <label for="memory-filter">Filter by subject</label><input id="memory-filter" maxlength="120" placeholder="Exact subject label">
        <div id="memories"></div>
      </section>
      <section class="wide" aria-labelledby="invitations-heading">
        <h2 id="invitations-heading">Invitation settings and inbox</h2>
        <p class="meta">Invitations are generated locally from your schedule. Pausing keeps existing inbox history.</p>
        <form id="schedule-form">
          <label for="schedule-days">Days</label><select id="schedule-days" name="day"><option value="0">Sunday</option><option value="1">Monday</option><option value="2">Tuesday</option><option value="3">Wednesday</option><option value="4">Thursday</option><option value="5">Friday</option><option value="6">Saturday</option></select>
          <label for="schedule-time">Local time</label><input id="schedule-time" name="local_time" type="time" required>
          <label><input id="schedule-enabled" name="enabled" type="checkbox" checked> Schedule enabled</label>
          <button type="submit">Save invitation schedule</button>
        </form>
        <button id="evaluate-schedules" type="button">Check for due invitations</button>
        <h3>Schedules</h3><div id="schedules"></div>
        <h3>Inbox</h3><div id="inbox"></div>
      </section>
      <section class="wide" aria-labelledby="data-heading">
        <h2 id="data-heading">Export and delete local data</h2>
        <p class="meta">Exports are private local artifacts. Deleting removes this owner's local data, but cannot erase copies you exported or backup files outside Love Goblin.</p>
        <button id="export-json" type="button">Export JSON</button>
        <button id="export-csv" type="button">Export CSV bundle</button>
        <form id="delete-all-form">
          <label for="delete-confirmation">Type DELETE ALL MY LOVE GOBLIN DATA to confirm</label>
          <input id="delete-confirmation" name="confirmation" autocomplete="off" required>
          <button type="submit">Delete all local data</button>
        </form>
        <div id="export-result" aria-live="polite"></div>
      </section>
    </main>
    <script>
      const status = document.querySelector('#status');
      const decks = document.querySelector('#decks');
      const cards = document.querySelector('#cards');
      const deckForm = document.querySelector('#deck-form');
      const cardForm = document.querySelector('#card-form');
      const depthFilter = document.querySelector('#depth-filter');
      const drawButton = document.querySelector('#draw-card');
      const drawnCard = document.querySelector('#drawn-card');
      const sessionForm = document.querySelector('#session-form');
      const sessions = document.querySelector('#sessions');
      const memoryForm = document.querySelector('#memory-form');
      const memoryFilter = document.querySelector('#memory-filter');
      const memories = document.querySelector('#memories');
      const scheduleForm = document.querySelector('#schedule-form');
      const schedules = document.querySelector('#schedules');
      const inbox = document.querySelector('#inbox');
      const evaluateSchedules = document.querySelector('#evaluate-schedules');
      const exportResult = document.querySelector('#export-result');
      const deleteAllForm = document.querySelector('#delete-all-form');
      let selectedDeck = null;
      let selectedButton = null;
      const text = (value) => document.createTextNode(value);
      const actionKeys = new Map();
      function actionKey(action) {
        if (!actionKeys.has(action)) actionKeys.set(action, crypto.randomUUID());
        return actionKeys.get(action);
      }
      async function request(path, options = {}) {
        const response = await fetch(path, options);
        const body = await response.json();
        if (!body.ok) throw new Error(body.error.message);
        return body.data;
      }
      async function allPages(path) {
        const items = []; let cursor = null;
        do {
          const query = new URLSearchParams(path.searchParams);
          query.set('limit', '100');
          if (cursor) query.set('cursor', cursor); else query.delete('cursor');
          const page = await request(path.pathname + '?' + query);
          items.push(...page.items); cursor = page.next_cursor;
        } while (cursor);
        return items;
      }
      async function showCards(deck, selected) {
        selectedDeck = deck; selectedButton = selected; cardForm.hidden = false; drawButton.hidden = false; drawnCard.replaceChildren();
        document.querySelectorAll('#decks button').forEach((button) => button.setAttribute('aria-current', String(button === selected)));
        cards.replaceChildren();
        const query = new URLSearchParams({ deck_id: deck.id });
        if (depthFilter.value) query.set('depth', depthFilter.value);
        const items = await allPages(new URL('/api/cards?' + query, location.origin));
        if (items.length === 0) cards.append(Object.assign(document.createElement('p'), { textContent: 'No cards in this deck yet.' }));
        for (const card of items) {
          const article = document.createElement('article'); article.className = 'card';
          const question = document.createElement('div'); question.append(text(card.question));
          const meta = document.createElement('div'); meta.className = 'meta'; meta.append(text(card.depth + ' · ' + card.estimated_minutes + ' min'));
          article.append(question, meta); cards.append(article);
        }
        status.textContent = 'Showing ' + items.length + ' cards from ' + deck.name + '.';
      }
      async function loadDecks(selectId) {
        const items = await allPages(new URL('/api/decks', location.origin));
        decks.replaceChildren();
        if (items.length === 0) { decks.append(Object.assign(document.createElement('p'), { textContent: 'No custom decks yet.' })); status.textContent = 'Create a deck to begin.'; return; }
        for (const deck of items) {
          const button = document.createElement('button'); button.type = 'button'; button.append(text(deck.name));
          button.addEventListener('click', () => showCards(deck, button).catch(showError)); decks.append(button);
          if (deck.id === selectId) await showCards(deck, button);
        }
        if (!selectId) status.textContent = 'Choose a deck to browse its cards.';
      }
      deckForm.addEventListener('submit', async (event) => {
        event.preventDefault(); const input = deckForm.elements.name;
        if (!input.value.trim()) { status.textContent = 'Deck name is required.'; input.focus(); return; }
        try {
          const created = await request('/decks', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': actionKey('create-deck') }, body: JSON.stringify({ name: input.value, description: null, catalog_origin: 'custom', access_scope: 'private' }) });
          actionKeys.delete('create-deck'); deckForm.reset(); await loadDecks(created.id);
        } catch (error) { showError(error); }
      });
      cardForm.addEventListener('submit', async (event) => {
        event.preventDefault(); if (!selectedDeck) return;
        const question = cardForm.elements.question; const depth = cardForm.elements.depth; const topics = cardForm.elements.topics; const contexts = cardForm.elements.contexts;
        if (!question.value.trim()) { status.textContent = 'Card question is required.'; question.focus(); return; }
        const topicValues = topics.value.split(',').map((value) => value.trim()).filter(Boolean); const contextValues = contexts.value.split(',').map((value) => value.trim()).filter(Boolean);
        if (topicValues.length === 0) { status.textContent = 'At least one topic is required.'; topics.focus(); return; }
        if (contextValues.length === 0) { status.textContent = 'At least one relationship context is required.'; contexts.focus(); return; }
        try {
          await request('/cards', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': actionKey('create-card') }, body: JSON.stringify({ deck_id: selectedDeck.id, question: question.value, depth: depth.value, topics: topicValues, relationship_contexts: contextValues, estimated_minutes: 5, origin: 'custom' }) });
          actionKeys.delete('create-card'); cardForm.reset(); await showCards(selectedDeck, selectedButton);
        } catch (error) { showError(error); }
      });
      depthFilter.addEventListener('change', () => { if (selectedDeck) showCards(selectedDeck, selectedButton).catch(showError); });
      drawButton.addEventListener('click', async () => {
        if (!selectedDeck) return;
        try {
          const key = actionKey('draw-card');
          const result = await request('/api/draws', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': key }, body: JSON.stringify({ deck_id: selectedDeck.id, depth: depthFilter.value || undefined, idempotency_key: key }) });
          actionKeys.delete('draw-card'); renderDraw(result.draw);
        } catch (error) { showError(error); }
      });
      async function loadSessions() {
        const items = await allPages(new URL('/api/sessions', location.origin)); sessions.replaceChildren();
        if (items.length === 0) { sessions.append(Object.assign(document.createElement('p'), { textContent: 'No saved sessions yet.' })); return; }
        for (const session of items) {
          const article = document.createElement('article'); article.className = 'card';
          const heading = document.createElement('h3'); heading.append(text(new Date(session.effective_at).toLocaleString()));
          const meta = document.createElement('div'); meta.className = 'meta'; meta.append(text(session.status + (session.participant_labels.length ? ' · ' + session.participant_labels.join(', ') : '')));
          article.append(heading, meta); sessions.append(article);
        }
      }
      sessionForm.addEventListener('submit', async (event) => {
        event.preventDefault(); const effectiveAt = sessionForm.elements.effective_at; const labels = sessionForm.elements.participant_labels; const reflection = sessionForm.elements.private_reflection;
        if (!effectiveAt.value) { status.textContent = 'Session date is required.'; effectiveAt.focus(); return; }
        try {
          const key = actionKey('create-session'); const instant = new Date(effectiveAt.value);
          await request('/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': key }, body: JSON.stringify({ effective_at: instant.toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', participant_labels: labels.value.split(',').map((value) => value.trim()).filter(Boolean), private_reflection: reflection.value.trim() || null }) });
          actionKeys.delete('create-session'); sessionForm.reset(); await loadSessions(); status.textContent = 'Session saved. Private reflection remains private.';
        } catch (error) { showError(error); }
      });
      async function loadMemories() {
        const query = new URLSearchParams(); if (memoryFilter.value.trim()) query.set('subject_label', memoryFilter.value.trim());
        const items = await allPages(new URL('/api/memories?' + query, location.origin)); memories.replaceChildren();
        if (items.length === 0) { memories.append(Object.assign(document.createElement('p'), { textContent: 'No saved memories yet.' })); return; }
        for (const memory of items) {
          const article = document.createElement('article'); article.className = 'card';
          const content = document.createElement('p'); content.append(text(memory.content));
          const meta = document.createElement('div'); meta.className = 'meta'; meta.append(text((memory.subject_label || 'No subject') + ' · ' + memory.sensitivity));
          const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Delete memory';
          remove.addEventListener('click', async () => { try { const key = actionKey('delete-memory-' + memory.id); await request('/api/memories/' + encodeURIComponent(memory.id), { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': key }, body: JSON.stringify({ idempotency_key: key }) }); actionKeys.delete('delete-memory-' + memory.id); await loadMemories(); status.textContent = 'Memory deleted.'; } catch (error) { showError(error); } });
          article.append(content, meta, remove); memories.append(article);
        }
      }
      memoryForm.addEventListener('submit', async (event) => {
        event.preventDefault(); const content = memoryForm.elements.content; const confirmed = memoryForm.elements.confirmed;
        if (!content.value.trim()) { status.textContent = 'Memory content is required.'; content.focus(); return; }
        if (!confirmed.checked) { status.textContent = 'Confirm before saving this private memory.'; confirmed.focus(); return; }
        try { const key = actionKey('save-memory'); await request('/api/memories', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': key }, body: JSON.stringify({ idempotency_key: key, session_id: null, subject_label: memoryForm.elements.subject_label.value.trim() || null, supplied_by_label: null, content: content.value, sensitivity: memoryForm.elements.sensitivity.value, consent_note: null, confirmed: true }) }); actionKeys.delete('save-memory'); memoryForm.reset(); await loadMemories(); status.textContent = 'Private memory saved with confirmation.'; } catch (error) { showError(error); }
      });
      memoryFilter.addEventListener('change', () => loadMemories().catch(showError));
      async function loadSchedules() {
        const items = await allPages(new URL('/api/invitation-schedules', location.origin)); schedules.replaceChildren();
        if (items.length === 0) schedules.append(Object.assign(document.createElement('p'), { textContent: 'No invitation schedules yet.' }));
        for (const schedule of items) {
          const article = document.createElement('article'); article.className = 'card';
          const summary = document.createElement('p'); summary.append(text('Day ' + schedule.days_of_week.join(', ') + ' at ' + schedule.local_time + ' · ' + schedule.timezone));
          const toggle = document.createElement('button'); toggle.type = 'button'; toggle.textContent = schedule.enabled ? 'Pause schedule' : 'Resume schedule';
          toggle.addEventListener('click', async () => { try { const key = actionKey('toggle-schedule-' + schedule.id); await request('/api/invitation-schedules/' + encodeURIComponent(schedule.id), { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': key }, body: JSON.stringify({ idempotency_key: key, enabled: !schedule.enabled }) }); actionKeys.delete('toggle-schedule-' + schedule.id); await loadSchedules(); status.textContent = schedule.enabled ? 'Invitation schedule paused.' : 'Invitation schedule resumed.'; } catch (error) { showError(error); } });
          article.append(summary, toggle); schedules.append(article);
        }
      }
      async function loadInbox() {
        const items = await allPages(new URL('/api/invitations', location.origin)); inbox.replaceChildren();
        if (items.length === 0) { inbox.append(Object.assign(document.createElement('p'), { textContent: 'No invitations yet.' })); return; }
        for (const invitation of items) { const article = document.createElement('article'); article.className = 'card'; const message = document.createElement('p'); message.append(text('Invitation for ' + new Date(invitation.scheduled_at).toLocaleString())); article.append(message); inbox.append(article); }
      }
      scheduleForm.addEventListener('submit', async (event) => {
        event.preventDefault(); const localTime = scheduleForm.elements.local_time;
        if (!localTime.value) { status.textContent = 'Invitation time is required.'; localTime.focus(); return; }
        try { const key = actionKey('create-schedule'); await request('/api/invitation-schedules', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': key }, body: JSON.stringify({ idempotency_key: key, days_of_week: [Number(scheduleForm.elements.day.value)], local_time: localTime.value, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', enabled: scheduleForm.elements.enabled.checked, quiet_hours: null }) }); actionKeys.delete('create-schedule'); scheduleForm.reset(); scheduleForm.elements.enabled.checked = true; await loadSchedules(); status.textContent = 'Invitation schedule saved.'; } catch (error) { showError(error); }
      });
      evaluateSchedules.addEventListener('click', async () => { try { await request('/api/invitations/evaluate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local' }, body: '{}' }); await loadInbox(); status.textContent = 'Invitation inbox is up to date.'; } catch (error) { showError(error); } });
      async function exportData(format) {
        try {
          const artifact = await request('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local' }, body: JSON.stringify({ format }) });
          exportResult.textContent = format.toUpperCase() + ' export saved privately at ' + artifact.artifact_path;
          status.textContent = 'Private export created.';
        } catch (error) { showError(error); }
      }
      document.querySelector('#export-json').addEventListener('click', () => exportData('json'));
      document.querySelector('#export-csv').addEventListener('click', () => exportData('csv'));
      deleteAllForm.addEventListener('submit', async (event) => {
        event.preventDefault(); const confirmation = deleteAllForm.elements.confirmation;
        if (confirmation.value !== 'DELETE ALL MY LOVE GOBLIN DATA') { status.textContent = 'Enter the exact deletion confirmation.'; confirmation.focus(); return; }
        try {
          const key = actionKey('delete-all-data');
          await request('/api/delete-all', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': key }, body: JSON.stringify({ confirmation: 'DELETE_ALL_USER_DATA', idempotency_key: key }) });
          actionKeys.delete('delete-all-data'); deleteAllForm.reset(); exportResult.replaceChildren(); selectedDeck = null; selectedButton = null; cardForm.hidden = true; drawButton.hidden = true; drawnCard.replaceChildren(); cards.innerHTML = '<p>Choose a deck to browse its cards.</p>';
          await Promise.all([loadDecks(), loadSessions(), loadMemories(), loadSchedules(), loadInbox()]); status.textContent = 'All local Love Goblin data was deleted.';
        } catch (error) { showError(error); }
      });
      function renderDraw(draw) {
        drawnCard.replaceChildren(); const article = document.createElement('article'); article.className = 'card';
        const heading = document.createElement('h3'); heading.textContent = 'Drawn card';
        const question = document.createElement('p'); question.append(text(draw.card_snapshot.question));
        const skip = document.createElement('button'); skip.type = 'button'; skip.textContent = 'Skip this card';
        skip.addEventListener('click', async () => { try { const key = actionKey('skip-' + draw.id); await request('/api/draws/' + encodeURIComponent(draw.id) + '/skip', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': key }, body: JSON.stringify({ draw_id: draw.id, idempotency_key: key }) }); actionKeys.delete('skip-' + draw.id); drawnCard.replaceChildren(); status.textContent = 'Card skipped. Draw again when you are ready.'; } catch (error) { showError(error); } });
        const favorite = document.createElement('button'); favorite.type = 'button'; favorite.textContent = 'Add to favorites';
        favorite.addEventListener('click', async () => { try { const key = actionKey('favorite-' + draw.card_id); await request('/api/favorites', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Love-Goblin-Client': 'local', 'Idempotency-Key': key }, body: JSON.stringify({ card_id: draw.card_id, favorite: true, idempotency_key: key }) }); actionKeys.delete('favorite-' + draw.card_id); favorite.textContent = 'Favorited'; favorite.disabled = true; status.textContent = 'Card added to favorites.'; } catch (error) { showError(error); } });
        article.append(heading, question, skip, favorite); drawnCard.append(article); status.textContent = 'Card drawn.';
      }
      Promise.all([loadDecks(), loadSessions(), loadMemories(), loadSchedules(), loadInbox()]).catch(showError);
      function showError(error) { status.textContent = error instanceof Error ? error.message : 'The request failed.'; }
    </script>
  </body>
</html>`;

export interface HttpServerOptions {
  allowedOrigins?: readonly string[];
  logger?: boolean;
  database?: Database.Database;
  ownerId?: string;
  artifactDirectory?: string;
}

function statusFor(error: DomainError): number {
  if (error.code === "NOT_FOUND") return 404;
  if (error.code === "CONFLICT") return 409;
  return 400;
}

function normalizeOrigins(origins: readonly string[]): Set<string> {
  const normalized = new Set<string>();
  for (const origin of origins) {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported HTTP origin protocol: ${parsed.protocol}`);
    }
    normalized.add(parsed.origin);
  }
  return normalized;
}

function fastifyClientError(
  error: unknown,
): { statusCode: number; message: string } | null {
  if (typeof error !== "object" || error === null) return null;
  const candidate = error as { statusCode?: unknown; message?: unknown };
  if (
    typeof candidate.statusCode !== "number" ||
    candidate.statusCode < 400 ||
    candidate.statusCode >= 500 ||
    typeof candidate.message !== "string"
  ) {
    return null;
  }
  return { statusCode: candidate.statusCode, message: candidate.message };
}

export function createHttpServer(
  options: HttpServerOptions = {},
): FastifyInstance {
  const ownerId = options.ownerId ?? "local";
  const allowedOrigins = normalizeOrigins(
    options.allowedOrigins ?? [
      "http://127.0.0.1:3000",
      "http://localhost:3000",
      "http://127.0.0.1:4173",
      "http://localhost:4173",
    ],
  );
  const server = Fastify({ logger: options.logger ?? false });

  if (options.database) {
    const decks = new DeckService(options.database);
    const cards = new CardService(options.database);
    const sessions = new ConversationSessionService(options.database);
    const memories = new SavedMemoryService(options.database);
    const invitations = new InvitationScheduleService(options.database);
    const ownerData = new OwnerDataService(
      options.database,
      options.artifactDirectory ?? "love-goblin-exports",
    );
    function createWithReceipt<T>(
      operation: string,
      keyHeader: string | string[] | undefined,
      body: unknown,
      create: () => T,
    ): T {
      const key = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
      if (key === undefined) return create();
      if (!key.trim() || key.length > 200)
        throw new DomainError(
          "VALIDATION_ERROR",
          "A valid Idempotency-Key header is required",
          "idempotency_key",
        );
      const requestPayload = JSON.stringify(body);
      const transaction = options.database!.transaction(() => {
        const receipt = options
          .database!.prepare(
            `SELECT request_payload, response_payload
             FROM companion_creation_receipts
             WHERE owner_id = ? AND operation = ? AND idempotency_key = ?`,
          )
          .get(ownerId, operation, key) as
          { request_payload: string; response_payload: string } | undefined;
        if (receipt) {
          if (receipt.request_payload !== requestPayload)
            throw new DomainError(
              "CONFLICT",
              "Idempotency key was already used with a different request",
              "idempotency_key",
            );
          return JSON.parse(receipt.response_payload) as T;
        }
        const result = create();
        options
          .database!.prepare(
            `INSERT INTO companion_creation_receipts
             (owner_id, operation, idempotency_key, request_payload, response_payload)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(ownerId, operation, key, requestPayload, JSON.stringify(result));
        return result;
      });
      return transaction.immediate();
    }
    server.setErrorHandler((error, _request, reply) => {
      if (error instanceof DomainError) {
        return reply.code(statusFor(error)).send({
          ok: false,
          error: {
            code: error.code,
            message: error.message,
            field: error.field,
          },
        });
      }
      const clientError = fastifyClientError(error);
      if (clientError) {
        return reply.code(clientError.statusCode).send({
          ok: false,
          error: {
            code: "INVALID_REQUEST",
            message: clientError.message,
            field: null,
          },
        });
      }
      return reply.code(500).send({
        ok: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Request failed",
          field: null,
        },
      });
    });
    server.post<{ Body: unknown }>("/decks", async (request, reply) =>
      reply.code(201).send({
        ok: true,
        data: createWithReceipt(
          "create_deck",
          request.headers["idempotency-key"],
          request.body,
          () => decks.create(ownerId, request.body),
        ),
      }),
    );
    server.get<{ Querystring: { cursor?: string; limit?: string } }>(
      "/api/decks",
      async (request) => ({
        ok: true,
        data: decks.list(ownerId, {
          catalog_origin: "custom",
          cursor: request.query.cursor,
          limit: request.query.limit ? Number(request.query.limit) : 100,
        }),
      }),
    );
    server.get<{ Params: { id: string } }>("/decks/:id", async (request) => ({
      ok: true,
      data: decks.get(ownerId, request.params.id),
    }));
    server.patch<{ Params: { id: string }; Body: unknown }>(
      "/decks/:id",
      async (request) => ({
        ok: true,
        data: decks.update(ownerId, request.params.id, request.body),
      }),
    );
    server.post<{ Params: { id: string } }>(
      "/decks/:id/archive",
      async (request) => ({
        ok: true,
        data: decks.archive(ownerId, request.params.id),
      }),
    );
    server.delete<{ Params: { id: string } }>(
      "/decks/:id",
      async (request) => ({
        ok: true,
        data: decks.delete(ownerId, request.params.id),
      }),
    );
    server.post<{ Body: unknown }>("/cards", async (request, reply) =>
      reply.code(201).send({
        ok: true,
        data: createWithReceipt(
          "create_card",
          request.headers["idempotency-key"],
          request.body,
          () => cards.create(ownerId, request.body),
        ),
      }),
    );
    server.get<{ Params: { id: string } }>("/cards/:id", async (request) => ({
      ok: true,
      data: cards.get(ownerId, request.params.id),
    }));
    server.patch<{ Params: { id: string }; Body: unknown }>(
      "/cards/:id",
      async (request) => ({
        ok: true,
        data: cards.update(ownerId, request.params.id, request.body),
      }),
    );
    server.post<{ Params: { id: string } }>(
      "/cards/:id/archive",
      async (request) => ({
        ok: true,
        data: cards.archive(ownerId, request.params.id),
      }),
    );
    server.delete<{ Params: { id: string } }>(
      "/cards/:id",
      async (request) => ({
        ok: true,
        data: cards.delete(ownerId, request.params.id),
      }),
    );
    server.get<{
      Querystring: {
        cursor?: string;
        deck_id?: string;
        depth?: string;
        limit?: string;
      };
    }>("/api/cards", async (request) => ({
      ok: true,
      data: cards.list(ownerId, {
        cursor: request.query.cursor,
        deck_id: request.query.deck_id,
        depth: request.query.depth,
        limit: request.query.limit ? Number(request.query.limit) : 100,
      }),
    }));
    server.post<{ Body: DrawCardInput }>("/api/draws", async (request) => ({
      ok: true,
      data: cards.draw(ownerId, request.body),
    }));
    server.post<{ Params: { id: string }; Body: SkipCardInput }>(
      "/api/draws/:id/skip",
      async (request) => ({
        ok: true,
        data: cards.skip(ownerId, request.body),
      }),
    );
    server.post<{ Body: FavoriteCardInput }>(
      "/api/favorites",
      async (request) => ({
        ok: true,
        data: cards.setFavorite(ownerId, request.body),
      }),
    );
    server.get("/api/favorites", async () => ({
      ok: true,
      data: { items: cards.listFavorites(ownerId) },
    }));
    server.post<{ Body: unknown }>("/api/sessions", async (request, reply) => {
      const session = createWithReceipt(
        "create_session",
        request.headers["idempotency-key"],
        request.body,
        () => sessions.create(ownerId, request.body),
      );
      return reply.code(201).send({
        ok: true,
        data: sessions.sharedMaterials(ownerId, session.id),
      });
    });
    server.get<{
      Querystring: { cursor?: string; limit?: string; status?: string };
    }>("/api/sessions", async (request) => {
      const page = sessions.list(ownerId, {
        cursor: request.query.cursor,
        limit: request.query.limit ? Number(request.query.limit) : 100,
        status: request.query.status as "active" | "completed" | undefined,
      });
      return {
        ok: true,
        data: {
          ...page,
          items: page.items.map((session) => ({
            id: session.id,
            effective_at: session.effective_at,
            timezone: session.timezone,
            participant_labels: session.participant_labels,
            status: session.status,
            created_at: session.created_at,
            updated_at: session.updated_at,
          })),
        },
      };
    });
    server.get<{ Params: { id: string } }>(
      "/api/sessions/:id/shared",
      async (request) => ({
        ok: true,
        data: sessions.sharedMaterials(ownerId, request.params.id),
      }),
    );
    server.post<{ Body: unknown }>("/api/memories", async (request, reply) =>
      reply
        .code(201)
        .send({ ok: true, data: memories.create(ownerId, request.body) }),
    );
    server.get<{
      Querystring: {
        cursor?: string;
        limit?: string;
        session_id?: string;
        subject_label?: string;
      };
    }>("/api/memories", async (request) => ({
      ok: true,
      data: memories.list(ownerId, {
        cursor: request.query.cursor,
        limit: request.query.limit ? Number(request.query.limit) : 100,
        session_id: request.query.session_id,
        subject_label: request.query.subject_label,
      }),
    }));
    server.delete<{ Params: { id: string }; Body: unknown }>(
      "/api/memories/:id",
      async (request) => ({
        ok: true,
        data: memories.delete(ownerId, request.params.id, request.body),
      }),
    );
    server.post<{ Body: unknown }>(
      "/api/invitation-schedules",
      async (request, reply) =>
        reply
          .code(201)
          .send({ ok: true, data: invitations.create(ownerId, request.body) }),
    );
    server.get<{
      Querystring: { cursor?: string; limit?: string; enabled?: string };
    }>("/api/invitation-schedules", async (request) => ({
      ok: true,
      data: invitations.list(ownerId, {
        cursor: request.query.cursor,
        limit: request.query.limit ? Number(request.query.limit) : 100,
        enabled:
          request.query.enabled === undefined
            ? undefined
            : request.query.enabled === "true",
      }),
    }));
    server.patch<{ Params: { id: string }; Body: unknown }>(
      "/api/invitation-schedules/:id",
      async (request) => ({
        ok: true,
        data: invitations.update(ownerId, request.params.id, request.body),
      }),
    );
    server.post("/api/invitations/evaluate", async () => ({
      ok: true,
      data: { items: invitations.evaluate(ownerId) },
    }));
    server.get<{ Querystring: { cursor?: string; limit?: string } }>(
      "/api/invitations",
      async (request) => ({
        ok: true,
        data: invitations.listInvitations(ownerId, {
          cursor: request.query.cursor,
          limit: request.query.limit ? Number(request.query.limit) : 100,
        }),
      }),
    );
    server.post<{ Body: unknown }>("/api/export", async (request) => ({
      ok: true,
      data: ownerData.export(ownerId, request.body as never),
    }));
    server.post<{ Body: unknown }>("/api/delete-all", async (request) => ({
      ok: true,
      data: ownerData.deleteAll(ownerId, request.body as never),
    }));
  }

  server.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      return reply.code(403).send({
        ok: false,
        error: {
          code: "UNAUTHORIZED",
          message:
            "This request origin is not allowed. Use the local Love Goblin UI.",
          field: null,
        },
      });
    }
    if (origin !== undefined) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Access-Control-Allow-Methods", ALLOWED_METHODS);
      reply.header("Access-Control-Allow-Headers", ALLOWED_HEADERS);
      reply.header("Vary", "Origin");
    }
    if (
      MUTATING_METHODS.has(request.method) &&
      origin === undefined &&
      request.headers["x-love-goblin-client"] !== "local"
    ) {
      return reply.code(403).send({
        ok: false,
        error: {
          code: "UNAUTHORIZED",
          message:
            "Local API mutations require an allowed Origin or X-Love-Goblin-Client: local.",
          field: null,
        },
      });
    }
  });

  server.options("*", async (_request, reply) => reply.code(204).send());
  server.get("/", async (_request, reply) =>
    reply.type("text/html; charset=utf-8").send(COMPANION_HTML),
  );
  server.get("/health", async () => ({ ok: true, data: { status: "ready" } }));
  return server;
}

export async function listenOnLoopback(
  server: FastifyInstance,
  port = 3000,
): Promise<string> {
  return server.listen({ host: LOOPBACK_HOST, port });
}
