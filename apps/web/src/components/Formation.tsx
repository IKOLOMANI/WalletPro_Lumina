import { useQueryClient } from '@tanstack/react-query';
import { Check, Crown, Hand, UserPlus, Users, Vote } from 'lucide-react';
import { useState } from 'react';
import { post } from '@/lib/api';
import { SEAT_LABEL, timeLeft } from '@/lib/format';
import { useClock, useMe, useToast } from '@/lib/hooks';
import { Avatar, Badge, Button, EmptyState, Field, Input, Sheet, cx } from '@/components/ui';

// Forming a group (design screens/create-group.md; API docs/api/identity-and-governance.md part B):
//   1 Invite members → 2 Elect a chair → 3 Treasurer & Secretary → Active.
// The creator is the Founder, a label with no powers. Members elect the Chair; the Chair nominates
// the other two. This card replaces the wallet hero on the group screen until the group is Active.

export type Stage = 'inviting' | 'electing_chair' | 'choosing_officials' | 'active';

export type Candidate = { id: string; full_name: string; standing: boolean; nominated_by_name: string | null; votes: number | null };
export type Election = {
  proposalId: string;
  status: 'open' | 'passed' | 'failed';
  phase: 'nominating' | 'voting';
  round: number;
  nominationsCloseAt: string;
  closesAt: string | null;
  candidates: Candidate[];
  tally: { eligible: number; cast: number; quorumNeeded: number; no: number };
  myVote: string | null; // a candidate id, "no", or null
  myPendingNomination: { nominatedBy: string } | null;
  result: { winner?: string; reason?: string } | null;
};
export type Formation = {
  stage: Stage;
  founderId: string;
  minMembersForElection: number;
  membersNeeded: number;
  canStartElection: boolean;
  chairElection: Election | null;
};
export type FormationData = {
  group: { id: string; name: string; created_by: string };
  members: { id: string; full_name: string; seat: string | null; seat_status: string | null }[];
  seats: { seat: string; status: string; user_id: string | null; full_name: string | null }[];
  mySeat: string | null;
  formation: Formation;
};

export const STAGE_LABEL: Record<Stage, string> = {
  inviting: 'Inviting members',
  electing_chair: 'Choosing a chair',
  choosing_officials: 'Choosing officials',
  active: 'Active',
};

const STEPS: { stage: Exclude<Stage, 'active'>; label: string }[] = [
  { stage: 'inviting', label: 'Invite members' },
  { stage: 'electing_chair', label: 'Elect a chair' },
  { stage: 'choosing_officials', label: 'Treasurer & Secretary' },
];

