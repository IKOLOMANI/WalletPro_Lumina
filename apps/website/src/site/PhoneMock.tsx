import { ArrowDownLeft, Check, HandCoins, Send, ShieldCheck, UserPlus } from "lucide-react";
import { MpesaChip } from "./ui";

/** The app's group screen, drawn in HTML (sample data). Decorative: hidden from screen readers. */
export function GroupPhone() {
  return (
    <div aria-hidden className="relative mx-auto w-[300px] rounded-[40px] bg-brand-950 p-2.5 shadow-e3 sm:w-[320px]">
      <div className="overflow-hidden rounded-[32px] bg-canvas text-ink">
        <div className="flex h-7 items-center justify-between px-6 text-[11px] font-semibold text-ink-2"><span>9:41</span><span>●●●</span></div>
        <div className="px-4 pb-5">
          <p className="text-[15px] font-bold text-ink">Umoja Women Chama</p>
          <p className="text-[11px] text-ink-3">Treasurer · 5 members</p>
          <div className="relative mt-3 overflow-hidden rounded-[18px] bg-brand-800 p-4 text-white">
            <div className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-brand-500/50 blur-2xl" />
            <div className="relative">
              <p className="text-[11px] text-brand-200">Group wallet</p>
              <p className="text-[28px] font-extrabold leading-tight tracking-tight">KES 185,000</p>
              <div className="mt-3 flex h-1.5 gap-1"><div className="w-[96%] rounded-full bg-white" /><div className="w-[4%] rounded-full bg-gold-400" /></div>
              <div className="mt-2 grid grid-cols-2 text-[10px]"><span className="text-brand-200">Available <b className="block text-[12px] text-white">KES 177,000</b></span><span className="text-brand-200">On hold <b className="block text-[12px] text-white">KES 8,000</b></span></div>
              <p className="mt-2 flex items-center gap-1 border-t border-white/10 pt-2 text-[10px] text-brand-200"><ShieldCheck className="h-3 w-3" />Every payout needs all 3 officials</p>
            </div>
          </div>
          <div className="mt-3 flex h-11 items-center justify-center gap-2 rounded-[10px] bg-mpesa text-[14px] font-bold text-white"><MpesaChip />Contribute</div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] font-semibold">
            {[[HandCoins, "Borrow"], [Send, "Payout"], [UserPlus, "Invite"]].map(([I, l]) => {
              const Icon = I as typeof Send;
              return <div key={l as string} className="flex h-9 items-center justify-center gap-1 rounded-[10px] bg-surface shadow-e1"><Icon className="h-3.5 w-3.5 text-brand-600" />{l as string}</div>;
            })}
          </div>
          <div className="mt-3 rounded-[14px] bg-surface p-3 shadow-e1">
            <div className="flex justify-between text-[11px] font-bold"><span>December contributions</span><span className="text-pos-700">4 of 5 paid</span></div>
            <div className="mt-2 h-1.5 rounded-full bg-sunken"><div className="h-full w-4/5 rounded-full bg-pos-500" /></div>
          </div>
          <div className="mt-3 space-y-2">
            {[["Otieno Ochieng", "14:33"], ["Grace Njeri", "14:31"]].map(([n, t]) => (
              <div key={n} className="flex items-center gap-2 rounded-[12px] bg-surface p-2.5 shadow-e1">
                <span className="grid h-7 w-7 place-items-center rounded-full bg-pos-50 text-pos-700"><ArrowDownLeft className="h-3.5 w-3.5" /></span>
                <div className="flex-1"><p className="text-[11px] font-semibold">{n}</p><p className="text-[10px] text-ink-3">Contribution · {t}</p></div>
                <p className="text-[11px] font-bold text-pos-700">+KES 5,000</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The approval trail from the Approvals screen (sample data). */
export function ApprovalCard() {
  const seats = [
    { name: "Wanjiku Kamau", role: "Chairperson", state: "done" },
    { name: "Otieno Ochieng", role: "Treasurer", state: "done" },
    { name: "Amina Hassan", role: "Secretary", state: "waiting" },
  ];
  return (
    <div aria-hidden className="mx-auto w-full max-w-sm rounded-xl bg-surface p-5 shadow-e3">
      <div className="flex items-center justify-between"><p className="text-small text-ink-3">M-Pesa payout · welfare</p><span className="rounded-full bg-gold-50 px-2.5 py-0.5 text-caption font-semibold text-gold-800">2 of 3 approved</span></div>
      <p className="mt-1 text-money-lg">KES 8,000</p>
      <ol className="mt-4 space-y-3">
        {seats.map((s) => (
          <li key={s.name} className="flex items-center gap-3">
            {s.state === "done" ? (
              <span className="grid h-9 w-9 place-items-center rounded-full bg-pos-500 text-white"><Check className="h-4 w-4" /></span>
            ) : (
              <span className="grid h-9 w-9 place-items-center rounded-full border-2 border-gold-400 bg-gold-50 text-caption font-bold text-gold-800">AH</span>
            )}
            <div><p className="font-semibold">{s.name}</p><p className="text-caption text-ink-3">{s.role} · {s.state === "done" ? "approved" : "waiting"}</p></div>
          </li>
        ))}
      </ol>
      <div className="mt-5 flex h-12 items-center justify-center gap-2 rounded-md bg-brand-700 font-bold text-white"><Check className="h-5 w-5" />Approve KES 8,000</div>
    </div>
  );
}
