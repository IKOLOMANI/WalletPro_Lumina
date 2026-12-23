import { useQueryClient } from '@tanstack/react-query';
import { ArrowDownUp, Check, ChevronDown, Plus } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { del, patch, post } from '@/lib/api';
import { dmyToIso, formatAmountInput, formatDmyInput, isoToDmy, kes } from '@/lib/format';
import { useAction, useToast } from '@/lib/hooks';
import { colourHex, selectWallet, useSelectedWalletId, useWallets, WALLET_COLOURS, type WalletColour, type WalletItem } from '@/lib/wallet';
import { Badge, Button, Field, Input, Select, Sheet, cx } from '@/components/ui';

// Several personal wallets (SCRUM-102): design screens/wallets.md; API docs/api/wallets.md.
// Main always exists and can't be closed or renamed. Moves between my own wallets are instant,
// free and need no passcode. A wallet closes only at KES 0.

const money = (c: number) => kes(c, { decimals: c % 100 !== 0 });
const amountOf = (s: string) => Number(s.replace(/,/g, ''));

function refreshWallets(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['wallets'] });
  qc.invalidateQueries({ queryKey: ['wallet'] });
  qc.invalidateQueries({ queryKey: ['wallet-tx'] });
}

export function Dot({ colour, size = 12 }: { colour: string | null | undefined; size?: number }) {
  return <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, backgroundColor: colourHex(colour) }} aria-hidden />;
}

/** Wallet nicknames the member picks for the card: Main shows as "My wallet". */
export const displayName = (w: Pick<WalletItem, 'name' | 'isMain'>) => (w.isMain ? 'My wallet' : w.name);

// ---------------------------------------------------------------- switcher

