; Puts back Windows' lid action when a Moly that held it ended without doing so. Updates run this
; uninstaller too, so it only restores, and its exit code is never checked: the uninstall goes on.
!macro customUnInstall
  System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", t "1")'
  ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "$INSTDIR\resources\app\out\main\lid-watchdog.js" --restore' $0
  System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", n)'
  ClearErrors
!macroend
