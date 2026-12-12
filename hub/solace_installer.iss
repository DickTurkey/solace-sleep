; Solace Sleep - Native Windows PC Installer (Inno Setup 6)
; Automatically stops & removes any previous Solace Hub batch/zip/exe installation,
; installs a 100% silent background hub (zero black box), and launches Solace cleanly.

#define MyAppName "Solace Sleep"
#define MyAppVersion "2.1.0"
#define MyAppPublisher "Solace Sleep"
#define MyAppURL "https://solacesleep.us"
#define MyAppExeName "SolaceSleep.exe"
#define MyHubExeName "SolaceHub.exe"

[Setup]
AppId={{8E9A3F4C-7C1D-4E2B-9A61-3B7D2F5E1099}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\SolaceSleep
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
SourceDir=..
OutputDir=dist_installer
OutputBaseFilename=SolaceSleepSetup
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
SetupIconFile=hub\solace.ico
UninstallDisplayName={#MyAppName}
UninstallDisplayIcon={app}\solace.ico

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a Desktop icon for Solace Sleep"; GroupDescription: "Shortcuts:"
Name: "startup"; Description: "Start Solace Hub silently in the background when Windows starts (zero black box)"; GroupDescription: "Background Hub:"

[Files]
Source: "dist\SolaceHub.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "dist\SolaceSleep.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "hub\solace.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Solace Sleep"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\solace.ico"
Name: "{group}\Stop Background Hub"; Filename: "{app}\{#MyAppExeName}"; Parameters: "--stop"; IconFilename: "{app}\solace.ico"
Name: "{group}\Uninstall Solace Sleep"; Filename: "{uninstallexe}"
Name: "{userdesktop}\Solace Sleep"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\solace.ico"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "SolaceSleepHub"; ValueData: """{app}\{#MyHubExeName}"""; Flags: uninsdeletevalue; Tasks: startup

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch Solace Sleep right now"; Flags: nowait postinstall skipifsilent
Filename: "{app}\{#MyHubExeName}"; Flags: nowait runhidden postinstall; Check: WizardSilent

[UninstallRun]
Filename: "{app}\{#MyAppExeName}"; Parameters: "--stop"; Flags: runhidden; RunOnceId: "StopSolaceHub"

[Code]
procedure CleanupPreviousVersions();
var
  ResultCode: Integer;
  PsCmd: String;
begin
  // Stop any running older SolaceHub.exe, Python solace_hub.py, or process on port 8765,
  // and remove old batch/zip shortcuts & extracted Solace-Bedroom-Hub folders cleanly.
  PsCmd :=
    '-NoProfile -WindowStyle Hidden -Command "' +
    'Stop-Process -Name SolaceHub,SolaceSleep -Force -ErrorAction SilentlyContinue; ' +
    'Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; ' +
    'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like ''*solace_hub.py*'' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; ' +
    '$desk = [Environment]::GetFolderPath(''Desktop''); ' +
    '$start = [Environment]::GetFolderPath(''Startup''); ' +
    'Remove-Item (Join-Path $desk ''Solace Sleep.lnk'') -Force -ErrorAction SilentlyContinue; ' +
    'Remove-Item (Join-Path $start ''Solace*.lnk'') -Force -ErrorAction SilentlyContinue; ' +
    '$dl = Join-Path $env:USERPROFILE ''Downloads''; ' +
    'Get-ChildItem -Path $dl,$desk -Directory -Filter ''Solace-Bedroom-Hub*'' -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue' +
    '"';
  Exec('powershell.exe', PsCmd, '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  RefreshCode: Integer;
begin
  if CurStep = ssInstall then
  begin
    CleanupPreviousVersions();
  end;
  if CurStep = ssPostInstall then
  begin
    Exec('ie4uinit.exe', '-show', '', SW_HIDE, ewWaitUntilTerminated, RefreshCode);
  end;
end;
