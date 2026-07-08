/**
 * Playground overlays — the modal surfaces the showcase shows over the stage:
 * the room-join lobby (replacing `window.prompt`), the end-of-round scoreboard,
 * and the connection-lost state.
 *
 * Each opener builds a backdrop + `.pg-modal`, appends it to `document.body`,
 * and returns a `dismiss()`. They are framework-free DOM so any game can call
 * them. User-supplied strings (room codes, player names) go in via
 * `textContent` — never `innerHTML` — so they can't inject markup.
 */

/** Build an element with class + optional text, the lazy way. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The three-stripe color-bar kicker reused across modals. */
function kbar(): HTMLElement {
  const bar = h('span', 'pg-kbar');
  for (const hue of ['--pg-r', '--pg-g', '--pg-b']) {
    const seg = document.createElement('span');
    seg.style.background = `var(${hue})`;
    bar.appendChild(seg);
  }
  return bar;
}

/**
 * Mount a modal node inside a fresh backdrop. Returns `dismiss()`. Pressing
 * Escape (or clicking the backdrop) calls `onDismiss` so callers can route it
 * to cancel/back behaviour.
 */
function mountOverlay(modal: HTMLElement, onDismiss?: () => void): () => void {
  const backdrop = h('div', 'pg-backdrop');
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const dismiss = (): void => {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
  };
  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') onDismiss?.();
  }
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop) onDismiss?.();
  });
  window.addEventListener('keydown', onKey);
  return dismiss;
}

/** A ranked row for the scoreboard. */
export interface ScoreRow {
  name: string;
  score: number | string;
  /** CSS custom-property name for the row dot colour (e.g. `--pg-b`). */
  hue?: string;
  /** Highlight this row as the local player. */
  isYou?: boolean;
}

/**
 * The room-join lobby. Replaces `window.prompt` with a styled modal: a
 * pre-filled, auto-selected room-code input that joins on Enter or the Join
 * button, and cancels on Escape / backdrop / Cancel.
 */
export function openRoomJoin(opts: {
  gameName: string;
  hue: string;
  defaultRoom: string;
  onJoin: (code: string) => void;
  onCancel: () => void;
}): void {
  const modal = h('div', 'pg-modal');
  modal.style.setProperty('--hue', `var(${opts.hue})`);

  const kicker = h('div', 'm-kicker');
  kicker.append(kbar(), h('span', 'lbl', 'Join a room'));
  modal.appendChild(kicker);

  modal.appendChild(h('h3', undefined, opts.gameName));
  modal.appendChild(
    h('p', undefined, 'Share the room code so others land in the same room — open a second tab to see the points sync.'),
  );

  const field = h('label', 'pg-field');
  field.appendChild(h('span', 'fl', 'Room code'));
  const input = h('input', 'pg-input');
  input.type = 'text';
  input.value = opts.defaultRoom;
  input.maxLength = 12;
  input.autocomplete = 'off';
  input.spellcheck = false;
  field.appendChild(input);
  modal.appendChild(field);

  const actions = h('div', 'pg-actions');
  const cancel = h('button', 'pg-btn ghost', 'Cancel');
  cancel.type = 'button';
  const join = h('button', 'pg-btn primary', 'Join →');
  join.type = 'button';
  actions.append(cancel, join);
  modal.appendChild(actions);

  const normalize = (): string => {
    const code = input.value.trim().toUpperCase();
    return code.length > 0 ? code : opts.defaultRoom;
  };

  let dismiss = (): void => {};
  const doJoin = (): void => {
    const code = normalize();
    dismiss();
    opts.onJoin(code);
  };
  const doCancel = (): void => {
    dismiss();
    opts.onCancel();
  };

  join.addEventListener('click', doJoin);
  cancel.addEventListener('click', doCancel);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doJoin();
    }
  });

  dismiss = mountOverlay(modal, doCancel);
  // Focus + select so typing replaces the default immediately.
  input.focus();
  input.select();
}

/**
 * End-of-round / end-of-match scoreboard. `title` carries the outcome
 * ("Round over", "Victory", "Base lost"). Returns a `dismiss()`.
 */
export function showScoreboard(opts: {
  title: string;
  subtitle?: string;
  hue: string;
  rows: ScoreRow[];
  onClose: () => void;
  closeLabel?: string;
}): () => void {
  const modal = h('div', 'pg-modal pg-scoreboard');
  modal.style.setProperty('--hue', `var(${opts.hue})`);

  const kicker = h('div', 'm-kicker');
  kicker.append(kbar(), h('span', 'lbl', 'Scoreboard'));
  modal.appendChild(kicker);

  modal.appendChild(h('h3', undefined, opts.title));
  if (opts.subtitle) modal.appendChild(h('p', undefined, opts.subtitle));

  const list = h('div', 'sb-list');
  opts.rows.forEach((row, i) => {
    const r = h('div', `pg-sbrow${row.isYou ? ' me' : ''}${i === 0 ? ' win' : ''}`);
    r.appendChild(h('span', 'rk', String(i + 1)));
    const dot = h('span', 'dot');
    dot.style.background = `var(${row.hue ?? opts.hue})`;
    r.appendChild(dot);
    r.appendChild(h('span', 'nm', row.name));
    r.appendChild(h('span', 'sc', String(row.score)));
    list.appendChild(r);
  });
  modal.appendChild(list);

  const actions = h('div', 'pg-actions');
  const close = h('button', 'pg-btn primary', opts.closeLabel ?? 'Play again');
  close.type = 'button';
  actions.appendChild(close);
  modal.appendChild(actions);

  let dismiss = (): void => {};
  const doClose = (): void => {
    dismiss();
    opts.onClose();
  };
  close.addEventListener('click', doClose);
  dismiss = mountOverlay(modal, doClose);
  close.focus();
  return dismiss;
}

/**
 * Connection-lost overlay. The vendored client surfaces no public mid-game
 * disconnect event, so this is shown when a `join()` fails (or a game wires its
 * own signal). `onRetry` re-attempts; `onBack` returns to the menu.
 */
export function showConnectionLost(opts: {
  hue: string;
  message?: string;
  reconnecting?: boolean;
  onRetry?: () => void;
  onBack: () => void;
}): () => void {
  const modal = h('div', 'pg-modal pg-connlost');
  modal.style.setProperty('--hue', `var(${opts.hue})`);

  const ico = h('div', 'cl-ico');
  ico.innerHTML =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M1 1l22 22"/><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/><path d="M10.71 5.05A16 16 0 0 1 22.58 9"/><path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12" y2="20"/></svg>';
  modal.appendChild(ico);

  modal.appendChild(h('h3', undefined, opts.reconnecting ? 'Reconnecting…' : 'Connection lost'));
  modal.appendChild(
    h('p', undefined, opts.message ?? 'We could not reach the room. Check your connection and try again.'),
  );

  const actions = h('div', 'pg-actions');
  const back = h('button', 'pg-btn ghost', '← All demos');
  back.type = 'button';
  const retry = h('button', 'pg-btn primary', 'Retry');
  retry.type = 'button';
  if (opts.reconnecting) {
    retry.disabled = true;
    retry.innerHTML = '<span class="cl-spin"></span>Reconnecting';
  }
  actions.append(back, retry);
  modal.appendChild(actions);

  let dismiss = (): void => {};
  back.addEventListener('click', () => {
    dismiss();
    opts.onBack();
  });
  if (opts.onRetry) {
    retry.addEventListener('click', () => {
      dismiss();
      opts.onRetry?.();
    });
  }
  dismiss = mountOverlay(modal, opts.onBack);
  return dismiss;
}
