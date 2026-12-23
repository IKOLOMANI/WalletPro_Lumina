import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, Search, UsersRound, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, get, post } from '@/lib/api';
import { formatAmountInput, kes, time } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { colourHex, useSelectedWalletId, useWallets } from '@/lib/wallet';
import { Alert, Avatar, Button, EmptyState, Field, Input, Sheet, Tabs, cx } from '@/components/ui';
import { PasscodeField } from '@/components/WalletSheets';

// send-money.md: pay a registered member or a group from one of my wallets (SCRUM-98 / SCRUM-99).
// Step 1 To whom · 2 How much · 3 Check · passcode · 4 Result. API: docs/api/transfers.md.

const money = (c: number) => kes(c, { decimals: c % 100 !== 0 });
const amountOf = (s: string) => Number(s.replace(/,/g, ''));

type Person = { id: string; name: string; shortName?: string; initials?: string; maskedPhone: string; canReceive: boolean };
type People = { people: Person[]; notRegistered?: boolean; message?: string };
type Limits = { minTransfer: number; maxTransfer: number; maxPerDay: number; sentToday: number; leftToday: number };
type GroupRow = { id: string; name: string; status: string; my_seat: string | null };
type Pot = { id: string; name: string };
type Receipt = { id: string; ref: string; amount: number; note: string | null; to: { type: 'person' | 'group'; name?: string }; fromWallet: { id: string; name: string; balanceAfter: number } };

type Step = 'to' | 'amount' | 'review' | 'passcode' | 'result';
type Purpose = 'contribution' | 'pot' | 'other';

const looksLikePhone = (q: string) => /^(\+?254|0)[\s\d]{8,}$/.test(q.trim());

