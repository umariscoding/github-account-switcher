// GitHub Switcher: VS Code extension. Plain JS, no build step.
const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const HOME = os.homedir();
const DIR = path.join(HOME, '.github-switcher');
const PROFILES = path.join(DIR, 'profiles.json');
const REPOS = path.join(DIR, 'repos.json');
const CONFIGS = path.join(DIR, 'configs');
const CRED_KEY = 'credential.https://github.com.helper';

// ---------- helpers ----------
const run = (cmd, args, cwd, env) => new Promise((res) =>
  execFile(cmd, args, { cwd, timeout: 15000, env: env ? { ...process.env, ...env } : process.env }, (e, o, er) => res({ ok: !e, out: String(o).trim(), err: String(er).trim() })));
const git = (args, cwd) => run('git', args, cwd);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const expand = (p) => (p || '').replace(/^~(?=$|\/)/, HOME);
const short = (p) => p.replace(HOME, '~');
const same = (p, n, e) => p.name === n && p.email === e;

const profiles = () => readJson(PROFILES, []);
const saveProfiles = (l) => writeJson(PROFILES, l);
const repos = () => readJson(REPOS, []);
const addRepo = (p) => { const l = repos(); if (!l.includes(p)) writeJson(REPOS, [...l, p]); };

async function ghAccounts() {
  const r = await run('gh', ['auth', 'status']);
  const out = [];
  for (const line of (r.out + '\n' + r.err).split('\n')) {
    const m = line.match(/Logged in to (\S+) account (\S+)/);
    if (m) out.push(m[2]);
  }
  return out;
}

let ghPath = null;
async function credHelper(p) {
  if (!p.ghUser) return null;
  if (!ghPath) ghPath = (await run('which', ['gh'])).out || 'gh';
  const u = p.ghUser.replace(/[^\w.-]/g, '');
  return `!f() { test "$1" = get && echo username=${u} && echo password=$(${ghPath} auth token --hostname github.com --user ${u}); }; f`;
}

async function setIdentity(scope, p, cwd) {
  const base = scope === 'global' ? ['config', '--global'] : ['config', '--local'];
  const a = await git([...base, 'user.name', p.name], cwd);
  const b = await git([...base, 'user.email', p.email], cwd);
  if (!a.ok || !b.ok) throw new Error(a.err || b.err);
  await git([...base, '--unset-all', CRED_KEY], cwd);
  const h = await credHelper(p);
  if (h) { await git([...base, '--add', CRED_KEY, ''], cwd); await git([...base, '--add', CRED_KEY, h], cwd); }
  if (scope === 'global' && p.ghUser) await run('gh', ['auth', 'switch', '--user', p.ghUser]);
}

async function toplevel(dir) { const r = await git(['rev-parse', '--show-toplevel'], dir); return r.ok ? r.out : null; }

async function folderRules() {
  const r = await git(['config', '--global', '--get-regexp', '^includeif\\..*\\.path$']);
  if (!r.ok) return [];
  const out = [];
  for (const line of r.out.split('\n')) {
    const m = line.match(/^includeif\.gitdir(?:\/i)?:(.*)\.path (.*)$/i);
    if (!m) continue;
    let name = '', email = '';
    try {
      const t = fs.readFileSync(expand(m[2]), 'utf8');
      name = ((t.match(/^\s*name\s*=\s*(.*)$/m) || [])[1] || '').trim();
      email = ((t.match(/^\s*email\s*=\s*(.*)$/m) || [])[1] || '').trim();
    } catch {}
    out.push({ folder: m[1], name, email });
  }
  return out;
}

async function applyToFolder(p, dir) {
  dir = fs.realpathSync(dir);
  const top = await toplevel(dir);
  if (top && fs.realpathSync(top) === dir) { await setIdentity('local', p, top); addRepo(top); return 'repo'; }
  fs.mkdirSync(CONFIGS, { recursive: true });
  const file = path.join(CONFIGS, `${p.id}.gitconfig`);
  const h = await credHelper(p);
  fs.writeFileSync(file, `[user]\n\tname = ${p.name}\n\temail = ${p.email}\n` +
    (h ? `[credential "https://github.com"]\n\thelper =\n\thelper = "${h.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"\n` : ''));
  const r = await git(['config', '--global', `includeIf.gitdir:${dir}/.path`, file]);
  if (!r.ok) throw new Error(r.err);
  return 'folder';
}

async function importExisting() {
  const g = { name: (await git(['config', '--global', 'user.name'])).out, email: (await git(['config', '--global', 'user.email'])).out };
  const list = profiles(); let changed = false;
  for (const x of [g, ...(await folderRules())]) {
    if (x.email && !list.some((p) => same(p, x.name, x.email))) {
      list.push({ id: 'p' + Date.now().toString(36) + list.length, name: x.name, email: x.email, ghUser: '' });
      changed = true;
    }
  }
  if (changed) saveProfiles(list);
  return { list, global: g };
}

