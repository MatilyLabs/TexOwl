// Commands and environments that people type most. The editor gives them a
// ranking boost, so they come first when several names share a prefix.
// Tier 1 is the strongest boost.

export const COMMON_COMMANDS = [
  [
    '\\begin', '\\end', '\\section', '\\subsection', '\\item', '\\textbf', '\\textit', '\\emph',
    '\\cite', '\\ref', '\\label', '\\includegraphics', '\\frac', '\\newpage', '\\usepackage',
    '\\documentclass', '\\caption', '\\centering', '\\newcommand', '\\hline', '\\vspace', '\\hspace',
    '\\title', '\\author', '\\maketitle', '\\sum', '\\int', '\\mathbb', '\\mathcal', '\\left', '\\right',
    '\\footnote', '\\input', '\\sqrt', '\\text', '\\cdot', '\\times', '\\infty', '\\textcolor',
  ],
  [
    '\\subsubsection', '\\chapter', '\\paragraph', '\\texttt', '\\underline', '\\citep', '\\citet',
    '\\autoref', '\\cref', '\\eqref', '\\pageref', '\\url', '\\href', '\\bibliography',
    '\\bibliographystyle', '\\clearpage', '\\noindent', '\\par', '\\bigskip', '\\medskip',
    '\\smallskip', '\\vfill', '\\hfill', '\\quad', '\\qquad', '\\multicolumn', '\\multirow',
    '\\cline', '\\toprule', '\\midrule', '\\bottomrule', '\\setlength', '\\setcounter', '\\renewcommand',
    '\\date', '\\mathbf', '\\mathrm', '\\partial', '\\nabla', '\\tableofcontents', '\\appendix',
    '\\frametitle', '\\pause', '\\SI', '\\num', '\\si', '\\qty', '\\operatorname', '\\boldsymbol',
    '\\tag', '\\notag', '\\nonumber', '\\binom', '\\dfrac', '\\overline', '\\hat', '\\bar', '\\vec',
    '\\ldots', '\\cdots', '\\dots', '\\textsc', '\\color', '\\newtheorem', '\\bibitem', '\\nocite',
    '\\printbibliography', '\\addbibresource', '\\hypersetup', '\\pagestyle', '\\thispagestyle',
    '\\listoffigures', '\\listoftables', '\\only', '\\usetheme', '\\bfseries', '\\itshape',
  ],
  [
    '\\alpha', '\\beta', '\\gamma', '\\delta', '\\epsilon', '\\varepsilon', '\\theta', '\\lambda',
    '\\mu', '\\pi', '\\sigma', '\\phi', '\\omega', '\\Delta', '\\Sigma', '\\Omega',
    '\\leq', '\\geq', '\\neq', '\\approx', '\\rightarrow', '\\to', '\\in', '\\subset', '\\forall',
    '\\exists', '\\prod', '\\lim', '\\sin', '\\cos', '\\log', '\\ln', '\\exp', '\\mathit',
    '\\textrm', '\\textsf', '\\raggedright', '\\today', '\\LaTeX', '\\tiny', '\\small', '\\large',
    '\\footnotesize', '\\Large', '\\normalsize', '\\scriptsize',
  ],
];

// Boost values for the tiers above. Project commands use 15 in the editor,
// so every tier stays below that: a project definition always comes first.
export const COMMON_COMMAND_BOOSTS = [9, 6, 3];

// Rare commands whose whole name is the start of a very common command. An
// exact match normally outranks a longer name, so \sec would beat \section.
export const DEMOTED_COMMANDS = {
  '\\sec': -95,
  '\\em': -95,
};

export const COMMON_ENVIRONMENTS = [
  'document', 'figure', 'table', 'tabular', 'equation', 'equation*', 'align', 'align*', 'itemize',
  'enumerate', 'description', 'abstract', 'verbatim', 'center', 'minipage', 'frame', 'proof',
  'theorem', 'lemma', 'definition', 'cases', 'bmatrix', 'pmatrix', 'tikzpicture', 'lstlisting',
  'gather', 'multline', 'quote', 'columns', 'column', 'block', 'figure*', 'table*', 'subfigure',
  'thebibliography', 'longtable', 'tabularx', 'algorithm', 'algorithmic',
];
