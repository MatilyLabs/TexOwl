; NSIS installer hooks for TexOwl.
; Windows cannot overwrite a running program. If an older TexOwl is still
; running (or left its backend behind), stop the backend and the TeX tools
; it started before any files are written.

!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /T /IM texowl-node.exe'
  Sleep 800
!macroend

; File types (installMode is currentUser, so SHCTX is HKCU):
;
; - .tex and .ltx (ProgID "LaTeX document") and .bib (ProgID "TexOwl.bib")
;   are registered by Tauri from bundle.fileAssociations in
;   tauri.windows.conf.json: TexOwl becomes their default where the user has
;   not chosen another app. Windows keeps a choice the user made ("Open with"
;   > "Always", or Settings > Default apps) and no installer can change it;
;   the user then picks TexOwl once in "Open with" or in Settings.
; - .sty and .cls (ProgIDs "TexOwl.sty", "TexOwl.cls") are registered here,
;   offered in "Open with" and made the default only when no program has
;   claimed the extension (a .cls file may also be a Visual Basic class).
; - Each ProgID gets its own icon, installed in $INSTDIR\filetypes as bundle
;   resources. Tauri points DefaultIcon at texowl.exe; it is replaced here.

; A TexOwl file type for an extension TexOwl offers but does not take over.
!macro TEXOWL_OFFER_TYPE EXT PROGID NAME
  WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${NAME}"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" "$\"$INSTDIR\filetypes\${EXT}.ico$\",0"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" "$\"$INSTDIR\texowl.exe$\" $\"%1$\""
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${PROGID}" ""
  ; HKCR is the merged view of the user's and the machine's classes.
  ReadRegStr $R1 HKCR ".${EXT}" ""
  ${If} $R1 == ""
    WriteRegStr SHCTX "Software\Classes\.${EXT}" "" "${PROGID}"
  ${EndIf}
!macroend

; Remove what TEXOWL_OFFER_TYPE wrote, and nothing that belongs to others.
!macro TEXOWL_REMOVE_TYPE EXT PROGID
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${PROGID}"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.${EXT}\OpenWithProgids"
  ReadRegStr $R1 SHCTX "Software\Classes\.${EXT}" ""
  ${If} $R1 == "${PROGID}"
    DeleteRegValue SHCTX "Software\Classes\.${EXT}" ""
  ${EndIf}
  DeleteRegKey /ifempty SHCTX "Software\Classes\.${EXT}"
  DeleteRegKey SHCTX "Software\Classes\${PROGID}"
!macroend

; The registration below also lists TexOwl in Settings > Apps > Default apps,
; so people can make it the default there.
!macro NSIS_HOOK_POSTINSTALL
  Push $R1
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities" "ApplicationName" "TexOwl"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities" "ApplicationDescription" "Free, offline LaTeX editor"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities" "ApplicationIcon" "$INSTDIR\texowl.exe,0"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities\FileAssociations" ".tex" "LaTeX document"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities\FileAssociations" ".ltx" "LaTeX document"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities\FileAssociations" ".bib" "TexOwl.bib"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities\FileAssociations" ".sty" "TexOwl.sty"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities\FileAssociations" ".cls" "TexOwl.cls"
  WriteRegStr SHCTX "Software\RegisteredApplications" "TexOwl" "Software\Matily\TexOwl\Capabilities"

  ; File-type icons for the ProgIDs Tauri created.
  WriteRegStr SHCTX "Software\Classes\LaTeX document\DefaultIcon" "" "$\"$INSTDIR\filetypes\tex.ico$\",0"
  WriteRegStr SHCTX "Software\Classes\TexOwl.bib\DefaultIcon" "" "$\"$INSTDIR\filetypes\bib.ico$\",0"

  ; "Open with" lists, even where another app is the default
  WriteRegStr SHCTX "Software\Classes\.tex\OpenWithProgids" "LaTeX document" ""
  WriteRegStr SHCTX "Software\Classes\.ltx\OpenWithProgids" "LaTeX document" ""
  WriteRegStr SHCTX "Software\Classes\.bib\OpenWithProgids" "TexOwl.bib" ""
  !insertmacro TEXOWL_OFFER_TYPE "sty" "TexOwl.sty" "LaTeX style file"
  !insertmacro TEXOWL_OFFER_TYPE "cls" "TexOwl.cls" "LaTeX class file"

  WriteRegStr SHCTX "Software\Classes\Applications\texowl.exe\SupportedTypes" ".tex" ""
  WriteRegStr SHCTX "Software\Classes\Applications\texowl.exe\SupportedTypes" ".ltx" ""
  WriteRegStr SHCTX "Software\Classes\Applications\texowl.exe\SupportedTypes" ".bib" ""
  WriteRegStr SHCTX "Software\Classes\Applications\texowl.exe\SupportedTypes" ".sty" ""
  WriteRegStr SHCTX "Software\Classes\Applications\texowl.exe\SupportedTypes" ".cls" ""
  WriteRegStr SHCTX "Software\Classes\Applications\texowl.exe" "FriendlyAppName" "TexOwl"
  Pop $R1
  ; Ask Explorer to pick up the new associations and icons
  ; (SHCNE_ASSOCCHANGED, SHCNF_FLUSH).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /T /IM texowl-node.exe'
  Sleep 800
!macroend

; Tauri removes the "LaTeX document" and "TexOwl.bib" ProgIDs (with their
; icons) and restores the previous defaults of .tex, .ltx and .bib.
!macro NSIS_HOOK_POSTUNINSTALL
  Push $R1
  DeleteRegValue SHCTX "Software\RegisteredApplications" "TexOwl"
  DeleteRegKey SHCTX "Software\Matily\TexOwl\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\Matily\TexOwl"
  DeleteRegKey /ifempty SHCTX "Software\Matily"
  DeleteRegValue SHCTX "Software\Classes\.tex\OpenWithProgids" "LaTeX document"
  DeleteRegValue SHCTX "Software\Classes\.ltx\OpenWithProgids" "LaTeX document"
  DeleteRegValue SHCTX "Software\Classes\.bib\OpenWithProgids" "TexOwl.bib"
  !insertmacro TEXOWL_REMOVE_TYPE "sty" "TexOwl.sty"
  !insertmacro TEXOWL_REMOVE_TYPE "cls" "TexOwl.cls"
  DeleteRegKey SHCTX "Software\Classes\Applications\texowl.exe"
  Pop $R1
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend
