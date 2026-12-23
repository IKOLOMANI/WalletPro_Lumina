// Inlines Lucide icons (<i data-i="name" class="...">) and compiles Tailwind for the mock-ups.
// Run from the repo root: node docs/design/mockups/build.js
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const dir = __dirname, root = path.resolve(dir, '../../..');
const iconDir = path.join(root, 'node_modules/lucide-react/dist/esm/icons');
const icon = (name, cls) => {
  const src = fs.readFileSync(path.join(iconDir, name + '.js'), 'utf8');
  const arr = src.slice(src.indexOf('['), src.lastIndexOf(']') + 1).replace(/key: "[^"]*"/g, '').replace(/,\s*}/g, '}').replace(/(\w+):/g, '"$1":');
  const nodes = JSON.parse(arr).map(([t, a]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="${cls}" aria-hidden="true">${nodes}</svg>`;
};
const items = [['Home', 'house'], ['Groups', 'users'], ['Approvals', 'circle-check-big', 1], ['Wallet', 'wallet']];
const badge = (n, cls) => (n ? `<span class="${cls}">${n}</span>` : '');
const sidebar = (on) => `<aside class="hidden lg:flex w-72 shrink-0 flex-col bg-brand-900 text-white px-5 py-6 sticky top-0 h-screen">
  <div class="flex items-center gap-2.5 px-2"><span class="grid h-9 w-9 place-items-center rounded-md bg-gold-400 text-brand-950"><i data-i="sun" class="h-5 w-5"></i></span><span class="text-lg font-extrabold tracking-tight">WalletPro <span class="font-medium">Lumina</span></span></div>
  <nav class="mt-10 flex flex-col gap-1 text-[15px] font-semibold" aria-label="Main">${items.map(([l, i, n]) => `<a class="flex items-center gap-3 rounded-md px-3 h-12 ${l === on ? 'bg-white/10 text-white' : 'text-brand-200'}"><i data-i="${i}"></i>${l}${badge(n, 'ml-auto rounded-full bg-gold-400 px-2 text-caption font-bold text-brand-950')}</a>`).join('')}</nav>
  <div class="mt-auto flex items-center gap-3 rounded-lg bg-white/5 p-3"><span class="grid h-10 w-10 place-items-center rounded-full bg-gold-300 text-brand-950 font-bold">${on === 'Approvals' || on === 'Groups' ? 'OO' : 'WK'}</span><div><p class="font-semibold">${on === 'Approvals' || on === 'Groups' ? 'Otieno Ochieng' : 'Wanjiku Kamau'}</p><p class="text-caption text-brand-200">${on === 'Approvals' || on === 'Groups' ? '0700 000 002' : '0700 000 001'}</p></div></div>
</aside>`;
const bottomNav = (on) => `<nav class="fixed inset-x-0 bottom-0 border-t border-line bg-surface/95 backdrop-blur lg:hidden" aria-label="Main"><div class="mx-auto grid max-w-md grid-cols-4 text-caption font-semibold">${items.map(([l, i, n]) => `<a class="flex h-16 flex-col items-center justify-center gap-1 ${l === on ? 'text-brand-700' : 'text-ink-3'}"><span class="relative grid h-8 w-14 place-items-center rounded-full ${l === on ? 'bg-brand-100' : ''}"><i data-i="${i}"></i>${badge(n, 'absolute right-2 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-gold-400 px-1 text-[12px] font-bold text-brand-950')}</span>${l}</a>`).join('')}</div></nav>`;

// Wallet card (debit-card style, ratio 1.586:1). mode: shown | hidden
const walletCard = (mode, cls = '') => `<div class="relative w-full overflow-hidden rounded-[20px] bg-gradient-to-br from-brand-700 via-brand-800 to-brand-950 text-white shadow-e3 ${cls}" style="aspect-ratio:1.586/1">
  <svg class="pointer-events-none absolute -bottom-24 -right-20 h-72 w-72 text-gold-400/20" viewBox="0 0 200 200" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="100" cy="100" r="30"/><circle cx="100" cy="100" r="50"/><circle cx="100" cy="100" r="70"/><circle cx="100" cy="100" r="90"/></svg>
  <div class="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full bg-white/10 blur-2xl"></div>
  <div class="relative flex h-full flex-col justify-between p-5">
    <div class="flex items-center justify-between">
      <span class="flex items-center gap-2"><span class="grid h-7 w-7 place-items-center rounded-[8px] bg-gold-400 text-brand-950"><i data-i="sun" class="h-4 w-4"></i></span><span class="text-[15px] font-extrabold tracking-tight">WalletPro <span class="font-medium">Lumina</span></span></span>
      <span class="rounded-full bg-white/10 px-3 py-1 text-caption font-semibold text-brand-100">My wallet</span>
    </div>
    <span class="block h-[30px] w-10 rounded-[7px] bg-gradient-to-br from-gold-300 to-gold-500 shadow-inner" aria-hidden="true"><svg viewBox="0 0 40 30" class="h-full w-full text-brand-950/30" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M0 10h13M0 20h13M27 10h13M27 20h13M13 0v30M27 0v30M13 15h14"/></svg></span>
    <div class="flex items-end justify-between gap-3">
      <div><p class="text-caption text-brand-200">Balance</p><p class="text-[30px] font-extrabold leading-tight tracking-tight">${mode === 'hidden' ? 'KES ••••••' : 'KES 12,500'}</p></div>
      <button class="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10" aria-label="${mode === 'hidden' ? 'Show balance' : 'Hide balance'}"><i data-i="${mode === 'hidden' ? 'eye' : 'eye-off'}" class="h-5 w-5"></i></button>
    </div>
    <div class="flex items-center justify-between text-[13px] font-semibold tracking-[0.12em] text-brand-100"><span>WANJIKU KAMAU</span><span>•••• 4821</span></div>
  </div>
</div>`;

// Phone frame bottom nav (absolute, for journey boards)
const frameNav = (on) => bottomNav(on).replace('fixed inset-x-0 bottom-0', 'absolute inset-x-0 bottom-0').replace(' lg:hidden', '');
const statusBar = `<div class="flex h-7 items-center justify-between px-5 text-[12px] font-semibold text-ink-2"><span>9:41</span><span class="flex items-center gap-1"><i data-i="signal" class="h-3.5 w-3.5"></i><i data-i="wifi" class="h-3.5 w-3.5"></i><i data-i="battery-medium" class="h-4 w-4"></i></span></div>`;
for (const f of fs.readdirSync(path.join(dir, 'src')).filter((f) => f.endsWith('.html'))) {
  const html = fs.readFileSync(path.join(dir, 'src', f), 'utf8').replace(/<!--SIDEBAR:(\w+)-->/, (_, a) => sidebar(a)).replace(/<!--NAV:(\w+)-->/, (_, a) => bottomNav(a)).replace(/<!--FNAV:(\w+)-->/g, (_, a) => frameNav(a)).replace(/<!--STATUS-->/g, statusBar).replace(/<!--CARD:(\w+)-->/g, (_, m) => walletCard(m)).replace(/<i data-i="([\w-]+)"(?: class="([^"]*)")?><\/i>/g, (_, n, c = 'h-5 w-5') => icon(n, c));
  fs.writeFileSync(path.join(dir, f), html);
}
execSync(`npx tailwindcss -c ${dir}/tailwind.config.cjs -i ${dir}/src/base.css -o ${dir}/mockups.css --minify`, { cwd: path.join(root, 'apps/web'), stdio: 'inherit' });