// ---------- UI ----------
const icon = (id) => new vscode.ThemeIcon(id);
const workspaceDir = () => {
  const f = vscode.window.activeTextEditor?.document.uri.fsPath;
  const ws = f && vscode.workspace.getWorkspaceFolder(vscode.Uri.file(f));
  return ws?.uri.fsPath || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
};

async function pickAccount(title, ctx) {
  for (;;) {
    const { list } = await importExisting();
    const items = [];
    if (ctx) {
      items.push({ label: `Global: ${ctx.globalName} <${ctx.globalEmail}>`, kind: vscode.QuickPickItemKind.Separator });
      items.push({ label: `This folder (${ctx.folderLabel}): ${ctx.folderName} <${ctx.folderEmail}>`, kind: vscode.QuickPickItemKind.Separator });
      items.push({ label: 'Switch this folder to…', kind: vscode.QuickPickItemKind.Separator });
    }
    for (const p of list) {
      const isFolder = ctx && same(p, ctx.folderName, ctx.folderEmail);
      const isGlobal = ctx && same(p, ctx.globalName, ctx.globalEmail);
      const tags = [isFolder ? 'this folder' : '', isGlobal ? 'global' : ''].filter(Boolean).join(' · ');
      items.push({
        label: `${isFolder ? '$(check) ' : ''}${p.name}`, description: p.email + (tags ? `   (${tags})` : ''),
        detail: p.ghUser ? `GitHub login: ${p.ghUser}` : undefined, profile: p,
        buttons: [
          ...(ctx ? [{ iconPath: icon('globe'), tooltip: 'Use everywhere (global)' }] : []),
          { iconPath: icon('edit'), tooltip: 'Edit' }, { iconPath: icon('trash'), tooltip: 'Delete' }],
      });
    }
    items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
    items.push({ label: '$(add) Add account…', add: true });
    const qp = vscode.window.createQuickPick();
    qp.title = title; qp.placeholder = 'Choose an account'; qp.items = items;
    const result = await new Promise((resolve) => {
      qp.onDidAccept(() => { resolve({ pick: qp.selectedItems[0] }); qp.hide(); });
      qp.onDidHide(() => resolve({}));
      qp.onDidTriggerItemButton((e) => {
        const t = e.button.tooltip;
        resolve({ edit: t === 'Edit' ? e.item.profile : null, del: t === 'Delete' ? e.item.profile : null, glob: t.startsWith('Use everywhere') ? e.item.profile : null });
        qp.hide();
      });
      qp.show();
    });
    qp.dispose();
    if (result.glob) return { profile: result.glob, global: true };
    if (result.edit) { await accountForm(result.edit); continue; }
    if (result.del) {
      const ok = await vscode.window.showWarningMessage(`Delete ${result.del.email} from the list? (git settings already applied are kept)`, { modal: true }, 'Delete');
      if (ok) saveProfiles(profiles().filter((p) => p.id !== result.del.id));
      continue;
    }
    if (!result.pick) return null;
    if (result.pick.add) { const p = await addAccount(); if (p) return { profile: p }; continue; }
    return { profile: result.pick.profile };
  }
}

async function ghActive() {
  const r = await run('gh', ['auth', 'status', '--hostname', 'github.com']);
  let cur = null;
  for (const line of (r.out + '\n' + r.err).split('\n')) {
    const m = line.match(/Logged in to \S+ account (\S+)/); if (m) cur = m[1];
    if (cur && /Active account:\s*true/.test(line)) return cur;
  }
  return null;
}

// Runs `gh auth login` in the background (no terminal). Shows the one-time code in a VS Code notification.
async function signInNewAccount() {
  if (!(await run('gh', ['--version'])).ok) {
    const c = await vscode.window.showErrorMessage('The GitHub CLI (gh) is required to sign in. Install it with: brew install gh', 'Copy command');
    if (c) vscode.env.clipboard.writeText('brew install gh');
    return null;
  }
  const before = await ghAccounts(); const prev = await ghActive();
  const ok = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'GitHub sign-in', cancellable: true },
    (progress, token) => new Promise((resolve) => {
      const child = spawn('gh', ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web', '--skip-ssh-key'],
        { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BROWSER: 'true', GH_PROMPT_DISABLED: '1' } });
      let buf = '', shown = false, done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      const onData = (d) => {
        buf += d;
        const m = buf.match(/one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/i);
        if (m && !shown) {
          shown = true;
          vscode.env.clipboard.writeText(m[1]);
          vscode.env.openExternal(vscode.Uri.parse('https://github.com/login/device'));
          progress.report({ message: `Code ${m[1]} copied. Paste it in the browser page that just opened and approve (sign in as the NEW account).` });
          vscode.window.showInformationMessage(`Your GitHub code is ${m[1]} (copied to clipboard).`, 'Copy again', 'Reopen page').then((c) => {
            if (c === 'Copy again') vscode.env.clipboard.writeText(m[1]);
            if (c === 'Reopen page') vscode.env.openExternal(vscode.Uri.parse('https://github.com/login/device'));
          });
        } else if (!shown) progress.report({ message: 'Starting…' });
      };
      child.stdout.on('data', onData); child.stderr.on('data', onData);
      child.on('error', (e) => { vscode.window.showErrorMessage('Could not run gh: ' + e.message); finish(false); });
      child.on('close', (code) => finish(code === 0));
      token.onCancellationRequested(() => { child.kill(); finish(false); });
      setTimeout(() => { child.kill(); finish(false); }, 5 * 60 * 1000);
    }));
  if (!ok) { vscode.window.showWarningMessage('GitHub sign-in was cancelled or failed.'); return null; }
  const added = (await ghAccounts()).filter((u) => !before.includes(u));
  const login = added[0] || (await ghActive());
  if (!login || (before.includes(login) && !added.length)) { vscode.window.showWarningMessage('No new GitHub account was added.'); return null; }
  // Look up the account's public name/id with its own token, then restore the previously active login.
  const tok = (await run('gh', ['auth', 'token', '--hostname', 'github.com', '--user', login])).out;
  const info = tok ? await run('gh', ['api', 'user', '--jq', '[.login,(.name//""),.id]|@tsv'], undefined, { GH_TOKEN: tok }) : { ok: false };
  if (prev && prev !== login) await run('gh', ['auth', 'switch', '--hostname', 'github.com', '--user', prev]);
  const [, name, id] = info.ok ? info.out.split('\t') : [login, '', ''];
  return { ghUser: login, name: name || login, email: id ? `${id}+${login}@users.noreply.github.com` : '' };
}

async function addAccount() {
  const pick = await vscode.window.showQuickPick([
    { label: '$(sign-in) Sign in to a new GitHub account', description: 'opens GitHub in your browser', mode: 'signin' },
    { label: '$(plug) Use an account already signed in to gh', mode: 'existing' },
    { label: '$(edit) Enter name and email only', description: 'no GitHub login (commit identity only)', mode: 'manual' },
  ], { title: 'Add account' });
  if (!pick) return null;
  if (pick.mode === 'signin') {
    const found = await signInNewAccount();
    if (!found) return null;
    return accountForm(null, found, true);
  }
  return accountForm(null, null, pick.mode === 'manual');
}

async function accountForm(existing, prefill, skipGh) {
  const g = existing || prefill || { name: (await git(['config', '--global', 'user.name'])).out, email: '', ghUser: '' };
  const name = await vscode.window.showInputBox({ title: 'Commit name', value: g.name, ignoreFocusOut: true, validateInput: (v) => v.trim() ? null : 'Required' });
  if (name === undefined) return null;
  const email = await vscode.window.showInputBox({ title: 'Commit email', value: g.email, ignoreFocusOut: true, validateInput: (v) => /\S+@\S+/.test(v) ? null : 'Enter an email' });
  if (email === undefined) return null;
  const gh = await ghAccounts();
  let ghUser = existing ? existing.ghUser : (prefill?.ghUser || '');
  if (!prefill && !skipGh && gh.length) {
    const pick = await vscode.window.showQuickPick(
      [{ label: '(none)', value: '' }, ...gh.map((u) => ({ label: u, description: 'GitHub login used for pushing', value: u }))],
      { title: 'GitHub login for pushes (optional)', ignoreFocusOut: true });
    if (!pick) return null;
    ghUser = pick.value;
  }
  const list = profiles();
  const p = { id: existing?.id || 'p' + Date.now().toString(36), name: name.trim(), email: email.trim(), ghUser };
  const i = list.findIndex((x) => x.id === p.id);
  i >= 0 ? (list[i] = p) : list.push(p);
  saveProfiles(list);
  return p;
}

// Who commits in `dir`? Inside a repo ask git. For a plain (non-repo) folder, apply the folder rules the way git would.
async function identityFor(dir) {
  const g = { name: (await git(['config', '--global', 'user.name'])).out, email: (await git(['config', '--global', 'user.email'])).out, source: 'global' };
  if (!dir) return g;
  if (await toplevel(dir)) {
    const name = (await git(['config', 'user.name'], dir)).out, email = (await git(['config', 'user.email'], dir)).out;
    const origin = (await git(['config', '--show-origin', 'user.email'], dir)).out.split('\t')[0] || '';
    return { name, email, source: origin.includes('.github-switcher') ? 'folder rule' : origin.includes('.git/config') ? 'this repo' : 'global' };
  }
  let real = dir; try { real = fs.realpathSync(dir); } catch {}
  let best = null;
  for (const r of await folderRules()) {
    const f = r.folder.endsWith('/') ? r.folder : r.folder + '/';
    if ((real + '/').startsWith(f) && (!best || f.length > best.f.length)) best = { f, r };
  }
  return best ? { name: best.r.name, email: best.r.email, source: 'folder rule' } : g;
}

