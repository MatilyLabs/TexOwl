; NSIS installer hooks for TexOwl.
; Windows cannot overwrite a running program. If an older TexOwl is still
; running (or left its backend behind), stop the backend and the TeX tools
; it started before any files are written.

!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /T /IM texowl-node.exe'
  Sleep 800
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /T /IM texowl-node.exe'
  Sleep 800
!macroend
