(function () {
  'use strict';

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function ensureUi() {
    if (document.getElementById('touch-popup-root')) return;
    const style = document.createElement('style');
    style.id = 'touch-popup-style';
    style.textContent = '' +
      '#touch-popup-root{position:fixed;inset:0;z-index:99999;pointer-events:none;}' +
      '.touch-popup-backdrop{position:absolute;inset:0;background:rgba(0,0,0,.35);opacity:0;transition:opacity .16s ease;pointer-events:auto;}' +
      '.touch-popup-backdrop--open{opacity:1;}' +
      '.touch-popup-modal{position:absolute;left:50%;top:18%;transform:translateX(-50%) scale(.98);min-width:320px;max-width:min(92vw,560px);' +
      'background:#ffffff;border:1px solid #d8d8d8;box-shadow:0 16px 48px rgba(0,0,0,.28);color:#111111;opacity:0;transition:opacity .16s ease,transform .16s ease;' +
      'pointer-events:auto;font-family:"Montserrat","Segoe UI","Helvetica Neue",Arial,sans-serif;}' +
      '.touch-popup-modal--open{opacity:1;transform:translateX(-50%) scale(1);}' +
      '.touch-popup-head{padding:12px 14px;border-bottom:1px solid #e5e5e5;font-weight:700;letter-spacing:.02em;color:#111111;}' +
      '.touch-popup-body{padding:14px;line-height:1.45;white-space:pre-wrap;word-break:break-word;color:#111111;}' +
      '.touch-popup-input{display:block;width:100%;margin:0 0 12px 0;padding:8px 10px;background:#ffffff;color:#111111;border:1px solid #c8c8c8;outline:none;}' +
      '.touch-popup-actions{display:flex;justify-content:flex-end;gap:8px;padding:12px 14px;border-top:1px solid #e5e5e5;}' +
      '.touch-popup-btn{min-width:82px;padding:8px 12px;border:1px solid #bcbcbc;background:#ffffff;color:#111111;cursor:pointer;}' +
      '.touch-popup-btn:hover{background:#f5f5f5;}' +
      '.touch-popup-btn--primary{border-color:#1b5fd1;background:#2f72e5;color:#ffffff;}' +
      '.touch-popup-btn--primary:hover{background:#255fc0;}' +
      '.touch-popup-head--closable{position:relative;padding-right:40px;}' +
      '.touch-popup-head-text{display:block;padding-right:8px;}' +
      '.touch-popup-x{position:absolute;right:8px;top:50%;transform:translateY(-50%);width:30px;height:30px;padding:0;border:none;background:transparent;color:#333;cursor:pointer;font-size:22px;line-height:1;border-radius:4px;}' +
      '.touch-popup-x:hover{background:#f0f0f0;}' +
      '.touch-popup-prompt-msg{margin-bottom:8px;}' +
      '.touch-popup-error{display:none;color:#b00020;font-size:13px;line-height:1.35;padding:0 14px 8px;}';
    document.head.appendChild(style);

    const root = document.createElement('div');
    root.id = 'touch-popup-root';
    document.body.appendChild(root);
  }

  function mountDialog(opts) {
    ensureUi();
    const root = document.getElementById('touch-popup-root');
    const backdrop = document.createElement('div');
    backdrop.className = 'touch-popup-backdrop';

    const modal = document.createElement('div');
    modal.className = 'touch-popup-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML =
      '<div class="touch-popup-head">' + escHtml(opts.title || 'Message') + '</div>' +
      '<div class="touch-popup-body">' + escHtml(opts.message || '') + '</div>' +
      '<div class="touch-popup-actions"></div>';

    const actions = modal.querySelector('.touch-popup-actions');

    if (opts.kind === 'prompt') {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'touch-popup-input';
      input.value = opts.defaultValue || '';
      modal.querySelector('.touch-popup-body').appendChild(input);
      opts._inputRef = input;
    }

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'touch-popup-btn';
    cancelBtn.textContent = opts.cancelText || 'Cancel';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'touch-popup-btn touch-popup-btn--primary';
    okBtn.textContent = opts.okText || 'OK';

    if (opts.kind !== 'alert') actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);

    root.appendChild(backdrop);
    root.appendChild(modal);
    requestAnimationFrame(function () {
      backdrop.classList.add('touch-popup-backdrop--open');
      modal.classList.add('touch-popup-modal--open');
    });
    return { root, backdrop, modal, okBtn, cancelBtn };
  }

  function unmountDialog(parts) {
    if (!parts) return;
    parts.backdrop.classList.remove('touch-popup-backdrop--open');
    parts.modal.classList.remove('touch-popup-modal--open');
    setTimeout(function () {
      try { parts.backdrop.remove(); } catch (_) {}
      try { parts.modal.remove(); } catch (_) {}
    }, 160);
  }

  function alertPopup(message, title) {
    return new Promise(function (resolve) {
      const p = mountDialog({ kind: 'alert', message: message, title: title || 'Message', okText: 'OK' });
      const done = function () { unmountDialog(p); resolve(); };
      p.okBtn.addEventListener('click', done, { once: true });
      p.backdrop.addEventListener('click', done, { once: true });
      setTimeout(function () { try { p.okBtn.focus(); } catch (_) {} }, 10);
    });
  }

  function confirmPopup(message, title) {
    return new Promise(function (resolve) {
      const p = mountDialog({ kind: 'confirm', message: message, title: title || 'Confirm', okText: 'YES', cancelText: 'NO' });
      const yes = function () { unmountDialog(p); resolve(true); };
      const no = function () { unmountDialog(p); resolve(false); };
      p.okBtn.addEventListener('click', yes, { once: true });
      p.cancelBtn.addEventListener('click', no, { once: true });
      p.backdrop.addEventListener('click', no, { once: true });
      setTimeout(function () { try { p.okBtn.focus(); } catch (_) {} }, 10);
    });
  }

  function promptPopup(message, defaultValue, title) {
    return new Promise(function (resolve) {
      const p = mountDialog({
        kind: 'prompt',
        message: message,
        title: title || 'Input',
        defaultValue: defaultValue || '',
        okText: 'OK',
        cancelText: 'Cancel'
      });
      const yes = function () {
        const v = p.modal.querySelector('.touch-popup-input');
        unmountDialog(p);
        resolve(v ? v.value : '');
      };
      const no = function () { unmountDialog(p); resolve(null); };
      p.okBtn.addEventListener('click', yes, { once: true });
      p.cancelBtn.addEventListener('click', no, { once: true });
      p.backdrop.addEventListener('click', no, { once: true });
      const input = p.modal.querySelector('.touch-popup-input');
      if (input) {
        input.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') yes();
          if (e.key === 'Escape') no();
        });
      }
      setTimeout(function () { try { if (input) input.focus(); } catch (_) {} }, 10);
    });
  }

  /**
   * Text prompt with inline validation: invalid submit shows error above buttons and keeps the modal open.
   * opts: { title, message?, defaultValue?, okText?, cancelText?, validate(trimmed) -> string|null }
   * validate returns null if ok, or an error message string.
   * Resolves with trimmed string on success, or null if user dismisses (Cancel, ×, Escape, backdrop).
   */
  function promptValidatedPopup(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    return new Promise(function (resolve) {
      ensureUi();
      const root = document.getElementById('touch-popup-root');
      const backdrop = document.createElement('div');
      backdrop.className = 'touch-popup-backdrop';

      const modal = document.createElement('div');
      modal.className = 'touch-popup-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.innerHTML =
        '<div class="touch-popup-head touch-popup-head--closable">' +
        '<span class="touch-popup-head-text">' + escHtml(o.title || 'Input') + '</span>' +
        '<button type="button" class="touch-popup-x" aria-label="Close">&times;</button>' +
        '</div>' +
        '<div class="touch-popup-body touch-popup-body--prompt">' +
        (o.message ? '<div class="touch-popup-prompt-msg">' + escHtml(String(o.message)) + '</div>' : '') +
        '</div>' +
        '<div class="touch-popup-error" role="alert" aria-live="polite"></div>' +
        '<div class="touch-popup-actions"></div>';

      const bodyEl = modal.querySelector('.touch-popup-body--prompt');
      const errEl = modal.querySelector('.touch-popup-error');
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'touch-popup-input';
      input.value = o.defaultValue == null ? '' : String(o.defaultValue);
      bodyEl.appendChild(input);

      const actions = modal.querySelector('.touch-popup-actions');
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'touch-popup-btn';
      cancelBtn.textContent = o.cancelText || 'Cancel';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'touch-popup-btn touch-popup-btn--primary';
      okBtn.textContent = o.okText || 'OK';
      const xBtn = modal.querySelector('.touch-popup-x');
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);

      root.appendChild(backdrop);
      root.appendChild(modal);
      requestAnimationFrame(function () {
        backdrop.classList.add('touch-popup-backdrop--open');
        modal.classList.add('touch-popup-modal--open');
      });

      const parts = { root: root, backdrop: backdrop, modal: modal, okBtn: okBtn, cancelBtn: cancelBtn };

      function setErr(msg) {
        if (msg) {
          errEl.textContent = String(msg);
          errEl.style.display = 'block';
        } else {
          errEl.textContent = '';
          errEl.style.display = 'none';
        }
      }

      function dismiss(value) {
        unmountDialog(parts);
        resolve(value);
      }

      function trySubmit() {
        const t = String(input.value == null ? '' : input.value).trim();
        const fn = o.validate;
        let errMsg = null;
        if (typeof fn === 'function') {
          try {
            errMsg = fn(t);
          } catch (e) {
            errMsg = (e && e.message) || 'Invalid input.';
          }
        }
        if (errMsg) {
          setErr(errMsg);
          try {
            input.focus();
          } catch (_) {}
          return;
        }
        setErr('');
        dismiss(t);
      }

      function cancel() {
        setErr('');
        dismiss(null);
      }

      okBtn.addEventListener('click', trySubmit);
      cancelBtn.addEventListener('click', cancel);
      if (xBtn) xBtn.addEventListener('click', cancel);
      backdrop.addEventListener('click', cancel);
      input.addEventListener('input', function () {
        if (errEl.textContent) setErr('');
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          trySubmit();
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        }
      });

      setTimeout(function () {
        try {
          input.focus();
        } catch (_) {}
      }, 10);
    });
  }

  window.touchDialogs = {
    alert: alertPopup,
    confirm: confirmPopup,
    prompt: promptPopup,
    promptValidated: promptValidatedPopup
  };

  // Immediate win: replace native alert globally with custom popup.
  // Confirm/prompt stay native for synchronous call sites until they are migrated to async touchDialogs APIs.
  const nativeAlert = window.alert.bind(window);
  window.__nativeAlert = nativeAlert;
  window.alert = function (msg) {
    alertPopup(msg, 'Message').catch(function () {
      try { nativeAlert(msg); } catch (_) {}
    });
  };
})();

