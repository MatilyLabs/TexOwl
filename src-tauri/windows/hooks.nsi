; NSIS installer hooks for TexOwl.
; Windows cannot overwrite a running program. If an older TexOwl is still
; running (or left its backend behind), stop the backend and the TeX tools
; it started before any files are written.

!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /T /IM texowl-node.exe'
  Sleep 800
!macroend

; The installer registers .tex and .ltx with TexOwl ("Open with", and the
; default when no other app was chosen). These keys also list TexOwl in
; Settings > Apps > Default apps, so people can make it the default there;
; Windows lets only the user change an existing default.
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities" "ApplicationName" "TexOwl"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities" "ApplicationDescription" "Free, offline LaTeX editor"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities" "ApplicationIcon" "$INSTDIR\texowl.exe,0"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities\FileAssociations" ".tex" "LaTeX document"
  WriteRegStr SHCTX "Software\Matily\TexOwl\Capabilities\FileAssociations" ".ltx" "LaTeX document"
  WriteRegStr SHCTX "Software\RegisteredApplications" "TexOwl" "Software\Matily\TexOwl\Capabilities"
  ; "Open with" list for .tex, even where another app is the default
  WriteRegStr SHCTX "Software\Classes\.tex\OpenWithProgids" "LaTeX document" ""
  WriteRegStr SHCTX "Software\Classes\.ltx\OpenWithProgids" "LaTeX document" ""
  WriteRegStr SHCTX "Software\Classes\Applications\texowl.exe\SupportedTypes" ".tex" ""
  WriteRegStr SHCTX "Software\Classes\Applications\texowl.exe\SupportedTypes" ".ltx" ""
  WriteRegStr SHCTX "Software\Classes\Applications\texowl.exe" "FriendlyAppName" "TexOwl"
  ; Ask Explorer to pick up the new association.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /T /IM texowl-node.exe'
  Sleep 800
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\RegisteredApplications" "TexOwl"
  DeleteRegKey SHCTX "Software\Matily\TexOwl\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\Matily\TexOwl"
  DeleteRegKey /ifempty SHCTX "Software\Matily"
  DeleteRegValue SHCTX "Software\Classes\.tex\OpenWithProgids" "LaTeX document"
  DeleteRegValue SHCTX "Software\Classes\.ltx\OpenWithProgids" "LaTeX document"
  DeleteRegKey SHCTX "Software\Classes\Applications\texowl.exe"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
