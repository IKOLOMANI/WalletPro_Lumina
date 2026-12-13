import { useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Camera, Clock, IdCard, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { post } from '@/lib/api';
import { useAction, useMe } from '@/lib/hooks';
import { Alert, Button, ButtonLink, Card, Spinner, cx } from '@/components/ui';

/** Downscale a photo before upload so it stays small on mobile data. */
async function toDataUrl(file: File, max = 900): Promise<string> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8);
}

function Capture({ label, icon: Icon, value, onChange, selfie }: { label: string; icon: typeof IdCard; value: string | null; onChange: (v: string) => void; selfie?: boolean }) {
  return (
    <label className={cx('flex min-h-[176px] cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border-2 border-dashed p-4 text-center transition', value ? 'border-pos-500 bg-pos-50' : 'border-n-300 bg-surface hover:border-brand-600')}>
      {value ? <img src={value} alt="" className="h-28 w-full rounded-md object-cover" /> : <span className="grid h-14 w-14 place-items-center rounded-full bg-brand-50 text-brand-600"><Icon className="h-7 w-7" aria-hidden /></span>}
      <span className="text-small font-bold">{label}</span>
      <span className="text-caption text-ink-3">{value ? 'Tap to retake' : `Tap to ${selfie ? 'take a selfie' : 'take a photo'}`}</span>
      <input
        type="file"
        accept="image/*"
        capture={selfie ? 'user' : 'environment'}
        className="sr-only"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) onChange(await toDataUrl(f));
        }}
      />
    </label>
  );
}

export default function Verify() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [idDoc, setIdDoc] = useState<string | null>(null);
  const [selfie, setSelfie] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const status = me?.user.kyc_status;
  // Poll quickly while the partner is checking, so the result appears within seconds.
  useEffect(() => {
    if (status !== 'pending') return;
    const t = setInterval(() => qc.invalidateQueries({ queryKey: ['me'] }), 2000);
    return () => clearInterval(t);
  }, [status, qc]);
  const attemptsLeft = 3 - (me?.user.kyc_attempts ?? 0);

  const submit = async () => {
    const r = await run(() => post('/api/kyc/submit', { idDocument: idDoc, selfie }));
    if (r) {
      setIdDoc(null);
      setSelfie(null);
      qc.invalidateQueries({ queryKey: ['me'] });
    }
  };

  return (
    <div>
      <h1 className="text-title">Verify your identity</h1>
      <p className="mt-1 text-body text-ink-2">We check your ID to keep every group safe. It takes a few seconds.</p>

      {status === 'verified' && (
        <Card className="mt-6 flex flex-col items-center gap-2 p-8 text-center" aria-live="polite">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-pos-500 text-white"><BadgeCheck className="h-8 w-8" aria-hidden /></span>
          <p className="mt-2 text-heading">You're verified</p>
          <p className="text-small text-ink-2">You can now create or join groups, contribute and save.</p>
          <ButtonLink to="/groups" className="mt-3">Go to groups</ButtonLink>
        </Card>
      )}
      {status === 'pending' && (
        <Card className="mt-6 flex flex-col items-center gap-3 p-8 text-center" aria-live="polite">
          <Spinner className="h-8 w-8 text-brand-600" />
          <p className="text-heading">Checking your documents…</p>
          <p className="text-small text-ink-2">This usually takes a few seconds. You can leave this page — we'll notify you.</p>
        </Card>
      )}
      {status === 'in_review' && (
        <Card className="mt-6 flex flex-col items-center gap-2 p-8 text-center">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-gold-50 text-gold-800"><Clock className="h-8 w-8" aria-hidden /></span>
          <p className="mt-2 text-heading">With our review team</p>
          <p className="text-small text-ink-2">Automatic checks didn't pass after 3 attempts, so a person will review your documents. We'll notify you within 1 business day.</p>
        </Card>
      )}
      {status === 'rejected' && (
        <Card className="mt-6 flex flex-col items-center gap-2 p-8 text-center">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-neg-50 text-neg-700"><ShieldAlert className="h-8 w-8" aria-hidden /></span>
          <p className="mt-2 text-heading">Verification declined</p>
          <p className="text-small text-ink-2">Please contact support on +254 718 209 018 for help.</p>
        </Card>
      )}
      {(status === 'not_started' || status === 'failed') && (
        <div className="mx-auto mt-6 max-w-xl space-y-4">
          {status === 'failed' && <Alert tone="warn">The last check didn't pass. Make sure your ID is in focus and your face is well lit. {attemptsLeft} attempt{attemptsLeft === 1 ? '' : 's'} left before a person reviews it.</Alert>}
          <div className="grid grid-cols-2 gap-3">
            <Capture label="Front of ID" icon={IdCard} value={idDoc} onChange={setIdDoc} />
            <Capture label="Selfie" icon={Camera} value={selfie} onChange={setSelfie} selfie />
          </div>
          <p className="text-caption text-ink-2">Photos go only to our verification partner to match your face with your ID. Demo tip: an ID number ending in 000 fails the check, to show retries and review.</p>
          {error && <Alert>{error}</Alert>}
          <Button block size="lg" disabled={!idDoc || !selfie} loading={busy} onClick={submit}>Submit for verification</Button>
        </div>
      )}
    </div>
  );
}
