# Summit 2027 ⛰️

A pastel mountain-inspired, responsive personal planner that turns everyday progress into a journey toward the summit. Built with HTML, CSS, vanilla JavaScript and the Web Crypto API as an AI-assisted personal project.

## Live Demo

[Launch Summit 2027 Life Planner](https://lisfaltfa.github.io/summit-2027-life-planner/)

## Features

- Daily tasks, priorities, habits, notes and weekly planning.
- Calendar, goals, milestones, annual journey and monthly reflections.
- Study timer, study log, thesis tracker, skill tracker and job applications.
- Wellness journal, vision board, progress, XP and rewards.
- Username and password, encrypted local data, manual lock and 15-minute inactivity lock.
- Encrypted backup export and restore.

## Getting started

Open the deployed website in a modern browser over HTTPS. Create a local username (at least 3 characters) and a strong password (at least 12 characters). Keep a secure copy of your credentials. There is no password recovery.

## Deploy to GitHub Pages

1. Create a repository and extract this ZIP.
2. Upload `index.html`, `style.css`, `app.js`, `extra.js`, `vault.js`, `mountains.png`, and `README.md` directly to the repository root.
3. Under Settings > Pages, choose Deploy from a branch, main, and / (root).
4. Open the HTTPS Pages URL once deployment succeeds.

## Data protection and limitations

Summit is a client-side, single-user local vault, not a server-based account system. It uses AES-GCM-256 encryption at rest with PBKDF2-SHA256 (600,000 iterations), random salt and IV. Credentials are chosen on the device, not included in the repository. Data is readable while unlocked and depends on the browser being trustworthy. No independent security audit has been performed.

Each browser and site origin has a separate vault. There is no automatic device sync or password reset. Clearing browser storage can erase the planner; keep encrypted backups privately. Import an encrypted backup via Settings & backup and enter its original password. The destination account keeps its own credentials. Old unencrypted JSON backups can also be imported; the finance CSV export is unencrypted. A running timer may register completion after the planner is reopened. Do not publish actual records, backups or passwords in a public repository.

The source contains generic sample goals rather than anyone's private planner records.

