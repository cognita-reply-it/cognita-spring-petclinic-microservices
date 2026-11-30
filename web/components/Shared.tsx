'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { request } from '../lib/clinic';

type LoadState<T> = { loading: true } | { error: string } | { data: T | null };

export function useData<T>(url: string): LoadState<T> {
  const [state, setState] = useState<LoadState<T>>({ loading: true });
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });
    request<T>(url, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setState({ data }); },
      error => { if (!controller.signal.aborted) setState({ error: error.message }); },
    );
    return () => controller.abort();
  }, [url]);
  return state;
}

export function Loaded<T>({ state, children }: { state: LoadState<T>; children: (data: T) => ReactNode }) {
  if ('error' in state) return <p className="error" role="alert">{state.error}</p>;
  if ('loading' in state) return <p role="status">Loading…</p>;
  if (state.data === null) return <p role="alert">Record not found.</p>;
  return children(state.data);
}

export function SaveForm({ save, children, label = 'Submit' }: {
  save: (form: FormData) => Promise<string>; children: ReactNode; label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      window.location.assign(await save(new FormData(event.currentTarget)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save changes.');
      submitting.current = false;
      setBusy(false);
    }
  }
  return <form onSubmit={submit} className="record-form">
    {children}
    {error && <p className="error" role="alert">{error}</p>}
    <button className="button" type="submit" disabled={busy}>{busy ? 'Saving…' : label}</button>
  </form>;
}