export function SwitcherSheet({ open, onClose, onNew }: { open: boolean; onClose: () => void; onNew: () => void }) {
  const wallets = useWallets();
  const current = useSelectedWalletId();
  const pick = (w: WalletItem) => {
    selectWallet(w.isMain ? null : w.id);
    onClose();
  };
  const total = wallets.data?.total;
  return (
    <Sheet open={open} onClose={onClose} title="My wallets" caption={total !== undefined ? <>All wallets <strong>{money(total)}</strong></> : undefined}>
      {wallets.isPending ? (
        <p className="py-6 text-center text-small text-ink-2" role="status">Loading your wallets…</p>
      ) : wallets.isError ? (
        <div className="py-4 text-center" role="alert">
          <p className="text-small text-neg-700">We couldn't load your wallets.</p>
          <Button variant="ghost" className="mt-2" onClick={() => wallets.refetch()}>Try again</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div role="radiogroup" aria-label="Wallets" className="space-y-2">
            {wallets.data.wallets.map((w) => {
              const on = w.isMain ? !current : current === w.id;
              return (
                <button key={w.id} type="button" role="radio" aria-checked={on} onClick={() => pick(w)} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-left ring-1', on ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line hover:bg-sunken/60')}>
                  <Dot colour={w.colour} size={14} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{w.isMain ? 'Main wallet' : w.name}{w.isMain && <span className="ml-2 align-middle"><Badge>Default</Badge></span>}</span>
                    <span className="block text-caption text-ink-3">{money(w.balance)}{w.held > 0 && ` · ${money(w.held)} on hold`}</span>
                  </span>
                  {on && <Check className="h-5 w-5 shrink-0 text-brand-700" aria-hidden />}
                </button>
              );
            })}
          </div>
          <div className="grid gap-2">
            <Button variant="secondary" block onClick={onNew}><Plus className="h-5 w-5" aria-hidden /> New wallet</Button>
            <Link to="/wallets" onClick={onClose} className="inline-flex min-h-12 items-center justify-center font-semibold text-brand-700">Manage wallets</Link>
          </div>
        </div>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- new wallet

export function NewWalletSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const wallets = useWallets();
  const [name, setName] = useState('');
  const [colour, setColour] = useState<WalletColour>('blue');
  const [target, setTarget] = useState('');
  const [by, setBy] = useState('');
  const { busy, error, run, setError } = useAction();
  useEffect(() => {
    if (open) {
      setName('');
      setColour('blue');
      setTarget('');
      setBy('');
      setError(null);
    }
  }, [open, setError]);
  const max = wallets.data?.limits.maxExtraWallets;
  const extra = (wallets.data?.wallets.length ?? 1) - 1;
  const full = max !== undefined && extra >= max;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = amountOf(target);
    const r = await run(() => post<{ wallet?: WalletItem }>('/api/wallets', { name: name.trim(), colour, ...(t > 0 ? { targetAmount: t, ...(dmyToIso(by) ? { targetDate: dmyToIso(by) } : {}) } : {}) }));
    if (r) {
      refreshWallets(qc);
      toast(`${name.trim()} created`, 'good');
      onClose();
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="New wallet" caption="Keep money aside for a goal">
      {full ? (
        <p className="py-4 text-center text-small text-ink-2" role="status">You can have up to {max! + 1} wallets. Close one you don't use to add another.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Name" error={error} hint="For example School fees or Rent">
            {(id, aria) => <Input {...aria} id={id} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={30} required autoFocus />}
          </Field>
          <ColourPicker value={colour} onChange={setColour} />
          <Field label="Target amount (optional)">
            {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={target} onChange={(e) => setTarget(formatAmountInput(e.target.value))} />}
          </Field>
          {target && (
            <Field label="Target date (optional)" hint="dd/mm/yyyy" error={by && !dmyToIso(by) && by.length >= 10 ? 'Enter a real date, like 15/01/2027.' : null}>{(id, aria) => <Input {...aria} id={id} inputMode="numeric" placeholder="dd/mm/yyyy" value={by} onChange={(e) => setBy(formatDmyInput(e.target.value))} />}</Field>
          )}
          <Button type="submit" block size="lg" loading={busy} disabled={name.trim().length < 2}>Create wallet</Button>
        </form>
      )}
    </Sheet>
  );
}

function ColourPicker({ value, onChange }: { value: WalletColour | null; onChange: (c: WalletColour) => void }) {
  return (
    <div>
      <p className="mb-1.5 text-small font-semibold" id="wallet-colour">Colour</p>
      <div role="radiogroup" aria-labelledby="wallet-colour" className="flex flex-wrap gap-2">
        {WALLET_COLOURS.map((c) => (
          <button key={c.value} type="button" role="radio" aria-checked={value === c.value} aria-label={c.label} onClick={() => onChange(c.value)} className={cx('grid h-11 w-11 place-items-center rounded-full ring-2', value === c.value ? 'ring-brand-700' : 'ring-transparent')}>
            <span className="grid h-8 w-8 place-items-center rounded-full text-white" style={{ backgroundColor: c.hex }}>{value === c.value && <Check className="h-4 w-4" strokeWidth={3} aria-hidden />}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- move between my wallets

/** A wallet choice shown as a row (colour dot, name, balance) that opens a list; the other end's wallet can't be chosen. */
function WalletPick({ id, aria, title, value, list, disabledId, figure, onChange }: { id: string; aria: Record<string, unknown>; title: string; value: string; list: WalletItem[]; disabledId: string; figure: (w: WalletItem) => number; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const w = list.find((x) => x.id === value);
  return (
    <>
      <button type="button" id={id} {...aria} onClick={() => setOpen(true)} className="flex min-h-14 w-full items-center gap-3 rounded-md bg-surface px-3 text-left ring-1 ring-line">
        {w && <Dot colour={w.colour} />}
        <span className="min-w-0 flex-1 truncate font-semibold">{w ? (w.isMain ? 'Main wallet' : w.name) : 'Choose a wallet'}</span>
        {w && <span className="text-small text-ink-2">{money(figure(w))}</span>}
        <ChevronDown className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={title}>
        <ul className="space-y-2">
          {list.map((x) => (
            <li key={x.id}>
              <button type="button" disabled={x.id === disabledId} onClick={() => { onChange(x.id); setOpen(false); }} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-left ring-1 disabled:opacity-50', x.id === value ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line')}>
                <Dot colour={x.colour} />
                <span className="min-w-0 flex-1 truncate font-semibold">{x.isMain ? 'Main wallet' : x.name}</span>
                <span className="text-small text-ink-2">{money(figure(x))}</span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}

export function MoveSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const wallets = useWallets();
  const current = useSelectedWalletId();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const { busy, error, run, setError } = useAction();
  const list = wallets.data?.wallets ?? [];
  const main = list.find((w) => w.isMain);
  useEffect(() => {
    if (!open || !list.length) return;
    const start = list.find((w) => w.id === current) ?? main ?? list[0]!;
    setFrom(start.id);
    setTo(list.find((w) => w.id !== start.id)?.id ?? '');
    setAmount('');
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, list.length]);
  const src = list.find((w) => w.id === from);
  const dst = list.find((w) => w.id === to);
  const value = amountOf(amount);
  const cents = Math.round(value * 100);
  const problem = !amount || !(value > 0) ? null : src && cents > src.available ? `You have ${money(src.available)} in ${src.name}.` : null;
  const ready = !!src && !!dst && src.id !== dst.id && value > 0 && !problem;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const r = await run(() => post('/api/wallets/transfer', { fromWalletId: src!.id, toWalletId: dst!.id, amount: value, clientRef: crypto.randomUUID() }));
    if (r) {
      refreshWallets(qc);
      toast(`Moved ${money(cents)} to ${dst!.name}.`, 'good');
      onClose();
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Move money" caption="Between your own wallets. Instant and free.">
      {list.length < 2 ? (
        <p className="py-4 text-center text-small text-ink-2" role="status">Create another wallet first, then you can move money between them.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="From">
            {(id, aria) => <WalletPick id={id} aria={aria} title="Move from" value={from} list={list} disabledId={to} figure={(w) => w.available} onChange={(v) => { setFrom(v); setError(null); }} />}
          </Field>
          <div className="flex justify-center">
            <button type="button" onClick={() => { setFrom(to); setTo(from); }} className="grid h-11 w-11 place-items-center rounded-full bg-sunken text-ink-2 hover:text-ink" aria-label="Swap from and to"><ArrowDownUp className="h-5 w-5" aria-hidden /></button>
          </div>
          <Field label="To">
            {(id, aria) => <WalletPick id={id} aria={aria} title="Move to" value={to} list={list} disabledId={from} figure={(w) => w.balance} onChange={(v) => { setTo(v); setError(null); }} />}
          </Field>
          <Field label="Amount" error={problem ?? error} hint={src ? `Available ${money(src.available)}` : undefined}>
            {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => { setAmount(formatAmountInput(e.target.value)); setError(null); }} className="!text-2xl font-extrabold" required />}
          </Field>
          <Button type="submit" block size="lg" loading={busy} disabled={!ready}>{ready ? `Move ${money(cents)}` : 'Move'}</Button>
        </form>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- edit and close

export function EditWalletSheet({ open, wallet, onClose }: { open: boolean; wallet: WalletItem | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [colour, setColour] = useState<WalletColour>('blue');
  const [target, setTarget] = useState('');
  const [by, setBy] = useState('');
  const [closing, setClosing] = useState(false);
  const { busy, error, run, setError } = useAction();
  useEffect(() => {
    if (open && wallet) {
      setName(wallet.name);
      setColour((wallet.colour ?? 'blue') as WalletColour);
      setTarget(wallet.target ? formatAmountInput(String(wallet.target.amount / 100)) : '');
      setBy(isoToDmy(wallet.target?.date));
      setClosing(false);
      setError(null);
    }
  }, [open, wallet, setError]);
  if (!wallet) return null;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const t = amountOf(target);
    const r = await run(() =>
      patch(`/api/wallets/${wallet.id}`, {
        ...(wallet.isMain ? {} : { name: name.trim() }),
        colour,
        targetAmount: t > 0 ? t : null,
        targetDate: t > 0 && dmyToIso(by) ? dmyToIso(by) : null,
      }),
    );
    if (r) {
      refreshWallets(qc);
      toast('Wallet updated', 'good');
      onClose();
    }
  };
  const close = async () => {
    const r = await run(() => del(`/api/wallets/${wallet.id}`));
    if (r) {
      if (!wallet.isMain) selectWallet(null);
      refreshWallets(qc);
      toast(`${wallet.name} closed`, 'good');
      onClose();
    }
  };
  const empty = wallet.balance === 0 && wallet.held === 0;
  return (
    <Sheet open={open} onClose={onClose} title={wallet.isMain ? 'Wallet colour' : 'Edit wallet'} caption={wallet.name}>
      <form onSubmit={save} className="space-y-4">
        {!wallet.isMain && (
          <Field label="Name" error={closing ? null : error}>{(id, aria) => <Input {...aria} id={id} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={30} required />}</Field>
        )}
        <ColourPicker value={colour} onChange={setColour} />
        <Field label="Target amount (optional)">{(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={target} onChange={(e) => setTarget(formatAmountInput(e.target.value))} />}</Field>
        {target && <Field label="Target date (optional)" hint="dd/mm/yyyy" error={by && !dmyToIso(by) && by.length >= 10 ? 'Enter a real date, like 15/01/2027.' : null}>{(id, aria) => <Input {...aria} id={id} inputMode="numeric" placeholder="dd/mm/yyyy" value={by} onChange={(e) => setBy(formatDmyInput(e.target.value))} />}</Field>}
        <Button type="submit" block size="lg" loading={busy && !closing} disabled={!wallet.isMain && name.trim().length < 2}>Save</Button>
      </form>
      {!wallet.isMain && (
        <div className="mt-6 border-t border-line pt-4">
          {closing ? (
            <div className="space-y-3">
              {empty ? <p className="text-small text-ink-2">Close {wallet.name}? Its history stays in your statements.</p> : <p className="text-small text-neg-700" role="alert">Move the {money(wallet.balance)} out first. A wallet can only be closed when it's empty.</p>}
              {error && closing && empty && <p className="text-small text-neg-700" role="alert">{error}</p>}
              <div className="grid grid-cols-2 gap-3">
                <Button variant="secondary" onClick={() => setClosing(false)}>Keep it</Button>
                <Button variant="danger" disabled={!empty} loading={busy && closing} onClick={close}>Close wallet</Button>
              </div>
            </div>
          ) : (
            <Button variant="danger-ghost" block onClick={() => setClosing(true)}>Close wallet</Button>
          )}
        </div>
      )}
    </Sheet>
  );
}
