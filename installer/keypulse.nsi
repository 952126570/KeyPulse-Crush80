Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID zlib
AllowSkipFiles off
!include "MUI2.nsh"
!include "x64.nsh"
!include "WordFunc.nsh"
!include "WinVer.nsh"

Name "KeyPulse 键脉 ${DISPLAY_VERSION}"
OutFile "${OUTPUT}"
!uninstfinalize '"${NODE_EXE}" scripts\signing.cjs ${SIGN_MODE} "%1" "${UNINSTALL_COPY}"' = 0
BrandingText "KeyPulse  ·  ${DISPLAY_VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "KeyPulse 键脉"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "KeyPulse 安装程序"
VIAddVersionKey "LegalCopyright" "KeyPulse contributors"
!define MUI_ICON "src\icon.ico"
!define MUI_UNICON "src\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装 KeyPulse 键脉"
!define MUI_WELCOMEPAGE_TEXT "Crush 80 RGB 键盘配置工具$\r$\n$\r$\n安装到当前用户的应用目录，并在开始菜单创建快捷方式。升级时保留本地预设和备份。$\r$\n$\r$\n请先从系统托盘退出正在运行的 KeyPulse。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\app\KeyPulse.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动 KeyPulse"
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut
!define MUI_FINISHPAGE_SHOWREADME_TEXT "创建桌面快捷方式"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "将移除 KeyPulse 程序和快捷方式。本地预设、快照和窗口偏好会保留。"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

; Test builds use unique, isolated paths, shortcuts, mutex and HKCU keys.
!ifdef TEST_ID
  !define BASE "${TEST_ROOT}\KeyPulse"
  !define ARP "Software\KeyPulseTest-${TEST_ID}\Uninstall"
  !define RUN "Software\KeyPulseTest-${TEST_ID}\Run"
  !define MENU "${TEST_ROOT}\Menu.lnk"
  !define DESK "${TEST_ROOT}\Desktop.lnk"
  !define INSTANCE "KeyPulseTest-${TEST_ID}"
!else
  !define BASE "$LOCALAPPDATA\Programs\KeyPulse"
  !define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\KeyPulseDesktop"
  !define RUN "Software\Microsoft\Windows\CurrentVersion\Run"
  !define MENU "$SMPROGRAMS\KeyPulse 键脉.lnk"
  !define DESK "$DESKTOP\KeyPulse 键脉.lnk"
  !define INSTANCE "com.keypulse.desktop-sim"
!endif
!define EDGE "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define MARK "KeyPulse-desktop-v1"
Var InstallLock
Var AppLock
Var PreviousVersion

!macro Fail code message
  MessageBox MB_ICONEXCLAMATION|MB_OK "${message}" /SD IDOK
  SetErrorLevel ${code}
  Quit
!macroend
!macro Lock name var
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "${name}") p.s ?e'
  Pop $0
  Pop ${var}
  ${If} $0 == 183
  ${OrIf} ${var} == 0
    !insertmacro Fail 11 "请先从托盘退出 KeyPulse，并关闭其他安装窗口后重试。"
  ${EndIf}
!macroend
!macro Guard path
  System::Call 'kernel32::GetFileAttributesW(w "${path}") i.r0'
  ${If} $0 != -1
    IntOp $0 $0 & 0x400
    ${If} $0 != 0
      !insertmacro Fail 12 "安装目录含有重定向链接，已停止。请检查目录。"
    ${EndIf}
  ${EndIf}
!macroend
!macro Begin
  SetShellVarContext current
  SetRegView 64
  ; Ignore /D= and uninstaller redirects. Only operate at this user's fixed location.
  StrCpy $INSTDIR "${BASE}"
  !insertmacro Lock "${INSTANCE}-setup" $InstallLock
  !insertmacro Guard "$INSTDIR"
  !insertmacro Guard "$INSTDIR\app"
  !insertmacro Guard "$INSTDIR\app\docs"
  !insertmacro Guard "$INSTDIR\previous"
  !insertmacro Guard "$INSTDIR\previous\docs"
  !insertmacro Guard "$INSTDIR\pending"
  !insertmacro Guard "$INSTDIR\pending\docs"
!macroend

; Never remove arbitrary files, parent directories or WebView profiles recursively.
!macro RemovePayload dir
  Delete "${dir}\KeyPulse.exe"
  Delete "${dir}\WebView2Loader.dll"
  Delete "${dir}\README.md"
  Delete "${dir}\LICENSE"
  Delete "${dir}\THIRD_PARTY_NOTICES.md"
  Delete "${dir}\DEPENDENCIES.txt"
  Delete "${dir}\RUST-NOTICES.txt"
  Delete "${dir}\FONT-LICENSE.txt"
  Delete "${dir}\docs\crush80-interfaces.md"
  RMDir "${dir}\docs"
  Delete "${dir}\Uninstall.exe"
  Delete "${dir}\install.ini"
  RMDir "${dir}"
