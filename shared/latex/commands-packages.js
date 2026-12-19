import { parseCommands } from './define.js';

// Commands that come from packages and classes. Each #@ line names the
// package that is added to the detail text of the lines below it.
export const PACKAGE_COMMANDS = parseCommands(String.raw`
#@ graphicx
\graphicspath | Folders searched for images | {{figures/}}
\rotatebox | Rotate content | {angle}{content}
\scalebox | Scale content | {factor}{content}
\resizebox | Resize content to a given size | {width}{height}{content}
\reflectbox | Mirror content | {content}
\DeclareGraphicsExtensions | Image extensions to try | {extensions}
#@ adjustbox
\adjustbox | Adjust a box with key options | {options}{content}
#@ pdfpages
\includepdf | Insert pages of a PDF | {file}
#@ standalone
\includestandalone | Include a standalone document | {file}
#@ subfiles
\subfile | Include a subfile | {file}
#@ import
\import | Include a file from another folder | {folder}{file}
#@ verbatim
\verbatiminput | Insert a file verbatim | {file}
#@ listings
\lstinputlisting | Insert a source file as a listing | {file}
\lstset | Set listing options | {options}
\lstinline | Inline code | {code}
\lstdefinestyle | Define a listing style | {name}{options}
\lstdefinelanguage | Define a listing language | {language}{keywords}
\lstlistoflistings | List of listings
#@ minted
\inputminted | Insert a source file with highlighting | {language}{file}
\mintinline | Inline highlighted code | {language}{code}
\mint | Short highlighted code | {language}{code}
\setminted | Set minted options | {options}
\newminted | Define a minted environment | {language}{options}
\usemintedstyle | Choose a minted style | {style}
#@ hyperref
\hyperref | Link to a label with custom text | [label]{text}
\hypersetup | Set hyperref options | {options}
\nameref | Reference by the name of the section | {label}
\texorpdfstring | Different text for typesetting and PDF bookmarks | {TeX text}{PDF text}
\phantomsection | Anchor for links
\pdfbookmark | Add a PDF bookmark | [level]{text}{name}
\hypertarget | Define a link target | {name}{text}
\hyperlink | Link to a target | {name}{text}
\autopageref | Page reference with a name | {label}
#@ bookmark
\bookmark | Add a PDF bookmark | {title}
#@ url
\urlstyle | Set the URL font style | {style}
\nolinkurl | URL without a link | {url}
#@ varioref
\vref | Reference with page reference when needed | {label}
\vpageref | Page reference when needed | {label}
#@ cleveref
\Cref | Clever reference, capitalised | {labels}
\crefrange | Clever reference to a range | {first}{last}
\Crefrange | Clever reference to a range, capitalised | {first}{last}
\cpageref | Clever page reference | {labels}
\labelcref | Clever reference without a name | {labels}
\crefname | Set the name used in clever references | {type}{singular}{plural}
\Crefname | Set the capitalised name used in clever references | {type}{singular}{plural}
\namecref | Name of the referenced type | {label}
#@ natbib
\citealp | Citation without parentheses | {keys}
\citealt | Citation without parentheses | {keys}
\citenum | Citation number only | {key}
\Citep | Parenthetical citation, capitalised | {keys}
\Citet | Textual citation, capitalised | {keys}
\citetext | Citation with custom text | {text}
\setcitestyle | Set the citation style | {options}
#@ natbib, biblatex
\citeauthor | Author names of a citation | {keys}
\citeyear | Year of a citation | {keys}
\citeyearpar | Year of a citation in parentheses | {keys}
#@ biblatex
\autocite | Citation in the style set by the class | {keys}
\smartcite | Citation that adapts to the context | {keys}
\footcite | Citation as a footnote | {keys}
\fullcite | Full bibliography entry in the text | {key}
\supercite | Superscript citation | {keys}
\citetitle | Title of a cited work | {key}
\printbibliography | Print the bibliography
\printbibheading | Print the bibliography heading
#@ csquotes
\enquote | Quotation marks | {text}
\blockquote | Block quotation | {text}
#@ makeidx
\index | Add an index entry | {entry}
\makeindex | Enable index output
\printindex | Print the index
#@ glossaries
\newglossaryentry | Define a glossary entry | {label}{settings}
\newacronym | Define an acronym | {label}{short}{long}
\gls | Use a glossary entry | {label}
\Gls | Use a glossary entry, capitalised | {label}
\glspl | Use a glossary entry in the plural | {label}
\Glspl | Use a glossary entry in the plural, capitalised | {label}
\acrshort | Short form of an acronym | {label}
\acrlong | Long form of an acronym | {label}
\acrfull | Long and short form of an acronym | {label}
\makeglossaries | Enable glossary output
\printglossaries | Print all glossaries
\printglossary | Print the main glossary
\setglossarystyle | Set the glossary style | {style}
#@ acronym
\acro | Define an acronym | {id}[short]{long}
\ac | Use an acronym | {id}
\acf | Use an acronym in full | {id}
\acs | Short form of an acronym | {id}
\acl | Long form of an acronym | {id}
\acp | Plural of an acronym | {id}
#@ acro
\DeclareAcronym | Define an acronym | {id}{options}
#@ siunitx
\SI | Number with unit | {value}{unit}
\si | Unit | {unit}
\num | Formatted number | {number}
\qty | Quantity: number with unit | {number}{unit}
\unit | Unit | {unit}
\ang | Angle | {angle}
\numlist | List of numbers | {numbers}
\numrange | Range of numbers | {first}{last}
\SIrange | Range of quantities | {first}{last}{unit}
\SIlist | List of quantities | {values}{unit}
\qtyrange | Range of quantities | {first}{last}{unit}
\qtylist | List of quantities | {numbers}{unit}
\sisetup | Set siunitx options | {options}
\DeclareSIUnit | Define a unit | {\unit}{symbol}
\tablenum | Number formatted for table columns | {number}
#@ xcolor
\color | Switch the text colour | {color}
\textcolor | Coloured text | {color}{text}
\colorbox | Text on a coloured background | {color}{text}
\fcolorbox | Text with coloured frame and background | {frame color}{background color}{text}
\pagecolor | Set the page colour | {color}
\definecolor | Define a colour | {name}{model}{specification}
\colorlet | Define a colour from another | {name}{color}
\normalcolor | Return to the default colour
\rowcolors | Alternate row colours in tables | {start row}{odd color}{even color}
#@ colortbl
\rowcolor | Colour of a table row | {color}
\columncolor | Colour of a table column | {color}
\cellcolor | Colour of a table cell | {color}
\arrayrulecolor | Colour of table rules | {color}
#@ booktabs
\toprule | Table rule at the top
\midrule | Table rule in the middle
\bottomrule | Table rule at the bottom
\cmidrule | Partial table rule | {i-j}
\addlinespace | Extra space between table rows
\specialrule | Rule with custom thickness | {width}{above}{below}
#@ multirow
\multirow | Cell spanning several rows | {rows}{width}{text}
#@ makecell
\makecell | Table cell with line breaks | {text}
\thead | Table header cell | {text}
#@ diagbox
\diagbox | Cell split by a diagonal | {first}{second}
#@ tablefootnote
\tablefootnote | Footnote in a table | {text}
#@ threeparttable
\tnote | Table note mark | {mark}
#@ arydshln
\hdashline | Dashed horizontal rule in a table
#@ longtable
\endhead | End of the repeated table head
\endfirsthead | End of the first table head
\endfoot | End of the repeated table foot
\endlastfoot | End of the last table foot
#@ caption
\captionof | Caption outside a float | {type}{text}
\captionsetup | Set caption options | {options}
\ContinuedFloat | Continue the previous float's number
#@ subcaption
\subcaption | Caption of a sub-float | {text}
\subcaptionbox | Boxed content with a sub-caption | {caption}{content}
\subref | Reference to a sub-float | {label}
#@ subfig
\subfloat | Sub-float with a caption | [caption]{content}
#@ float
\floatstyle | Set the float style | {style}
\restylefloat | Apply the style to a float type | {type}
\newfloat | Define a float type | {type}{placement}{extension}
\floatname | Set the name of a float type | {type}{name}
#@ placeins
\FloatBarrier | Keep floats before this point
#@ afterpage
\afterpage | Run code after the current page | {code}
#@ geometry
\geometry | Set page geometry | {options}
\newgeometry | Change page geometry | {options}
\restoregeometry | Restore the page geometry
#@ fancyhdr
\fancyhf | Clear header and footer | {}
\fancyhead | Set header content | [position]{text}
\fancyfoot | Set footer content | [position]{text}
\fancypagestyle | Define a page style | {name}{settings}
\lhead | Left header | {text}
\chead | Centre header | {text}
\rhead | Right header | {text}
\lfoot | Left footer | {text}
\cfoot | Centre footer | {text}
\rfoot | Right footer | {text}
\headrulewidth | Width of the header rule
\footrulewidth | Width of the footer rule
\leftmark | Left running head text
\rightmark | Right running head text
#@ setspace
\singlespacing | Single line spacing
\onehalfspacing | One-and-a-half line spacing
\doublespacing | Double line spacing
\setstretch | Set the line spacing factor | {factor}
#@ titlesec
\titleformat | Format a sectioning command | {\command}{format}{label}{separation}{before code}
\titlespacing | Set the spacing around a sectioning command | {\command}{left}{before}{after}
\titlespacing* | Set the spacing without indenting the next paragraph | {\command}{left}{before}{after}
#@ enumitem
\setlist | Set list options | {options}
#@ soul
\hl | Highlight text | {text}
\st | Strike text through | {text}
\ul | Underline text | {text}
\so | Letterspace text | {text}
\caps | Letterspaced capitals | {text}
#@ ulem
\sout | Strike text out | {text}
\uline | Underline text, breakable | {text}
\uuline | Double underline | {text}
\uwave | Wavy underline | {text}
\xout | Cross text out | {text}
\dashuline | Dashed underline | {text}
#@ ragged2e
\RaggedRight | Ragged right text with hyphenation
\RaggedLeft | Ragged left text with hyphenation
\justifying | Justified text
#@ xspace
\xspace | Add a space unless punctuation follows
#@ lipsum
\lipsum | Dummy text
#@ blindtext
\blindtext | Dummy text
#@ todonotes
\todo | Margin or inline to-do note | {text}
\listoftodos | List of to-do notes
\missingfigure | Placeholder for a missing figure | {text}
#@ babel
\selectlanguage | Switch the language | {language}
\foreignlanguage | Text in another language | {language}{text}
#@ fontspec
\setmainfont | Set the main font | {font}
\setsansfont | Set the sans serif font | {font}
\setmonofont | Set the monospace font | {font}
\newfontfamily | Define a font family command | {\command}{font}
\fontspec | Set the current font | {font}
#@ pifont
\ding | Dingbat symbol | {number}
#@ endnotes
\endnote | Endnote | {text}
\theendnotes | Print the endnotes
#@ algorithm2e
\KwIn | Input of an algorithm | {input}
\KwOut | Output of an algorithm | {output}
\KwData | Data of an algorithm | {data}
\KwResult | Result of an algorithm | {result}
\KwRet | Return keyword | {value}
\KwTo | The word to
\uIf | If without end marker | {condition}{body}
\uElseIf | Else-if without end marker | {condition}{body}
\uElse | Else without end marker | {body}
\eIf | If with an else part | {condition}{then}{else}
\ForEach | For-each loop | {condition}{body}
\lIf | One-line if | {condition}{statement}
\lElse | One-line else | {statement}
\lFor | One-line for | {condition}{statement}
\lForEach | One-line for-each | {condition}{statement}
\lWhile | One-line while | {condition}{statement}
\tcp | Comment at the end of a line | {text}
\tcc | Block comment | {text}
\nl | Numbered line
\SetKwInOut | Define an input or output keyword | {macro}{text}
\SetKwFunction | Define a function name | {macro}{text}
\SetKw | Define a keyword | {macro}{text}
\SetKwProg | Define a procedure block | {macro}{title}{do}{end}
\SetAlgoLined | Draw vertical lines in algorithms
\DontPrintSemicolon | Do not print line-ending semicolons
#@ algorithm2e, algpseudocode
\If | If statement | {condition}
\ElseIf | Else-if branch | {condition}
\Else | Else branch
\For | For loop | {condition}
\ForAll | For-all loop | {condition}
\While | While loop | {condition}
\Repeat | Repeat loop
\Return | Return statement
#@ algpseudocode
\State | Algorithm statement
\Statex | Algorithm statement without a number
\EndIf | End an if statement
\EndFor | End a for loop
\EndWhile | End a while loop
\Until | End a repeat loop | {condition}
\Loop | Infinite loop
\EndLoop | End an infinite loop
\Function | Function block | {name}{parameters}
\EndFunction | End a function block
\Procedure | Procedure block | {name}{parameters}
\EndProcedure | End a procedure block
\Require | Preconditions of an algorithm
\Ensure | Postconditions of an algorithm
\Call | Call a function | {name}{arguments}
\Comment | Comment on a line | {text}
\algrenewcommand | Redefine an algorithmic command | {\command}{definition}
\algnewcommand | Define an algorithmic command | {\command}{definition}
#@ tikz
\tikz | Inline TikZ picture
\draw | Draw a path
\fill | Fill a path
\filldraw | Fill and draw a path
\path | Define a path
\node | Place a node
\coordinate | Define a coordinate
\clip | Clip to a path
\shade | Shade a path
\matrix | Matrix of nodes
\pic | Place a picture
\tikzset | Set TikZ styles | {options}
\usetikzlibrary | Load TikZ libraries | {libraries}
\foreach | Loop over a list
#@ pgfplots
\addplot | Add a plot
\addlegendentry | Add a legend entry | {text}
\pgfplotsset | Set pgfplots options | {options}
\usepgfplotslibrary | Load pgfplots libraries | {libraries}
#@ pgf
\pgfmathsetmacro | Evaluate and store an expression | {\macro}{expression}
\pgfmathparse | Evaluate an expression | {expression}
\pgfmathresult | Result of the last evaluation
#@ tcolorbox
\tcbset | Set tcolorbox options | {options}
\newtcolorbox | Define a coloured box | {name}{options}
\newtcbtheorem | Define a themed box | {name}{title}{options}{prefix}
\tcbuselibrary | Load tcolorbox libraries | {libraries}
\tcbox | Coloured box around inline text | {text}
\tcblower | Switch to the lower part of the box
#@ multicol
\columnbreak | Break to the next column
#@ beamer
\frame | Slide as a command | {content}
\frametitle | Title of the slide | {title}
\framesubtitle | Subtitle of the slide | {subtitle}
\titlepage | Typeset the title page
\pause | Pause the slide here
\only | Show only on the given slides | <overlay>{text}
\uncover | Uncover on the given slides | <overlay>{text}
\visible | Make visible on the given slides | <overlay>{text}
\invisible | Make invisible on the given slides | <overlay>{text}
\onslide | Change the overlay behaviour | <overlay>{text}
\alt | Alternative text on different slides | <overlay>{first}{second}
\alert | Highlight text | {text}
\againframe | Show a frame again | {label}
\usetheme | Set the presentation theme | {theme}
\usecolortheme | Set the colour theme | {theme}
\usefonttheme | Set the font theme | {theme}
\useinnertheme | Set the inner theme | {theme}
\useoutertheme | Set the outer theme | {theme}
\setbeamertemplate | Set a template | {element}
\setbeamercolor | Set a colour | {element}{options}
\setbeamerfont | Set a font | {element}{options}
\setbeameroption | Set a presentation option | {option}
\setbeamersize | Set sizes | {options}
\institute | Institute of the authors | {institute}
\subtitle | Subtitle of the presentation | {subtitle}
\titlegraphic | Graphic on the title page | {content}
\logo | Logo on every slide | {content}
\note | Speaker note | {text}
\beamerbutton | Button | {text}
\beamergotobutton | Button with a goto arrow | {text}
#@ IEEEtran
\IEEEauthorblockN | Author names block | {names}
\IEEEauthorblockA | Author affiliation block | {affiliation}
\IEEEPARstart | Drop-cap start of a paper | {first letter}{rest}
\IEEEoverridecommandlockouts | Allow footnote marks on the title page
`);
