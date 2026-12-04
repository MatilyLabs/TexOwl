/**
 * Lite / Full TeX install plans for each platform.
 *
 * A plan is a list of steps. "run" steps TexOwl can execute itself: they
 * need no administrator password and go through a signed system package
 * manager or the distribution's own tool. "manual" steps need admin rights
 * (sudo, a macOS .pkg); TexOwl shows the exact command for the user to run
 * in their own terminal, where the operating system asks for the password.
 * TexOwl never handles a password.
 */

const WINGET_FLAGS = ['--exact', '--source', 'winget', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'];

const run = (title, tool, args, extra = {}) => ({
  kind: 'run', title, tool, args, display: [tool, ...args].join(' '), ...extra,
});
const manual = (title, command, extra = {}) => ({ kind: 'manual', title, display: command, ...extra });

export const LICENSES = {
  miktex: { name: 'MiKTeX', url: 'https://miktex.org/copying' },
  texlive: { name: 'TeX Live', url: 'https://www.tug.org/texlive/copying.html' },
  perl: { name: 'Strawberry Perl', url: 'https://strawberryperl.com/' },
};

function windowsPlans(managers, distKind) {
  const hasWinget = managers.includes('winget');
  const haveMiktex = distKind === 'miktex';
  const miktexSteps = hasWinget || haveMiktex
    ? [
      ...(haveMiktex ? [] : [run('Install MiKTeX with winget', 'winget', ['install', '--id', 'MiKTeX.MiKTeX', ...WINGET_FLAGS], { timeoutMs: 60 * 60 * 1000 })]),
      run('Let MiKTeX install missing packages automatically', 'initexmf', ['--set-config-value=[MPM]AutoInstall=1']),
      run('Update the MiKTeX package database', 'miktex', ['packages', 'update-package-database'], { optional: true, timeoutMs: 15 * 60 * 1000 }),
    ]
    : [manual('Download and run the MiKTeX installer', 'https://miktex.org/download', { link: true })];
  const perlNote = 'latexmk needs Perl. If TexOwl reports Perl as missing after the install, use the Install Strawberry Perl button.';
  return {
    lite: {
      id: 'lite',
      title: 'Lite',
      distribution: 'MiKTeX',
      size: 'about 1 GB on disk',
      time: 'a few minutes',
      offline: false,
      summary: 'The core of LaTeX. Any other package downloads the first time a document uses it.',
      license: LICENSES.miktex,
      steps: miktexSteps,
      notes: haveMiktex ? [] : [perlNote],
    },
    full: {
      id: 'full',
      title: 'Full',
      distribution: 'MiKTeX, complete package set',
      size: 'about 5 GB or more on disk',
      time: '30–90 minutes, depending on your connection',
      offline: true,
      summary: 'Every package, downloaded once. After that, TexOwl works without internet.',
      license: LICENSES.miktex,
      steps: hasWinget || haveMiktex
        ? [...miktexSteps, run('Download every MiKTeX package', 'miktex', ['packages', 'upgrade', 'complete'], { timeoutMs: 4 * 60 * 60 * 1000 })]
        : [...miktexSteps, manual('Then, in MiKTeX Console, choose Updates and upgrade to "complete"', 'miktex packages upgrade complete')],
      notes: haveMiktex ? [] : [perlNote],
    },
  };
}

function macPlans(managers) {
  const brew = managers.includes('brew');
  const pathNote = 'macOS asks for your password because these are system installers. Open a new Terminal window afterwards, then press Check again.';
  return {
    lite: {
      id: 'lite',
      title: 'Lite',
      distribution: 'BasicTeX (TeX Live)',
      size: 'about 300 MB, growing as you add packages',
      time: 'a few minutes',
      offline: false,
      summary: 'A small TeX Live. TexOwl offers to install any missing package when a compile needs it.',
      license: LICENSES.texlive,
      steps: [
        brew
          ? manual('Install BasicTeX', 'brew install --cask basictex')
          : manual('Download and open BasicTeX.pkg', 'https://www.tug.org/mactex/morepackages.html', { link: true }),
        manual('Add latexmk and biber', 'sudo tlmgr update --self && sudo tlmgr install latexmk biber'),
      ],
      notes: [pathNote],
    },
    full: {
      id: 'full',
      title: 'Full',
      distribution: 'MacTeX (TeX Live)',
      size: 'about 6 GB on disk',
      time: '30–60 minutes',
      offline: true,
      summary: 'Every package. Works offline once installed.',
      license: LICENSES.texlive,
      steps: [
        brew
          ? manual('Install MacTeX', 'brew install --cask mactex-no-gui')
          : manual('Download and open MacTeX.pkg', 'https://www.tug.org/mactex/mactex-download.html', { link: true }),
      ],
      notes: [pathNote],
    },
  };
}

function linuxPlans(managers) {
  const pm = managers.find((m) => ['apt-get', 'dnf', 'pacman'].includes(m));
  const lite = {
    'apt-get': 'sudo apt-get install -y latexmk biber texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-pictures texlive-science texlive-bibtex-extra',
    dnf: 'sudo dnf install -y latexmk biber texlive-scheme-medium',
    pacman: 'sudo pacman -S --needed texlive-basic texlive-binextra texlive-latexrecommended texlive-latexextra texlive-fontsrecommended texlive-pictures texlive-mathscience texlive-bibtexextra biber',
  }[pm];
  const full = {
    'apt-get': 'sudo apt-get install -y texlive-full latexmk biber',
    dnf: 'sudo dnf install -y texlive-scheme-full latexmk biber',
    pacman: 'sudo pacman -S --needed texlive-meta biber',
  }[pm];
  const fallback = manual('Follow the TeX Live quick install guide', 'https://www.tug.org/texlive/quickinstall.html', { link: true });
  const distroNote = 'Your system package manager owns this TeX Live, so TexOwl cannot add single packages to it later. Choose Full if you can spare the space.';
  return {
    lite: {
      id: 'lite',
      title: 'Lite',
      distribution: 'TeX Live from your system packages',
      size: 'about 1.5 GB on disk',
      time: '5–15 minutes',
      offline: true,
      summary: 'The packages most papers and theses need, from your distribution\'s repositories.',
      license: LICENSES.texlive,
      steps: lite ? [manual('Install with your package manager', lite)] : [fallback],
      notes: [distroNote],
    },
    full: {
      id: 'full',
      title: 'Full',
      distribution: 'TeX Live, full scheme',
      size: 'about 7 GB on disk',
      time: '20–60 minutes',
      offline: true,
      summary: 'Every package. Nothing will ever be missing.',
      license: LICENSES.texlive,
      steps: full ? [manual('Install with your package manager', full)] : [fallback],
      notes: [],
    },
  };
}

export function installPlans({ platform = process.platform, packageManagers = [], distKind = null } = {}) {
  if (platform === 'win32') return windowsPlans(packageManagers, distKind);
  if (platform === 'darwin') return macPlans(packageManagers);
  return linuxPlans(packageManagers);
}

/** One-click fixes offered by the doctor ("fix.action"). */
export function fixSteps(action, { packageManagers = [] } = {}) {
  if (action === 'miktex-autoinstall') {
    return [run('Let MiKTeX install missing packages automatically', 'initexmf', ['--set-config-value=[MPM]AutoInstall=1'])];
  }
  if (action === 'install-perl' && packageManagers.includes('winget')) {
    return [run('Install Strawberry Perl with winget', 'winget', ['install', '--id', 'StrawberryPerl.StrawberryPerl', ...WINGET_FLAGS], { timeoutMs: 30 * 60 * 1000 })];
  }
  return null;
}
