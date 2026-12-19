; NSIS installer hooks for TexOwl.
; Windows cannot overwrite a running program. If an older TexOwl is still
; running (or left its backend behind), stop the backend and the TeX tools
; it started before any files are written.
;
; This file is read near the top of the generated installer, before the
; Modern UI colours and Tauri's own variables ($PassiveMode, $UpdateMode)
; exist. Functions here must not use them; macros may, because a macro is
; only expanded where the hook is inserted, further down.

; ---------------------------------------------------------------------------
; "Open LaTeX files with TexOwl": the program each extension had before.
;
; Tauri keeps it as "<class>_backup" on the extension, but writes that again
; on every install, so after an update it holds TexOwl itself. TexOwl keeps
; its own record instead, written once, before Tauri's association step.
!define TEXOWL_KEY "Software\Matily\TexOwl"
!define TEXOWL_PREVIOUS "Software\Matily\TexOwl\PreviousDefaults"

!macro TEXOWL_REMEMBER_PREVIOUS EXT CLASS
  ClearErrors
  ReadRegStr $R0 SHCTX "${TEXOWL_PREVIOUS}" ".${EXT}"
  ${If} ${Errors}
    ReadRegStr $R0 SHCTX "Software\Classes\.${EXT}" ""
    ${If} $R0 == "${CLASS}"
      ; Already TexOwl's (an update from 1.0.3 or earlier): the backup of
      ; that first install still names the program from before, if any.
      ReadRegStr $R0 SHCTX "Software\Classes\.${EXT}" "${CLASS}_backup"
      ${If} $R0 == "${CLASS}"
        StrCpy $R0 ""
      ${EndIf}
    ${EndIf}
    WriteRegStr SHCTX "${TEXOWL_PREVIOUS}" ".${EXT}" "$R0"
  ${EndIf}
!macroend

; The extension goes back to the program it had before TexOwl, or to none.
!macro TEXOWL_GIVE_BACK EXT CLASS
  ReadRegStr $R0 SHCTX "Software\Classes\.${EXT}" ""
  ${If} $R0 == "${CLASS}"
    ReadRegStr $R1 SHCTX "${TEXOWL_PREVIOUS}" ".${EXT}"
    ${If} $R1 != ""
    ${AndIf} $R1 != "${CLASS}"
      WriteRegStr SHCTX "Software\Classes\.${EXT}" "" "$R1"
    ${Else}
      DeleteRegValue SHCTX "Software\Classes\.${EXT}" ""
    ${EndIf}
  ${EndIf}
!macroend

!macro TEXOWL_CLAIM EXT CLASS
  WriteRegStr SHCTX "Software\Classes\.${EXT}" "" "${CLASS}"
!macroend

; Tauri's uninstaller makes "<class>_backup" the default again; point it at
; the program from before TexOwl, not at TexOwl's own class.
!macro TEXOWL_FIX_BACKUP EXT CLASS
  ReadRegStr $R1 SHCTX "${TEXOWL_PREVIOUS}" ".${EXT}"
  WriteRegStr SHCTX "Software\Classes\.${EXT}" "${CLASS}_backup" "$R1"
!macroend

!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /T /IM texowl-node.exe'
  Sleep 800
  Push $R0
  !insertmacro TEXOWL_REMEMBER_PREVIOUS "tex" "LaTeX document"
  !insertmacro TEXOWL_REMEMBER_PREVIOUS "ltx" "LaTeX document"
  !insertmacro TEXOWL_REMEMBER_PREVIOUS "bib" "TexOwl.bib"
  Pop $R0
!macroend

; A third tick box on the last page: "Open LaTeX files with TexOwl".
;
; The answer is kept (OpenLatexFiles = 1 or 0), because updates run without
; this page and every install registers the file types again.
; Ticked: .tex, .ltx and .bib open with TexOwl. Where the user once chose
; another app, Windows keeps that choice and lets only the user change it, so
; the Default apps page for TexOwl is opened for them.
; Not ticked: they go back to the app they had before; TexOwl stays in
; "Open with".
Var TexOwlDefaultBox

Function TexOwlFinishShow
  ; The finish page is an nsDialogs page; its two own boxes sit at 90u and 110u.
  ${NSD_CreateCheckbox} 120u 130u 195u 10u "Open LaTeX files (.tex, .bib) with TexOwl"
  Pop $TexOwlDefaultBox
  ; Literal colours: this file is read before the Modern UI defines
  ; MUI_TEXTCOLOR and MUI_BGCOLOR (000000 and FFFFFF, as on its own boxes).
  SetCtlColors $TexOwlDefaultBox "000000" "FFFFFF"
  ${NSD_Check} $TexOwlDefaultBox
FunctionEnd

