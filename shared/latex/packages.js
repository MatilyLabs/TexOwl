import { parseNamedList } from './define.js';

// Widely used packages with a short description. The order puts the most
// common ones first.
const PACKAGE_ENTRIES = parseNamedList(String.raw`
amsmath | Advanced math environments and commands
amssymb | Extra math symbols and fonts
amsthm | Theorem and proof environments
amsfonts | AMS math fonts
mathtools | Extensions and fixes for amsmath
geometry | Page margins and paper size
graphicx | Include and transform images
hyperref | Links, PDF metadata and bookmarks
babel | Languages and hyphenation
fontenc | Font encoding
inputenc | Input encoding
listings | Source code listings
xcolor | Colours
tikz | Drawing with TeX
pgfplots | Plots and charts
booktabs | Professional table rules
multirow | Table cells spanning rows
caption | Customise float captions
subcaption | Sub-figures and sub-tables
natbib | Author-year and numeric citations
biblatex | Flexible bibliography system
cleveref | Smart cross references
siunitx | Numbers and units
algorithm2e | Algorithms with a keyword language
float | Improved float placement
enumitem | Customise lists
fancyhdr | Headers and footers
algorithm | Floating algorithm environment
algpseudocode | Pseudocode commands for algorithmicx
algorithmicx | Pseudocode framework
algorithmic | Classic pseudocode commands
array | Extended table column types
tabularx | Tables with stretching columns
longtable | Tables that break across pages
tabulary | Tables with columns sized by content
colortbl | Coloured table cells and rules
makecell | Table cells with line breaks
diagbox | Table cells split by a diagonal
arydshln | Dashed lines in tables and arrays
threeparttable | Tables with notes
tablefootnote | Footnotes inside tables
ltablex | Tabularx tables that break across pages
dcolumn | Align table columns on a decimal point
rotating | Rotate floats and text
lscape | Landscape pages
pdflscape | Landscape pages with PDF rotation
wrapfig | Wrap text around figures
subfig | Sub-figures with captions
floatrow | Control the layout of floats
placeins | Keep floats within sections
afterpage | Run code after the current page
adjustbox | Adjust, trim and align boxes
trimclip | Trim and clip content
pdfpages | Insert pages from PDF files
standalone | Standalone figures and tables
subfiles | Split a document into compilable parts
import | Include files from other folders
verbatim | Improved verbatim environment
fancyvrb | Extended verbatim
alltt | Verbatim text that allows commands
comment | Comment out blocks of text
minted | Syntax highlighting with Pygments
upquote | Straight quotes in verbatim text
url | Typeset URLs
xurl | Allow URLs to break anywhere
bookmark | Better PDF bookmarks
cite | Compress numeric citations
varioref | References with page information
nameref | Reference sections by name
hypcap | Anchor links at the top of floats
backref | Back references in the bibliography
csquotes | Context-sensitive quotations
bibtopic | Several bibliographies by topic
multibib | Several bibliographies
chapterbib | Bibliography for each chapter
natmove | Move citations after punctuation
makeidx | Build an index
imakeidx | Flexible index creation
glossaries | Glossaries and acronyms
glossaries-extra | Extensions to glossaries
acronym | Acronym management
acro | Acronym management with options
nomencl | Nomenclature lists
setspace | Line spacing
parskip | Paragraph spacing without indentation
indentfirst | Indent the first paragraph of sections
microtype | Improved typography
ragged2e | Ragged text with hyphenation
titlesec | Customise section headings
titletoc | Customise the table of contents
tocloft | Customise contents lists
tocbibind | Add lists to the table of contents
appendix | Appendix control
multicol | Multiple columns
lipsum | Dummy text
blindtext | Dummy text
soul | Highlighting and letterspacing
ulem | Underlining and strike-through
cancel | Cancel marks in math
bm | Bold math symbols
bbm | Blackboard bold with digits
dsfont | Double-stroke fonts
mathrsfs | Script math fonts
eucal | Euler script math fonts
euscript | Euler script math fonts
mathdots | Better dots in math
nicefrac | Slanted fractions
braket | Dirac bra-ket notation
physics | Physics notation
esint | Extra integral signs
stmaryrd | St Mary Road symbols
latexsym | Extra LaTeX symbols
textcomp | Text companion symbols
gensymb | Generic symbols for text and math
pifont | Dingbats
fontawesome5 | Font Awesome icons
fontspec | Font selection for XeLaTeX and LuaLaTeX
unicode-math | Unicode math for XeLaTeX and LuaLaTeX
polyglossia | Languages for XeLaTeX and LuaLaTeX
lmodern | Latin Modern fonts
helvet | Helvetica font
times | Times font
mathptmx | Times text and math
newtxtext | Times-like text font
newtxmath | Times-like math fonts
libertine | Linux Libertine fonts
palatino | Palatino font
charter | Charter font
bookman | Bookman font
tgtermes | TeX Gyre Termes font
tgheros | TeX Gyre Heros font
tgpagella | TeX Gyre Pagella font
roboto | Roboto fonts
FiraSans | Fira Sans fonts
inconsolata | Inconsolata monospace font
beramono | Bera Mono font
cmbright | Computer Modern Bright fonts
ifthen | Conditional commands
etoolbox | Programming tools
xparse | Document command interface
xspace | Smart spaces after commands
calc | Arithmetic in lengths and counters
xifthen | Extended conditionals
ifpdf | Test for PDF output
iftex | Test for the TeX engine
kvoptions | Key-value options for packages
pgfkeys | Key-value interface
pgfmath | Math engine of TikZ
pgffor | Loops in TikZ
tikz-cd | Commutative diagrams
tikz-3dplot | 3D coordinate transformations for TikZ
circuitikz | Circuit diagrams
chemfig | Chemical structures
mhchem | Chemical formulae and equations
chemmacros | Chemistry macros
pst-all | PSTricks graphics
overpic | Overlay on pictures
epstopdf | Convert EPS to PDF
eso-pic | Add content to every page
background | Page backgrounds
draftwatermark | Draft watermarks
transparent | Transparency
tcolorbox | Coloured and framed boxes
mdframed | Framed environments
framed | Framed, shaded and highlighted paragraphs
fancybox | Fancy boxes
boxedminipage | Framed minipages
empheq | Emphasise equations
cases | Numbered cases
interval | Interval notation
exsheets | Exercise sheets
cool | Computer algebra notation
todonotes | To-do notes in the margin
changes | Track changes
changebar | Change bars
trackchanges | Track changes
lineno | Line numbers
authblk | Authors and affiliations
titling | Customise the title
abstract | Customise the abstract
epigraph | Epigraphs
quotchap | Quotations with chapter headings
fncychap | Chapter heading styles
sectsty | Section heading fonts
secdot | Dots after section numbers
chngcntr | Change counter resetting
etoc | Customise the table of contents
minitoc | Mini tables of contents
hyperxmp | XMP metadata in PDFs
pdfx | PDF/A and PDF/X
attachfile | Attach files to a PDF
embedfile | Embed files in a PDF
media9 | Embed media in a PDF
animate | Animations in PDF
movie15 | Movies in PDF
datetime | Format dates
datetime2 | Format dates and times
currfile | Name of the current file
filecontents | Write files from the document
catchfile | Read file contents
gitinfo2 | Git information in the document
svg | Include SVG images
tabto | Tab stops
tabu | Flexible tables
supertabular | Tables that break across pages
xtab | Tables that break across pages
hhline | Better double rules in tables
nccmath | Extra math commands
numprint | Number formatting
units | Units and fractions
fp | Fixed point arithmetic
xfp | Floating point arithmetic
datatool | Data and databases
csvsimple | Read CSV files
pgfplotstable | Tables from data files
shellesc | Shell escape helpers
luacode | Lua code in LuaLaTeX
pythontex | Run Python code from LaTeX
sagetex | Run Sage code from LaTeX
apacite | APA bibliography style
chicago | Chicago bibliography style
harvard | Harvard bibliography style
jurabib | Law bibliography style
bibentry | Bibliography entries in the text
notoccite | Citations that do not affect contents
mciteplus | Multiple citations with one number
overcite | Superscript citations
usebib | Read bibliography fields
beamerposter | Posters with beamer
a0poster | Large posters
tikzposter | Posters with TikZ
appendixnumberbeamer | Appendix numbering for beamer
handoutWithNotes | Handouts with notes
pgfpages | Multiple pages on one sheet
`);

// Names shown first when several packages match.
export const COMMON_PACKAGES = [
  'amsmath', 'amssymb', 'amsthm', 'geometry', 'graphicx', 'hyperref', 'babel', 'fontenc',
  'inputenc', 'listings', 'xcolor', 'tikz', 'pgfplots', 'booktabs', 'multirow', 'caption',
  'subcaption', 'natbib', 'biblatex', 'cleveref', 'siunitx', 'algorithm2e', 'float',
  'enumitem', 'fancyhdr', 'mathtools', 'setspace', 'microtype', 'array', 'longtable',
  'tabularx', 'url', 'algorithm', 'algpseudocode', 'tcolorbox', 'csquotes', 'lmodern',
];

const seen = new Set();
const unique = PACKAGE_ENTRIES.filter(({ name }) => {
  if (seen.has(name)) return false;
  seen.add(name);
  return true;
});

export const PACKAGE_DETAILS = Object.freeze(Object.fromEntries(unique.map(({ name, detail }) => [name, detail])));
export const PACKAGES = unique.map(({ name }) => name);
