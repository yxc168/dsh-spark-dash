; SparkDSH — one offline installer: official DSH + the spark-dash plugin, no network.
;
; Build (macOS or Windows, NSIS 3.x):
;   makensis installer.offline.nsi
;
; Payload: the official DSH installer, the plugin tarball, and bootstrap.ps1.

Unicode true
!define PRODUCT "SparkDSH"
!define COMPANY "cangjiyuncang"
!define APP_EXE "DeepSeek Harness.exe"
Name "${PRODUCT}"
OutFile "SparkDSH-Setup-0.21.0.exe"
InstallDir "$TEMP\SparkDSH-setup"
RequestExecutionLevel user
SetCompressor /SOLID lzma

Page instfiles

Section "install"
  SetOutPath "$TEMP\SparkDSH-setup"

  ; 1. the official installer (NSIS: /S is silent)
  File "dsh-latest-windows-x64.exe"
  DetailPrint "Installing DeepSeek Harness..."
  ExecWait '"$TEMP\SparkDSH-setup\dsh-latest-windows-x64.exe" /S' $0
  DetailPrint "Official installer exited with $0"

  ; 2. the plugin, from the payload inside this setup file
  File "payload\plugin.tgz"
  File "payload\bootstrap.ps1"
  DetailPrint "Installing the Spark Manager plugin..."
  ExecWait 'powershell -NoProfile -ExecutionPolicy Bypass -File "$TEMP\SparkDSH-setup\bootstrap.ps1" -Tarball "$TEMP\SparkDSH-setup\plugin.tgz"' $1
  DetailPrint "Plugin installer exited with $1"

  ; 3. start it
  DetailPrint "Starting DeepSeek Harness..."
  IfFileExists "$LOCALAPPDATA\Programs\DeepSeek Harness\${APP_EXE}" 0 +2
    Exec '"$LOCALAPPDATA\Programs\DeepSeek Harness\${APP_EXE}"'

  ; On failure keep the payload and say where the log is: deleting the evidence
  ; makes a failed install impossible to diagnose on a colleague's machine.
  StrCmp $1 0 cleanup
    MessageBox MB_ICONEXCLAMATION "The plugin installer reported an error ($1). Log: %TEMP%\spark-dash-install.log"
    Goto done
  cleanup:
  Delete "$TEMP\SparkDSH-setup\plugin.tgz"
  Delete "$TEMP\SparkDSH-setup\bootstrap.ps1"
  Delete "$TEMP\SparkDSH-setup\dsh-latest-windows-x64.exe"
  RMDir "$TEMP\SparkDSH-setup"
  done:
SectionEnd
