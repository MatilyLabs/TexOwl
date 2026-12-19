import { parseCommands } from './define.js';

// LaTeX kernel and standard-class commands for text mode.
export const TEXT_COMMANDS = parseCommands(String.raw`
# Document structure
\part* | Unnumbered part | {title}
\chapter* | Unnumbered chapter | {title}
\section* | Unnumbered section | {title}
\subsection* | Unnumbered subsection | {title}
\subsubsection* | Unnumbered subsubsection | {title}
\paragraph* | Unnumbered run-in paragraph heading | {title}
\subparagraph | Subparagraph heading | {title}
\subparagraph* | Unnumbered subparagraph heading | {title}
\title | Document title | {title}
\author | Document author | {names}
\date | Document date | {date}
\maketitle | Typeset the title block
\thanks | Footnote attached to the title or author | {text}
\and | Separate authors in \author
\today | Current date
\tableofcontents | Table of contents
\listoffigures | List of figures
\listoftables | List of tables
\appendix | Switch to appendix numbering
\frontmatter | Start front matter (book class)
\mainmatter | Start main matter (book class)
\backmatter | Start back matter (book class)
\addcontentsline | Add an entry to the table of contents | {toc}{section}{title}
\addtocontents | Write text to the contents file | {toc}{text}
\markboth | Set left and right running heads | {left}{right}
\markright | Set the right running head | {text}
\pagestyle | Set the page style | {style}
\thispagestyle | Set the page style of this page | {style}
\pagenumbering | Set the page number style | {style}
\contentsname | Heading text of the table of contents
\listfigurename | Heading text of the list of figures
\listtablename | Heading text of the list of tables
\refname | Heading text of the references (article)
\bibname | Heading text of the bibliography (report, book)
\abstractname | Heading text of the abstract
\figurename | Label word of figure captions
\tablename | Label word of table captions
\appendixname | Label word of appendices
\indexname | Heading text of the index
\opening | Letter salutation (letter class) | {salutation}
\closing | Letter closing (letter class) | {text}
\signature | Letter signature (letter class) | {name}
\address | Sender address (letter class) | {address}
\encl | Letter enclosures (letter class) | {list}
\cc | Letter carbon copies (letter class) | {names}
\ps | Letter postscript (letter class)

# Page and line breaking
\newpage | Start a new page
\clearpage | End the page and flush floats
\cleardoublepage | End the page and start on an odd page
\pagebreak | Suggest a page break
\nopagebreak | Forbid a page break
\linebreak | Suggest a line break
\nolinebreak | Forbid a line break
\newline | Start a new line
\noindent | Start a paragraph without indentation
\indent | Start a paragraph with indentation
\par | End the paragraph
\enlargethispage | Make this page taller | {length}
\raggedright | Left-aligned, ragged right text
\raggedleft | Right-aligned, ragged left text
\centering | Center the following text
\raggedbottom | Allow uneven page bottoms
\flushbottom | Make pages the same height
\sloppy | Allow looser line breaking
\fussy | Use strict line breaking
\hyphenation | Declare hyphenation points | {words}
\twocolumn | Switch to two columns
\onecolumn | Switch to one column
\samepage | Keep material on one page
\centerline | Center a single line | {text}

# Spacing
\vspace | Vertical space | {length}
\vspace* | Vertical space that is kept at a page break | {length}
\hspace | Horizontal space | {length}
\hspace* | Horizontal space that is kept at a line break | {length}
\vfill | Stretchable vertical space
\hfill | Stretchable horizontal space
\hrulefill | Horizontal rule that fills the space
\dotfill | Dots that fill the space
\smallskip | Small vertical skip
\medskip | Medium vertical skip
\bigskip | Large vertical skip
\phantom | Space of the text, but invisible | {text}
\hphantom | Width of the text, but invisible | {text}
\vphantom | Height of the text, but invisible | {text}
\null | Empty box
\strut | Invisible line-height box
\quad | One em of space
\qquad | Two em of space
\enspace | Half an em of space
\thinspace | Thin space
\negthinspace | Negative thin space
\stretch | Stretchable length factor | {factor}
\bigskipamount | Length of a big skip
\medskipamount | Length of a medium skip
\smallskipamount | Length of a small skip

# Fonts and sizes
\textrm | Roman text | {text}
\textsf | Sans serif text | {text}
\textsc | Small capitals text | {text}
\textsl | Slanted text | {text}
\textup | Upright text | {text}
\textmd | Medium weight text | {text}
\textnormal | Document font text | {text}
\textsuperscript | Superscript text | {text}
\textsubscript | Subscript text | {text}
\bfseries | Bold series declaration
\mdseries | Medium series declaration
\itshape | Italic shape declaration
\slshape | Slanted shape declaration
\scshape | Small capitals shape declaration
\upshape | Upright shape declaration
\rmfamily | Roman family declaration
\sffamily | Sans serif family declaration
\ttfamily | Typewriter family declaration
\normalfont | Reset to the document font
\em | Emphasis declaration
\tiny | Tiny font size
\scriptsize | Script font size
\footnotesize | Footnote font size
\small | Small font size
\normalsize | Normal font size
\large | Large font size
\Large | Larger font size
\LARGE | Very large font size
\huge | Huge font size
\Huge | Largest font size
\fontsize | Set the font size and line spacing | {size}{baselineskip}
\selectfont | Apply font changes
\fontfamily | Set the font family | {family}
\fontseries | Set the font series | {series}
\fontshape | Set the font shape | {shape}
\usefont | Select a font | {encoding}{family}{series}{shape}
\linespread | Set the line spread factor | {factor}

# Counters and lengths
\setcounter | Set a counter | {counter}{value}
\addtocounter | Add to a counter | {counter}{value}
\stepcounter | Increment a counter | {counter}
\refstepcounter | Increment a counter and make it referable | {counter}
\newcounter | Create a counter | {counter}
\value | Value of a counter | {counter}
\arabic | Counter as arabic numerals | {counter}
\roman | Counter as lowercase roman numerals | {counter}
\Roman | Counter as uppercase roman numerals | {counter}
\alph | Counter as lowercase letters | {counter}
\Alph | Counter as uppercase letters | {counter}
\fnsymbol | Counter as footnote symbols | {counter}
\counterwithin | Reset a counter within another (LaTeX 2021 or chngcntr) | {counter}{within}
\counterwithout | Stop resetting a counter within another (LaTeX 2021 or chngcntr) | {counter}{within}
\setlength | Set a length | {\length}{value}
\addtolength | Add to a length | {\length}{value}
\newlength | Create a length | {\length}
\settowidth | Set a length to the width of text | {\length}{text}
\settoheight | Set a length to the height of text | {\length}{text}
\settodepth | Set a length to the depth of text | {\length}{text}
\thepage | Current page number
\thesection | Current section number
\thesubsection | Current subsection number
\thechapter | Current chapter number
\thefigure | Current figure number
\thetable | Current table number
\theequation | Current equation number
\thefootnote | Current footnote number
\parindent | Length: paragraph indentation
\parskip | Length: space between paragraphs
\baselineskip | Length: distance between baselines
\textwidth | Length: width of the text block
\textheight | Length: height of the text block
\linewidth | Length: width of the current line
\columnwidth | Length: width of a column
\paperwidth | Length: width of the paper
\paperheight | Length: height of the paper
\topmargin | Length: top margin
\oddsidemargin | Length: margin on odd pages
\evensidemargin | Length: margin on even pages
\marginparwidth | Length: width of margin notes
\marginparsep | Length: space before margin notes
\headheight | Length: height of the header
\headsep | Length: space below the header
\footskip | Length: distance to the footer
\columnsep | Length: space between columns
\columnseprule | Length: width of the rule between columns
\tabcolsep | Length: half the space between table columns
\arraycolsep | Length: half the space between array columns
\arrayrulewidth | Length: width of table rules
\doublerulesep | Length: space between double rules
\fboxsep | Length: padding of \fbox
\fboxrule | Length: line width of \fbox
\itemsep | Length: space between list items
\parsep | Length: space between list paragraphs
\topsep | Length: space above and below a list
\partopsep | Length: extra space above a list after a blank line
\labelsep | Length: space after a list label
\labelwidth | Length: width of a list label
\leftmargin | Length: left list margin
\rightmargin | Length: right list margin
\itemindent | Length: indent of the first list line
\listparindent | Length: paragraph indent inside lists
\textfloatsep | Length: space around floats at page top or bottom
\floatsep | Length: space between floats
\intextsep | Length: space around in-text floats
\abovecaptionskip | Length: space above captions
\belowcaptionskip | Length: space below captions
\unitlength | Length: unit of the picture environment
\arraystretch | Row height factor for tables and arrays
\topfraction | Largest page fraction for floats at the top
\bottomfraction | Largest page fraction for floats at the bottom
\textfraction | Smallest page fraction for text
\floatpagefraction | Smallest fill of a float page

# Definitions
\newcommand | Define a command | {\command}{definition}
\newcommand* | Define a command that takes no paragraphs | {\command}{definition}
\renewcommand | Redefine a command | {\command}{definition}
\renewcommand* | Redefine a command that takes no paragraphs | {\command}{definition}
\providecommand | Define a command if it does not exist | {\command}{definition}
\providecommand* | Define a command if missing, no paragraphs | {\command}{definition}
\DeclareRobustCommand | Define a robust command | {\command}{definition}
\newenvironment | Define an environment | {name}{begin code}{end code}
\renewenvironment | Redefine an environment | {name}{begin code}{end code}
\newtheorem | Define a theorem-like environment | {name}{title}
\NewDocumentCommand | Define a command with xparse argument types (LaTeX 2020 or xparse) | {\command}{arguments}{definition}
\RenewDocumentCommand | Redefine a command with xparse argument types (LaTeX 2020 or xparse) | {\command}{arguments}{definition}
\ProvideDocumentCommand | Define a command if missing, xparse types (LaTeX 2020 or xparse) | {\command}{arguments}{definition}
\DeclareDocumentCommand | Define or overwrite a command, xparse types (LaTeX 2020 or xparse) | {\command}{arguments}{definition}
\NewDocumentEnvironment | Define an environment with xparse argument types (LaTeX 2020 or xparse) | {name}{arguments}{begin code}{end code}
\RenewDocumentEnvironment | Redefine an environment with xparse types (LaTeX 2020 or xparse) | {name}{arguments}{begin code}{end code}
\IfNoValueTF | Test for a missing optional argument (LaTeX 2020 or xparse) | {argument}{true}{false}
\IfValueTF | Test for a given optional argument (LaTeX 2020 or xparse) | {argument}{true}{false}
\IfBooleanTF | Test for a starred argument (LaTeX 2020 or xparse) | {argument}{true}{false}
\makeatletter | Treat @ as a letter
\makeatother | Treat @ as a symbol again
\newif | Define a new conditional
\AtBeginDocument | Run code at the start of the document | {code}
\AtEndDocument | Run code at the end of the document | {code}
\AddToHook | Add code to a hook (LaTeX 2020) | {hook}{code}
\RequirePackage | Load a package from a class or package file | {package}
\PassOptionsToPackage | Pass options to a package loaded later | {options}{package}
\PassOptionsToClass | Pass options to a class loaded later | {options}{class}
\ProvidesPackage | Declare a package file | {name}
\ProvidesClass | Declare a class file | {name}
\LoadClass | Load a class from a class file | {class}
\DeclareOption | Declare a package or class option | {option}{code}
\ProcessOptions | Process the declared options
\typeout | Write a message to the log and terminal | {text}
\begingroup | Open a group
\endgroup | Close a group

#@ etoolbox
\AtBeginEnvironment | Run code at the start of an environment | {environment}{code}
\AtEndEnvironment | Run code at the end of an environment | {environment}{code}
\patchcmd | Patch the definition of a command | {\command}{search}{replace}{success}{failure}
\apptocmd | Append code to a command | {\command}{code}{success}{failure}
\pretocmd | Prepend code to a command | {\command}{code}{success}{failure}
\robustify | Make a command robust | {\command}
\newtoggle | Create a toggle | {name}
\settoggle | Set a toggle | {name}{value}
\toggletrue | Set a toggle to true | {name}
\togglefalse | Set a toggle to false | {name}
\iftoggle | Test a toggle | {name}{true}{false}
\ifstrequal | Test whether two strings are equal | {string}{string}{true}{false}
\ifblank | Test whether text is blank | {text}{true}{false}
\notblank | Test whether text is not blank | {text}{true}{false}

#@ ifthen
\ifthenelse | Conditional text | {test}{then}{else}
\newboolean | Create a boolean | {name}
\setboolean | Set a boolean | {name}{value}
\equal | String comparison for \ifthenelse | {string}{string}
\boolean | Boolean test for \ifthenelse | {name}

#@ calc
\widthof | Width of text | {text}
\heightof | Height of text | {text}
\depthof | Depth of text | {text}
\totalheightof | Height plus depth of text | {text}

#@
# Boxes and rules
\mbox | Unbreakable box | {text}
\makebox | Box of a given width | [width][position]{text}
\fbox | Framed box | {text}
\framebox | Framed box of a given width | [width][position]{text}
\parbox | Paragraph box | {width}{text}
\raisebox | Raise or lower text | {distance}{text}
\rule | Solid rectangle | {width}{height}
\shortstack | Stack lines of text | {lines}
\sbox | Store text in a box | {\box}{text}
\savebox | Store text in a box | {\box}[width][position]{text}
\newsavebox | Create a box register | {\box}
\usebox | Typeset a stored box | {\box}
\overline | Line over text | {text}
\ensuremath | Typeset in math mode if needed | {math}
\textcircled | Circled text | {text}

# Footnotes and notes
\footnotemark | Footnote mark without text
\footnotetext | Text of a footnote mark | {text}
\marginpar | Margin note | {text}

# Special characters
\ldots | Ellipsis
\dots | Ellipsis, spacing set by context
\LaTeX | The LaTeX logo
\TeX | The TeX logo
\LaTeXe | The LaTeX2e logo
\textbackslash | Backslash character
\textasciitilde | Tilde character
\textasciicircum | Caret character
\textunderscore | Underscore character
\textbar | Vertical bar character
\textless | Less-than character
\textgreater | Greater-than character
\textbraceleft | Left brace character
\textbraceright | Right brace character
\textdollar | Dollar character
\textemdash | Em dash
\textendash | En dash
\textquoteleft | Left single quote
\textquoteright | Right single quote
\textquotedblleft | Left double quote
\textquotedblright | Right double quote
\textregistered | Registered sign
\texttrademark | Trademark sign
\textcopyright | Copyright sign
\textbullet | Bullet
\textperthousand | Per mille sign
\dag | Dagger
\ddag | Double dagger
\copyright | Copyright sign
\pounds | Pound sign
\ss | German sharp s
\ae | Ligature ae
\AE | Ligature AE
\oe | Ligature oe
\OE | Ligature OE
\aa | Angstrom letter a with ring
\AA | Angstrom letter A with ring
\texteuro | Euro sign (textcomp)
\textdegree | Degree sign (textcomp)
\textmu | Micro sign (textcomp)
\textpm | Plus-minus sign (textcomp)
\texttimes | Multiplication sign (textcomp)

# Lists
\labelenumi | Label of first-level enumerate items
\labelenumii | Label of second-level enumerate items
\labelitemi | Label of first-level itemize items
\labelitemii | Label of second-level itemize items
\theenumi | Number of first-level enumerate items
\theenumii | Number of second-level enumerate items
\usecounter | Counter used by a list | {counter}

# Tables
\hline | Horizontal rule in a table
\cline | Partial horizontal rule | {i-j}
\vline | Vertical rule in a table
\multicolumn | Cell spanning several columns | {columns}{alignment}{text}
\tabularnewline | End a table row
\extracolsep | Extra space between columns | {width}
\noalign | Insert material between table rows | {material}
\newcolumntype | Define a column type (array) | {letter}{definition}
\kill | Do not print the tabbing line

# Cross references and bibliography
\nocite | Add a reference without citing it | {keys}
\bibitem | Bibliography entry | [label]{key}
\newblock | Separate parts of a bibliography entry
\includeonly | Only process the listed \include files | {files}
\endinput | Stop reading the current file
\IfFileExists | Test whether a file exists | {file}{true}{false}

# Floats
\suppressfloats | Prevent floats on this page
`);
