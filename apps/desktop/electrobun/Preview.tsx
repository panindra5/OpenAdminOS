import { useEffect, useState } from "react";
import { Badge } from "../src/components/ui/Badge";
import { Button } from "../src/components/ui/Button";
import { PageHeader } from "../src/components/ui/PageHeader";
import { Section } from "../src/components/ui/Section";
import type { PreviewApi, PreviewState, Review } from "./contracts";

const fieldClass = "h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-raised)] px-3 text-sm text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-[var(--color-focus)]";

export function Preview({ api }: { api: PreviewApi }) {
  const [state, setState] = useState<PreviewState>();
  const [userId, setUserId] = useState("");
  const [review, setReview] = useState<Review>();
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState("");

  function finishError(error: unknown) {
    setNotice(error instanceof Error ? error.message : String(error));
  }

  async function load() {
    setBusy(true);
    setNotice("");
    try {
      setState(await api.load());
    } catch (error) {
      finishError(error);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void load(); }, [api]);

  useEffect(() => {
    if (!state) return;
    let nextFrame = 0;
    const frame = requestAnimationFrame(() => {
      nextFrame = requestAnimationFrame(() => { void api.ready().catch(finishError); });
    });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(nextFrame); };
  }, [api, Boolean(state)]);

  async function reviewChange() {
    setBusy(true);
    setNotice("");
    setResult("");
    setPhrase("");
    try {
      setReview(await api.review(userId));
    } catch (error) {
      finishError(error);
    } finally {
      setBusy(false);
    }
  }

  async function applyChange() {
    if (!review) return;
    setBusy(true);
    setNotice("");
    try {
      const next = await api.apply({ id: review.id, phrase });
      setState(next);
      setReview(undefined);
      setResult(`Simulation completed for ${next.runs[0]?.account ?? "the selected user"}.`);
    } catch (error) {
      finishError(error);
      setReview(undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="h-full overflow-y-auto">
      <PageHeader
        title="Revoke sign-in sessions"
        eyebrow="OpenAdminOS / Entra"
        subtitle="Select a demo user and review the proposed change before simulating revocation."
        actions={<Badge tone="info">Synthetic organization · Local simulation</Badge>}
      />
      <div className="mx-auto grid max-w-4xl gap-6 px-6 py-6 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        {notice && <div role="alert" className="rounded-md bg-[var(--color-danger-soft)] p-3 text-[var(--color-danger)] sm:col-span-2">{notice}</div>}
        <Section title="Member user">
          {state ? <div className="flex flex-col gap-3">
            <label className="text-sm font-medium" htmlFor="member">Demo account</label>
            <select id="member" className={fieldClass} value={userId} disabled={busy} onChange={event => {
              setUserId(event.target.value);
              setReview(undefined);
              setResult("");
            }}>
              <option value="">Select a user</option>
              {state.users.map(user => <option key={user.id} value={user.id}>{user.displayName} ({user.userPrincipalName})</option>)}
            </select>
            <Button className="self-start" variant="primary" disabled={busy || !userId || Boolean(review)} onClick={reviewChange}>Review change</Button>
          </div> : busy ? <p role="status">Loading preview data…</p> : <Button onClick={load}>Retry loading preview data</Button>}
          {review && <form className="mt-6 flex flex-col gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elevated)] p-4" onSubmit={event => { event.preventDefault(); void applyChange(); }}>
            <h2 className="font-semibold">{review.label}</h2>
            <p className="text-sm text-[var(--color-text-soft)]">{review.description}</p>
            <label htmlFor="confirmation" className="text-sm">Type <code className="font-mono text-[var(--color-warning)]">{review.phrase}</code> to confirm.</label>
            <input id="confirmation" className={fieldClass} autoComplete="off" spellCheck={false} autoFocus onInput={event => setPhrase(event.currentTarget.value)} disabled={busy} />
            <div className="flex gap-2">
              <Button type="submit" variant="danger" disabled={busy || phrase !== review.phrase}>Simulate revocation</Button>
              <Button type="button" disabled={busy} onClick={() => setReview(undefined)}>Cancel</Button>
            </div>
          </form>}
          {result && <p role="status" className="mt-4 text-[var(--color-success)]">{result}</p>}
        </Section>
        <aside className="space-y-6">
          <Section title="Recent simulations">
            {state?.runs.length ? <ul className="divide-y divide-[var(--color-border-soft)]">
              {state.runs.map(run => <li key={run.id} className="py-2">
                <p className="break-all text-sm">{run.account}</p>
                <time dateTime={run.finishedAt} className="text-xs text-[var(--color-text-muted)]">{new Date(run.finishedAt).toLocaleString()}</time>
              </li>)}
            </ul> : <p className="text-sm text-[var(--color-text-muted)]">No simulations yet.</p>}
          </Section>
          {state && <Section title="Local storage">
            <p className="text-sm text-[var(--color-text-soft)]">Simulation history is saved in <code>preview.db</code>.</p>
            <p className="mt-2 break-all font-mono text-xs text-[var(--color-text-muted)]">{state.dataFolder}</p>
          </Section>}
        </aside>
      </div>
    </main>
  );
}
