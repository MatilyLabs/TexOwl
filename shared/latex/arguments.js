import { parseNamedList } from './define.js';

// Fixed value lists for command arguments: \documentclass{...}, \usetheme{...}
// and so on. Each is an array of { name, detail }.

export const DOCUMENT_CLASSES = parseNamedList(String.raw`
article | Standard article
report | Standard report with chapters
book | Standard book
letter | Standard letter
slides | Standard slides (obsolete)
beamer | Presentation slides
memoir | Flexible book and report class
scrartcl | KOMA-Script article
scrreprt | KOMA-Script report
scrbook | KOMA-Script book
scrlttr2 | KOMA-Script letter
amsart | AMS article
amsbook | AMS book
amsproc | AMS proceedings
IEEEtran | IEEE journals and conferences
ieeeconf | IEEE conference proceedings
acmart | ACM publications
llncs | Springer Lecture Notes in Computer Science
svjour3 | Springer journals
elsarticle | Elsevier journals
revtex4-2 | APS and AIP journals, REVTeX 4.2
revtex4-1 | APS and AIP journals, REVTeX 4.1
iopart | Institute of Physics journals
achemso | American Chemical Society journals
apa7 | APA 7th edition manuscripts
standalone | Single figure or table as its own document
exam | Exams with questions and solutions
moderncv | Curriculum vitae
tufte-handout | Tufte-style handout
tufte-book | Tufte-style book
extarticle | Article with extra font sizes
extreport | Report with extra font sizes
extbook | Book with extra font sizes
a0poster | Large poster
tikzposter | Poster with TikZ
ctexart | Chinese article
minimal | Minimal class for tests
`);

export const BEAMER_THEMES = parseNamedList(String.raw`
default | Beamer theme
AnnArbor | Beamer theme
Antibes | Beamer theme
Bergen | Beamer theme
Berkeley | Beamer theme
Berlin | Beamer theme
Boadilla | Beamer theme
boxes | Beamer theme
CambridgeUS | Beamer theme
Copenhagen | Beamer theme
Darmstadt | Beamer theme
Dresden | Beamer theme
Frankfurt | Beamer theme
Goettingen | Beamer theme
Hannover | Beamer theme
Ilmenau | Beamer theme
JuanLesPins | Beamer theme
Luebeck | Beamer theme
Madrid | Beamer theme
Malmoe | Beamer theme
Marburg | Beamer theme
Montpellier | Beamer theme
PaloAlto | Beamer theme
Pittsburgh | Beamer theme
Rochester | Beamer theme
Singapore | Beamer theme
Szeged | Beamer theme
Warsaw | Beamer theme
metropolis | Beamer theme (needs the metropolis theme files)
`);

export const BEAMER_COLOR_THEMES = parseNamedList(String.raw`
default | Beamer colour theme
albatross | Beamer colour theme
beaver | Beamer colour theme
beetle | Beamer colour theme
crane | Beamer colour theme
dolphin | Beamer colour theme
dove | Beamer colour theme
fly | Beamer colour theme
lily | Beamer colour theme
monarca | Beamer colour theme
orchid | Beamer colour theme
rose | Beamer colour theme
seagull | Beamer colour theme
seahorse | Beamer colour theme
sidebartab | Beamer colour theme
spruce | Beamer colour theme
structure | Beamer colour theme
whale | Beamer colour theme
wolverine | Beamer colour theme
`);

export const BIBLIOGRAPHY_STYLES = parseNamedList(String.raw`
plain | Numbered, sorted by author
unsrt | Numbered, in citation order
alpha | Labels from author and year
abbrv | Numbered with abbreviated names
ieeetr | IEEE style, in citation order
acm | ACM style
siam | SIAM style
apalike | Author-year, APA-like
plainnat | Plain with natbib support
abbrvnat | Abbreviated with natbib support
unsrtnat | Citation order with natbib support
IEEEtran | IEEE Transactions style
elsarticle-num | Elsevier numbered style
elsarticle-harv | Elsevier author-year style
elsarticle-num-names | Elsevier numbered style with full names
splncs04 | Springer LNCS style
chicago | Chicago author-year style
apacite | APA style (apacite package)
agsm | Harvard style (harvard package)
`);

export const PAGE_STYLES = parseNamedList(String.raw`
plain | Page number in the footer
empty | No header or footer
headings | Running heads in the header
myheadings | Custom running heads
fancy | Page style of fancyhdr
`);

export const PAGE_NUMBERINGS = parseNamedList(String.raw`
arabic | 1, 2, 3
roman | i, ii, iii
Roman | I, II, III
alph | a, b, c
Alph | A, B, C
`);

// Colour names that xcolor defines without options.
export const COLOR_NAMES = parseNamedList(String.raw`
black | Black
blue | Blue
brown | Brown
cyan | Cyan
darkgray | Dark gray
gray | Gray
green | Green
lightgray | Light gray
lime | Lime
magenta | Magenta
olive | Olive
orange | Orange
pink | Pink
purple | Purple
red | Red
teal | Teal
violet | Violet
white | White
yellow | Yellow
`);

export const TIKZ_LIBRARIES = parseNamedList(String.raw`
arrows | Arrow tips (old)
arrows.meta | Arrow tips
automata | Finite automata
angles | Angle drawing
backgrounds | Background layers
calc | Coordinate calculations
chains | Chains of nodes
decorations.markings | Markings on paths
decorations.pathmorphing | Wavy and zigzag paths
decorations.pathreplacing | Braces and ticks on paths
decorations.text | Text along paths
external | Externalise pictures
fadings | Fading effects
fit | Fit nodes around others
graphs | Graph drawing
intersections | Path intersections
matrix | Matrices of nodes
mindmap | Mind maps
patterns | Fill patterns
petri | Petri nets
positioning | Relative node positions
quotes | Edge and node labels from quotes
shadows | Drop shadows
shapes | Node shapes
shapes.geometric | Geometric node shapes
shapes.misc | Miscellaneous node shapes
shapes.symbols | Symbol node shapes
trees | Tree drawing
through | Circles through points
`);
