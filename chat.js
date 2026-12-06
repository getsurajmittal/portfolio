/* The Gazette · Ask the Editor
   A small chat panel that talks to the portfolio chatbot API (api.py, hosted at api.surajmittal.in).
   The API is stateless: every request carries the conversation so far, and the reply streams back as plain text. */
(function () {
  'use strict';

  var API = 'https://api.surajmittal.in/reply';
  try { API = localStorage.getItem('gz-chat-api') || API; } catch (e) {}

  var MAX_SEND = 20;        // the API accepts at most 20 messages
  var MAX_CHARS = 1000;     // ...each at most 1000 characters
  var WAKE_AFTER = 4000;    // ms without a first word before we say the server is waking up
  var GIVE_UP_AFTER = 90000;
  var SUGGESTIONS = [
    'What does Suraj do?',
    'What are their recent certifications?',
    'How can I get in touch?'
  ];

  var history = [];         // [{role: 'user' | 'assistant', content: '...'}]
  var busy = false;
  var controller = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* Replies are plain text, but the model sometimes slips in **bold** or "- " bullets.
     Escape everything first, then add back only bold, bullets, line breaks and links. */
  function fmt(text) {
    var html = esc(String(text).trim());
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/^[ \t]*[-*•][ \t]+/gm, '• ');
    html = html.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)'"])|([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g, function (m, url, mail) {
      if (url) return '<a href="' + url + '" target="_blank" rel="noopener">' + url + '</a>';
      return '<a href="mailto:' + mail + '">' + mail + '</a>';
    });
    return html.replace(/\n/g, '<br>');
  }

  var stamp, panel, log, form, input, sendBtn;

  function isOpen() { return panel.classList.contains('is-open'); }

  function open() {
    panel.classList.add('is-open');
    document.documentElement.classList.add('chat-open');
    stamp.setAttribute('aria-expanded', 'true');
    if (!log.children.length) renderEmpty();
    input.focus();
  }

  function close() {
    panel.classList.remove('is-open');
    document.documentElement.classList.remove('chat-open');
    stamp.setAttribute('aria-expanded', 'false');
    stamp.focus();
  }

  function scrollDown() { log.scrollTop = log.scrollHeight; }

  function bubble(role, html, extraClass) {
    var el = document.createElement('div');
    el.className = 'chat-msg chat-' + role + (extraClass ? ' ' + extraClass : '');
    el.innerHTML = html;
    log.appendChild(el);
    scrollDown();
    return el;
  }

  function renderEmpty() {
    log.innerHTML = '';
    bubble('bot', 'Good day! Ask me about Suraj’s work, projects, certifications or skills.');
    var box = document.createElement('div');
    box.className = 'chat-suggest';
    box.innerHTML = SUGGESTIONS.map(function (q) {
      return '<button type="button" class="chat-chip">' + esc(q) + '</button>';
    }).join('');
    log.appendChild(box);
  }

  function setBusy(on) {
    busy = on;
    sendBtn.disabled = on;
    input.disabled = on;
    if (!on) input.focus();
  }

  function reset() {
    if (controller) controller.abort();
    controller = null;
    history = [];
    setBusy(false);
    renderEmpty();
    input.value = '';
    input.focus();
  }

  function errorText(status) {
    if (status === 429) return 'The editor has had a lot of letters this minute. Please try again shortly.';
    if (status === 422) return 'That message couldn’t be sent. Please keep it shorter and try again.';
    return 'Sorry, the editor can’t answer right now. Please try again shortly, or use the contact details at the foot of the page.';
  }

  function send(text) {
    text = String(text || '').trim();
    if (!text || busy) return;
    if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS);

    var chips = log.querySelector('.chat-suggest');
    if (chips) chips.parentNode.removeChild(chips);

    bubble('user', esc(text));
    history.push({ role: 'user', content: text });
    input.value = '';
    setBusy(true);

    var reply = bubble('bot', '<span class="chat-dots" aria-label="The editor is writing"><i></i><i></i><i></i></span>', 'is-pending');
    var answer = '';
    var gotText = false;
    var mine = controller = (window.AbortController ? new AbortController() : null);

    var wakeTimer = setTimeout(function () {
      if (!gotText) {
        reply.innerHTML = '<span class="chat-dots" aria-hidden="true"><i></i><i></i><i></i></span>' +
          '<span class="chat-wake">The press is warming up. The first reply after a quiet spell can take up to a minute…</span>';
        scrollDown();
      }
    }, WAKE_AFTER);
    var giveUpTimer = setTimeout(function () { if (mine) mine.abort(); }, GIVE_UP_AFTER);

    function show(text) {
      reply.classList.remove('is-pending');
      reply.innerHTML = fmt(text);
      scrollDown();
    }

    function finish() {
      clearTimeout(wakeTimer);
      clearTimeout(giveUpTimer);
      if (controller === mine) { controller = null; setBusy(false); }
    }

    function fail(status) {
      if (controller !== mine) return;           // reset while waiting: the panel has already been cleared
      history.pop();                             // the question went unanswered; don't send it as history
      reply.classList.remove('is-pending');
      reply.classList.add('is-error');
      reply.innerHTML = esc(errorText(status));
      scrollDown();
      finish();
    }

    var body = JSON.stringify({
      message: history.slice(-MAX_SEND).map(function (m) {
        return { role: m.role, content: m.content.slice(0, MAX_CHARS) };
      })
    });

    fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body,
      signal: mine ? mine.signal : undefined
    }).then(function (res) {
      if (!res.ok) { fail(res.status); return; }

      function done() {
        if (controller !== mine) return;
        if (!answer.trim()) { fail(0); return; }
        history.push({ role: 'assistant', content: answer });
        finish();
      }

      if (!res.body || !res.body.getReader || !window.TextDecoder) {
        return res.text().then(function (t) { answer = t; gotText = true; show(answer); done(); });
      }

      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      function pump() {
        return reader.read().then(function (r) {
          if (controller !== mine) { reader.cancel(); return; }
          if (r.done) { answer += decoder.decode(); if (answer) show(answer); done(); return; }
          var chunk = decoder.decode(r.value, { stream: true });
          if (chunk) { answer += chunk; gotText = true; show(answer); }
          return pump();
        });
      }
      return pump();
    }).catch(function () { fail(0); });
  }

  function init() {
    stamp = $('chatStamp'); panel = $('chatPanel'); log = $('chatLog');
    form = $('chatForm'); input = $('chatInput'); sendBtn = $('chatSend');
    if (!stamp || !panel) return;

    stamp.onclick = function () { if (isOpen()) close(); else open(); };
    $('chatClose').onclick = close;
    $('chatNew').onclick = reset;
    form.onsubmit = function (e) { e.preventDefault(); send(input.value); };
    log.onclick = function (e) {
      var chip = e.target.closest && e.target.closest('.chat-chip');
      if (chip) send(chip.textContent);
    };
    panel.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
