import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const storageKey = 'chatMessages';

function readMessages() {
  let stored;
  try {
    stored = localStorage.getItem(storageKey);
    if (!stored) return [];
    if (!stored.trimStart().startsWith('<')) {
      const messages = JSON.parse(stored);
      return Array.isArray(messages) ? messages.filter(item =>
        ['user', 'bot'].includes(item?.type) && typeof item.text === 'string') : [];
    }
  } catch {
    return [];
  }
  // Recover visible text from saved bubbles in older sessions. Parse in an inert template.
  const template = document.createElement('template');
  template.innerHTML = stored;
  return Array.from(template.content.querySelectorAll('.chat-bubble')).map(bubble => ({
    type: bubble.classList.contains('user') ? 'user' : 'bot',
    text: bubble.textContent.trim(),
  }));
}

export default function Chat() {
  const [open, setOpen] = useState(true);
  const [messages, setMessages] = useState(readMessages);
  const [query, setQuery] = useState('');
  const log = useRef(null);
  const input = useRef(null);

  function toggle(event) {
    const header = event.currentTarget;
    flushSync(() => setOpen(!open));
    if (open) header.focus();
    else input.current.focus();
  }

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(messages));
    } catch { /* Chat remains available when the browser disables storage. */ }
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, open]);

  async function send(event) {
    event.preventDefault();
    if (!query.trim()) return;
    setMessages(history => [...history, { type: 'user', text: query }]);
    setQuery('');
    let reply;
    try {
      const response = await fetch('/api/genai/chatclient', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
      });
      reply = await response.text();
    } catch {
      reply = 'Chat is currently unavailable';
    }
    setMessages(history => [...history, { type: 'bot', text: reply }]);
  }

  return <aside className={'chatbox' + (open ? '' : ' minimized')} id="chatbox" aria-label="Chat">
    <button className="chatbox-header" type="button" aria-expanded={open} aria-controls="chatbox-content"
      onClick={toggle}>Chat with Us!</button>
    {open && <div className="chatbox-content" id="chatbox-content">
      <div className="chatbox-messages" id="chatbox-messages" role="log" aria-label="Messages" ref={log}>
        {messages.map((item, index) => <div key={index} className={'chat-bubble ' + item.type}>
          <Markdown remarkPlugins={[remarkGfm]}>{item.text}</Markdown>
        </div>)}
      </div>
      <form className="chatbox-footer" onSubmit={send}>
        <input ref={input} id="chatbox-input" aria-label="Chat message" placeholder="Type a message..."
          value={query} onChange={event => setQuery(event.target.value)} />
        <button type="submit">Send</button>
      </form>
    </div>}
  </aside>;
}