!macroend
!macro CheckOwned dir
  ${If} ${FileExists} "${dir}\*.*"
    ReadINIStr $1 "${dir}\install.ini" "KeyPulse" "Owner"
    ${If} $1 != "${MARK}"
      !insertmacro Fail 12 "安装位置已有其他文件，未覆盖。请检查 ${dir}。"
    ${EndIf}
  ${EndIf}
!macroend
Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    !insertmacro Fail 10 "请使用 Windows 10 或更新版本的 64 位系统。"
  ${EndIf}
  SetRegView 32
  ReadRegStr $0 HKLM "${EDGE}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${EDGE}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    !insertmacro Fail 13 "未检测到 Microsoft Edge WebView2 Runtime，请先安装 WebView2 常青版运行时。"
  ${EndIf}
  !insertmacro Begin
FunctionEnd
; Preserve unrelated or subsequently replaced shortcuts, including on upgrade.
!macro ShortcutStamp file key
  GetFileTime "${file}" $2 $3
  WriteINIStr "$INSTDIR\app\install.ini" "KeyPulse" "${key}" "$2-$3"
!macroend
!macro RemoveShortcut file key
  ReadINIStr $1 "$INSTDIR\app\install.ini" "KeyPulse" "${key}"
  ${If} $1 != ""
    ${If} ${FileExists} "${file}"
      GetFileTime "${file}" $2 $3
      ${If} $1 == "$2-$3"
        Delete "${file}"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
Function DesktopShortcut
  ${IfNot} ${FileExists} "${DESK}"
    ClearErrors
    CreateShortcut "${DESK}" "$INSTDIR\app\KeyPulse.exe"
    IfErrors finished
    !insertmacro ShortcutStamp "${DESK}" "DesktopLink"
  ${EndIf}
  finished:
FunctionEnd

