import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/stores/auth.store';
import { sessionIdentity, type MutationReceipt, type ObservedSession, type SessionPatch } from '../lib/personal-sessions';
import { addSessionSection, archiveSessions, assignSessionOwner, deleteArchivedSession, editSession,
  failedSessionMutation, forkSession, inheritSessionSandbox, resetSessionToolPolicy, setSessionInvolvement, setSessionMcpPolicy, setSessionPin,
  setSessionSkillPolicy, setSessionWebSearchPolicy, toggleSessionServerTools, type SectionSelection, type SessionMcpChange,
  type SessionOwnerAssignment, type SessionSkillPolicy, type SessionWebSearchPolicy } from './personal-session-api';

export type SelectedSession = { target: ObservedSession; label: string };
type Receipt = SelectedSession & MutationReceipt;

export function useSessionMutations(identity: string, refresh: () => void) {
  const pending = useRef(false);
  const forkAttempts = useRef(new Map<string, string>());
  const mounted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const current = () => {
    const auth = useAuthStore.getState();
    return mounted.current && auth.logoutState === 'idle' && `${auth.user?.id}:${auth.sessionGeneration}` === identity;
  };

  async function run(rows: SelectedSession[], work: () => Promise<MutationReceipt[]>) {
    if (!rows.length || pending.current || !current()) return;
    pending.current = true;
    setBusy(true);
    setReceipts([]);
    let outcomes: MutationReceipt[];
    try {
      outcomes = await work();
    } catch (error) {
      outcomes = rows.map(() => failedSessionMutation(error));
    } finally {
      pending.current = false;
    }
    if (current()) {
      setReceipts(rows.map((row, index) => ({ ...row, ...(outcomes[index] ?? { status: 'unknown' }) })));
      setBusy(false);
      // The write receipt is independent of the readback. Neither a failed
      // read nor a timeout resubmits a previously dispatched mutation.
      refresh();
    }
    return outcomes;
  }

  return {
    busy,
    receipts,
    edit: async (target: ObservedSession, patch: SessionPatch, label: string) =>
      (await run([{ target, label }], async () => [await editSession(target, patch)]))?.[0],
    fork: async (row: SelectedSession) => (await run([row], async () => {
      const source = sessionIdentity(row.target);
      const operationId = forkAttempts.current.get(source) ?? crypto.randomUUID();
      forkAttempts.current.set(source, operationId);
      let result: MutationReceipt;
      try { result = await forkSession(row.target, operationId); }
      catch (error) { result = failedSessionMutation(error); }
      if (result.status !== 'unknown') forkAttempts.current.delete(source);
      return [result];
    }))?.[0],
    addSection: async (row: SelectedSession, selection: SectionSelection) => {
      const { key, agentId, sessionId } = row.target;
      return (await run([row], async () => [await addSessionSection({ key, agentId, sessionId }, selection)]))?.[0];
    },
    assignOwner: async (row: SelectedSession, owner: SessionOwnerAssignment) => {
      const { key, agentId, sessionId } = row.target;
      return (await run([row], async () => [await assignSessionOwner({ key, agentId, sessionId }, owner)]))?.[0];
    },
    pin: async (row: SelectedSession, pinned: boolean) => {
      const { key, agentId, sessionId } = row.target;
      return (await run([row], async () => [await setSessionPin({ key, agentId, sessionId }, pinned)]))?.[0];
    },
    setInvolvement: async (row: SelectedSession, hidden: boolean) => {
      const { key, agentId, sessionId } = row.target;
      return (await run([row], async () => [await setSessionInvolvement({ key, agentId, sessionId }, hidden)]))?.[0];
    },
    setWebSearchPolicy: (policy: SessionWebSearchPolicy, blocked: boolean, label: string) =>
      run([{ target: policy.target, label }], async () => [await setSessionWebSearchPolicy(policy, blocked)]),
    resetToolPolicy: (target: ObservedSession, revision: string, label: string) =>
      run([{ target, label }], async () => [await resetSessionToolPolicy(target, revision)]),
    setSkillPolicy: (target: ObservedSession, skill: SessionSkillPolicy, blocked: boolean, label: string) =>
      run([{ target, label }], async () => [await setSessionSkillPolicy(target, skill, blocked)]),
    setMcpPolicy: (target: ObservedSession, change: SessionMcpChange, label: string) =>
      run([{ target, label }], async () => [await setSessionMcpPolicy(target, change)]),
    toggleServerTools: (target: ObservedSession, server: string, revision: string, label: string) =>
      run([{ target, label }], async () => [await toggleSessionServerTools(target, server, revision)]),
    inheritSandbox: (target: ObservedSession, revision: string, label: string) =>
      run([{ target, label }], async () => [await inheritSessionSandbox(target, revision)]),
    archive: (rows: SelectedSession[], archived: boolean) =>
      run(rows, async () => (await archiveSessions(rows.map(row => row.target), archived)).outcomes),
    remove: (rows: SelectedSession[]) => run(rows, async () => {
      const outcomes: MutationReceipt[] = [];
      for (const { target } of rows) {
        if (!current()) break;
        try { outcomes.push(await deleteArchivedSession(target)); }
        catch (error) { outcomes.push(failedSessionMutation(error)); }
      }
      // Different keys have independent native receipts. The UI's only
      // reconciliation is the refresh after the final attempted row.
      return outcomes;
    }),
  };
}
