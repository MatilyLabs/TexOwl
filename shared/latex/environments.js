import { parseEnvironments } from './define.js';

// The first block keeps the original entries and their wording.
export const ENVIRONMENT_LIST = parseEnvironments(String.raw`
document | Main document environment
figure | Float for figures
table | Float for tables
tabular | Table content
equation | Numbered equation
equation* | Unnumbered equation
align | Aligned equations (amsmath)
align* | Aligned equations, unnumbered
itemize | Bullet list
enumerate | Numbered list
description | Description list
abstract | Abstract block
verbatim | Verbatim text
lstlisting | Code listing (listings)
tikzpicture | TikZ drawing
minipage | Inline sub-page
frame | Beamer slide frame
proof | Mathematical proof
theorem | Theorem statement
lemma | Lemma statement
proposition | Proposition statement
corollary | Corollary statement
definition | Definition statement
remark | Remark statement
cases | Piecewise cases (amsmath)
gather | Gathered equations (amsmath)
gather* | Gathered equations, unnumbered
multline | Multi-line equation (amsmath)
split | Split equation (amsmath)
matrix | Matrix without delimiters
pmatrix | Matrix with parentheses
bmatrix | Matrix with brackets
center | Centered content
quote | Short quotation
quotation | Long quotation
flushleft | Left-aligned content
flushright | Right-aligned content

# Kernel
titlepage | Title page without header or footer
verse | Poetry with line breaks
verbatim* | Verbatim text with visible spaces
list | Custom list
trivlist | Basic list without labels
thebibliography | Bibliography list
theindex | Index list
figure* | Float for figures across both columns
table* | Float for tables across both columns
tabular* | Table with a given total width
array | Math array
picture | Picture drawn with the picture commands
displaymath | Unnumbered display equation
math | Inline math as an environment
eqnarray | Aligned equations (obsolete, prefer align)
eqnarray* | Aligned equations, unnumbered (obsolete, prefer align*)
filecontents | Write text to a file
filecontents* | Write text to a file without a header
lrbox | Typeset into a box register
tabbing | Tabbing stops
letter | Letter (letter class)
sloppypar | Paragraph with looser line breaking
raggedright | Left-aligned, ragged right text
raggedleft | Right-aligned, ragged left text

# Theorem-like (names are conventional; define them with \newtheorem)
claim | Claim statement
conjecture | Conjecture statement
example | Example statement
exercise | Exercise statement
fact | Fact statement
notation | Notation statement
observation | Observation statement
assumption | Assumption statement
axiom | Axiom statement
problem | Problem statement
question | Question statement
solution | Solution text
hypothesis | Hypothesis statement
property | Property statement

#@ amsmath
alignat | Aligned equations with column control
alignat* | Aligned equations with column control, unnumbered
aligned | Aligned lines inside an equation
alignedat | Aligned lines with column control inside an equation
flalign | Aligned equations flushed to the margins
flalign* | Aligned equations flushed to the margins, unnumbered
gathered | Gathered lines inside an equation
multline* | Multi-line equation, unnumbered
Bmatrix | Matrix with braces
vmatrix | Matrix with vertical bars
Vmatrix | Matrix with double vertical bars
smallmatrix | Small inline matrix
subarray | Lines inside a limit
subequations | Number equations as 1a, 1b, ...
#@ mathtools
dcases | Cases in display style
dcases* | Cases in display style with text
rcases | Cases with the brace on the right
cases* | Cases with text
multlined | Multi-line equation inside an equation
lgathered | Gathered lines, left aligned
rgathered | Gathered lines, right aligned
spreadlines | Change the space between lines
matrix* | Matrix with column alignment
pmatrix* | Matrix with parentheses and column alignment
bmatrix* | Matrix with brackets and column alignment
Bmatrix* | Matrix with braces and column alignment
vmatrix* | Matrix with bars and column alignment
Vmatrix* | Matrix with double bars and column alignment
psmallmatrix | Small matrix with parentheses
bsmallmatrix | Small matrix with brackets
vsmallmatrix | Small matrix with bars
Vsmallmatrix | Small matrix with double bars
Bsmallmatrix | Small matrix with braces
#@ amscd
CD | Commutative diagram
#@ enumitem
enumerate* | Inline numbered list
itemize* | Inline bullet list
description* | Inline description list
#@ paralist
inparaenum | Numbered list inside a paragraph
inparaitem | Bullet list inside a paragraph
compactenum | Compact numbered list
compactitem | Compact bullet list
compactdesc | Compact description list
asparaenum | Numbered list as paragraphs
#@ subcaption
subfigure | Sub-figure inside a figure
subtable | Sub-table inside a table
#@ wrapfig
wrapfigure | Figure wrapped by text
wraptable | Table wrapped by text
#@ rotating
sidewaysfigure | Figure rotated by 90 degrees
sidewaystable | Table rotated by 90 degrees
#@ longtable
longtable | Table that breaks across pages
longtable* | Table that breaks across pages, width of the page
#@ tabularx
tabularx | Table with stretching X columns
#@ tabulary
tabulary | Table with columns sized by content
#@ threeparttable
threeparttable | Table with notes
tablenotes | Notes below a table
#@ adjustbox
adjustbox | Box with key options
#@ pdflscape
landscape | Landscape page
#@ lscape
lscape | Landscape page
#@ fancyvrb
Verbatim | Verbatim text with options
#@ alltt
alltt | Verbatim text that allows commands
#@ comment
comment | Text that is not typeset
#@ minted
minted | Syntax-highlighted code
#@ framed
framed | Framed paragraph
shaded | Shaded paragraph
leftbar | Paragraph with a bar on the left
#@ mdframed
mdframed | Framed paragraph that breaks across pages
#@ changepage
adjustwidth | Paragraph with adjusted margins
#@ multicol
multicols | Text in several columns
multicols* | Text in several columns, balanced off
#@ setspace
spacing | Text with a custom line spacing
singlespace | Single-spaced text
onehalfspace | One-and-a-half-spaced text
doublespace | Double-spaced text
#@ babel
otherlanguage | Text in another language
otherlanguage* | Text in another language, only hyphenation
#@ appendix
appendices | Appendices
#@ tcolorbox
tcolorbox | Coloured box
#@ beamer
columns | Columns on a slide
column | One column on a slide
block | Block with a title
alertblock | Highlighted block
exampleblock | Example block
onlyenv | Show the whole content on given slides
uncoverenv | Uncover the whole content on given slides
visibleenv | Make the whole content visible on given slides
overprint | Overlay content in the same place
semiverbatim | Verbatim text that allows some commands
#@ tikz
scope | Scoped drawing options
#@ pgfplots
axis | Plot axes
semilogxaxis | Plot axes with logarithmic x
semilogyaxis | Plot axes with logarithmic y
loglogaxis | Plot axes with logarithmic x and y
#@ tikz-cd
tikzcd | Commutative diagram
#@ algorithm
algorithm | Floating algorithm
algorithm* | Floating algorithm across both columns
#@ algpseudocode
algorithmic | Pseudocode block
#@ acronym
acronym | List of acronyms
#@ exam
questions | List of questions
parts | List of question parts
subparts | List of question subparts
subsubparts | List of question sub-subparts
choices | Multiple-choice answers
oneparchoices | Multiple-choice answers in one paragraph
checkboxes | Answers with check boxes
oneparcheckboxes | Answers with check boxes in one paragraph
#@ IEEEtran
IEEEkeywords | Keywords of a paper
`);
