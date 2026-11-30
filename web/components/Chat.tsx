'use client';

import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { chatReply } from '../lib/clinic';

export interface Message { role: 'user' | 'bot'; text: string }

export function readMessages(stored: string | null, document?: Document): Message[] {
  if (!stored) return [];
  try {
    const items: unknown = JSON.parse(stored);
    if (!Array.isArray(items)) return [];
    return items.filter((item): item is Message => item && (item.role === 'user' || item.role === 'bot') && typeof item.text === 'string');
  } catch {
    // The Angular client saved rendered bubbles. Extract only their visible text
    // in an inert template, which never becomes part of the page.
    if (!document || !stored.trimStart().startsWith('<')) return [];
    const template = document.createElement('template');
    template.innerHTML = stored;
    template.content.querySelectorAll('script, style, template').forEach(el => el.remove());
    template.content.querySelectorAll('br').forEach(el => el.replaceWith('\n'));
    template.content.querySelectorAll('p, li').forEach(el => el.append('\n'));
    return Array.from(template.content.querySelectorAll('.chat-bubble')).map(el => ({
      role: el.classList.contains('user') ? 'user' : 'bot',
      text: (el.textContent || '').trim(),
    }));
  }
}

function inline(text: string) {
  const tokens = text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]\n]+\]\([^()\s]+\))/g);
  return tokens.map((token, index) => {
    if (token.startsWith('**') && token.endsWith('**')) return <strong key={index}>{token.slice(2, -2)}</strong>;
    if (token.startsWith('*') && token.endsWith('*') && token.length > 2) return <em key={index}>{token.slice(1, -1)}</em>;
    if (token.startsWith('`') && token.endsWith('`')) return <code key={index}>{token.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
    if (link) {
      if (/^(?:https?:\/\/|\/(?![\/\\])|#!?\/)/i.test(link[2])) return <a href={link[2]} key={index}>{link[1]}</a>;
      return <Fragment key={index}>{link[1]}</Fragment>;
    }
    return <Fragment key={index}>{token}</Fragment>;
  });
}

export function MessageText({ text }: { text: string }) {
  const output: ReactNode[] = [];
  const lines = text.split(/\r?\n/);
  let index = 0;
  while (index < lines.length) {
    const line = lines[index++];
    if (!line.trim()) continue;
    if (line.startsWith('```')) {
      const code = [];
      while (index < lines.length && !lines[index].startsWith('```')) code.push(lines[index++]);
      index++;
      output.push(<pre key={index}><code>{code.join('\n')}</code></pre>);
      continue;
    }
    const list = /^(?:\s*[-*+] |\s*\d+\. )/.exec(line);
    if (list) {
      const ordered = /\d/.test(list[0]);
      const marker = ordered ? /^\s*\d+\. / : /^\s*[-*+] /;
      const items = [line.replace(marker, '')];
      while (index < lines.length && marker.test(lines[index])) items.push(lines[index++].replace(marker, ''));
      const List = ordered ? 'ol' : 'ul';
      output.push(<List key={index}>{items.map((item, i) => <li key={i}>{inline(item)}</li>)}</List>);
      continue;
    }
    if (/^#{1,6} /.test(line)) output.push(<strong key={index}>{inline(line.replace(/^#{1,6} /, ''))}</strong>);
    else output.push(<p key={index}>{inline(line)}</p>);
  }
  return <>{output}</>;
}

export default function Chat() {
  const [open, setOpen] = useState(true);
  const [ready, setReady] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try { setMessages(readMessages(localStorage.getItem('chatMessages'), document)); }
    catch { /* Storage may be disabled. The conversation still works in memory. */ }
    setOpen(!window.matchMedia('(max-width: 768px)').matches);
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try { localStorage.setItem('chatMessages', JSON.stringify(messages)); }
    catch { /* The current conversation survives a storage quota error. */ }
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, open, ready]);
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!query.trim() || sending.current) return;
    sending.current = true;
    setPending(true);
    setQuery('');
    setMessages(previous => [...previous, { role: 'user', text: query }]);
    let reply;
    try { reply = await chatReply(query); } catch { reply = 'Chat is currently unavailable'; }
    setMessages(previous => [...previous, { role: 'bot', text: reply }]);
    sending.current = false;
    setPending(false);
  }
  return <aside id="chatbox" className="chat" aria-label="Clinic chat">
    <button className="chat-toggle" aria-expanded={open} aria-controls="chatbox-content" onClick={() => setOpen(!open)}>
      Chat with Us! <span aria-hidden="true">{open ? '−' : '+'}</span>
    </button>
    <div id="chatbox-content" hidden={!open}>
      <div className="messages" id="chatbox-messages" role="log" aria-live="polite" aria-label="Conversation" ref={log}>
        {messages.map((message, i) => <div className={'bubble ' + message.role} key={i}>
          <span className="sr-only">{message.role === 'user' ? 'You' : 'PetClinic'}: </span>
          <MessageText text={message.text} />
        </div>)}
        {pending && <span role="status">Waiting for reply…</span>}
      </div>
      <form className="chat-entry" onSubmit={send}>
        <input id="chatbox-input" aria-label="Chat message" value={query} placeholder="Type a message..."
          onChange={e => setQuery(e.target.value)} />
        <button type="submit" disabled={!ready || pending || !query.trim()}>Send</button>
      </form>
    </div>
  </aside>;
}
