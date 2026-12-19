<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
    <img src="assets/hero-light.svg" alt="TexOwl, the free offline Overleaf alternative: LaTeX typed in the editor compiles on your own computer and the PDF appears beside it" width="900">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/MatilyLabs/TexOwl/releases/latest/download/TexOwl-Windows-Setup.exe"><img src="assets/buttons/get-windows.svg" alt="Download TexOwl for Windows x64 (EXE installer)" width="200" height="53"></a>
  <a href="https://github.com/MatilyLabs/TexOwl/releases/latest/download/TexOwl-Mac-AppleSilicon.dmg"><img src="assets/buttons/get-mac-apple-silicon.svg" alt="Download TexOwl for Mac with Apple Silicon (DMG)" width="200" height="53"></a>
  <a href="https://github.com/MatilyLabs/TexOwl/releases/latest/download/TexOwl-Mac-Intel.dmg"><img src="assets/buttons/get-mac-intel.svg" alt="Download TexOwl for Mac with Intel (DMG)" width="200" height="53"></a>
  <a href="https://github.com/MatilyLabs/TexOwl/releases/latest/download/TexOwl-Linux.AppImage"><img src="assets/buttons/get-linux.svg" alt="Download TexOwl for Linux x64 (AppImage)" width="200" height="53"></a>
</p>

<p align="center"><sub>Free forever · No account · Works offline · <a href="#download">All downloads</a> · <a href="https://github.com/MatilyLabs/TexOwl/releases/latest">Release notes</a> · <a href="#frequently-asked-questions">FAQ</a></sub></p>

<p align="center">
  <a href="https://github.com/MatilyLabs/TexOwl/releases/latest"><img src="https://img.shields.io/github/v/release/MatilyLabs/TexOwl?style=for-the-badge&color=5B6CF0&label=Release" alt="Latest release"></a>
  <a href="https://github.com/MatilyLabs/TexOwl/releases"><img src="https://img.shields.io/github/downloads/MatilyLabs/TexOwl/total?style=for-the-badge&color=1C9C82&label=Downloads" alt="Total downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-C99A45?style=for-the-badge" alt="GNU AGPL v3 license"></a>
  <a href="https://github.com/MatilyLabs/TexOwl/stargazers"><img src="https://img.shields.io/github/stars/MatilyLabs/TexOwl?style=for-the-badge&color=3A3A48&label=Stars" alt="GitHub stars"></a>
</p>

# TexOwl: free, offline LaTeX editor and Overleaf alternative

**TexOwl is a free, open-source LaTeX editor for Windows, macOS and Linux that works like Overleaf but runs on your own computer.** You write LaTeX on the left and see the PDF on the right. TexOwl compiles with the TeX distribution on your machine (MiKTeX, TeX Live or MacTeX). There's no account, no subscription and no compile timeout, and it works without internet.

If Overleaf keeps saying **"compile timed out"**, if you're writing a **thesis** that has outgrown the free plan, or if you just want your papers on your own disk, TexOwl is for you.

## See TexOwl in under two minutes

https://github.com/user-attachments/assets/003f3b69-54f6-4835-8c7e-2c1939c1e409

## Why people switch from Overleaf