Function TexOwlFinishLeave
  Push $R0
  Push $R1
  ${NSD_GetState} $TexOwlDefaultBox $R0
  ${If} $R0 == ${BST_CHECKED}
    WriteRegStr SHCTX "${TEXOWL_KEY}" "OpenLatexFiles" "1"
    !insertmacro TEXOWL_CLAIM "tex" "LaTeX document"
    !insertmacro TEXOWL_CLAIM "ltx" "LaTeX document"
    !insertmacro TEXOWL_CLAIM "bib" "TexOwl.bib"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
    ; Ask Windows which program a double-click on a .tex file starts; it
    ; knows about the user's own choice, wherever it keeps it.
    System::Call 'shlwapi::AssocQueryStringW(i 0, i 2, w ".tex", w "open", w .R1, *i ${NSIS_MAX_STRLEN}) i .R0'
    StrCpy $R1 $R1 "" -10
    ${If} $R0 != 0
    ${OrIf} $R1 != "texowl.exe"
      ExecShell "open" "ms-settings:defaultapps?registeredAppUser=TexOwl"
    ${EndIf}
  ${Else}
    WriteRegStr SHCTX "${TEXOWL_KEY}" "OpenLatexFiles" "0"
    !insertmacro TEXOWL_GIVE_BACK "tex" "LaTeX document"
    !insertmacro TEXOWL_GIVE_BACK "ltx" "LaTeX document"
    !insertmacro TEXOWL_GIVE_BACK "bib" "TexOwl.bib"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
  ${EndIf}
  Pop $R1
  Pop $R0
FunctionEnd

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW TexOwlFinishShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE TexOwlFinishLeave
!macroend

; File types (installMode is currentUser, so SHCTX is HKCU):
;
; - .tex and .ltx (ProgID "LaTeX document") and .bib (ProgID "TexOwl.bib")
;   are registered by Tauri from bundle.fileAssociations in
;   tauri.windows.conf.json, on every install. The kept answer to the tick
;   box is applied straight after (below). Windows keeps a choice the user
;   made ("Open with" > "Always", or Settings > Default apps) and no
;   installer can change it; the user then picks TexOwl once there.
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
  Push $R0
  Push $R1
  WriteRegStr SHCTX "${TEXOWL_KEY}\Capabilities" "ApplicationName" "TexOwl"
  WriteRegStr SHCTX "${TEXOWL_KEY}\Capabilities" "ApplicationDescription" "Free, offline LaTeX editor"
  WriteRegStr SHCTX "${TEXOWL_KEY}\Capabilities" "ApplicationIcon" "$INSTDIR\texowl.exe,0"
  WriteRegStr SHCTX "${TEXOWL_KEY}\Capabilities\FileAssociations" ".tex" "LaTeX document"
  WriteRegStr SHCTX "${TEXOWL_KEY}\Capabilities\FileAssociations" ".ltx" "LaTeX document"
  WriteRegStr SHCTX "${TEXOWL_KEY}\Capabilities\FileAssociations" ".bib" "TexOwl.bib"
  WriteRegStr SHCTX "${TEXOWL_KEY}\Capabilities\FileAssociations" ".sty" "TexOwl.sty"
  WriteRegStr SHCTX "${TEXOWL_KEY}\Capabilities\FileAssociations" ".cls" "TexOwl.cls"
  WriteRegStr SHCTX "Software\RegisteredApplications" "TexOwl" "${TEXOWL_KEY}\Capabilities"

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

  !insertmacro TEXOWL_FIX_BACKUP "tex" "LaTeX document"
  !insertmacro TEXOWL_FIX_BACKUP "ltx" "LaTeX document"
  !insertmacro TEXOWL_FIX_BACKUP "bib" "TexOwl.bib"

  ; Apply the kept answer to the tick box. Updates never show the page, so
  ; without this every update would take the file types back.
  ReadRegStr $R0 SHCTX "${TEXOWL_KEY}" "OpenLatexFiles"
  ${If} $R0 == "0"
    !insertmacro TEXOWL_GIVE_BACK "tex" "LaTeX document"
    !insertmacro TEXOWL_GIVE_BACK "ltx" "LaTeX document"
    !insertmacro TEXOWL_GIVE_BACK "bib" "TexOwl.bib"
  ${ElseIf} $R0 == ""
    ; Never asked: a first install (the page asks next) or an update from
    ; 1.0.3, which already opened .tex files. .bib is new and is not taken
    ; over without asking.
    !insertmacro TEXOWL_GIVE_BACK "bib" "TexOwl.bib"
  ${EndIf}
  Pop $R1
  Pop $R0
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
  DeleteRegKey SHCTX "${TEXOWL_KEY}\Capabilities"
  ; An update keeps the record and the answer; a real uninstall forgets them.
  ${If} $UpdateMode <> 1
    DeleteRegKey SHCTX "${TEXOWL_PREVIOUS}"
    DeleteRegValue SHCTX "${TEXOWL_KEY}" "OpenLatexFiles"
  ${EndIf}
  DeleteRegKey /ifempty SHCTX "${TEXOWL_KEY}"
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
