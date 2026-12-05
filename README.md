# GitHub Account Switcher: Multiple Git Accounts in VS Code

**Switch between multiple GitHub accounts in one click.** Keep your work and personal GitHub accounts apart: the right `git user.name`, `user.email` and push login for every folder and repo, no more `gh auth logout`, no wrong-author commits.

> Perfect if you search for: *switch GitHub account*, *multiple GitHub accounts*, *change git user in VS Code*, *work and personal git identity*, *git config per folder*.

## Why

Committing to a company repo with your personal email (or the other way round) is easy to do and annoying to fix. GitHub Account Switcher shows who you'll commit as in the status bar and lets you change it in two clicks.

Use more than one GitHub account without logging in and out. Pick an account once and choose where it applies: **everywhere**, **a folder**, or **a single repo**. Commits use the right name and email, and pushes use the right GitHub login.

## Use it

- The **status bar** (bottom left) shows who you will commit as in the current folder. Hover for where that setting comes from.
- **Click it** → the top shows your **global** account and the account for **this folder**. Pick an account and it applies to the folder you have open (the whole repo, if it's in one). Want it everywhere instead? Click the 🌐 button next to an account.
- **GitHub Switcher: Show Where Each Account Is Used** (Command Palette) lists global, every folder rule and every repo with its account. Reset any row back to global, or change its account.

## Add an account

Run **GitHub Switcher: Add Account…** (or choose *Add account…* in the picker):

1. **Sign in to a new GitHub account**: runs the GitHub login in the background, with no terminal. The one-time code is copied for you and GitHub opens in your browser; paste it and approve (sign in as the *new* account). Name and a no-reply email are filled in for you; edit if you like.
2. **Use an account already signed in to gh**: pick from accounts the GitHub CLI already knows.
3. **Enter name and email only**: commit identity without a GitHub login.

Your existing global identity and folder rules are imported automatically.

## How it works

| Where | Mechanism |
|---|---|
| Everywhere | `git config --global user.name/email` (+ `gh auth switch`) |
| A folder | an `includeIf "gitdir:<folder>/"` rule in `~/.gitconfig` |
| One repo | `git config --local` in that repo |

For accounts with a GitHub login, a per-scope credential helper asks `gh` for that account's token, so each folder or repo pushes over HTTPS as the right user.

Settings live in `~/.github-switcher/`. Nothing is sent anywhere.

## Requirements

- `git`
- [GitHub CLI](https://cli.github.com) (`brew install gh`) for sign-in and push-account switching
- HTTPS remotes (SSH pushes are decided by your SSH keys, not this extension)


## FAQ

**How do I switch GitHub accounts in VS Code?** Click the account in the status bar (bottom left) and choose another one.

**How do I use a different git email for one folder or repo?** Open that folder, click the status bar item, pick the account. It applies to that repo (or folder) only.

**How do I use work and personal GitHub accounts on one computer?** Add both accounts, set your personal one as global, and switch your work folders to the work account once.

**Does it change my SSH keys?** No. It handles commit identity and HTTPS pushes. SSH pushes are decided by your SSH keys.

**Is it free?** Yes. Everything stays on your machine in `~/.github-switcher/`.