function Stepper({ stage }: { stage: Stage }) {
  const at = STEPS.findIndex((s) => s.stage === stage);
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label="Setting up this group">
      {STEPS.map((s, i) => {
        const done = i < at;
        const now = i === at;
        return (
          <li key={s.stage} className="flex flex-col items-center text-center" aria-current={now ? 'step' : undefined}>
            <span className={cx('grid h-9 w-9 place-items-center rounded-full text-small font-bold', done ? 'bg-pos-500 text-white' : now ? 'bg-gold-400 text-brand-950 ring-4 ring-gold-400/30' : 'bg-white/10 text-brand-200')}>
              {done ? <Check className="h-5 w-5" strokeWidth={3} aria-hidden /> : i + 1}
            </span>
            <span className={cx('mt-1.5 text-caption leading-tight', now ? 'font-bold text-white' : 'text-brand-200')}>
              {s.label}
              <span className="sr-only">{done ? ' (done)' : now ? ' (current step)' : ' (later)'}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Run an API call, refresh everything, and say what happened. Errors are the API's own words. */
function useAct() {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok, 'good');
      await qc.invalidateQueries();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Something went wrong.', 'bad');
    } finally {
      setBusy(null);
    }
  };
  return { act, busy };
}

/** The group screen's hero while a group is forming. */
export function FormationCard({ data }: { data: FormationData }) {
  const f = data.formation;
  const { data: me } = useMe();
  const founder = data.members.find((m) => m.id === f.founderId);
  return (
    <section id="formation" aria-label="Setting up this group" className="scroll-mt-4 overflow-hidden rounded-xl bg-brand-800 text-white shadow-e3">
      <div className="p-5">
        <p className="text-small text-brand-200">{data.group.name} isn't active yet</p>
        <h2 className="mt-0.5 text-heading">{STAGE_LABEL[f.stage]}</h2>
        <div className="mt-4"><Stepper stage={f.stage} /></div>
        <p className="mt-4 text-small text-brand-100">Money can move once a Chairperson, Treasurer and Secretary have all accepted.</p>
      </div>
      <div className="rounded-t-xl bg-surface p-4 text-ink">
        {f.stage === 'inviting' && <InvitingPanel data={data} founderName={founder?.full_name ?? 'the founder'} iAmFounder={me?.user.id === f.founderId} />}
        {f.stage === 'electing_chair' && <ElectionPanel data={data} />}
        {f.stage === 'choosing_officials' && <OfficialsPanel data={data} />}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- 1 Invite

const ELECTION_ENDED: Record<string, string> = {
  tie: 'The vote ended in a tie, even after a runoff.',
  no_quorum: 'Not enough members voted.',
  rejected: 'Members voted No.',
};

function InvitingPanel({ data, founderName, iAmFounder }: { data: FormationData; founderName: string; iAmFounder: boolean }) {
  const f = data.formation;
  const { act, busy } = useAct();
  const ended = f.chairElection && f.chairElection.status === 'failed' ? f.chairElection : null;
  return (
    <div className="space-y-3">
      {ended && (
        <p role="status" className="rounded-md bg-gold-50 px-4 py-3 text-small text-gold-800 ring-1 ring-gold-300">
          <strong>The last chair election ended without a Chair.</strong> {ELECTION_ENDED[ended.result?.reason ?? ''] ?? ''}
        </p>
      )}
      {f.membersNeeded > 0 ? (
        <p className="flex items-start gap-2 text-body"><Users className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" aria-hidden />Invite at least {f.membersNeeded} more {f.membersNeeded === 1 ? 'person' : 'people'} to start electing a Chair.</p>
      ) : f.canStartElection ? (
        <>
          <p className="text-body">Everyone in? Start the chair election. Members can stand for Chair or nominate each other, then vote.</p>
          <Button block size="lg" loading={busy === 'start'} onClick={() => act('start', () => post(`/api/groups/${data.group.id}/elections/chair`), 'Chair election started')}>
            <Vote className="h-5 w-5" aria-hidden /> Start chair election
          </Button>
        </>
      ) : (
        <p className="text-body">Waiting for {iAmFounder ? 'you' : founderName} to start the chair election. Any member can start it once the group is a week old.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 2 Elect a chair

function CandidateRow({ c, selected, onSelect, showVotes }: { c: { id: string; full_name: string; standing: boolean; nominated_by_name: string | null; votes?: number | null }; selected?: boolean; onSelect?: () => void; showVotes?: boolean }) {
  const inner = (
    <>
      <Avatar name={c.full_name} />
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate font-semibold">{c.full_name}</span>
        <span className="block text-caption text-ink-3">{c.standing ? 'Standing' : `Nominated by ${c.nominated_by_name ?? 'a member'}`}</span>
      </span>
      {showVotes && c.votes != null && <span className="text-small font-bold tabular">{c.votes} {c.votes === 1 ? 'vote' : 'votes'}</span>}
      {onSelect && (
        <span className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2', selected ? 'border-brand-700 bg-brand-700 text-white' : 'border-n-300')} aria-hidden>
          {selected && <Check className="h-4 w-4" strokeWidth={3} />}
        </span>
      )}
    </>
  );
  return onSelect ? (
    <button type="button" role="radio" aria-checked={!!selected} onClick={onSelect} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 ring-1', selected ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line hover:bg-sunken/60')}>
      {inner}
    </button>
  ) : (
    <div className="flex min-h-14 w-full items-center gap-3 rounded-md bg-surface px-3 ring-1 ring-line">{inner}</div>
  );
}

function ElectionPanel({ data }: { data: FormationData }) {
  const { data: me } = useMe();
  const { now } = useClock();
  const { act, busy } = useAct();
  const [picker, setPicker] = useState(false);
  const e = data.formation.chairElection;
  const chair = data.seats.find((s) => s.seat === 'chairperson');

  // The vote passed: the winner must accept the seat.
  if (chair?.status === 'nominated') {
    const mine = chair.user_id === me?.user.id;
    return (
      <div className="space-y-3" role="status">
        <p className="flex items-start gap-2 text-body"><Crown className="mt-0.5 h-5 w-5 shrink-0 text-gold-600" aria-hidden /><span><strong>{mine ? 'You were elected Chairperson.' : `${chair.full_name} was elected Chairperson.`}</strong>{mine ? ' Accept the seat to continue.' : ' Waiting for them to accept the seat.'}</span></p>
        {mine && <RespondButtons groupId={data.group.id} seat="chairperson" label="Chairperson" />}
        {e?.result && !mine && <p className="text-small text-ink-2">The Chair then chooses a Treasurer and a Secretary.</p>}
      </div>
    );
  }
  if (!e) return <p className="text-body text-ink-2">Loading the election…</p>;

  const cand = e.candidates;
  const iAmCandidate = cand.some((c) => c.id === me?.user.id);

  if (e.phase === 'nominating') {
    const left = timeLeft(e.nominationsCloseAt, now);
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="font-bold">Who should be Chair?</p>
          <Badge tone="warn">{left}</Badge>
        </div>
        {e.myPendingNomination && (
          <div className="rounded-md bg-gold-50 p-3 ring-1 ring-gold-300">
            <p className="text-small"><strong>{e.myPendingNomination.nominatedBy}</strong> nominated you for Chairperson.</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button variant="secondary" loading={busy === 'decline'} onClick={() => act('decline', () => post(`/api/elections/${e.proposalId}/candidates/respond`, { accept: false }), 'Nomination declined')}>Decline</Button>
              <Button loading={busy === 'accept'} onClick={() => act('accept', () => post(`/api/elections/${e.proposalId}/candidates/respond`, { accept: true }), "You're on the ballot")}>Accept</Button>
            </div>
          </div>
        )}
        {cand.length ? (
          <ul className="space-y-2">{cand.map((c) => <li key={c.id}><CandidateRow c={c} /></li>)}</ul>
        ) : (
          <EmptyState icon={<Hand />} title="No one is standing yet">Stand for Chair or nominate someone.</EmptyState>
        )}
        <p className="text-caption text-ink-3">Nominated members appear here once they accept. Voting opens when the time is up.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {!iAmCandidate && !e.myPendingNomination && (
            <Button loading={busy === 'stand'} onClick={() => act('stand', () => post(`/api/elections/${e.proposalId}/candidates`, { userId: me!.user.id }), "You're standing for Chair")}><Hand className="h-5 w-5" aria-hidden /> Stand for Chair</Button>
          )}
          <Button variant="secondary" onClick={() => setPicker(true)}><UserPlus className="h-5 w-5" aria-hidden /> Nominate a member</Button>
        </div>
        <MemberPicker
          open={picker}
          onClose={() => setPicker(false)}
          title="Nominate for Chair"
          caption="They'll be asked to accept"
          members={data.members.filter((m) => m.id !== me?.user.id && !cand.some((c) => c.id === m.id))}
          cta="Nominate"
          onPick={async (id) => {
            await act('nominate', () => post(`/api/elections/${e.proposalId}/candidates`, { userId: id }), 'Nomination sent');
            setPicker(false);
          }}
        />
      </div>
    );
  }

  // Voting: a secret ballot. Turnout is shown; who voted for whom never is.
  return <Ballot data={data} e={e} />;
}

function Ballot({ data, e }: { data: FormationData; e: Election }) {
  const { now } = useClock();
  const { act, busy } = useAct();
  const single = e.candidates.length === 1;
  const [choice, setChoice] = useState<string | null | undefined>(undefined); // candidate id, "no", or untouched
  const mine = e.myVote;
  const selected = choice ?? mine; // what the radio shows
  const changed = choice !== undefined && choice !== mine;
  const cast = () => {
    const candidateId = selected === 'no' ? null : (selected as string);
    return act('vote', () => post(`/api/elections/${e.proposalId}/vote`, { candidateId }), mine ? 'Vote changed' : 'Vote cast');
  };
  const { cast: n, eligible, quorumNeeded } = e.tally;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold">{e.round > 1 ? 'Runoff: choose your Chairperson' : 'Choose your Chairperson'}</p>
        {e.closesAt && <Badge tone="warn">{timeLeft(e.closesAt, now)}</Badge>}
      </div>
      <div role="radiogroup" aria-label="Candidates" className="space-y-2">
        {single ? (
          <>
            <CandidateRow c={{ ...e.candidates[0]!, nominated_by_name: e.candidates[0]!.nominated_by_name }} selected={selected === e.candidates[0]!.id} onSelect={() => setChoice(e.candidates[0]!.id)} />
            <button type="button" role="radio" aria-checked={selected === 'no'} onClick={() => setChoice('no')} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-left ring-1', selected === 'no' ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line hover:bg-sunken/60')}>
              <span className="min-w-0 flex-1 font-semibold">No, I don't want {e.candidates[0]!.full_name.split(' ')[0]} as Chair</span>
              <span className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2', selected === 'no' ? 'border-brand-700 bg-brand-700 text-white' : 'border-n-300')} aria-hidden>{selected === 'no' && <Check className="h-4 w-4" strokeWidth={3} />}</span>
            </button>
          </>
        ) : (
          e.candidates.map((c) => <CandidateRow key={c.id} c={c} selected={selected === c.id} onSelect={() => setChoice(c.id)} />)
        )}
      </div>
      <div>
        <div className="h-2.5 overflow-hidden rounded-full bg-sunken" role="img" aria-label={`${n} of ${eligible} members have voted`}>
          <span className="block h-full rounded-full bg-pos-500" style={{ width: `${Math.min(100, (n / Math.max(1, eligible)) * 100)}%` }} />
        </div>
        <p className="mt-1.5 text-caption text-ink-2"><strong>{n} of {eligible} voted</strong> · needs {quorumNeeded} to count. The ballot is secret: you only see how many have voted.</p>
      </div>
      {mine && !changed && <p className="rounded-md bg-pos-50 px-4 py-3 text-small font-semibold text-pos-700">You voted. You can change your vote until it closes.</p>}
      {mine && !changed && <p className="text-center text-caption text-ink-3">Pick another candidate to change your vote.</p>}
      <Button block size="lg" loading={busy === 'vote'} disabled={!selected || (!!mine && !changed)} onClick={cast}>{mine ? 'Change my vote' : 'Cast my vote'}</Button>
      <span className="sr-only">{data.group.name}</span>
    </div>
  );
}

// ---------------------------------------------------------------- 3 Treasurer & Secretary

function OfficialsPanel({ data }: { data: FormationData }) {
  const { data: me } = useMe();
  const { act, busy } = useAct();
  const [pickFor, setPickFor] = useState<'treasurer' | 'secretary' | null>(null);
  const iAmChair = data.mySeat === 'chairperson' && data.seats.find((s) => s.seat === 'chairperson')?.status === 'accepted';
  const chair = data.seats.find((s) => s.seat === 'chairperson');
  const taken = (seat: string) => new Set(data.seats.filter((s) => s.user_id && s.seat !== seat).map((s) => s.user_id));
  return (
    <div className="space-y-3">
      <p className="flex items-start gap-2 text-small text-ink-2"><Crown className="mt-0.5 h-4 w-4 shrink-0 text-gold-600" aria-hidden /><span><strong className="text-ink">{chair?.full_name}</strong> is the Chairperson. {iAmChair ? 'Choose a Treasurer and a Secretary from the members.' : 'The Chair chooses a Treasurer and a Secretary.'}</span></p>
      <ul className="space-y-2">
        {(['treasurer', 'secretary'] as const).map((seat) => {
          const s = data.seats.find((x) => x.seat === seat);
          const label = SEAT_LABEL[seat];
          const mine = s?.user_id === me?.user.id && s?.status === 'nominated';
          return (
            <li key={seat} className="rounded-md bg-sunken p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">{label}</span>
                {s?.status === 'accepted' && <Badge tone="good">Accepted</Badge>}
                {s?.status === 'nominated' && !mine && <Badge tone="warn">Waiting for reply</Badge>}
                {s?.status === 'vacant' && <Badge>Not chosen yet</Badge>}
              </div>
              {s?.full_name && s.status !== 'vacant' && <p className="mt-1 text-small">{s.full_name}</p>}
              {mine && (
                <div className="mt-2">
                  <p className="mb-2 text-small text-ink-2">{chair?.full_name} (Chairperson) nominated you as {label}. The {label} approves every payout with the other two officials.</p>
                  <RespondButtons groupId={data.group.id} seat={seat} label={label} />
                </div>
              )}
              {iAmChair && s?.status === 'vacant' && <Button className="mt-2" size="sm" variant="secondary" onClick={() => setPickFor(seat)}><UserPlus className="h-4 w-4" aria-hidden /> Nominate</Button>}
              {iAmChair && s?.status === 'nominated' && !mine && (
                <Button className="mt-2" size="sm" variant="ghost" loading={busy === `w-${seat}`} onClick={() => act(`w-${seat}`, () => post(`/api/groups/${data.group.id}/officials/withdraw`, { seat }), 'Nomination withdrawn')}>Withdraw nomination</Button>
              )}
            </li>
          );
        })}
      </ul>
      {!iAmChair && !data.seats.some((x) => x.user_id === me?.user.id && x.status === 'nominated') && <p className="text-caption text-ink-3">You'll be told if the Chair nominates you.</p>}
      <MemberPicker
        open={pickFor !== null}
        onClose={() => setPickFor(null)}
        title={`Nominate a ${pickFor ? SEAT_LABEL[pickFor] : ''}`}
        caption="They'll be asked to accept"
        members={data.members.filter((m) => m.id !== chair?.user_id && pickFor && !taken(pickFor).has(m.id))}
        cta="Nominate"
        onPick={async (id) => {
          if (!pickFor) return;
          await act('nom', () => post(`/api/groups/${data.group.id}/officials/nominate`, { seat: pickFor, userId: id }), 'Nomination sent');
          setPickFor(null);
        }}
      />
    </div>
  );
}

/** Accept or decline a seat; a decline can say why (the Chair is told). */
function RespondButtons({ groupId, seat, label }: { groupId: string; seat: string; label: string }) {
  const { act, busy } = useAct();
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => setDeclining(true)}>Decline</Button>
        <Button loading={busy === 'accept'} onClick={() => act('accept', () => post(`/api/groups/${groupId}/officials/respond`, { seat, accept: true }), `You are now ${label}`)}>Accept</Button>
      </div>
      <Sheet open={declining} onClose={() => setDeclining(false)} title={seat === 'chairperson' ? 'Decline the seat?' : `Decline ${label}`} caption={seat === 'chairperson' ? 'The next candidate will be offered it' : 'The Chair will be told'}>
        <form
          className="space-y-4"
          onSubmit={async (ev) => {
            ev.preventDefault();
            await act('decline', () => post(`/api/groups/${groupId}/officials/respond`, { seat, accept: false, ...(reason.trim() ? { reason: reason.trim() } : {}) }), 'Nomination declined');
            setDeclining(false);
          }}
        >
          <Field label="Reason (optional)">{(id, aria) => <Input {...aria} id={id} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />}</Field>
          <Button type="submit" block size="lg" variant="danger" loading={busy === 'decline'}>Decline {label}</Button>
        </form>
      </Sheet>
    </>
  );
}

/** Choose one member from a list (56 px rows), then confirm. */
function MemberPicker({ open, onClose, title, caption, members, cta, onPick }: { open: boolean; onClose: () => void; title: string; caption: string; members: { id: string; full_name: string }[]; cta: string; onPick: (id: string) => Promise<void> | void }) {
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const who = members.find((m) => m.id === sel);
  return (
    <Sheet open={open} onClose={() => { setSel(null); onClose(); }} title={title} caption={caption}>
      {members.length ? (
        <div className="space-y-3">
          <div role="radiogroup" aria-label="Members" className="space-y-2">
            {members.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={sel === m.id} onClick={() => setSel(m.id)} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-left ring-1', sel === m.id ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line hover:bg-sunken/60')}>
                <Avatar name={m.full_name} />
                <span className="min-w-0 flex-1 truncate font-semibold">{m.full_name}</span>
                <span className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2', sel === m.id ? 'border-brand-700 bg-brand-700 text-white' : 'border-n-300')} aria-hidden>{sel === m.id && <Check className="h-4 w-4" strokeWidth={3} />}</span>
              </button>
            ))}
          </div>
          <Button block size="lg" disabled={!sel} loading={busy} onClick={async () => { if (!sel) return; setBusy(true); try { await onPick(sel); setSel(null); } finally { setBusy(false); } }}>
            {who ? `${cta} ${who.full_name.split(' ')[0]}` : cta}
          </Button>
        </div>
      ) : (
        <p className="py-4 text-center text-small text-ink-2">There's no one left to choose. Invite more members first.</p>
      )}
    </Sheet>
  );
}