Section "KeyPulse"
  !insertmacro Lock "${INSTANCE}" $AppLock
  !insertmacro CheckOwned "$INSTDIR\app"
  !insertmacro CheckOwned "$INSTDIR\previous"
  !insertmacro CheckOwned "$INSTDIR\pending"
  ; Recover a power loss between the two directory renames.
  ${IfNot} ${FileExists} "$INSTDIR\app\*.*"
  ${AndIf} ${FileExists} "$INSTDIR\previous\install.ini"
    ClearErrors
    Rename "$INSTDIR\previous" "$INSTDIR\app"
    IfErrors inuse
  ${EndIf}
  ReadINIStr $PreviousVersion "$INSTDIR\app\install.ini" "KeyPulse" "Version"
  ${If} $PreviousVersion != ""
    ${VersionCompare} "$PreviousVersion" "${VERSION}" $0
    ${If} $0 == 1
      !insertmacro Fail 14 "已安装更新版本。请使用相同或更新的安装包。"
    ${EndIf}
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\pending\install.ini"
    !insertmacro RemovePayload "$INSTDIR\pending"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\previous\install.ini"
    !insertmacro RemovePayload "$INSTDIR\previous"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\pending\*.*"
  ${OrIf} ${FileExists} "$INSTDIR\previous\*.*"
    Goto inuse
  ${EndIf}
  ClearErrors
  SetOutPath "$INSTDIR\pending"
  IfErrors inuse
  WriteINIStr "$OUTDIR\install.ini" "KeyPulse" "Owner" "${MARK}"
  WriteINIStr "$OUTDIR\install.ini" "KeyPulse" "Version" "${VERSION}"
  IfErrors inuse
  ${If} ${FileExists} "$INSTDIR\app\install.ini"
    ReadINIStr $1 "$INSTDIR\app\install.ini" "KeyPulse" "DesktopLink"
    ReadINIStr $2 "$INSTDIR\app\install.ini" "KeyPulse" "MenuLink"
    ClearErrors
    WriteINIStr "$OUTDIR\install.ini" "KeyPulse" "DesktopLink" "$1"
    WriteINIStr "$OUTDIR\install.ini" "KeyPulse" "MenuLink" "$2"
    IfErrors inuse
  ${EndIf}
  SetOverwrite on
  File "${PAYLOAD}\KeyPulse.exe"
  !if /FileExists "${PAYLOAD}\WebView2Loader.dll"
    File "${PAYLOAD}\WebView2Loader.dll"
  !endif
  File "${PAYLOAD}\README.md"
  File "${PAYLOAD}\LICENSE"
  File "${PAYLOAD}\THIRD_PARTY_NOTICES.md"
  File "${PAYLOAD}\DEPENDENCIES.txt"
  File "${PAYLOAD}\RUST-NOTICES.txt"
  File "${PAYLOAD}\FONT-LICENSE.txt"
  WriteUninstaller "$OUTDIR\Uninstall.exe"
  SetOutPath "$INSTDIR\pending\docs"
  File "${PAYLOAD}\docs\crush80-interfaces.md"
  SetOutPath "$INSTDIR"
  IfErrors inuse
  ${If} ${FileExists} "$INSTDIR\app\install.ini"
    ClearErrors
    Rename "$INSTDIR\app" "$INSTDIR\previous"
    IfErrors inuse
  ${EndIf}
  ClearErrors
  !ifdef TEST_ID
    IfFileExists "${TEST_ROOT}\fail-swap" rollback
  !endif
  Rename "$INSTDIR\pending" "$INSTDIR\app"
  IfErrors rollback
  SetOutPath "$INSTDIR\app"
  ClearErrors
  WriteRegStr HKCU "${ARP}" "DisplayName" "KeyPulse 键脉"
  WriteRegStr HKCU "${ARP}" "Publisher" "KeyPulse contributors"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR\app"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\app\KeyPulse.exe"
  WriteRegStr HKCU "${ARP}" "UninstallString" '$\"$INSTDIR\app\Uninstall.exe$\"'
  WriteRegStr HKCU "${ARP}" "QuietUninstallString" '$\"$INSTDIR\app\Uninstall.exe$\" /S'
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  IfErrors registration
  !ifdef TEST_ID
    IfFileExists "${TEST_ROOT}\fail-registration" registration
  !endif
  ${IfNot} ${FileExists} "${MENU}"
    CreateShortcut "${MENU}" "$INSTDIR\app\KeyPulse.exe"
    IfErrors registration
    !insertmacro ShortcutStamp "${MENU}" "MenuLink"
  ${EndIf}
  !ifdef TEST_ID
    IfFileExists "${TEST_ROOT}\create-desktop" 0 +2
    Call DesktopShortcut
  !endif
  ${If} ${FileExists} "$INSTDIR\previous\install.ini"
    !insertmacro RemovePayload "$INSTDIR\previous"
  ${EndIf}
  ; Release the app's single-instance mutex before the finish page can launch it.
  System::Call 'kernel32::CloseHandle(p $AppLock)'
  Goto done
  registration:
    SetOutPath "$INSTDIR"
    ClearErrors
    Rename "$INSTDIR\app" "$INSTDIR\pending"
    IfErrors inuse
    ${If} $PreviousVersion == ""
      DeleteRegKey HKCU "${ARP}"
    ${Else}
      WriteRegStr HKCU "${ARP}" "DisplayVersion" "$PreviousVersion"
    ${EndIf}
  rollback:
    ${If} ${FileExists} "$INSTDIR\previous\install.ini"
      Rename "$INSTDIR\previous" "$INSTDIR\app"
    ${EndIf}
  inuse:
    !insertmacro Fail 15 "安装未完成。请检查磁盘空间和目录权限，退出 KeyPulse 后重新运行安装包。"
  done:
SectionEnd

Function un.onInit
  !insertmacro Begin
  !insertmacro CheckOwned "$INSTDIR\app"
  ReadINIStr $1 "$INSTDIR\app\install.ini" "KeyPulse" "Version"
  ${If} $1 != "${VERSION}"
    !insertmacro Fail 12 "版本不匹配，请从 Windows 已安装的应用中卸载当前版本。"
  ${EndIf}
FunctionEnd
Section "Uninstall"
  !insertmacro Lock "${INSTANCE}" $AppLock
  SetOutPath "$TEMP"
  ClearErrors
  Delete "$INSTDIR\app\KeyPulse.exe"
  IfErrors 0 +4
    MessageBox MB_ICONEXCLAMATION|MB_OK "请先退出 KeyPulse 后重试。" /SD IDOK
    SetErrorLevel 15
    Quit
  ReadRegStr $0 HKCU "${RUN}" "KeyPulseDesktop"
  ${If} $0 == '$\"$INSTDIR\app\KeyPulse.exe$\"'
  ${OrIf} $0 == '$\"$INSTDIR\app\KeyPulse.exe$\" --tray'
    DeleteRegValue HKCU "${RUN}" "KeyPulseDesktop"
  ${EndIf}
  DeleteRegKey HKCU "${ARP}"
  !insertmacro RemoveShortcut "${MENU}" "MenuLink"
  !insertmacro RemoveShortcut "${DESK}" "DesktopLink"
  !insertmacro RemovePayload "$INSTDIR\app"
  RMDir "$INSTDIR"
SectionEnd
