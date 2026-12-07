; SparkDSH — one installer that gives a colleague a ready-to-use DSH with the
; spark-dash plugin already in place.
;
; It installs the official DeepSeek Harness silently, lets the app create its
; profile, installs the plugin from our own host, then starts the app.
;
; Build on Windows (see README.md next to this file):
;   makensis installer.nsi

Unicode true
!define PRODUCT "SparkDSH"
!define COMPANY "cangjiyuncang"
!define APP_EXE "DeepSeek Harness.exe"
Name "${PRODUCT}"
OutFile "SparkDSH-Setup.exe"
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

  ; 2. the plugin, from our own host (never GitHub)
  File "install.ps1"
  DetailPrint "Installing the spark-dash plugin..."
  ExecWait 'powershell -NoProfile -ExecutionPolicy Bypass -File "$TEMP\SparkDSH-setup\install.ps1"' $1
  DetailPrint "Plugin installer exited with $1"

  ; 3. start it
  DetailPrint "Starting DeepSeek Harness..."
  IfFileExists "$LOCALAPPDATA\Programs\DeepSeek Harness\${APP_EXE}" 0 +2
    Exec '"$LOCALAPPDATA\Programs\DeepSeek Harness\${APP_EXE}"'

  Delete "$TEMP\SparkDSH-setup\install.ps1"
  RMDir "$TEMP\SparkDSH-setup"
SectionEnd
