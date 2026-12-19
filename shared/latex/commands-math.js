import { parseCommands } from './define.js';

// Math mode commands. Package sections are marked with #@.
export const MATH_COMMANDS = parseCommands(String.raw`
# Greek letters (alpha, beta, gamma, sigma, epsilon, theta, lambda, mu, rho and omega are in commands-base.js)
\delta | Greek delta
\zeta | Greek zeta
\eta | Greek eta
\iota | Greek iota
\kappa | Greek kappa
\nu | Greek nu
\xi | Greek xi
\pi | Greek pi
\tau | Greek tau
\upsilon | Greek upsilon
\phi | Greek phi
\chi | Greek chi
\psi | Greek psi
\varepsilon | Greek epsilon, variant form
\vartheta | Greek theta, variant form
\varpi | Greek pi, variant form
\varrho | Greek rho, variant form
\varsigma | Greek final sigma
\varphi | Greek phi, variant form
\Gamma | Greek capital gamma
\Delta | Greek capital delta
\Theta | Greek capital theta
\Lambda | Greek capital lambda
\Xi | Greek capital xi
\Pi | Greek capital pi
\Sigma | Greek capital sigma
\Upsilon | Greek capital upsilon
\Phi | Greek capital phi
\Psi | Greek capital psi
\Omega | Greek capital omega
#@ amssymb
\varkappa | Greek kappa, variant form
\digamma | Greek digamma
\beth | Hebrew beth
\gimel | Hebrew gimel
\daleth | Hebrew daleth
#@ amsmath
\varGamma | Italic capital gamma
\varDelta | Italic capital delta
\varTheta | Italic capital theta
\varLambda | Italic capital lambda
\varXi | Italic capital xi
\varPi | Italic capital pi
\varSigma | Italic capital sigma
\varUpsilon | Italic capital upsilon
\varPhi | Italic capital phi
\varPsi | Italic capital psi
\varOmega | Italic capital omega
#@

# Letter-like symbols
\hbar | Reduced Planck constant
\ell | Script lowercase l
\imath | Dotless i
\jmath | Dotless j
\aleph | Hebrew aleph
\wp | Weierstrass p
\Re | Real part
\Im | Imaginary part
\infty | Infinity
\emptyset | Empty set
\prime | Prime
\angle | Angle
\surd | Radical sign
\top | Top element
\bot | Bottom element
\forall | For all
\exists | There exists
\neg | Logical not
\lnot | Logical not
\flat | Flat sign
\natural | Natural sign
\sharp | Sharp sign
\clubsuit | Club suit
\diamondsuit | Diamond suit
\heartsuit | Heart suit
\spadesuit | Spade suit
\triangle | Triangle
\backslash | Backslash
\mathbb | Blackboard bold (amssymb) | {letters}
\mathcal | Calligraphic letters | {letters}
\mathit | Math italic | {text}
\mathsf | Math sans serif | {text}
\mathtt | Math typewriter | {text}
\mathnormal | Normal math italic | {text}
#@ amssymb
\Box | Square box
\Diamond | Diamond
\nexists | There does not exist
\varnothing | Empty set, slashed
\hslash | Planck constant over two pi
\mho | Inverted ohm
\eth | Icelandic eth
\Bbbk | Blackboard bold k
\complement | Complement
\Finv | Turned capital F
\Game | Turned capital G
\circledS | Circled S
\bigstar | Big star
\lozenge | Lozenge
\blacklozenge | Filled lozenge
\square | Square
\blacksquare | Filled square
\blacktriangle | Filled triangle up
\blacktriangledown | Filled triangle down
\triangledown | Triangle down
\measuredangle | Measured angle
\sphericalangle | Spherical angle
\backprime | Backward prime
\vartriangle | Small triangle
\checkmark | Check mark
\maltese | Maltese cross
\therefore | Therefore
\because | Because
\mathfrak | Fraktur letters | {letters}
#@ amsmath
\boldsymbol | Bold math symbol | {symbol}
\pmb | Poor man's bold | {symbol}
\text | Text inside math | {text}
\operatorname | Math operator name | {name}
\operatorname* | Math operator name with limits | {name}
#@ bm
\bm | Bold math | {symbol}
#@ mathrsfs
\mathscr | Script letters | {letters}
#@ bbm
\mathbbm | Blackboard bold, including digits | {letters}
#@ dsfont
\mathds | Double-stroke letters | {letters}
#@

# Big operators and functions
\prod | Product
\coprod | Coproduct
\oint | Contour integral
\bigcup | Big union
\bigcap | Big intersection
\bigsqcup | Big square union
\bigvee | Big logical or
\bigwedge | Big logical and
\bigoplus | Big circled plus
\bigotimes | Big circled times
\bigodot | Big circled dot
\biguplus | Big multiset union
\lim | Limit
\limsup | Limit superior
\liminf | Limit inferior
\max | Maximum
\min | Minimum
\sup | Supremum
\inf | Infimum
\arg | Argument
\det | Determinant
\dim | Dimension
\gcd | Greatest common divisor
\hom | Homomorphisms
\ker | Kernel
\Pr | Probability
\deg | Degree
\exp | Exponential
\log | Logarithm
\ln | Natural logarithm
\lg | Base-ten logarithm
\sin | Sine
\cos | Cosine
\tan | Tangent
\cot | Cotangent
\sec | Secant
\csc | Cosecant
\sinh | Hyperbolic sine
\cosh | Hyperbolic cosine
\tanh | Hyperbolic tangent
\coth | Hyperbolic cotangent
\arcsin | Inverse sine
\arccos | Inverse cosine
\arctan | Inverse tangent
\bmod | Binary modulo operator
\pmod | Modulo in parentheses | {n}
\limits | Put limits above and below
\nolimits | Put limits beside
\displaylimits | Use the default limit placement
#@ amsmath
\iint | Double integral
\iiint | Triple integral
\iiiint | Quadruple integral
\idotsint | Integral with dots
\varlimsup | Limit superior with overline
\varliminf | Limit inferior with underline
\varinjlim | Direct limit
\varprojlim | Inverse limit
\injlim | Injective limit
\projlim | Projective limit
\mod | Modulo with space
\pod | Parenthesised remainder | {n}
\substack | Several lines as a limit | {lines}
\sideset | Put sub and superscripts on the sides of an operator | {left scripts}{right scripts}
#@

# Fractions, roots, accents
\hat | Hat accent | {symbol}
\tilde | Tilde accent | {symbol}
\bar | Bar accent | {symbol}
\vec | Vector arrow accent | {symbol}
\dot | Dot accent | {symbol}
\ddot | Double dot accent | {symbol}
\acute | Acute accent | {symbol}
\grave | Grave accent | {symbol}
\check | Check accent | {symbol}
\breve | Breve accent | {symbol}
\mathring | Ring accent | {symbol}
\widehat | Wide hat | {expression}
\widetilde | Wide tilde | {expression}
\overrightarrow | Arrow over an expression | {expression}
\overleftarrow | Left arrow over an expression | {expression}
\overbrace | Brace over an expression | {expression}
\underbrace | Brace under an expression | {expression}
\stackrel | Put a symbol above a relation | {above}{relation}
\not | Negate the next relation
\smash | Typeset with zero height | {text}
#@ amsmath
\dfrac | Display-style fraction | {numerator}{denominator}
\tfrac | Text-style fraction | {numerator}{denominator}
\cfrac | Continued fraction | {numerator}{denominator}
\binom | Binomial coefficient | {n}{k}
\dbinom | Display-style binomial | {n}{k}
\tbinom | Text-style binomial | {n}{k}
\genfrac | General fraction | {left}{right}{thickness}{style}{numerator}{denominator}
\dddot | Triple dot accent | {symbol}
\ddddot | Quadruple dot accent | {symbol}
\overleftrightarrow | Double arrow over an expression | {expression}
\underleftarrow | Left arrow under an expression | {expression}
\underrightarrow | Right arrow under an expression | {expression}
\underleftrightarrow | Double arrow under an expression | {expression}
\overset | Put a symbol above another | {above}{base}
\underset | Put a symbol below another | {below}{base}
\xrightarrow | Extensible right arrow with text | {text}
\xleftarrow | Extensible left arrow with text | {text}
\boxed | Box around a formula | {formula}
\hdotsfor | Row of dots across columns | {columns}
#@ mathtools
\xRightarrow | Extensible double right arrow | {text}
\xLeftarrow | Extensible double left arrow | {text}
\xleftrightarrow | Extensible double-headed arrow | {text}
\xLeftrightarrow | Extensible double-headed double arrow | {text}
\xhookrightarrow | Extensible hooked right arrow | {text}
\xhookleftarrow | Extensible hooked left arrow | {text}
\xmapsto | Extensible maps-to arrow | {text}
\splitfrac | Fraction part split over two lines | {first}{second}
\splitdfrac | Display fraction part split over two lines | {first}{second}
\underbracket | Bracket under an expression | {expression}
\overbracket | Bracket over an expression | {expression}
\mathclap | Centered text of zero width | {text}
\mathllap | Text overlapping to the left | {text}
\mathrlap | Text overlapping to the right | {text}
\prescript | Scripts before a symbol | {superscript}{subscript}{base}
\coloneqq | Colon-equals sign
\eqqcolon | Equals-colon sign
\Aboxed | Box around an aligned formula | {formula}
\MoveEqLeft | Flush the first line of a split equation left
\mathtoolsset | Set mathtools options | {options}
\DeclarePairedDelimiter | Define a delimiter pair command | {\command}{left}{right}
\shortintertext | Text between aligned lines, with less space | {text}
#@ cancel
\cancel | Strike through | {expression}
\bcancel | Strike through backwards | {expression}
\xcancel | Cross out | {expression}
\cancelto | Cancel to a value | {value}{expression}
#@ nicefrac
\nicefrac | Slanted fraction | {numerator}{denominator}
#@ braket
\bra | Bra vector | {symbol}
\ket | Ket vector | {symbol}
#@

# Operators and relations
\pm | Plus or minus
\mp | Minus or plus
\times | Multiplication sign
\div | Division sign
\ast | Asterisk operator
\star | Star operator
\circ | Composition circle
\bullet | Bullet operator
\cdot | Centered dot
\cap | Intersection
\cup | Union
\uplus | Multiset union
\sqcap | Square intersection
\sqcup | Square union
\vee | Logical or
\wedge | Logical and
\lor | Logical or
\land | Logical and
\setminus | Set difference
\wr | Wreath product
\oplus | Circled plus
\ominus | Circled minus
\otimes | Circled times
\oslash | Circled slash
\odot | Circled dot
\bigcirc | Big circle
\dagger | Dagger operator
\ddagger | Double dagger operator
\amalg | Coproduct sign
\triangleleft | Triangle left
\triangleright | Triangle right
\bigtriangleup | Big triangle up
\bigtriangledown | Big triangle down
\leq | Less than or equal
\le | Less than or equal
\geq | Greater than or equal
\ge | Greater than or equal
\neq | Not equal
\ne | Not equal
\equiv | Equivalent
\approx | Approximately equal
\sim | Similar
\simeq | Similar or equal
\cong | Congruent
\propto | Proportional to
\ll | Much less than
\gg | Much greater than
\subset | Subset
\supset | Superset
\subseteq | Subset or equal
\supseteq | Superset or equal
\in | Element of
\ni | Contains as element
\notin | Not an element of
\sqsubseteq | Square subset or equal
\sqsupseteq | Square superset or equal
\prec | Precedes
\succ | Succeeds
\preceq | Precedes or equals
\succeq | Succeeds or equals
\asymp | Asymptotically equal
\doteq | Dot equals
\bowtie | Bowtie
\smile | Smile
\frown | Frown
\perp | Perpendicular
\parallel | Parallel
\mid | Divides
\vdash | Proves
\dashv | Reverse proves
\models | Models
\colon | Colon in a function definition
\ldotp | Period with correct spacing
\cdotp | Centered dot with correct spacing
\cdots | Centered dots
\vdots | Vertical dots
\ddots | Diagonal dots
#@ amsmath
\dotsc | Dots after a comma
\dotsb | Dots between binary operators
\dotsm | Dots between multiplications
\dotsi | Dots between integrals
\dotso | Other dots
#@ mathdots
\iddots | Rising diagonal dots
#@ amssymb
\sqsubset | Square subset
\sqsupset | Square superset
\dotplus | Plus with dot
\smallsetminus | Small set difference
\Cap | Double intersection
\Cup | Double union
\barwedge | Bar wedge
\veebar | Vee with bar
\doublebarwedge | Double bar wedge
\boxminus | Boxed minus
\boxtimes | Boxed times
\boxdot | Boxed dot
\boxplus | Boxed plus
\divideontimes | Divide on times
\ltimes | Left semidirect product
\rtimes | Right semidirect product
\leftthreetimes | Left three times
\rightthreetimes | Right three times
\curlywedge | Curly wedge
\curlyvee | Curly vee
\circleddash | Circled dash
\circledast | Circled asterisk
\circledcirc | Circled circle
\centerdot | Centered dot
\intercal | Intercal
\nmid | Does not divide
\nparallel | Not parallel
\shortmid | Short vertical bar
\shortparallel | Short parallel
\vDash | Satisfies
\Vdash | Forces
\nvdash | Does not prove
\nvDash | Does not satisfy
\leqslant | Less than or equal, slanted
\geqslant | Greater than or equal, slanted
\nleq | Not less than or equal
\ngeq | Not greater than or equal
\lneq | Less than, not equal
\gneq | Greater than, not equal
\leqq | Less than or equal, double bar
\geqq | Greater than or equal, double bar
\lesssim | Less than or similar
\gtrsim | Greater than or similar
\lessgtr | Less than or greater than
\gtrless | Greater than or less than
\eqslantless | Slanted equal or less
\eqslantgtr | Slanted equal or greater
\nless | Not less than
\ngtr | Not greater than
\nsubseteq | Not subset or equal
\nsupseteq | Not superset or equal
\subsetneq | Subset, not equal
\supsetneq | Superset, not equal
\subseteqq | Subset or equal, double bar
\supseteqq | Superset or equal, double bar
\nsim | Not similar
\ncong | Not congruent
\approxeq | Approximately or equal
\thickapprox | Thick approximately equal
\thicksim | Thick similar
\backsim | Reversed similar
\risingdotseq | Rising dots equal
\fallingdotseq | Falling dots equal
\eqcirc | Circle equals
\circeq | Equals with circle
\triangleq | Triangle equals
\lll | Very much less than
\ggg | Very much greater than
\precsim | Precedes or similar
\succsim | Succeeds or similar
\preccurlyeq | Precedes or equals, curly
\succcurlyeq | Succeeds or equals, curly
\curlyeqprec | Curly equal precedes
\curlyeqsucc | Curly equal succeeds
\vartriangleleft | Small triangle left
\vartriangleright | Small triangle right
\trianglelefteq | Triangle left or equal
\trianglerighteq | Triangle right or equal
\varpropto | Proportional to, variant
\between | Between
\pitchfork | Pitchfork
\Subset | Double subset
\Supset | Double superset
#@

# Arrows
\leftarrow | Left arrow
\rightarrow | Right arrow
\to | Right arrow
\gets | Left arrow
\leftrightarrow | Left-right arrow
\Leftarrow | Double left arrow
\Rightarrow | Double right arrow
\Leftrightarrow | Double left-right arrow
\longleftarrow | Long left arrow
\longrightarrow | Long right arrow
\longleftrightarrow | Long left-right arrow
\Longleftarrow | Long double left arrow
\Longrightarrow | Long double right arrow
\Longleftrightarrow | Long double left-right arrow
\mapsto | Maps to
\longmapsto | Long maps to
\hookrightarrow | Hooked right arrow
\hookleftarrow | Hooked left arrow
\uparrow | Up arrow
\downarrow | Down arrow
\updownarrow | Up-down arrow
\Uparrow | Double up arrow
\Downarrow | Double down arrow
\Updownarrow | Double up-down arrow
\nearrow | North-east arrow
\searrow | South-east arrow
\swarrow | South-west arrow
\nwarrow | North-west arrow
\rightharpoonup | Right harpoon up
\rightharpoondown | Right harpoon down
\leftharpoonup | Left harpoon up
\leftharpoondown | Left harpoon down
\rightleftharpoons | Right harpoon over left harpoon
\iff | If and only if
#@ amsmath
\implies | Implies
\impliedby | Is implied by
#@ amssymb
\leadsto | Leads to
\dashrightarrow | Dashed right arrow
\dashleftarrow | Dashed left arrow
\leftrightarrows | Two arrows, left over right
\rightleftarrows | Two arrows, right over left
\rightrightarrows | Two right arrows
\leftleftarrows | Two left arrows
\Rrightarrow | Triple right arrow
\Lleftarrow | Triple left arrow
\twoheadrightarrow | Two-headed right arrow
\twoheadleftarrow | Two-headed left arrow
\rightarrowtail | Right arrow with tail
\leftarrowtail | Left arrow with tail
\curvearrowright | Curved right arrow
\curvearrowleft | Curved left arrow
\circlearrowright | Clockwise circle arrow
\circlearrowleft | Anticlockwise circle arrow
\looparrowright | Right arrow with loop
\looparrowleft | Left arrow with loop
\rightsquigarrow | Right squiggle arrow
\leftrightsquigarrow | Left-right squiggle arrow
\nrightarrow | Not right arrow
\nleftarrow | Not left arrow
\nRightarrow | Not double right arrow
\nLeftarrow | Not double left arrow
\nleftrightarrow | Not left-right arrow
\nLeftrightarrow | Not double left-right arrow
\upuparrows | Two up arrows
\downdownarrows | Two down arrows
\leftrightharpoons | Left harpoon over right harpoon
\Lsh | Left shift arrow
\Rsh | Right shift arrow
\multimap | Multimap
#@

# Delimiters and sizing
\left | Resizable left delimiter
\right | Resizable right delimiter
\middle | Resizable middle delimiter
\big | Big delimiter
\Big | Bigger delimiter
\bigg | Even bigger delimiter
\Bigg | Biggest delimiter
\bigl | Big left delimiter
\bigr | Big right delimiter
\bigm | Big middle delimiter
\Bigl | Bigger left delimiter
\Bigr | Bigger right delimiter
\Bigm | Bigger middle delimiter
\biggl | Even bigger left delimiter
\biggr | Even bigger right delimiter
\biggm | Even bigger middle delimiter
\Biggl | Biggest left delimiter
\Biggr | Biggest right delimiter
\Biggm | Biggest middle delimiter
\lbrace | Left brace
\rbrace | Right brace
\langle | Left angle bracket
\rangle | Right angle bracket
\lceil | Left ceiling
\rceil | Right ceiling
\lfloor | Left floor
\rfloor | Right floor
\lbrack | Left bracket
\rbrack | Right bracket
\vert | Vertical bar
\Vert | Double vertical bar
\mathopen | Treat as an opening symbol | {symbol}
\mathclose | Treat as a closing symbol | {symbol}
\mathrel | Treat as a relation | {symbol}
\mathbin | Treat as a binary operator | {symbol}
\mathop | Treat as a large operator | {symbol}
\mathord | Treat as an ordinary symbol | {symbol}
\mathpunct | Treat as punctuation | {symbol}
\mathinner | Treat as an inner symbol | {symbol}
\mathstrut | Strut of parenthesis height
#@ amsmath
\lvert | Left vertical bar
\rvert | Right vertical bar
\lVert | Left double vertical bar
\rVert | Right double vertical bar
#@ amssymb
\ulcorner | Upper left corner
\urcorner | Upper right corner
\llcorner | Lower left corner
\lrcorner | Lower right corner
#@

# Style and spacing in math
\displaystyle | Display math style
\textstyle | Text math style
\scriptstyle | Script math style
\scriptscriptstyle | Scriptscript math style
#@ amsmath
\medspace | Medium math space
\thickspace | Thick math space
\negmedspace | Negative medium math space
\negthickspace | Negative thick math space
\mspace | Math space in mu units | {length}
\tag | Set the equation tag | {text}
\tag* | Set the equation tag without parentheses | {text}
\notag | Suppress the equation number
\nonumber | Suppress the equation number
\intertext | Text between aligned lines | {text}
\allowdisplaybreaks | Allow page breaks inside displays
\displaybreak | Suggest a page break in a display
\raisetag | Move the equation number | {length}
\numberwithin | Number equations within sections | {counter}{within}
\DeclareMathOperator | Define a math operator | {\operator}{text}
\DeclareMathOperator* | Define a math operator with limits | {\operator}{text}
#@ amsthm
\theoremstyle | Set the theorem style | {style}
\newtheorem* | Define an unnumbered theorem-like environment | {name}{title}
\qedhere | Place the end-of-proof symbol here
\qedsymbol | The end-of-proof symbol
#@
`);