| | **TexOwl** | Overleaf (free plan) | TeXstudio | VS Code + LaTeX Workshop |
|---|---|---|---|---|
| Price | **Free, open source (AGPL-3.0)** | Free, paid plans for more | Free, open source | Free |
| Compile time limit | **None, your computer** | 10 seconds ([source](https://www.overleaf.com/blog/changes-to-free-compile-timeout)) | None | None |
| Works offline | **Yes** | No | Yes | Yes |
| Overleaf-style split view (code + live PDF) | **Yes** | Yes | Yes | Yes, after setup |
| Click the PDF to jump to the source (SyncTeX) | **Yes** | Yes | Yes | Yes |
| Import an Overleaf project (.zip) | **Yes, one click** | n/a | Manual | Manual |
| Import from GitHub and push back (public or private) | **Yes, free** | Premium ([source](https://docs.overleaf.com/getting-started/free-and-premium-plans/plan-limits)) | No | Via Git |
| Project history | **Full history, kept locally** | Last 24 hours ([source](https://docs.overleaf.com/writing-and-editing/history-and-versioning.md)) | No | Via Git |
| Sync with Dropbox, Google Drive, OneDrive, iCloud | **Yes, free** | Dropbox is premium | No | Manual |
| Finds and installs missing LaTeX packages | **Yes** | n/a (server) | Via MiKTeX | Via MiKTeX |
| Real-time co-editing | Not yet | Yes | No | Via extensions |
| Your files stay on your computer | **Yes** | No (cloud) | Yes | Yes |

Overleaf is excellent for live collaboration. TexOwl is for the times you want the same comfortable editor **without limits, without the cloud and without paying**.

## Screenshots

<p align="center">
  <img src="assets/screens/editor-dark.png" alt="TexOwl LaTeX editor in dark mode: LaTeX source with syntax highlighting next to the compiled PDF with an equation, a pgfplots chart and a table" width="900">
</p>
<p align="center"><sub>Dark mode: source on the left, the compiled PDF on the right.</sub></p>

<p align="center">
  <img src="assets/screens/editor-light.png" alt="TexOwl LaTeX editor in light mode with the same paper and its PDF preview" width="900">
</p>
<p align="center"><sub>Light mode. Switch any time with one click.</sub></p>

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screens/dashboard-dark.png">
        <img src="assets/screens/dashboard-light.png" alt="TexOwl dashboard listing recent LaTeX projects: a paper, a PhD thesis, lecture slides, a grant proposal and a cover letter">
      </picture>
      <p align="center"><sub>All your projects in one place</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screens/new-project-dark.png">
        <img src="assets/screens/new-project-light.png" alt="Create a project in TexOwl from a template, by uploading an Overleaf .zip, or by importing a GitHub repository">
      </picture>
      <p align="center"><sub>Start blank, upload an Overleaf .zip, or import from GitHub</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screens/setup-dark.png">
        <img src="assets/screens/setup-light.png" alt="TexOwl TeX setup page confirming latexmk, pdfLaTeX, XeLaTeX, LuaLaTeX, biber and BibTeX are ready, with automatic missing-package install">
      </picture>
      <p align="center"><sub>TexOwl checks your TeX installation and fetches missing packages for you</sub></p>
    </td>
  </tr>
</table>

## Features

**Write**
- Split view with the LaTeX source and a live PDF preview, like Overleaf
- Syntax highlighting, and suggestions as you type for about 1,270 commands, 180 environments, 234 packages and document classes, plus your own labels, citations and commands; commands come with their arguments ready to fill in
- Double-click a word in the PDF to land on that word in the source, and jump from the source to the PDF (SyncTeX)
- Right-click menu in the PDF: copy, go to code, zoom, download
- Status bar with save and compile state, cursor position and word count
- Document outline for long papers and theses
- Light and dark themes
- Opens `.tex`, `.bib`, `.sty` and `.cls` files from your file manager, with its own file icons

**Compile**
- pdfLaTeX, XeLaTeX and LuaLaTeX through latexmk, with BibTeX or biber for bibliographies
- No time limit: big theses, TikZ and pgfplots figures compile as long as they need
- Four ways to compile: the full document, only the chapter you are editing, a text-only draft without figures, or one chapter as a text-only draft ([see below](#compile-the-whole-thesis-one-chapter-or-just-the-text))
- Clear error and warning list with the file and line number of each problem, and a compile log you can drag taller or shorter
- Stop a compile at any time: the last finished PDF stays and the next compile works
- EPS, PDF, PNG and JPG figures

**Keep your work safe**
- Full project history with named checkpoints, so you can go back to any earlier version
- Sync projects through your own Dropbox, Google Drive, OneDrive or iCloud folder
- Push a project to a GitHub repository of yours, private by default, only when you press Push; files over 100 MB stay local
- Share a project with your supervisor or co-authors through a private GitHub repository: they can read, comment on and download every version you push
- Everything stays on your computer unless you choose to sync or push it: no tracking, no account

**Bring your projects**
- Import an Overleaf project: download it as a .zip from Overleaf and drop it into TexOwl, large figures included
- Import from GitHub: a whole repository, one branch, or one folder, including private repositories
- Templates for articles, reports, theses, Beamer slides and letters

**Set up in minutes**
- TexOwl checks your TeX installation (MiKTeX, TeX Live or MacTeX) and tells you exactly what is missing
- Missing LaTeX packages are found from the error and installed for you, or you can choose to be asked first

## Compile the whole thesis, one chapter, or just the text

Long documents get slow to compile, and the slow part is usually the figures. TexOwl's Compile menu lets you choose how much to build:

| Compile mode | What you get | Use it when |
|---|---|---|
| **Full document** | The complete, final PDF with every chapter and every figure | Before you send, submit or print |
| **Current part** | Only the chapter or section you are editing | You are writing one chapter of a long thesis or book |
| **Draft compile** | The whole document with each figure replaced by an empty box of the same size, so the text and page layout stay the same | You are checking text, equations, tables and references, not images |
| **Current part · Draft graphics** | Only your current chapter, without figures | The fastest preview with the least memory, for very large projects |

- **Compile one chapter.** TexOwl finds the parts of your document from `\include{...}` and from `\input{...}` files in the main document. Open a chapter file and choose *Current part* in the Compile menu.
- **Skip the figures.** Draft compile leaves your images (PDF, PNG, JPG or EPS) out of the PDF and skips EPS conversion, so heavy plots and photos no longer slow down each preview.
- **Your final PDF stays safe.** Each mode builds into its own folder, so a quick chapter or draft preview never replaces your full PDF.
- **Recompile from scratch** clears the build files when LaTeX gets stuck on an old error.

## Download

| Your computer | Download | Notes |
|---|---|---|
| **Windows** 10 / 11 | [TexOwl-Windows-Setup.exe](https://github.com/MatilyLabs/TexOwl/releases/latest/download/TexOwl-Windows-Setup.exe) | Signed installer |
| **Mac** with Apple Silicon (M1, M2, M3, M4) | [TexOwl-Mac-AppleSilicon.dmg](https://github.com/MatilyLabs/TexOwl/releases/latest/download/TexOwl-Mac-AppleSilicon.dmg) | Macs from late 2020 onward. Not sure? Apple menu → About This Mac → "Chip" |
| **Mac** with Intel | [TexOwl-Mac-Intel.dmg](https://github.com/MatilyLabs/TexOwl/releases/latest/download/TexOwl-Mac-Intel.dmg) | Older Macs with an Intel processor |
| **Linux** x64 | [TexOwl-Linux.AppImage](https://github.com/MatilyLabs/TexOwl/releases/latest/download/TexOwl-Linux.AppImage) | Any distribution: make it executable, then run |

The Windows installer is code-signed. The Mac apps are signed with an Apple Developer ID and notarized by Apple.

**You also need a TeX distribution**, the program that turns LaTeX into PDF. If you have used LaTeX on your computer before, you already have one. If not, TexOwl's setup page detects that and walks you through installing [MiKTeX](https://miktex.org) (Windows), [MacTeX](https://www.tug.org/mactex/) (Mac) or [TeX Live](https://www.tug.org/texlive/) (Linux).

## How to move from Overleaf to TexOwl

1. In Overleaf, open your project and choose **Menu → Download → Source**. You get a .zip file.
2. In TexOwl, click **Create Project → Upload Project** and drop the .zip in.
3. TexOwl finds the main file and the right compiler (pdfLaTeX, XeLaTeX or LuaLaTeX) for you. Click **Compile**.

Your project is in Git on GitHub? Choose **Import from GitHub** and paste the repository link instead.

## Frequently asked questions

### Is TexOwl really free?
Yes. TexOwl is free and open source under the GNU AGPL v3. There's no paid plan, no trial and no account, and you may use it for any purpose, including commercial work.

### Is TexOwl an offline version of Overleaf?
TexOwl isn't made by Overleaf, but it gives you the same kind of editor offline: LaTeX source on one side, the PDF on the other, and click-to-jump between them. It runs on your computer and doesn't need internet to write or compile.

### Why does Overleaf say "compile timed out"?
Overleaf's free plan stops any compile that takes longer than 10 seconds; paid plans allow 4 minutes ([Overleaf](https://docs.overleaf.com/getting-started/free-and-premium-plans/plan-limits)). Long theses, many TikZ or pgfplots figures and large bibliographies often take longer. TexOwl compiles on your own computer, so there is no timeout.

### Can I compile a large thesis faster than on Overleaf?
Usually, yes. Your computer doesn't share its processor with other users, and there is no timeout. TexOwl can also compile just the chapter you are editing, compile the text without figures (draft mode), or both together, and then build the full PDF when you are ready.

### Can I compile only one chapter in LaTeX?
Yes. If your thesis or book uses `\include{chapter1}` or `\input{chapter1}` in the main file, open the chapter and choose *Compile → Current part*. TexOwl builds only that chapter, so you see changes much sooner.

### How do I compile LaTeX without images to make it faster?
Choose *Compile → Draft compile*. Every figure becomes an empty box of the same size, so the pages look the same but the images are left out. Use *Full document* for the final PDF.

### How do I open my Overleaf project in TexOwl?
Download the project from Overleaf as a .zip (Menu → Download → Source), then upload the .zip in TexOwl. TexOwl keeps the folders, figures and bibliography and picks the main file for you.

### Do I need to install TeX Live or MiKTeX?
Yes. TexOwl uses the TeX distribution on your computer to make the PDF. Many people already have one; if you don't, TexOwl's setup page tells you what to install and how.

### Does TexOwl work on Windows, Mac and Linux?
Yes: Windows 10 and 11, macOS on Apple Silicon and Intel, and Linux (AppImage).

### Can I sync my LaTeX projects with Dropbox, Google Drive or GitHub for free?
Yes. TexOwl can keep projects in your Dropbox, Google Drive, OneDrive or iCloud folder, and it imports projects from GitHub, including private repositories, and pushes them to a repository of yours when you ask. All of it is free.

### Can I push my LaTeX project to GitHub from TexOwl?
Yes. Open the project and choose *Project → Push to GitHub*, or use the Push to GitHub button in the History panel. Sign in with GitHub once, then pick a new repository (private by default) or one you already have. Nothing is sent until you press Push, and files over GitHub's 100 MB limit stay in your project and are left out of the push. TexOwl never force-pushes, and it asks first if the repository holds changes it did not push.

### Can I go back to an older version of my document?
Yes. TexOwl saves a full history of every project on your computer, and you can add named checkpoints such as "submitted to journal".

### Can several people edit the same document at the same time?
Not yet. TexOwl is built for writing on your own computer. For live co-editing, Overleaf is still the better choice today. You can share your work by pushing a project to a private GitHub repository, where your supervisor or co-authors can read it; changes they make there are not brought back into TexOwl yet. You can import Overleaf projects into TexOwl whenever you want to work offline.

### Is my work private?
Yes. Your projects are files on your own disk. TexOwl doesn't upload them anywhere unless you choose a cloud folder for sync or push a project to GitHub.

### Can I use TexOwl's code in my own project?
Yes, under the GNU AGPL v3 and the terms in [NOTICE](NOTICE): credit TexOwl, list what you changed, publish your source code under the same licence, and give your version its own name.

### TexOwl vs TeXstudio: which should I use?
Both are free and work offline. TexOwl looks and works like Overleaf (project dashboard, split view, Overleaf and GitHub import, history and cloud-folder sync), so it suits people who are used to Overleaf. TeXstudio is a long-established desktop editor with many settings for experienced users.

## Build from source

<details>
<summary>For developers: run TexOwl from source</summary>

Requirements: Node.js 18 or newer and a TeX distribution with latexmk.

```bash
git clone https://github.com/MatilyLabs/TexOwl.git
cd texowl
npm run setup   # installs dependencies, builds the app, checks your TeX setup
npm start       # open http://localhost:3001
```

To build the desktop installer for your own computer, install [Rust](https://rustup.rs) and run `npm install && npm run desktop:build` (unsigned; release builds are signed on GitHub Actions).

Run the tests with `npm test`. Bug reports and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).
</details>

## License

TexOwl is free software, copyright © 2026 Ripon Chandra Malo and [Matily](https://matily.org), released under the [GNU Affero General Public License v3](LICENSE) with the [additional terms in NOTICE](NOTICE).

**Using TexOwl is completely free for everyone, for any purpose, including commercial work**: at a company, for clients, in teaching or in research. No permission or payment is needed. Your documents are yours: the licence does not apply to what you write with TexOwl.

The rules below are only for people who **reuse or change TexOwl's code**.

If you reuse or modify TexOwl's code, you must:

1. **Credit TexOwl.** Keep the [NOTICE](NOTICE) file and the line "Based on TexOwl by Ripon Chandra Malo and Matily, https://github.com/MatilyLabs/TexOwl" in your app's About screen and in your README.
2. **Say what you changed.** Mark every file you changed with a note and the date, and add a `CHANGES` file that describes your changes in plain words.
3. **Share your source code** under the same licence, including when people use your version over a network (a website or web app).
4. **Use your own name and logo.** "TexOwl" and its logo may only be used to say your work is based on TexOwl.

<sub>TexOwl is an independent project and is not affiliated with Overleaf, TeXstudio or Microsoft. All product names are trademarks of their respective owners.</sub>