export function SendSheet({ open, onClose, initialTab = 'person' }: { open: boolean; onClose: () => void; initialTab?: 'person' | 'group' }) {
  const qc = useQueryClient();
  const wallets = useWallets();
  const selected = useSelectedWalletId();
  const [tab, setTab] = useState<'person' | 'group'>('person');
  const [step, setStep] = useState<Step>('to');
  const [q, setQ] = useState('');
  const [person, setPerson] = useState<Person | null>(null);
  const [group, setGroup] = useState<GroupRow | null>(null);
  const [numQ, setNumQ] = useState(''); // a typed group account number (SCRUM-105)
  const [viaNumber, setViaNumber] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<Purpose>('contribution');
  const [potId, setPotId] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [walletId, setWalletId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [passErr, setPassErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const key = useRef(`tap-${crypto.randomUUID()}`);
  const { error, run, setError } = useAction();

  useEffect(() => {
    if (!open) return;
    setTab(initialTab); setStep('to'); setQ(''); setNumQ(''); setViaNumber(null); setPerson(null); setGroup(null); setPurpose('contribution'); setPotId('');
    setAmount(''); setNote(''); setWalletId(null); setPasscode(''); setReceipt(null); setFailed(null); setPassErr(null); setError(null);
    key.current = `tap-${crypto.randomUUID()}`;
  }, [open, initialTab, setError]);

  const term = q.trim();
  const search = useQuery<People>({
    queryKey: ['people-search', term],
    queryFn: () => get(`/api/people/search?q=${encodeURIComponent(term)}`),
    enabled: open && tab === 'person' && step === 'to' && (term.length >= 2 || looksLikePhone(term)),
  });
  const numTyped = numQ.replace(/[\s-]/g, '');
  const lookup = useQuery<{ group: { id: string; name: string; status: string; accountNumber: string } }, ApiError>({
    queryKey: ['group-lookup', numTyped],
    queryFn: () => get(`/api/groups/lookup?accountNumber=${encodeURIComponent(numQ.trim())}`),
    enabled: open && tab === 'group' && step === 'to' && !group && numTyped.length >= 7,
    retry: false,
  });
  const recent = useQuery<{ people: Person[] }>({ queryKey: ['people-recent'], queryFn: () => get('/api/people/recent'), enabled: open });
  const groups = useQuery<{ groups: GroupRow[] }>({ queryKey: ['groups'], queryFn: () => get('/api/groups'), enabled: open && tab === 'group' });
  const detail = useQuery<{ pots: Pot[]; group: { contribution_amount: number } }>({ queryKey: ['group', group?.id], queryFn: () => get(`/api/groups/${group!.id}`), enabled: !!group });
  const limits = useQuery<Limits>({ queryKey: ['transfer-limits'], queryFn: () => get('/api/transfers/limits'), enabled: open && step === 'amount' });

  const list = wallets.data?.wallets ?? [];
  const from = list.find((w) => w.id === (walletId ?? selected)) ?? list.find((w) => w.isMain) ?? list[0];
  const value = amountOf(amount);
  const cents = Math.round(value * 100);
  const toName = person?.name ?? group?.name ?? '';
  const needNote = tab === 'group' && purpose === 'other';
  const over = !!from && value > 0 && cents > from.available;
  const tooSmall = value > 0 && !!limits.data && cents < limits.data.minTransfer;
  const tooBig = value > 0 && !!limits.data && cents > limits.data.maxTransfer;
  const overDay = value > 0 && !!limits.data && cents > limits.data.leftToday;
  const problem = over
    ? `You have ${money(from!.available)} in ${from!.isMain ? 'Main' : from!.name}. Choose another wallet or lower the amount.`
    : tooSmall ? `The smallest amount is ${money(limits.data!.minTransfer)}.`
    : tooBig ? `The most you can send at once is ${money(limits.data!.maxTransfer)}.`
    : overDay ? `Daily limit left: ${money(limits.data!.leftToday)}.`
    : null;
  const canReview = value > 0 && !problem && !!from && (!needNote || note.trim().length >= 3) && (purpose !== 'pot' || !!potId);

  const pickGroup = (g: GroupRow, viaNumber: string | null = null) => { setGroup(g); setViaNumber(viaNumber); setPurpose('contribution'); setPotId(''); };
  const goAmount = () => {
    if (group && purpose === 'contribution' && !amount && detail.data) setAmount(formatAmountInput(String(detail.data.group.contribution_amount / 100)));
    setStep('amount');
  };

  const send = async (code: string) => {
    if (code.length !== 4 || sending) return;
    setSending(true);
    setPassErr(null);
    try {
      const r = await post<{ transfer: Receipt }>('/api/transfers', {
        ...(person ? { toUserId: person.id } : { ...(viaNumber ? { toGroupAccountNumber: viaNumber } : { toGroupId: group!.id }), purpose, ...(purpose === 'pot' ? { potId } : {}) }),
        amount: value,
        fromWalletId: from!.id,
        note: note.trim() || undefined,
        passcode: code,
        idempotencyKey: key.current,
      });
      setReceipt(r.transfer);
      qc.invalidateQueries();
      setStep('result');
    } catch (e: any) {
      setPasscode('');
      if (e?.code === 'WRONG_PASSCODE' || e?.code === 'PASSCODE_LOCKED') setPassErr(e.message);
      else { setFailed(e?.message ?? 'Something went wrong.'); setStep('result'); }
    } finally {
      setSending(false);
    }
  };

  const title = step === 'result' ? (receipt ? 'Sent' : 'Not sent') : 'Send money';
  const back = step === 'amount' ? 'to' : step === 'review' ? 'amount' : step === 'passcode' ? 'review' : null;

  return (
    <Sheet open={open} onClose={onClose} title={title} caption={step === 'to' ? 'To a member or a group' : toName ? `To ${toName}` : undefined}>
      {step === 'to' && (
        <div className="space-y-4">
          <Tabs value={tab} onChange={(v) => { setTab(v); setQ(''); }} label="Send to" items={[{ value: 'person', label: 'Person' }, { value: 'group', label: 'Group' }]} />
          {tab === 'group' && !group && (
            <div className="space-y-2">
              <Field label="Group account number" hint="Paste or type it, or choose a group below.">
                {(id, aria) => <Input {...aria} id={id} value={numQ} onChange={(e) => setNumQ(e.target.value.toUpperCase())} placeholder="GRP-123456-7" autoComplete="off" autoCapitalize="characters" />}
              </Field>
              {numTyped.length >= 7 && (lookup.isPending ? (
                <p className="text-small text-ink-2" role="status">Checking the number…</p>
              ) : lookup.isError ? (
                <Alert>{lookup.error.code === 'GROUP_NOT_FOUND' ? "We couldn't find a group of yours with that number. Check it with the group's treasurer." : lookup.error.message}</Alert>
              ) : (
                <button type="button" onClick={() => pickGroup({ id: lookup.data.group.id, name: lookup.data.group.name, status: lookup.data.group.status, my_seat: null }, lookup.data.group.accountNumber)} className="flex min-h-14 w-full items-center gap-3 rounded-md bg-brand-50 px-3 text-left ring-1 ring-brand-600">
                  <Avatar name={lookup.data.group.name} />
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{lookup.data.group.name}</span><span className="block font-mono text-caption text-ink-2">{lookup.data.group.accountNumber}</span></span>
                </button>
              ))}
            </div>
          )}
          {tab === 'person' ? (
            <>
              <Field label="Name or phone number">
                {(id, aria) => (
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden />
                    <Input {...aria} id={id} value={q} onChange={(e) => setQ(e.target.value)} className="!pl-12" inputMode="search" autoComplete="off" />
                  </div>
                )}
              </Field>
              {term.length >= 2 || looksLikePhone(term) ? (
                search.isPending ? (
                  <p className="py-3 text-small text-ink-2" role="status">Searching…</p>
                ) : search.isError ? (
                  <Alert>We couldn't search right now. Try again in a moment.</Alert>
                ) : search.data.notRegistered ? (
                  <p className="rounded-md bg-sunken px-4 py-3 text-small text-ink-2"><strong className="text-ink">{term}</strong> isn't on WalletPro Lumina yet. Ask them to join, then you can send them money.</p>
                ) : search.data.people.length ? (
                  <ul className="space-y-2" aria-label="Members">{search.data.people.map((p) => <PersonRow key={p.id} p={p} onPick={() => { setPerson(p); setStep('amount'); }} />)}</ul>
                ) : (
                  <p className="py-3 text-small text-ink-2">No members match “{term}”. Try a phone number.</p>
                )
              ) : (
                !!recent.data?.people.length && (
                  <section>
                    <h3 className="mb-2 text-small font-semibold text-ink-2">Recent</h3>
                    <ul className="space-y-2">{recent.data.people.map((p) => <PersonRow key={p.id} p={p} onPick={() => { setPerson(p); setStep('amount'); }} />)}</ul>
                  </section>
                )
              )}
            </>
          ) : group ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-md bg-sunken p-3">
                <Avatar name={group.name} />
                <p className="min-w-0 flex-1 truncate font-semibold">{group.name}</p>
                <button type="button" onClick={() => setGroup(null)} className="grid h-11 w-11 place-items-center text-ink-3" aria-label="Choose another group"><X className="h-5 w-5" aria-hidden /></button>
              </div>
              <div role="radiogroup" aria-label="What is it for?" className="space-y-2">
                <p className="text-small font-semibold text-ink-2">What is it for?</p>
                {([['contribution', 'Contribution'], ...(detail.data?.pots.length ? [['pot', 'A pot']] : []), ['other', 'Other payment into the group wallet']] as [Purpose, string][]).map(([v, label]) => (
                  <button key={v} type="button" role="radio" aria-checked={purpose === v} onClick={() => setPurpose(v)} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-left font-semibold ring-1', purpose === v ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line')}>
                    <span className="min-w-0 flex-1">{label}</span>
                    <span className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2', purpose === v ? 'border-brand-700 bg-brand-700 text-white' : 'border-n-300')} aria-hidden>{purpose === v && <Check className="h-4 w-4" strokeWidth={3} />}</span>
                  </button>
                ))}
              </div>
              {purpose === 'pot' && (
                <div role="radiogroup" aria-label="Which pot?" className="space-y-2">
                  <p className="text-small font-semibold text-ink-2">Which pot?</p>
                  {detail.data?.pots.map((pt) => (
                    <button key={pt.id} type="button" role="radio" aria-checked={potId === pt.id} onClick={() => setPotId(pt.id)} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-left font-semibold ring-1', potId === pt.id ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line')}>
                      <span className="min-w-0 flex-1 truncate">{pt.name}</span>
                      <span className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2', potId === pt.id ? 'border-brand-700 bg-brand-700 text-white' : 'border-n-300')} aria-hidden>{potId === pt.id && <Check className="h-4 w-4" strokeWidth={3} />}</span>
                    </button>
                  ))}
                </div>
              )}
              <Button block size="lg" disabled={purpose === 'pot' && !potId} onClick={goAmount}>Continue</Button>
            </div>
          ) : groups.isPending ? (
            <p className="py-3 text-small text-ink-2" role="status">Loading your groups…</p>
          ) : (groups.data?.groups.filter((g) => g.status === 'active').length ?? 0) === 0 ? (
            <EmptyState icon={<UsersRound />} title="No groups to pay yet">Groups you belong to appear here once they're active.</EmptyState>
          ) : (
            <ul className="space-y-2" aria-label="Your groups">
              {groups.data!.groups.filter((g) => g.status === 'active').map((g) => (
                <li key={g.id}>
                  <button type="button" onClick={() => pickGroup(g)} className="flex min-h-14 w-full items-center gap-3 rounded-md bg-surface px-3 text-left ring-1 ring-line">
                    <Avatar name={g.name} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{g.name}</span><span className="block text-caption capitalize text-ink-2">{g.my_seat ?? 'Member'}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {step === 'amount' && (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (canReview) setStep('review'); }} className="space-y-4">
          <div className="flex items-center gap-3 rounded-md bg-sunken p-3">
            <Avatar name={toName} />
            <div className="min-w-0 flex-1"><p className="truncate font-semibold">{toName}</p><p className="text-caption text-ink-2">{person ? person.maskedPhone : purpose === 'contribution' ? 'Contribution' : purpose === 'pot' ? 'Pot' : 'Other payment'}</p></div>
          </div>
          <Field label="Amount" error={problem}>
            {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" autoFocus required />}
          </Field>
          {limits.data && <p className="-mt-2 text-caption text-ink-3">Daily limit left: {money(limits.data.leftToday)}</p>}
          <div className="flex flex-wrap gap-2">
            {[500, 1000, 5000].map((c) => (
              <button key={c} type="button" onClick={() => setAmount(formatAmountInput(String(c)))} aria-pressed={value === c} className={cx('h-11 rounded-full px-4 text-small font-semibold shadow-e1', value === c ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2')}>{kes(c * 100)}</button>
            ))}
          </div>
          {from && (
            <div>
              <p className="mb-2 text-small font-semibold text-ink-2">From</p>
              {(() => {
                const inner = (
                  <>
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: colourHex(from.colour) }} aria-hidden />
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{from.isMain ? 'Main wallet' : from.name}</span><span className="block text-caption text-ink-2">{money(from.available)} available</span></span>
                    {list.length > 1 && <ChevronDown className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />}
                  </>
                );
                const box = 'flex min-h-14 w-full items-center gap-3 rounded-md bg-surface px-3 text-left ring-1 ring-line';
                // One wallet: nothing to choose, so it isn't a button. Several: a button named by its visible text.
                return list.length > 1 ? <button type="button" onClick={() => setPicking(true)} className={box}>{inner}</button> : <div className={box}>{inner}</div>;
              })()}
            </div>
          )}
          <Field label={needNote ? 'What is it for?' : 'Note (optional)'} hint={needNote ? 'Members will see this.' : 'Shown to the person you pay.'}>
            {(id, aria) => <Input {...aria} id={id} value={note} onChange={(e) => setNote(e.target.value.slice(0, 60))} maxLength={60} placeholder={needNote ? 'Welfare support' : 'School shoes'} required={needNote} />}
          </Field>
          {error && <Alert>{error}</Alert>}
          <Button type="submit" block size="lg" disabled={!canReview}>Continue</Button>
          <Button type="button" variant="ghost" block onClick={() => setStep(back!)}>Back</Button>
        </form>
      )}

      {step === 'review' && from && (
        <div className="space-y-4">
          <p className="text-heading">You're sending {money(cents)}</p>
          <dl className="divide-y divide-line rounded-md bg-sunken text-small">
            <Row k="To"><span className="flex items-center gap-2"><Avatar name={toName} size={28} /><span className="min-w-0"><span className="block font-semibold">{toName}</span><span className="block text-caption text-ink-2">{person ? person.maskedPhone : purpose === 'contribution' ? 'Contribution' : purpose === 'pot' ? `Pot · ${detail.data?.pots.find((p) => p.id === potId)?.name ?? ''}` : 'Other payment'}</span></span></span></Row>
            <Row k="From"><span><span className="block font-semibold">{from.isMain ? 'Main wallet' : from.name}</span><span className="block text-caption text-ink-2">{money(from.available)} → {money(from.available - cents)} after</span></span></Row>
            <Row k="Fee"><span className="font-semibold">Free</span></Row>
            {note.trim() && <Row k="Note"><span>{note.trim()}</span></Row>}
          </dl>
          {person && recent.isSuccess && !recent.data.people.some((p) => p.id === person.id) && <p className="rounded-md bg-gold-50 px-4 py-3 text-small text-gold-800">First time sending to this person. Check the name is right.</p>}
          <p className="text-caption text-ink-3">Check the name before you send. If you made a mistake, contact support.</p>
          <Button block size="lg" onClick={() => { setPasscode(''); setPassErr(null); setStep('passcode'); }}>Send {money(cents)}</Button>
          <Button variant="ghost" block onClick={() => setStep('amount')}>Back</Button>
        </div>
      )}

      {step === 'passcode' && (
        <form onSubmit={(e) => { e.preventDefault(); send(passcode); }} className="space-y-4">
          <p className="text-heading">Enter your passcode to send {money(cents)} to {toName}</p>
          <PasscodeField value={passcode} onChange={(v) => { setPasscode(v); setPassErr(null); if (v.length === 4) send(v); }} error={passErr} />
          <Button type="submit" block size="lg" loading={sending} disabled={passcode.length !== 4}>Send {money(cents)}</Button>
          <Button type="button" variant="ghost" block onClick={() => setStep('review')} disabled={sending}>Back</Button>
        </form>
      )}

      {step === 'result' && (
        <div className="space-y-4 text-center" role="status">
          {receipt ? (
            <>
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-pos-50 text-pos-700"><Check className="h-7 w-7" aria-hidden /></div>
              <p className="text-heading">{money(cents)} sent to {toName}</p>
              <p className="text-small text-ink-2">Reference <strong className="text-ink">{receipt.ref}</strong><br />{time(new Date())} · From {from?.isMain ? 'Main wallet' : from?.name} · balance {money(receipt.fromWallet.balanceAfter)}</p>
              <Button block size="lg" onClick={onClose}>Done</Button>
              <Button block variant="ghost" onClick={() => { setStep('to'); setPerson(null); setGroup(null); setQ(''); setAmount(''); setNote(''); setReceipt(null); key.current = `tap-${crypto.randomUUID()}`; }}>Send again</Button>
            </>
          ) : (
            <>
              <p className="text-heading">That didn't go through</p>
              <p className="text-small text-ink-2">{failed} No money was taken from your wallet.</p>
              <Button block size="lg" onClick={() => { setFailed(null); setPasscode(''); setStep('passcode'); }}>Try again</Button>
              <Button block variant="ghost" onClick={onClose}>Close</Button>
            </>
          )}
        </div>
      )}

      <Sheet open={picking} onClose={() => setPicking(false)} title="Send from">
        <ul className="space-y-2">
          {list.map((w) => (
            <li key={w.id}>
              <button type="button" onClick={() => { setWalletId(w.id); setPicking(false); }} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-left ring-1', w.id === from?.id ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line')}>
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: colourHex(w.colour) }} aria-hidden />
                <span className="min-w-0 flex-1 truncate font-semibold">{w.isMain ? 'Main wallet' : w.name}</span>
                <span className="text-small text-ink-2">{money(w.available)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </Sheet>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <dt className="text-ink-2">{k}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

function PersonRow({ p, onPick }: { p: Person; onPick: () => void }) {
  return (
    <li>
      <button type="button" disabled={!p.canReceive} onClick={onPick} className="flex min-h-14 w-full items-center gap-3 rounded-md bg-surface px-3 text-left ring-1 ring-line disabled:opacity-60">
        <Avatar name={p.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{p.name}</span>
          <span className="block text-caption text-ink-2">{p.canReceive ? p.maskedPhone : "Hasn't finished verifying their identity, so they can't receive money yet."}</span>
        </span>
      </button>
    </li>
  );
}