let status;
async function refreshStatus() {
  const dir = workspaceDir() || HOME;
  const { name, email, source } = await identityFor(dir);
  const p = profiles().find((x) => same(x, name, email));
  status.text = `$(account) ${p ? p.name : name || 'no identity'}${email ? ` <${email}>` : ''}`;
  status.tooltip = `Git identity here: ${name} <${email}>\nSource: ${source}\nClick to switch account`;
  status.show();
}

async function cmdSwitch() {
  try {
    const dir = workspaceDir();
    const top = dir && (await toplevel(dir));
    const target = top || dir;            // the repo this folder belongs to, else the opened folder
    const g = { name: (await git(['config', '--global', 'user.name'])).out, email: (await git(['config', '--global', 'user.email'])).out };
    const f = target ? await identityFor(target) : g;
    const ctx = { globalName: g.name, globalEmail: g.email, folderName: f.name, folderEmail: f.email, folderLabel: target ? path.basename(target) : 'none open' };
    const r = await pickAccount('GitHub Switcher', ctx);
    if (!r) return;
    const p = r.profile;
    if (r.global || !target) {
      await setIdentity('global', p);
      vscode.window.showInformationMessage(`Everywhere (global): now using ${p.name} <${p.email}>`);
    } else {
      await applyToFolder(p, target);
      vscode.window.showInformationMessage(`${path.basename(target)}: now using ${p.name} <${p.email}>`);
    }
  } catch (e) { vscode.window.showErrorMessage('GitHub Switcher: ' + e.message); }
  refreshStatus();
}

async function cmdWhere() {
  const qp = vscode.window.createQuickPick();
  qp.title = 'Where each account is used'; qp.placeholder = 'Pick a row to change its account';
  const build = async () => {
    const { global: g } = await importExisting();
    const rows = [{ label: '$(globe) Global', description: 'all other folders', detail: `${g.name} <${g.email}>`, kind: 'global' }];
    for (const r of await folderRules())
      rows.push({ label: `$(folder) ${short(r.folder)}`, detail: `${r.name} <${r.email}>`, kind: 'rule', ref: r,
        buttons: [{ iconPath: icon('discard'), tooltip: 'Reset to global' }] });
    for (const f of repos()) {
      if (!fs.existsSync(f)) continue;
      const e = (await git(['config', '--local', 'user.email'], f)).out;
      if (!e) continue;
      rows.push({ label: `$(repo) ${short(f)}`, detail: `${(await git(['config', '--local', 'user.name'], f)).out} <${e}>`, kind: 'repo', ref: f,
        buttons: [{ iconPath: icon('discard'), tooltip: 'Reset to global' }] });
    }
    qp.items = rows;
  };
  await build();
  qp.onDidTriggerItemButton(async (e) => {
    if (e.item.kind === 'rule') await git(['config', '--global', '--remove-section', `includeIf.gitdir:${e.item.ref.folder}`]);
    if (e.item.kind === 'repo') for (const k of [CRED_KEY, 'user.name', 'user.email']) await git(['config', '--local', '--unset-all', k], e.item.ref);
    await build(); refreshStatus();
  });
  qp.onDidAccept(async () => {
    const it = qp.selectedItems[0]; qp.hide();
    if (!it) return;
    const r = await pickAccount('Change account');
    if (!r) return;
    const p = r.profile;
    try {
      if (it.kind === 'global') await setIdentity('global', p);
      else await applyToFolder(p, it.kind === 'rule' ? it.ref.folder : it.ref);
      vscode.window.showInformationMessage(`Updated: ${p.name} <${p.email}>`);
    } catch (e) { vscode.window.showErrorMessage('GitHub Switcher: ' + e.message); }
    refreshStatus();
  });
  qp.onDidHide(() => qp.dispose());
  qp.show();
}

function activate(ctx) {
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  status.command = 'githubSwitcher.switch';
  ctx.subscriptions.push(
    status,
    vscode.commands.registerCommand('githubSwitcher.switch', cmdSwitch),
    vscode.commands.registerCommand('githubSwitcher.where', cmdWhere),
    vscode.commands.registerCommand('githubSwitcher.add', async () => { await addAccount(); }),
    vscode.window.onDidChangeActiveTextEditor(refreshStatus),
    vscode.window.onDidChangeWindowState((s) => s.focused && refreshStatus()),
    vscode.workspace.onDidChangeWorkspaceFolders(refreshStatus),
  );
  importExisting().then(refreshStatus);
}
module.exports = { activate, deactivate() {} };
