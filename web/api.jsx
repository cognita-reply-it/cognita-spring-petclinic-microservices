import React, { useEffect, useRef, useState } from 'react';
import { message } from './messages.js';

export async function request(url, options = {}) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const body = await response.text();
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    data = body;
  }
  if (!response.ok) {
    const title = data?.error || data?.message || response.statusText || 'Request failed';
    const details = (data?.errors || []).map(({ field, defaultMessage, code }) =>
      [field, message(defaultMessage || code || '')].filter(Boolean).join(': '));
    throw new Error([title, ...details].join('\n'));
  }
  return data;
}

// Pages are keyed by their hash path, so navigation cancels obsolete reads.
export function Resource({ load, children, recordName }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ error });
    });
    return () => controller.abort();
  }, [load, attempt]);
  if (!result) return <p role="status">Loading…</p>;
  if (result.error) return <>
    <p role="alert">{result.error.message}</p>
    <button className="btn btn-primary" onClick={() => { setResult(null); setAttempt(n => n + 1); }}>Retry</button>
  </>;
  if (recordName && (result.data == null || result.data === '')) return <>
    <p role="status">{recordName} not found.</p>
    <a href="#!/owners">Back to owners</a>
  </>;
  return children(result.data);
}

export function SubmitForm({ url, method = 'POST', payload, destination, children, label = 'Submit' }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (pending.current || !form.reportValidity()) return;
    const startHash = location.hash;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await request(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload(Object.fromEntries(new FormData(form)))),
      });
      if (location.hash === startHash) location.hash = '!' + destination;
    } catch (reason) {
      setError(reason.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <form className="clinic-form" onSubmit={submit}>
    {children}
    {error && <p role="alert">{error}</p>}
    <button className="btn btn-primary" type="submit" disabled={busy}>{label}</button>
  </form>;
}

export function Field({ label, name, ...props }) {
  return <div className="form-group">
    <label htmlFor={name}>{label}</label>
    <input className="form-control" id={name} name={name} required
      onInvalid={event => {
        if (event.target.validity.valueMissing) event.target.setCustomValidity(label + ' ' + message('required') + '.');
      }}
      onInput={event => event.target.setCustomValidity('')}
      {...props} />
  </div>;
}

export function ownerName(owner) {
  return [owner.firstName, owner.lastName].filter(Boolean).join(' ');
}
export const ownerPath = id => '/owners/details/' + id;
export const customerOwners = '/api/customer/owners';
